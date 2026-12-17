#include "driver/gpio.h"
#include "io.h"
#include "settings.h"
#include <Wire.h>

// PCA9555 registers
enum { REG_IN0 = 0, REG_IN1 = 1, REG_OUT0 = 2, REG_OUT1 = 3, REG_CFG0 = 6, REG_CFG1 = 7 };

static uint8_t u3Out0 = 0, u3Out1 = 0, u4Out0 = 0x01, u14Out0 = 0, u14Out1 = 0, u15Out0 = 0, u15Out1 = 0;   // shadow output registers

// ------------------------------------------------------------------ rev E: PCA9685 PWM driver
static bool pcaWrite(uint8_t reg, const uint8_t *v, int n) {
  Wire.beginTransmission(PCA_ADDR);
  Wire.write(reg);
  Wire.write(v, n);
  return Wire.endTransmission() == 0;
}
// LEDn: fully off, fully on, or duty 1-4095 (counts out of 4096)
static void pcaSet(int led, uint16_t duty) {
  uint8_t v[4] = {0, 0, 0, 0};
  if (duty == 0) v[3] = 0x10;                 // full OFF
  else if (duty >= 4096) v[1] = 0x10;         // full ON
  else { v[2] = duty & 0xFF; v[3] = duty >> 8; }
  pcaWrite(0x06 + 4 * led, v, 4);
}
static void pcaBegin() {
  // MODE1: sleep + auto-increment FIRST. Without auto-increment the 4-byte ALL_LED write below only lands in
  // ALL_LED_ON_L, so after a watchdog reset (the PCA9685 keeps its registers) outputs that were on stayed on.
  uint8_t sleepMode = 0x30;
  pcaWrite(0x00, &sleepMode, 1);              // sleep while the prescaler is set
  uint8_t pre = (uint8_t)lroundf(25000000.0f / (4096.0f * PWM_HZ)) - 1;
  pcaWrite(0xFE, &pre, 1);
  uint8_t allOff[4] = {0, 0, 0, 0x10};
  pcaWrite(0xFA, allOff, 4);                  // ALL_LED: every output off
  for (int led = 0; led < 16; led++) pcaSet(led, 0);   // and clear each channel's own full-ON bit
  uint8_t mode2 = 0x04;                       // totem-pole outputs
  pcaWrite(0x01, &mode2, 1);
  uint8_t mode1 = 0x20;                       // auto-increment, awake
  pcaWrite(0x00, &mode1, 1);
}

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
  expWrite(U4_ADDR, REG_OUT0, 0x01);        // rev E: P0.0 = PCA9685 OE, high = outputs disabled
  expWrite(U4_ADDR, REG_CFG0, 0xFE);         // P0.0 output; P0.1-7 inputs
  expWrite(U4_ADDR, REG_OUT1, 0x00);        // P1 = pull-up enables 1-8: output low = on, input = off
  expWrite(U14_ADDR, REG_OUT0, 0x10);       // rev E: H-bridges off, PWR_HOLD (P0.4) high: stay awake
  expWrite(U14_ADDR, REG_OUT1, 0x00);       // DEN9-16 low
  expWrite(U14_ADDR, REG_CFG0, 0xE0);       // P0.0-4 outputs
  expWrite(U14_ADDR, REG_CFG1, 0x00);
  u14Out0 = 0x10;
  expWrite(U15_ADDR, REG_OUT0, 0x00);       // low-side outputs off
  expWrite(U15_ADDR, REG_OUT1, 0x00);       // P1.0-6 = pull-up enables 9-15
  expWrite(U15_ADDR, REG_CFG0, 0x00);
  if (HAS_INPUT_MUX) {                      // rev G: U11 (PCA9536) IO0-3 drive the mux select lines
    expWrite(U11_ADDR, 1, 0x00);            // output register: channel 0
    expWrite(U11_ADDR, 3, 0xF0);            // configuration: IO0-3 outputs
  }
  if (HAS_INPUT_MUX) {                      // rev G: U19 pins are pull-up enables (output low = on, input = off)
    expWrite(U19_ADDR, REG_OUT0, 0x00);
    expWrite(U19_ADDR, REG_OUT1, 0x00);
  }
  ioSetPullups(S.pullups);
  pcaBegin();                               // all PWM outputs off, then enable them
  expWrite(U4_ADDR, REG_OUT0, 0x00);
  u4Out0 = 0x00;
}

void ioSetPullups(uint64_t mask) {
  // a pin set as an output (low) turns its pull-up on; as an input (board resistor pulls the gate up) it is off
  expWrite(U4_ADDR, REG_CFG1, (uint8_t)~(mask & 0xFF));
  expWrite(U15_ADDR, REG_CFG1, (uint8_t)(0x80 | (~(mask >> 8) & 0x7F)));
  if (HAS_INPUT_MUX) {                      // rev G: inputs 16-30 (IN8-IN22) on U19
    expWrite(U19_ADDR, REG_CFG0, (uint8_t)~((mask >> IN_X_FIRST) & 0xFF));
    expWrite(U19_ADDR, REG_CFG1, (uint8_t)(0x80 | (~(mask >> (IN_X_FIRST + 8)) & 0x7F)));
  }
  S.pullups = mask;                         // module inputs (bits 30-45) are sent to the module on CAN
}

