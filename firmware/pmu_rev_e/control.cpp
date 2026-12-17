#include "control.h"
#include "io.h"
#include "speed.h"
#include "settings.h"

static bool want[CH_COUNT] = {};        // requested state of outputs 5-18 (web, CAN dash)
static uint8_t wantLs = 0;              // requested low-side outputs

struct Debounce {
  bool state = false, last = false, pressed = false, released = false;
  uint32_t changed = 0, since = 0;
  void update(bool raw) {
    pressed = released = false;
    uint32_t now = millis();
    if (raw != last) { last = raw; changed = now; }
    if (now - changed > 30 && raw != state) {
      state = raw;
      if (state) { pressed = true; since = now; } else released = true;
    }
  }
  uint32_t held() const { return state ? millis() - since : 0; }
};
static Debounce startBtn, fanBtn;

void controlBegin() {}

void controlConfigChanged() {
  uint64_t mask = 0;
  for (int i = 0; i < CFG_INPUTS; i++) mask |= (uint64_t)(CFG.in[i].pullup ? 1 : 0) << i;
  ioSetPullups(mask);
  S.launchRpm = CFG.g.launchRpm;
}

bool controlInputActive(int i) {
  if (i < 0 || i >= CFG_INPUTS) return false;
  if (i < 7) return S.in[i];
  if (i >= IN_M_FIRST) return S.modOnline && S.mod[i - IN_M_FIRST];   // CAN input module (off when it goes quiet)
  if (i >= IN_X_FIRST) return HAS_INPUT_MUX && S.inX[i - IN_X_FIRST]; // rev G IN8-IN22
  return S.ain[i - 7] * 1000.0f >= CFG.in[i].thresholdMv;   // sensor inputs: at or above the threshold
}

void controlRequest(int ch, bool on) {
  if (ch >= CH_LIGHTS && ch < CH_COUNT) want[ch] = on;
  controlActivity();
}

// rev F: buttons on CAN. A button node must keep sending (every 50-100 ms); when its frames stop, the button
// counts as released after CAN_BUTTON_TIMEOUT_MS, so a dead or unplugged node can't leave launch control armed.
static uint8_t canButtons = 0;
static uint32_t canButtonsMs = 0;
void controlCanButtons(uint8_t bits) { canButtons = bits; canButtonsMs = millis(); }

bool controlWanted(int ch) { return ch >= 0 && ch < CH_COUNT && want[ch]; }

bool controlAcceptsRequest(int ch) {
  if (ch < CH_LIGHTS || ch >= CH_COUNT) return false;
  const OutputCfg &o = CFG.out[ch];
  return o.source != SRC_FAN2 && (o.orRequest || o.source == SRC_REQUEST);   // same rule as configuredOutputs()
}

static bool hbWantEn[2] = {};
static int8_t hbWantSpeed[2] = {};

void controlActivity() { S.lastActivityMs = millis(); }

void controlHBridge(int b, bool enable, int8_t speed) {
  if (b < 0 || b > 1) return;
  hbWantEn[b] = enable;
  hbWantSpeed[b] = (int8_t)constrain((int)speed, -100, 100);
  controlActivity();
}

static uint8_t pwmOverride[CH_COUNT];   // runtime duty from the dash/CAN (0 = use the configured duty)

void controlSetPwm(int ch, uint8_t pct) {
  if (ch >= CH_LIGHTS && ch < CH_COUNT) pwmOverride[ch] = min<uint8_t>(pct, 100);
}

// rev E: H-bridge over-current: off for 5 s, three tries, then off until the next power-up
static void hbProtect() {
  static uint32_t overSince[2], faultAt[2];
  static int tries[2];
  uint32_t now = millis();
  for (int b = 0; b < 2; b++) {
    if (S.hbAmps[b] > HB_LIMIT_A) {   // fixed: the bridges' supply vias set this, not configurable
      if (!overSince[b]) overSince[b] = now;
      if (now - overSince[b] > OVERCURRENT_MS && !S.hbFault[b]) { S.hbFault[b] = true; faultAt[b] = now; tries[b]++; }
    } else {
      overSince[b] = 0;
    }
    if (S.hbFault[b] && tries[b] <= MAX_RETRIES && now - faultAt[b] > RETRY_MS) S.hbFault[b] = false;
  }
}

