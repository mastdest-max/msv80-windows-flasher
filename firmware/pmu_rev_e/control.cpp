#include "control.h"
#include "io.h"
#include "speed.h"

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

void controlRequest(int ch, bool on) {
  if (ch >= CH_LIGHTS && ch < CH_COUNT) want[ch] = on;
  controlActivity();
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

void controlSetPwm(int ch, uint8_t pct) {
  if (ch >= CH_LIGHTS && ch < CH_COUNT) S.pwmPct[ch] = min<uint8_t>(pct, 100);
}

// rev E: H-bridge over-current: off for 5 s, three tries, then off until the next power-up
static void hbProtect() {
  static uint32_t overSince[2], faultAt[2];
  static int tries[2];
  uint32_t now = millis();
  for (int b = 0; b < 2; b++) {
    if (S.hbAmps[b] > HB_LIMIT_A) {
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
  S.thermalWarn = t >= TEMP_WARN_C;
  if (t >= TEMP_CUT_C) S.thermalCut = true;
  else if (t < TEMP_CUT_C - 10.0f) S.thermalCut = false;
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
  bool sleep = now - S.lastActivityMs > SLEEP_AFTER_MS;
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

// ------------------------------------------------------------------ fan
static void fan() {
  static bool hot = false;
  fanBtn.update(S.fanBtn);
  if (fanBtn.pressed) S.fanOverride = !S.fanOverride;
  if (isnan(S.coolantC)) hot = true;                 // sensor fault: fail safe
  else if (S.coolantC >= FAN_ON_C) hot = true;
  else if (S.coolantC < FAN_OFF_C) hot = false;
  ioSetChannel(CH_FAN, S.ignLatched && (hot || S.fanOverride));
}

// ------------------------------------------------------------------ launch control and flat shift
static void fuelCut() {
  static uint32_t cycleStart = 0, cutSince = 0;
  static int offset = 0, flatTarget = 0;
  static bool wasFlat = false;
  uint32_t now = millis();
  bool tachOk = micros() - tachLastEdgeUs() < 200000;

  bool launch = S.launchArm && S.clutch && S.vehicleKmh < LAUNCH_MAX_KMH;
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
  int over = S.rpm - target;
  if (over > 0) S.cutCount = min(6, 1 + over / CUT_STEP_RPM);
  else if (over < -200) S.cutCount = 0;
  else S.cutCount = max(0, S.cutCount - 1);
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
  fan();
  ioSetChannel(CH_LIGHTS, want[CH_LIGHTS]);
  ioSetChannel(CH_AUX1, want[CH_AUX1] && !shed(CH_AUX1));
  ioSetChannel(CH_AUX2, want[CH_AUX2] && !shed(CH_AUX2));
  ioSetChannel(CH_DASH, S.ignLatched || want[CH_DASH]);   // dash follows ignition unless forced on
  // radio accessory feed follows ignition (or forced on); the amp turns on a second after the radio
  // and off together with it, so the speakers don't thump
  static uint32_t radioOnAt = 0;
  bool radio = S.ignLatched || want[CH_RADIO];
  if (radio && !radioOnAt) radioOnAt = millis();
  if (!radio) radioOnAt = 0;
  ioSetChannel(CH_RADIO, radio && !shed(CH_RADIO));
  ioSetChannel(CH_AMP_REM, radio && !shed(CH_AMP_REM) && millis() - radioOnAt > AMP_ON_DELAY_MS);
  for (int k = CH_AUX3; k < CH_COUNT; k++) ioSetChannel(k, want[k] && !shed(k));   // AUX3-8, HC1, HC2
  ioSetLowSide(S.thermalCut ? 0 : wantLs);
  for (int b = 0; b < 2; b++) ioHBridge(b, hbWantEn[b] && !S.thermalCut, hbWantSpeed[b]);
  fuelCut();
  bool shift = S.rpm >= SHIFT_LIGHT_RPM;
  if (S.rpm >= SHIFT_LIGHT_RPM + 300) shift = (millis() / 100) % 2;   // flash near the limiter
  ioSetShiftLight(S.ignLatched && shift);
  speedoOutput(S.vehicleKmh);
}
