#include "driver/gpio.h"
#include "io.h"
#include <Wire.h>

// PCA9555 registers
enum { REG_IN0 = 0, REG_IN1 = 1, REG_OUT0 = 2, REG_OUT1 = 3, REG_CFG0 = 6, REG_CFG1 = 7 };

static uint8_t u3Out0 = 0, u3Out1 = 0, u4Out0 = 0, u14Out0 = 0, u14Out1 = 0, u15Out0 = 0, u15Out1 = 0;   // shadow output registers

static bool expWrite(uint8_t addr, uint8_t reg, uint8_t val) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(val);
  return Wire.endTransmission() == 0;
}

static int expRead(uint8_t addr, uint8_t reg) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return -1;
  if (Wire.requestFrom(addr, (uint8_t)1) != 1) return -1;
  return Wire.read();
}

void ioBegin() {
  // latch pins: open drain, released (pull-ups on the board keep them high)
  // Set the output latch HIGH (released) before the pin becomes an output: pinMode() leaves the latch at its
  // reset value of 0, and digitalWrite() before pinMode() is ignored, so the old order pulsed IGN_SET_N low
  // (ignition on) at every boot. gpio_set_level() works on a pin that is not configured yet.
  gpio_set_level((gpio_num_t)PIN_IGN_SET_N, 1);
  gpio_set_level((gpio_num_t)PIN_IGN_CLR_N, 1);
  pinMode(PIN_IGN_SET_N, OUTPUT_OPEN_DRAIN);
  pinMode(PIN_IGN_CLR_N, OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_IGN_SET_N, HIGH);
  digitalWrite(PIN_IGN_CLR_N, HIGH);
  // direct outputs start off (the board's pull-downs already hold them off)
  digitalWrite(PIN_FAN, LOW);
  pinMode(PIN_FAN, OUTPUT);
  digitalWrite(PIN_START, LOW);
  pinMode(PIN_START, OUTPUT);
  digitalWrite(PIN_LED, LOW);
  pinMode(PIN_LED, OUTPUT);
  analogReadResolution(12);

  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  // Write the output registers BEFORE switching pins to outputs (SPEC.md firmware rule 4)
  expWrite(U3_ADDR, REG_OUT0, 0x00);        // all DEN low
  expWrite(U3_ADDR, REG_OUT1, 0x00);        // no fuel cut, shift light off
  expWrite(U3_ADDR, REG_CFG0, 0x00);        // P0 all outputs
  expWrite(U3_ADDR, REG_CFG1, 0x80);        // P1.0-6 outputs, P1.7 spare input
  expWrite(U4_ADDR, REG_OUT0, 0x00);        // outputs 5-8 off
  expWrite(U4_ADDR, REG_CFG0, 0xF0);        // P0.0-3 outputs, P0.4-7 inputs (kill, latch state)
  expWrite(U4_ADDR, REG_CFG1, 0xFF);        // P1 spare inputs
  expWrite(U14_ADDR, REG_OUT0, 0x00);       // outputs 9-16 off
  expWrite(U14_ADDR, REG_OUT1, 0x00);       // DEN9-16 low
  expWrite(U14_ADDR, REG_CFG0, 0x00);
  expWrite(U14_ADDR, REG_CFG1, 0x00);
  expWrite(U15_ADDR, REG_OUT0, 0x00);       // low-side outputs off
  expWrite(U15_ADDR, REG_OUT1, 0x00);       // high-current outputs off
  expWrite(U15_ADDR, REG_CFG0, 0x00);
  expWrite(U15_ADDR, REG_CFG1, 0xFC);       // P1.0-1 outputs, P1.2-7 spare inputs
}

static bool readDigital(int i, float pinVolts) {
  switch (IN_TYPE[i]) {
    case IN_ACTIVE_HIGH: return pinVolts > IN_THRESHOLD_V;
    case IN_ACTIVE_LOW:  return pinVolts < IN_THRESHOLD_V;
    default:             return false;
  }
}

void ioReadInputs() {
  S.vbat = analogReadMilliVolts(PIN_VSENSE) / 1000.0f * (100.0f + 22.0f) / 22.0f;
  for (int i = 0; i < 7; i++) {
    S.inVolts[i] = analogReadMilliVolts(PIN_SEN[i]) / 1000.0f * IN_DIVIDER;
    S.in[i] = readDigital(i, S.inVolts[i]);
  }
  S.clutch = S.in[USE_CLUTCH];
  S.launchArm = S.in[USE_LAUNCH_ARM];
  S.startBtn = S.in[USE_START_BTN];
  S.fanBtn = S.in[USE_FAN_BTN];

  // throttle position from the DME's TPS signal
  float t = (S.inVolts[USE_TPS] - TPS_CLOSED_V) / (TPS_WOT_V - TPS_CLOSED_V) * 100.0f;
  S.tpsPct = constrain(t, 0.0f, 100.0f);

  // coolant NTC: solve the pull-up / sensor / input-divider network for the sensor resistance
  float vin = S.vbat, vp = S.inVolts[USE_COOLANT];
  if (vp < 0.05f || vp > vin - 0.2f) {
    S.coolantC = NAN;                        // shorted or open
  } else {
    float rpar = CLT_PULLUP * vp / (vin - vp);           // sensor || 26.7k input load
    float inv = 1.0f / rpar - 1.0f / 26700.0f;
    S.coolantC = inv <= 0 ? NAN : 1.0f / (1.0f / 298.15f + logf((1.0f / inv) / CLT_R25) / CLT_BETA) - 273.15f;
  }

  int p0 = expRead(U4_ADDR, REG_IN0);
  if (p0 >= 0) {
    S.kill = p0 & 0x20;                      // P0.5 KILL_ACT (high = kill active)
    S.ignLatched = p0 & 0x40;                // P0.6 latch Q
  }
}