// rev E: board temperature: warn, then shed the non-essential outputs (10 C hysteresis)
static void thermal() {
  float t = max(isnan(S.tempC[0]) ? -40.0f : S.tempC[0], isnan(S.tempC[1]) ? -40.0f : S.tempC[1]);
  S.thermalWarn = t >= CFG.g.tempWarnC;
  if (t >= CFG.g.tempCutC) S.thermalCut = true;
  else if (t < CFG.g.tempCutC - 10.0f) S.thermalCut = false;
}

static bool shed(int k) {
  if (!S.thermalCut) return false;
  for (int s : THERMAL_SHED) if (s == k) return true;
  return false;
}

// rev E: sleep: logic supply off after SLEEP_AFTER_MS with the ignition off and nothing happening
static void sleepCheck() {
  uint32_t now = millis();
  if (S.ignLatched || S.startBtn) S.lastActivityMs = now;
  bool sleep = now - S.lastActivityMs > (uint32_t)CFG.g.sleepMin * 60000UL;
  if (sleep != S.sleeping) {
    S.sleeping = sleep;
    ioPowerHold(!sleep);   // on battery power the board switches off here; on USB it keeps running, idle
  }
}

void controlRequestLowSide(int i, bool on) {
  if (i < 0 || i >= LS_COUNT) return;
  wantLs = on ? (wantLs | (1 << i)) : (wantLs & ~(1 << i));
  controlActivity();
}


static bool engineRunning() { return S.rpm > 400; }

// ------------------------------------------------------------------ outputs 5-18 from the configuration
static uint32_t onSince[CH_COUNT];      // when each output last switched on (0 = off)
static bool tempHot[CH_COUNT];

static bool outputIsOn(int k) { return (k == CH_IGN || k == CH_INJ) ? S.ignLatched : S.ch[k].on; }

// Two-stage fan (stage 2 state machine, see fanStages())
enum Fan2State : uint8_t { F2_OFF, F2_STARTING, F2_ON, F2_STOPPING };
static Fan2State fan2 = F2_OFF;
static uint32_t fan2Since = 0;
static bool fan2Hot = false;

static void configuredOutputs() {
  uint32_t now = millis();
  for (int k = CH_LIGHTS; k < CH_COUNT; k++) {
    const OutputCfg &o = CFG.out[k];
    bool src = false;
    switch (o.source) {
      case SRC_ON: src = true; break;
      case SRC_IGN: src = S.ignLatched; break;
      case SRC_INPUT: src = controlInputActive(o.param - 1); break;
      case SRC_TEMP:
        if (isnan(S.coolantC)) tempHot[k] = true;                          // sensor fault: fail on
        else if (S.coolantC >= o.param) tempHot[k] = true;
        else if (S.coolantC < o.param - o.hystC) tempHot[k] = false;
        src = tempHot[k];
        break;
      case SRC_RUNNING: src = engineRunning(); break;
      case SRC_FAN2: src = fan2 == F2_ON; break;
      case SRC_FOLLOW: {
        int f = o.param - 1;
        src = f >= 0 && f < CH_COUNT && outputIsOn(f) && (f < 2 ? true : onSince[f] && now - onSince[f] >= o.delayMs);
        break;
      }
      default: break;   // SRC_OFF, SRC_REQUEST
    }
    if (o.invert && (o.source == SRC_INPUT || o.source == SRC_TEMP || o.source == SRC_RUNNING)) src = !src;
    bool on = src || (o.source != SRC_FAN2 && (o.orRequest || o.source == SRC_REQUEST) && want[k]);
    on = on && !shed(k);
    if (on && !onSince[k]) onSince[k] = now;
    if (!on) onSince[k] = 0;
    if (on && o.flashDhz) on = ((now - onSince[k]) * o.flashDhz / 5000) % 2 == 0;   // half period = 5000 / dHz ms
    // PWM duty, with an optional soft-start ramp from 10 %
    uint8_t base = pwmOverride[k] ? pwmOverride[k] : o.pwm;
    uint8_t duty = (base == 0 || base >= 100) ? 100 : base;
    if (o.softMs && onSince[k] && now - onSince[k] < o.softMs)
      duty = (uint8_t)max<uint32_t>(10, (uint32_t)duty * (now - onSince[k]) / o.softMs);
    S.pwmPct[k] = duty >= 100 ? 0 : duty;
    ioSetChannel(k, on);
  }
}