// rev G: read 4 of the 16 mux channels per call (channel 0 = IN7, 1-15 = IN8-IN22), so the whole set refreshes every
// 4 calls (about 20 ms). Each channel has its own 10 nF at the mux input, so it is settled the moment it is selected.
static void muxScan() {
  static int ch = 0;
  for (int n = 0; n < 4; n++) {
    if (!expWrite(U11_ADDR, 1, (uint8_t)ch)) return;   // select chip not answering: keep the old readings
    float volts = analogReadMilliVolts(PIN_SEN[6]) / 1000.0f * IN_DIVIDER;
    if (ch == 0) S.inVolts[6] = volts;
    else S.inXVolts[ch - 1] = volts;
    ch = (ch + 1) & 15;
  }
}

void ioPowerHold(bool hold) {
  uint8_t v = hold ? (u14Out0 | 0x10) : (u14Out0 & ~0x10);
  if (expWrite(U14_ADDR, REG_OUT0, v)) u14Out0 = v;
}

void ioHBridge(int b, bool enable, int8_t speed) {
  if (S.kill || S.thermalCut || S.hbFault[b]) enable = false;
  // half A gets the PWM, half B the direction. Reverse: half B high and half A runs the inverted duty.
  bool dir = speed < 0;
  int mag = constrain(abs(speed), 0, 100);
  uint16_t duty = (uint16_t)(mag * 4096 / 100);
  if (dir) duty = 4096 - duty;
  uint8_t dirBit = 1 << (b * 2), enBit = 1 << (b * 2 + 1);
  uint8_t v = u14Out0 & ~(dirBit | enBit);
  if (enable) v |= enBit | (dir ? dirBit : 0);
  if (!enable || speed == 0) duty = dir ? 4096 : 0;     // both halves equal: brake (or off when disabled)
  pcaSet(14 + b, enable ? duty : 0);
  if (v != u14Out0 && expWrite(U14_ADDR, REG_OUT0, v)) u14Out0 = v;
  S.hbEnabled[b] = enable;
  S.hbSpeed[b] = enable ? speed : 0;
}

static bool readDigital(int i, float pinVolts) {
  float th = CFG.in[i].thresholdMv / 1000.0f;   // configured type and threshold
  switch (CFG.in[i].type) {
    case INT_SW_12V: return pinVolts > th;
    case INT_SW_GND: return pinVolts < th;
    default:         return false;
  }
}

void ioReadInputs() {
  S.vbat = analogReadMilliVolts(PIN_VSENSE) / 1000.0f * (100.0f + 22.0f) / 22.0f;
  if (HAS_INPUT_MUX) muxScan();
  for (int i = 0; i < 7; i++) {
    if (!(HAS_INPUT_MUX && i == 6))         // rev G: IN7 comes through the mux (muxScan)
      S.inVolts[i] = analogReadMilliVolts(PIN_SEN[i]) / 1000.0f * IN_DIVIDER;
    S.in[i] = readDigital(i, S.inVolts[i]);
    const InputCfg &c = CFG.in[i];
    S.inUnits[i] = (c.u1c + (S.inVolts[i] * 1000.0f - c.v1Mv) * (c.u2c - c.u1c) / (float)(c.v2Mv - c.v1Mv)) / 100.0f;
  }
  for (int k = 0; k < IN_X_COUNT; k++) {    // rev G IN8-IN22
    const InputCfg &c = CFG.in[IN_X_FIRST + k];
    S.inX[k] = HAS_INPUT_MUX && readDigital(IN_X_FIRST + k, S.inXVolts[k]);
    S.inXUnits[k] = (c.u1c + (S.inXVolts[k] * 1000.0f - c.v1Mv) * (c.u2c - c.u1c) / (float)(c.v2Mv - c.v1Mv)) / 100.0f;
  }
  S.modOnline = S.modLastMs && millis() - S.modLastMs < INMOD_TIMEOUT_MS;
  for (int k = 0; k < IN_M_COUNT; k++) {    // CAN input module: volts arrive on CAN (can.cpp)
    const InputCfg &c = CFG.in[IN_M_FIRST + k];
    S.mod[k] = S.modOnline && readDigital(IN_M_FIRST + k, S.modVolts[k]);
    S.modUnits[k] = (c.u1c + (S.modVolts[k] * 1000.0f - c.v1Mv) * (c.u2c - c.u1c) / (float)(c.v2Mv - c.v1Mv)) / 100.0f;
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
    default:
      if (ch >= CH_LIGHTS) {                 // rev E: outputs 5-18 on the PCA9685, with optional PWM
        static int8_t last[CH_COUNT];
        static bool lastInit = false;
        if (!lastInit) { for (auto &v : last) v = -1; lastInit = true; }   // first request is always written
        uint8_t p = S.pwmPct[ch];
        int8_t want = on ? (p && p < 100 ? p : 100) : 0;
        if (want != last[ch]) {
          pcaSet(ch - CH_LIGHTS, want == 100 ? 4096 : (uint16_t)(want * 4096 / 100));
          last[ch] = want;
        }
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
  S.ch[k].amps = live ? v / R_SENSE * (CH_IS_7002[k] ? KILIS_7002 : KILIS) : 0.0f;
  k = (k + 1) % CH_HC1;                     // HC1/HC2 are measured by the ADS1115 (sensors.cpp)
}

void ioProtect() {
  uint32_t now = millis();
  for (int k = 0; k < CH_COUNT; k++) {
    Channel_ &c = S.ch[k];
    if (c.amps > outputLimitA(k)) {   // configured limit, never above the hardware rating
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