void ioSetChannel(int ch, bool on) {
  if (S.ch[ch].fault || S.kill) on = false;
  S.ch[ch].on = on;
  switch (ch) {
    case CH_FAN:   digitalWrite(PIN_FAN, on); break;
    case CH_START: digitalWrite(PIN_START, on); break;
    case CH_LIGHTS: case CH_AUX1: case CH_AUX2: case CH_DASH: {
      uint8_t bit = 1 << (ch - CH_LIGHTS);
      uint8_t v = on ? (u4Out0 | bit) : (u4Out0 & ~bit);
      if (v != u4Out0 && expWrite(U4_ADDR, REG_OUT0, v)) u4Out0 = v;
      break;
    }
    case CH_HC1: case CH_HC2: {              // high-current outputs on U15 port 1
      uint8_t bit = 1 << (ch - CH_HC1);
      uint8_t v = on ? (u15Out1 | bit) : (u15Out1 & ~bit);
      if (v != u15Out1 && expWrite(U15_ADDR, REG_OUT1, v)) u15Out1 = v;
      break;
    }
    default:
      if (ch >= CH_RADIO) {                 // outputs 9-16 on U14 port 0
        uint8_t bit = 1 << (ch - CH_RADIO);
        uint8_t v = on ? (u14Out0 | bit) : (u14Out0 & ~bit);
        if (v != u14Out0 && expWrite(U14_ADDR, REG_OUT0, v)) u14Out0 = v;
      }
      break;  // IGN and INJ follow the hardware latch
  }
}

static void pulse(int pin) {
  digitalWrite(pin, LOW);
  delay(20);
  digitalWrite(pin, HIGH);   // release: open drain, never driven high
}

void ioIgnitionSet()   { if (!S.kill) pulse(PIN_IGN_SET_N); }
void ioIgnitionClear() { pulse(PIN_IGN_CLR_N); }

void ioSetCutMask(uint8_t mask) {
  mask &= 0x3F;
  uint8_t v = (u3Out1 & ~0x3F) | mask;
  if (v != u3Out1 && expWrite(U3_ADDR, REG_OUT1, v)) u3Out1 = v;
  S.cutMask = mask;
}

void ioSetShiftLight(bool on) {
  uint8_t v = on ? (u3Out1 | 0x40) : (u3Out1 & ~0x40);
  if (v != u3Out1 && expWrite(U3_ADDR, REG_OUT1, v)) u3Out1 = v;
  S.shiftLight = on;
}

void ioSetLed(bool on) { digitalWrite(PIN_LED, on); }

void ioCurrentSenseStep() {
  static int k = 0;
  // raise one DEN, let the sense current settle, read, lower it (SPEC.md firmware rule 3)
  uint8_t addr = k < 8 ? U3_ADDR : U14_ADDR;
  uint8_t reg = k < 8 ? REG_OUT0 : REG_OUT1;
  if (!expWrite(addr, reg, (uint8_t)(1 << (k % 8)))) return;
  delayMicroseconds(60);
  float v = analogReadMilliVolts(PIN_ADC_IS) / 1000.0f;
  expWrite(addr, reg, 0x00);
  if (k < 8) u3Out0 = 0; else u14Out1 = 0;
  bool live = (k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on;
  S.ch[k].amps = live ? v / R_SENSE * KILIS : 0.0f;
  k = (k + 1) % CH_HC1;                     // HC1/HC2 are measured by the ADS1115 (sensors.cpp)
}

void ioProtect() {
  uint32_t now = millis();
  for (int k = 0; k < CH_COUNT; k++) {
    Channel_ &c = S.ch[k];
    if (c.amps > CH_LIMIT_A[k]) {
      if (!c.overSince) c.overSince = now;
      if (now - c.overSince > OVERCURRENT_MS && !c.fault) {
        c.fault = true;
        c.faultAt = now;
        c.retries++;
        if (k == CH_IGN || k == CH_INJ) continue;   // never auto-cut the engine; report only
        ioSetChannel(k, false);
      }
    } else {
      c.overSince = 0;
    }
    // retry a tripped channel a few times, then leave it off until the next power-up
    if (c.fault && c.retries <= MAX_RETRIES && now - c.faultAt > RETRY_MS) c.fault = false;
  }
}

void ioPwmFan(uint8_t duty) { analogWrite(PIN_FAN, duty); }

void ioSetLowSide(uint8_t mask) {
  if (S.kill) mask = 0;
  if (mask != u15Out0 && expWrite(U15_ADDR, REG_OUT0, mask)) u15Out0 = mask;
  S.lsMask = u15Out0;
}