// ------------------------------------------------------------------ push-button start / stop
static void startStop() {
  static bool handled = false;
  static uint32_t crankStart = 0;
  startBtn.update(S.startBtn);
  if (startBtn.pressed) handled = false;

  bool crank = false;
  if (!S.ignLatched) {
    if (startBtn.pressed) { ioIgnitionSet(); handled = true; }       // first press: ignition on
  } else if (engineRunning() && !S.cranking) {
    if (startBtn.state && !handled && startBtn.held() > IGN_OFF_HOLD_MS) { ioIgnitionClear(); handled = true; }
  } else if (startBtn.state && !handled) {
    if (S.clutch && !S.crankLockout) {                                // hold with clutch in: crank
      if (!crankStart) crankStart = millis();
      crank = true;
      if (S.rpm >= CRANK_DONE_RPM || millis() - crankStart > MAX_CRANK_MS) {
        S.crankLockout = true;
        crank = false;
        handled = true;        // this press cranked: it must not also count as "hold to switch off"
      }
    } else if (!S.clutch && startBtn.held() > IGN_OFF_HOLD_MS) {      // hold without clutch: ignition off
      ioIgnitionClear();
      handled = true;
    }
  }
  if (!startBtn.state) { S.crankLockout = false; crankStart = 0; }
  S.cranking = crank && !S.kill;
  ioSetChannel(CH_START, S.cranking);
}

// ------------------------------------------------------------------ two-stage radiator fan
// Stage 1 = output 3 (FAN), stage 2 = the output set to "fan stage 2" (default HC1). Never both: switching up,
// stage 1 goes off and stage 2 comes on 200 ms later; switching down, stage 2 goes off and stage 1 may come back
// 200 ms later. A failed coolant sensor runs stage 1 (fail safe), never stage 2.

static int fan2Output() {
  for (int k = CH_LIGHTS; k < CH_COUNT; k++) if (CFG.out[k].source == SRC_FAN2) return k;
  return -1;
}

static void fanStages() {
  int k = fan2Output();
  uint32_t now = millis();
  bool want = false;
  if (k >= 0 && S.ignLatched && !isnan(S.coolantC)) {
    const OutputCfg &o = CFG.out[k];
    if (S.coolantC >= o.param) fan2Hot = true;
    else if (S.coolantC < o.param - o.hystC) fan2Hot = false;
    want = fan2Hot && !shed(k);
  } else {
    fan2Hot = false;
  }
  switch (fan2) {
    case F2_OFF: if (want) { fan2 = F2_STARTING; fan2Since = now; } break;
    case F2_STARTING:
      if (!want) fan2 = F2_OFF;
      else if (now - fan2Since >= 200) fan2 = F2_ON;
      break;
    case F2_ON: if (!want) { fan2 = F2_STOPPING; fan2Since = now; } break;
    case F2_STOPPING: if (now - fan2Since >= 200) fan2 = F2_OFF; break;
  }
}

// ------------------------------------------------------------------ fan
static void fan() {
  static bool hot = false;
  fanBtn.update(S.fanBtn);
  if (fanBtn.pressed) S.fanOverride = !S.fanOverride;
  if (isnan(S.coolantC)) hot = true;                 // sensor fault: fail safe
  else if (S.coolantC >= CFG.g.fanOnC) hot = true;
  else if (S.coolantC < CFG.g.fanOffC) hot = false;
  bool stage1 = S.ignLatched && (hot || S.fanOverride);
  if (fan2 != F2_OFF && !isnan(S.coolantC)) stage1 = false;   // stage 2 running or switching: stage 1 off
  ioSetChannel(CH_FAN, stage1);
}

