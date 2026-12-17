#include <stdio.h>
// Configuration defaults, validation and the parameter table. No hardware access: the host simulation builds it too.
#include "settings.h"
#include "state.h"
#include <string.h>
#include <stddef.h>

PmuConfig CFG;
bool configDirty = false;

static void setName(char *dst, const char *src, int n) {
  strncpy(dst, src, n - 1);
  dst[n - 1] = 0;
}

void configDefaults(PmuConfig &c) {
  memset(&c, 0, sizeof c);
  c.version = CFG_VERSION;
  for (int k = 0; k < CH_COUNT; k++) {
    OutputCfg &o = c.out[k];
    setName(o.name, CH_NAME[k], CFG_NAME_LEN);
    o.source = SRC_REQUEST;
    o.orRequest = 1;
    o.limitDa = (uint16_t)(CH_LIMIT_A[k] * 10);
    o.hystC = 3;
  }
  // the defaults reproduce the rev E behaviour
  c.out[CH_DASH].source = SRC_IGN;                    // dash follows ignition (or request)
  c.out[CH_RADIO].source = SRC_IGN;                   // radio accessory feed follows ignition
  c.out[CH_AMP_REM].source = SRC_FOLLOW;              // amp turn-on follows the radio after 1 s
  c.out[CH_AMP_REM].param = CH_RADIO + 1;
  c.out[CH_AMP_REM].delayMs = AMP_ON_DELAY_MS;
  c.out[CH_AMP_REM].orRequest = 0;
  c.out[CH_HC1].source = SRC_FAN2;                    // E36 auxiliary fan stage 2 (about 30 A) on the 40 A output:
  c.out[CH_HC1].param = 100;                          // on at 100 C, off below 96 C; stage 1 (about 11 A) is output 3
  c.out[CH_HC1].hystC = 4;
  c.out[CH_HC1].orRequest = 0;
  setName(c.out[CH_HC1].name, "FAN 2", CFG_NAME_LEN);
  const char *inName[15] = {"CLUTCH", "LAUNCH", "START", "TPS", "COOLANT", "FAN BTN", "SPARE",
                            "SENSOR1", "SENSOR2", "SENSOR3", "SENSOR4", "SENSOR5", "SENSOR6", "SENSOR7", "SENSOR8"};
  for (int i = 0; i < CFG_INPUTS; i++) {
    InputCfg &n = c.in[i];
    char nm[CFG_NAME_LEN];
    if (i < 15) snprintf(nm, sizeof nm, "%s", inName[i]);
    else if (i < IN_M_FIRST) snprintf(nm, sizeof nm, "IN%d", i - IN_X_FIRST + 8);
    else snprintf(nm, sizeof nm, "MOD%d", i - IN_M_FIRST + 1);
    setName(n.name, nm, CFG_NAME_LEN);
    n.pullup = i < 15 ? (PULLUP_DEFAULT >> i) & 1 : 1;   // the extra inputs default to switches to ground
    n.thresholdMv = (int16_t)(IN_THRESHOLD_V * 1000);
    n.v1Mv = 500; n.u1c = 0;                          // sensors: 0.5-4.5 V = 0-100 % until calibrated
    n.v2Mv = 4500; n.u2c = 10000;
    bool sw = i < 7 || i >= IN_X_FIRST;                  // switch-type inputs (IN1-IN22, module inputs)
    setName(n.unit, sw ? "V" : "%", sizeof n.unit);
    if (sw) {
      n.type = i >= IN_X_FIRST ? INT_SW_GND :
               IN_TYPE[i] == IN_ACTIVE_LOW ? INT_SW_GND : IN_TYPE[i] == IN_ACTIVE_HIGH ? INT_SW_12V : INT_ANALOG;
      n.v1Mv = 0; n.u1c = 0; n.v2Mv = 5000; n.u2c = 500;   // analog IN: volts
    } else {
      n.type = INT_ANALOG;
    }
  }
  c.g.launchRpm = LAUNCH_RPM_DEFAULT;
  c.g.shiftRpm = SHIFT_LIGHT_RPM;
  c.g.fanOnC = (int8_t)FAN_ON_C;
  c.g.fanOffC = (int8_t)FAN_OFF_C;
  c.g.sleepMin = SLEEP_AFTER_MS / 60000UL;
  c.g.tempWarnC = (int8_t)TEMP_WARN_C;
  c.g.tempCutC = (int8_t)TEMP_CUT_C;
  for (int i = 0; i < 3; i++) c.g.imuAxis[i] = (int8_t)IMU_AXIS[i];
  c.g.tireMm = (uint16_t)(TIRE_CIRC_M * 1000);
  c.g.tachPpr = TACH_PULSES_PER_REV;
  c.g.pin = 1234;
  c.crc = configCrc(c);
}

