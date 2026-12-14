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
}

void controlRequestLowSide(int i, bool on) {
  if (i < 0 || i >= LS_COUNT) return;
  wantLs = on ? (wantLs | (1 << i)) : (wantLs & ~(1 << i));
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
  if (S.kill) {                                       // hardware already forced IGN/INJ off
    for (int k = CH_FAN; k < CH_COUNT; k++) ioSetChannel(k, false);
    ioSetCutMask(0);
    S.cranking = false;
    return;
  }
  startStop();
  fan();
  ioSetChannel(CH_LIGHTS, want[CH_LIGHTS]);
  ioSetChannel(CH_AUX1, want[CH_AUX1]);
  ioSetChannel(CH_AUX2, want[CH_AUX2]);
  ioSetChannel(CH_DASH, S.ignLatched || want[CH_DASH]);   // dash follows ignition unless forced on
  // radio accessory feed follows ignition (or forced on); the amp turns on a second after the radio
  // and off together with it, so the speakers don't thump
  static uint32_t radioOnAt = 0;
  bool radio = S.ignLatched || want[CH_RADIO];
  if (radio && !radioOnAt) radioOnAt = millis();
  if (!radio) radioOnAt = 0;
  ioSetChannel(CH_RADIO, radio);
  ioSetChannel(CH_AMP_REM, radio && millis() - radioOnAt > AMP_ON_DELAY_MS);
  for (int k = CH_AUX3; k < CH_COUNT; k++) ioSetChannel(k, want[k]);   // AUX3-8, HC1, HC2
  ioSetLowSide(wantLs);
  fuelCut();
  bool shift = S.rpm >= SHIFT_LIGHT_RPM;
  if (S.rpm >= SHIFT_LIGHT_RPM + 300) shift = (millis() / 100) % 2;   // flash near the limiter
  ioSetShiftLight(S.ignLatched && shift);
  speedoOutput(S.vehicleKmh);
}