// ------------------------------------------------------------------ launch control and flat shift
static void fuelCut() {
  static uint32_t cycleStart = 0, cutSince = 0;
  static int offset = 0, flatTarget = 0;
  static bool wasFlat = false;
  uint32_t now = millis();
  bool tachOk = micros() - tachLastEdgeUs() < 200000;

  S.launchArmCan = (canButtons & 1) && canButtonsMs && now - canButtonsMs < CAN_BUTTON_TIMEOUT_MS;
  bool launch = (S.launchArm || S.launchArmCan) && S.clutch && S.vehicleKmh < LAUNCH_MAX_KMH;   // switch OR CAN button
  bool flat = !launch && S.clutch && S.vehicleKmh > FLAT_SHIFT_MIN_KMH && S.tpsPct > FLAT_SHIFT_MIN_TPS;
  if (flat && !wasFlat) flatTarget = max(S.rpm, FLAT_SHIFT_MIN_RPM);   // hold the rpm at the moment of the shift
  wasFlat = flat;
  int target = launch ? S.launchRpm : flat ? flatTarget : 0;

  bool allowed = target && S.ignLatched && !S.kill && tachOk && S.rpm >= CUT_MIN_RPM;
  if (!allowed) cutSince = 0;
  else if (!cutSince) cutSince = now;
  if (allowed && now - cutSince > 15000) allowed = false;   // never hold a cut longer than 15 s

  S.launchActive = launch && allowed;
  S.flatShiftActive = flat && allowed;
  S.cutTarget = allowed ? target : 0;
  if (!allowed) {
    S.cutCount = 0;
    ioSetCutMask(0);
    return;
  }
  // one decision per engine cycle (two crank turns), rotating which cylinders are cut
  uint32_t cycleMs = 120000UL / (uint32_t)max(S.rpm, 1);
  if (now - cycleStart < cycleMs) return;
  cycleStart = now;
  // Centred on the target: add cylinders each cycle while above it (one, plus one per CUT_STEP_RPM over), drop them
  // the same way while more than CUT_HOLD_BAND below,
  // so the rpm settles on the target instead of above it (a straight "1 per 150 rpm over" sat 300-450 rpm high).
  // A big overshoot still cuts hard at once, and well under the target everything is released.
  int over = S.rpm - target;
  if (over > CUT_HARD_RPM) S.cutCount = max<int>(S.cutCount, min(6, 3 + (over - CUT_HARD_RPM) / CUT_STEP_RPM));
  else if (over > 0) S.cutCount = min(6, S.cutCount + 1 + over / CUT_STEP_RPM);
  else if (over < -200) S.cutCount = 0;
  else if (over < -CUT_HOLD_BAND) S.cutCount = max(0, S.cutCount - 1 - (-over) / CUT_STEP_RPM);
  uint8_t mask = 0;
  for (int i = 0; i < S.cutCount; i++) mask |= 1 << (FIRING_ORDER[(offset + i) % 6] - 1);
  offset = (offset + 1) % 6;
  ioSetCutMask(mask);
}

void controlUpdate() {
  thermal();
  hbProtect();
  sleepCheck();
  if (S.kill || S.sleeping) {                         // kill: hardware already forced IGN/INJ off
    for (int k = CH_FAN; k < CH_COUNT; k++) ioSetChannel(k, false);
    ioSetLowSide(0);
    ioHBridge(0, false, 0);
    ioHBridge(1, false, 0);
    ioSetCutMask(0);
    S.cranking = false;
    if (S.sleeping) startStop();                      // a start press wakes it
    return;
  }
  startStop();
  fanStages();
  fan();
  configuredOutputs();     // outputs 5-18 as set up in the configuration (defaults = the rev E behaviour)
  ioSetLowSide(S.thermalCut ? 0 : wantLs);
  for (int b = 0; b < 2; b++) ioHBridge(b, hbWantEn[b] && !S.thermalCut, hbWantSpeed[b]);
  fuelCut();
  bool shift = S.rpm >= CFG.g.shiftRpm;
  if (S.rpm >= CFG.g.shiftRpm + 300) shift = (millis() / 100) % 2;   // flash near the limiter
  ioSetShiftLight(S.ignLatched && shift);
  speedoOutput(S.vehicleKmh);
}