uint32_t configCrc(const PmuConfig &c) {
  const uint8_t *p = (const uint8_t *)&c;
  size_t n = offsetof(PmuConfig, crc);
  uint32_t crc = 0xFFFFFFFF;
  for (size_t i = 0; i < n; i++) {
    crc ^= p[i];
    for (int b = 0; b < 8; b++) crc = (crc >> 1) ^ (0xEDB88320 & (0u - (crc & 1)));
  }
  return ~crc;
}

float outputLimitA(int ch) {
  float a = CFG.out[ch].limitDa / 10.0f;
  return a > CH_LIMIT_A[ch] ? CH_LIMIT_A[ch] : a;
}

bool configChangeAllowed() { return S.rpm == 0 && S.vehicleKmh < 1.0f && !S.cranking; }

const char *configValidate(PmuConfig &c) {
  if (c.version != CFG_VERSION) return "version";
  for (int k = 0; k < CH_COUNT; k++) {
    OutputCfg &o = c.out[k];
    o.name[CFG_NAME_LEN - 1] = 0;
    if (o.limitDa > CH_LIMIT_A[k] * 10) o.limitDa = (uint16_t)(CH_LIMIT_A[k] * 10);   // hardware rating wins
    if (o.limitDa < 5) return "output limit under 0.5 A";
    if (k < CH_LIGHTS) continue;                    // outputs 1-4 keep their built-in logic
    if (o.source >= SRC_COUNT) return "output source";
    if (o.source == SRC_INPUT && (o.param < 1 || o.param > CFG_INPUTS)) return "output input number";
    if (o.source == SRC_TEMP && (o.param < 20 || o.param > 130)) return "output temperature";
    if (o.source == SRC_FAN2) {
      if (o.param < 60 || o.param > 130) return "fan stage 2 temperature";
      if (CH_LIMIT_A[k] < 30) return "fan stage 2 needs a 40 A output (17 or 18)";
      o.orRequest = 0;                              // a manual request must never run both stages
      for (int j = CH_LIGHTS; j < k; j++) if (c.out[j].source == SRC_FAN2) return "only one fan stage 2 output";
    }
    if ((o.source == SRC_TEMP || o.source == SRC_FAN2) && (o.hystC < 1 || o.hystC > 20)) return "temperature hysteresis";
    if (o.source == SRC_FOLLOW && (o.param < 1 || o.param > CH_COUNT || o.param == k + 1)) return "output to follow";
    if (o.pwm > 100) return "PWM duty";
    if (o.softMs > 5000) return "soft start";
    if (o.flashDhz > 100) return "flash rate";
    if (o.delayMs > 30000) return "delay";
    if (o.orRequest > 1 || o.invert > 1) return "flag";
  }
  for (int i = 0; i < CFG_INPUTS; i++) {
    InputCfg &n = c.in[i];
    n.name[CFG_NAME_LEN - 1] = 0;
    n.unit[sizeof n.unit - 1] = 0;
    if (n.type >= INT_COUNT) return "input type";
    // inputs with fixed jobs: start button (wake-up diode, to ground), TPS and coolant (analog maths)
    if (i == USE_START_BTN && n.type != INT_SW_GND) return "IN3 is the start button: switch to ground only";
    if ((i == USE_TPS || i == USE_COOLANT) && n.type != INT_ANALOG) return "IN4/IN5 are TPS/coolant: analog only";
    if (i == USE_COOLANT && n.pullup) return "IN5 coolant uses its own 2.2k pull-up";
    if (n.pullup > 1) return "pull-up flag";
    if (n.thresholdMv < 100 || n.thresholdMv > 14000) return "threshold";
    if (n.v1Mv < 0 || n.v2Mv > 15000 || n.v2Mv - n.v1Mv < 100) return "calibration volts";
  }
  GlobalCfg &g = c.g;
  if (g.launchRpm < 2000 || g.launchRpm > 7000) return "launch rpm";
  if (g.shiftRpm < 3000 || g.shiftRpm > 7500) return "shift rpm";
  if (g.fanOnC < 60 || g.fanOnC > 110 || g.fanOffC >= g.fanOnC || g.fanOffC < 50) return "fan temperatures";
  if (g.sleepMin < 1 || g.sleepMin > 240) return "sleep time";
  if (g.tempWarnC < 50 || g.tempWarnC > 100 || g.tempCutC < g.tempWarnC + 5 || g.tempCutC > 110) return "board temperatures";
  int seen = 0;
  for (int i = 0; i < 3; i++) {
    int a = g.imuAxis[i] < 0 ? -g.imuAxis[i] : g.imuAxis[i];
    if (a < 1 || a > 3) return "IMU axis";
    seen |= 1 << a;
  }
  if (seen != 0x0E) return "IMU axes must use X, Y and Z once each";
  if (g.tireMm < 1500 || g.tireMm > 2500) return "tyre circumference";
  if (g.tachPpr < 1 || g.tachPpr > 6) return "tach pulses";
  if (g.pin > 9999) return "PIN";
  c.crc = configCrc(c);
  return nullptr;
}

// ------------------------------------------------------------------ parameter table
static bool field(PmuConfig &c, uint16_t id, int32_t *&p32, int16_t *&p16, uint16_t *&pu16, uint8_t *&pu8, int8_t *&pi8) {
  p32 = nullptr; p16 = nullptr; pu16 = nullptr; pu8 = nullptr; pi8 = nullptr;
  GlobalCfg &g = c.g;
  switch (id) {
    case 0x0001: p16 = &g.launchRpm; return true;
    case 0x0002: p16 = &g.shiftRpm; return true;
    case 0x0003: pi8 = &g.fanOnC; return true;
    case 0x0004: pi8 = &g.fanOffC; return true;
    case 0x0005: pu16 = &g.sleepMin; return true;
    case 0x0006: pi8 = &g.tempWarnC; return true;
    case 0x0007: pi8 = &g.tempCutC; return true;
    case 0x0008: case 0x0009: case 0x000A: pi8 = &g.imuAxis[id - 0x0008]; return true;
    case 0x000B: pu16 = &g.tireMm; return true;
    case 0x000C: pu8 = &g.tachPpr; return true;
    case 0x000D: pu16 = &g.pin; return true;
  }
  if (id >= 0x0100 && id < 0x0100 + CH_COUNT * 16) {
    OutputCfg &o = c.out[(id - 0x0100) / 16];
    switch (id & 15) {
      case 0: pu8 = &o.source; return true;
      case 1: p16 = &o.param; return true;
      case 2: pu8 = &o.orRequest; return true;
      case 3: pu8 = &o.invert; return true;
      case 4: pu16 = &o.limitDa; return true;
      case 5: pu8 = &o.pwm; return true;
      case 6: pu16 = &o.softMs; return true;
      case 7: pu8 = &o.flashDhz; return true;
      case 8: pu16 = &o.delayMs; return true;
      case 9: pu8 = &o.hystC; return true;
    }
    return false;
  }
  if (id >= 0x0400 && id < 0x0400 + CFG_INPUTS * 16) {
    InputCfg &n = c.in[(id - 0x0400) / 16];
    switch (id & 15) {
      case 0: pu8 = &n.type; return true;
      case 1: pu8 = &n.pullup; return true;
      case 2: p16 = &n.thresholdMv; return true;
      case 3: p16 = &n.v1Mv; return true;
      case 4: p32 = &n.u1c; return true;
      case 5: p16 = &n.v2Mv; return true;
      case 6: p32 = &n.u2c; return true;
    }
  }
  return false;
}

CfgStatus configGet(const PmuConfig &c, uint16_t id, int32_t &value) {
  int32_t *p32; int16_t *p16; uint16_t *pu16; uint8_t *pu8; int8_t *pi8;
  if (!field(const_cast<PmuConfig &>(c), id, p32, p16, pu16, pu8, pi8)) return CS_UNKNOWN;
  if (id == 0x000D) { value = 0; return CS_OK; }            // the PIN can be set but never read back
  value = p32 ? *p32 : p16 ? *p16 : pu16 ? *pu16 : pu8 ? *pu8 : *pi8;
  return CS_OK;
}

CfgStatus configSet(PmuConfig &c, uint16_t id, int32_t value) {
  PmuConfig t = c;
  int32_t *p32; int16_t *p16; uint16_t *pu16; uint8_t *pu8; int8_t *pi8;
  if (!field(t, id, p32, p16, pu16, pu8, pi8)) return CS_UNKNOWN;
  if (id >= 0x0100 && id < 0x0100 + CH_LIGHTS * 16 && (id & 15) != 4) return CS_RANGE;   // outputs 1-4: limit only
  if (p32) *p32 = value;
  else if (p16) { if (value < -32768 || value > 32767) return CS_RANGE; *p16 = (int16_t)value; }
  else if (pu16) { if (value < 0 || value > 65535) return CS_RANGE; *pu16 = (uint16_t)value; }
  else if (pu8) { if (value < 0 || value > 255) return CS_RANGE; *pu8 = (uint8_t)value; }
  else { if (value < -128 || value > 127) return CS_RANGE; *pi8 = (int8_t)value; }
  if (configValidate(t)) return CS_RANGE;
  c = t;
  return CS_OK;
}

CfgStatus configApply(const PmuConfig &c) {
  if (!configChangeAllowed()) return CS_LOCKED;
  PmuConfig t = c;
  t.version = CFG_VERSION;
  if (configValidate(t)) return CS_RANGE;
  t.revision = CFG.revision + 1;
  t.crc = configCrc(t);
  CFG = t;
  S.launchRpm = CFG.g.launchRpm;
  configDirty = true;
  return CS_OK;
}
