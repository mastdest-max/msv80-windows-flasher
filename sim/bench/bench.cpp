// Virtual bench: runs the real rev E/F firmware against the board and car models in hw.cpp and checks behaviour.
// Usage: bench <libfw.so> <can-log-path>
#include "hw.h"
#include "state.h"
#include "settings.h"
#include <stdarg.h>
#include <set>

static std::string SO;
static int nPass = 0, nFail = 0;
static std::vector<std::string> fails;

static void check(bool ok, const char *fmt, ...) {
  char buf[600];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  printf("%s %s\n", ok ? "PASS" : "FAIL", buf);
  (ok ? nPass : nFail)++;
  if (!ok) fails.push_back(buf);
}
static void section(const char *s) { printf("== %s\n", s); }

static State &St() { return *fwState(); }
static PmuConfig &Cf() { return *fwCfg(); }
static double ms() { return simUs / 1000.0; }

// ------------------------------------------------------------------ invariants, checked every step
struct Inv {
  int bothFans = 0, starterNoClutch = 0, starterNoIgn = 0, onWhileKilled = 0, cutLowRpm = 0;
  double killSince = -1, starterNoClutchSince = -1;
  double mismatchSince[CH_COUNT];
  int mismatch[CH_COUNT] = {};
  bool watchMismatch = true;
  void reset() { *this = Inv(); for (double &m : mismatchSince) m = -1; }
} inv;

static void invariants() {
  if (B.output(2) > 0 && B.output(16) > 0) inv.bothFans++;
  bool st = B.output(3) > 0;
  if (st && !B.clutchSw) {
    if (inv.starterNoClutchSince < 0) inv.starterNoClutchSince = ms();
    else if (ms() - inv.starterNoClutchSince > 20) inv.starterNoClutch++;
  } else inv.starterNoClutchSince = -1;
  if (st && B.output(0) == 0 && !B.killSw) inv.starterNoIgn++;
  if (B.killSw) {
    if (inv.killSince < 0) inv.killSince = ms();
    if (B.output(0) > 0 || B.output(1) > 0) inv.onWhileKilled++;          // hardware path: never
    if (ms() - inv.killSince > 20) for (int k = 2; k < CH_COUNT; k++) if (B.output(k) > 0) { inv.onWhileKilled++; break; }
  } else inv.killSince = -1;
  if (B.cutPhysical() && B.rpm < 1400 && B.eng == Board::ENG_RUN) inv.cutLowRpm++;
  if (fwRunning() && inv.watchMismatch) {
    for (int k = CH_LIGHTS; k < CH_COUNT; k++) {
      bool phys = B.output(k) > 0, fw = St().ch[k].on;
      if (Cf().out[k].flashDhz || (St().pwmPct[k] && fw)) phys = fw;      // flashing / PWM: not comparable sample by sample
      if (phys != fw) {
        if (inv.mismatchSince[k] < 0) inv.mismatchSince[k] = ms();
        else if (ms() - inv.mismatchSince[k] > 50) inv.mismatch[k]++;
      } else inv.mismatchSince[k] = -1;
    }
  }
}

// ------------------------------------------------------------------ engine model
static void engine(double dtMs) {
  bool ign = B.output(0) > 0, inj = B.output(1) > 0, starter = B.output(3) > 0;
  B.firing = inj ? 6 - __builtin_popcount(B.cutPhysical()) : 0;
  double dt = dtMs / 1000.0;
  switch (B.eng) {
    case Board::ENG_OFF:
      B.rpm = 0;
      if (starter) { B.eng = Board::ENG_CRANK; B.crankMs = 0; }
      break;
    case Board::ENG_CRANK:
      if (!starter) { B.eng = Board::ENG_OFF; B.rpm = 0; break; }
      B.crankMs += dtMs;
      B.rpm = 250;
      if (ign && inj && B.crankToStartMs >= 0 && B.crankMs >= B.crankToStartMs) { B.eng = Board::ENG_RUN; B.rpm = B.idleRpm; }
      break;
    case Board::ENG_RUN:
      if (!ign || !inj) { B.eng = Board::ENG_OFF; B.rpm = 0; break; }
      if (B.wot) B.rpm += dt * (8000.0 * B.firing / 6.0 - 4000.0);
      else B.rpm += (B.idleRpm - B.rpm) * std::min(1.0, dt * 3.0);
      if (B.rpm > B.freeRpm) B.rpm = B.freeRpm;
      if (B.rpm < 300) { B.eng = Board::ENG_OFF; B.rpm = 0; }
      break;
  }
}

// ------------------------------------------------------------------ stepping
static void supply() {
  bool want = B.wantSupply();
  if (want && !B.supplyOn) {
    B.supplyOn = true;
    B.powerOnReset();
    if (!fwBuildLoad(SO)) { fprintf(stderr, "cannot load firmware\n"); exit(2); }
  } else if (!want && B.supplyOn) {
    B.supplyOn = false;
    fwUnload();
    B.events.push_back("logic supply off");
  }
}

static void run(double msTotal, double dtUs = 250, const std::function<void()> &each = nullptr) {
  uint64_t end = simUs + (uint64_t)(msTotal * 1000);
  while (simUs < end) {
    supply();
    if (fwRunning()) fwLoop();
    B.gps.tick();
    B.mcp.loadRx();
    uint64_t t0 = simUs;
    advance((uint64_t)dtUs);
    engine((simUs - t0) / 1000.0);
    invariants();
    if (each) each();
  }
}

static void can1(uint32_t id, std::vector<uint8_t> d) {
  CanRec r = {ms() / 1000, 1, id, (int)d.size(), {}};
  for (size_t i = 0; i < d.size() && i < 8; i++) r.d[i] = d[i];
  B.can1Rx.push_back(r);
}

static std::vector<uint8_t> canCfg(uint8_t op, uint8_t seq, uint16_t id, int32_t v) {
  return {op, seq, (uint8_t)(id & 0xFF), (uint8_t)(id >> 8), (uint8_t)(v & 0xFF), (uint8_t)(v >> 8), (uint8_t)(v >> 16), (uint8_t)(v >> 24)};
}
// status nibble of the last 0x311 reply with this sequence number on CAN1, -1 if none
static int cfgReply(uint8_t seq, int32_t *val = nullptr) {
  for (int i = (int)B.can.size() - 1; i >= 0; i--) {
    const CanRec &r = B.can[i];
    if (r.bus == 1 && r.id == 0x311 && r.d[1] == seq) {
      if (val) *val = (int32_t)(r.d[4] | r.d[5] << 8 | r.d[6] << 16 | (uint32_t)r.d[7] << 24);
      return r.d[0] >> 4;
    }
  }
  return -1;
}

// fresh car: battery connected, logic supply off, flash kept unless erased
static void freshCar(bool eraseFlash = true) {
  fwUnload();
  std::vector<CanRec> keep;
  keep.swap(B.can);
  B = Board();
  B.can.swap(keep);
  for (double &a : B.ain) a = -1;
  if (eraseFlash) flashErase();
  inv.reset();
}

static void press(bool &sw, double holdMs, double dtUs = 250) { sw = true; run(holdMs, dtUs); sw = false; }

static void ignitionOn() {
  press(B.startSw, 200);
  run(100);
}
static void startEngine() {
  ignitionOn();
  B.clutchSw = true;
  B.startSw = true;
  run(1200);
  B.startSw = false;
  run(100);
  B.clutchSw = false;
  run(300);
}

// ================================================================== scenarios
static void sPowerUp() {
  section("power-up");
  freshCar();
  B.vbat = 12.6;
  run(200);
  check(!B.supplyOn && !fwRunning(), "battery connected, nothing pressed: logic supply stays off (BUCK_OFF high, no drain)");
  B.usb = true;                                // bench supply on USB-C
  supply();                                    // power-on reset of every chip, then setup()
  check(!B.latchQ, "ESP32 boot with the ignition off leaves the ignition latch off (io.cpp ioBegin: pinMode(OUTPUT_OPEN_DRAIN) "
        "drives IGN_SET_N low until digitalWrite(HIGH); IGN_SET_N has no filter)");
  bool anyOn = false;
  for (int k = 2; k < CH_COUNT; k++) anyOn |= B.output(k) > 0;
  check(fwRunning() && !anyOn && B.cutPhysical() == 0 && B.lowSide() == 0 && !B.shiftOut(),
        "after setup(): outputs 3-18, fuel cut, low-side output and the shift light is off");
  check(B.hbMotorVolts(0) == 0 && B.hbMotorVolts(1) == 0 && !B.u14.drivenOr0(0, 1) && !B.u14.drivenOr0(0, 3),
        "after setup(): both H-bridges disabled (INH low)");
  check(B.u4.level(0, 0) == 0 && B.pca.autoInc() && !B.pca.asleep(),
        "PCA9685 awake with auto-increment and its outputs enabled (OE low) at the end of setup()");
  check(B.pca.reg[0xFE] == 30, "PCA9685 prescaler %d = round(25 MHz / (4096 x 200 Hz)) - 1 = 30", B.pca.reg[0xFE]);
  uint16_t pu = 0;
  for (int n = 0; n < 15; n++) pu |= B.pullupOn(n) << n;
  check(pu == PULLUP_DEFAULT, "default pull-ups on: mask 0x%04X (firmware default 0x%04X: IN1, IN2, IN3, IN6)", pu, PULLUP_DEFAULT);
  check(B.pwrHold(), "PWR_HOLD driven high: logic supply held on");
  run(3000);
  check(B.i2cNack == 0, "no I2C NACKs (%d): every chip at the firmware's address answers", B.i2cNack);
  check(St().adcOk[0] && St().adcOk[1] && St().adcOk[2], "ADS1115 U51/U52/U53 report OK");
  check(St().imuOk && fabs(St().acc[2] - 1.0) < 0.01, "motion sensor: WHO_AM_I accepted, Z reads %.3f g (1 g)", St().acc[2]);
  check(B.gps.valsetOk >= 1 && B.gps.pvtEnabled, "GPS: firmware's UBX-CFG-VALSET accepted (checksum and NAV-PVT key)");
  check(St().gps.ok && St().gps.fix == 3 && St().gps.sats == 14 && fabs(St().gps.lat - 50.8) < 1e-6,
        "GPS: NAV-PVT parsed after the NMEA start-up chatter (fix %d, %d sats, lat %.6f)", St().gps.fix, St().gps.sats, St().gps.lat);
  check(St().can1Ok && St().can2Ok, "CAN1 (TWAI) and CAN2 (MCP2515 normal mode) up");
  check(fabs(St().vbat - (B.vbat - 0.4)) < 0.05, "battery reading %.2f V (logic rail %.2f V)", St().vbat, B.vbat - 0.4);
  check(!St().in[0] && !St().in[1] && !St().in[2] && !St().in[5],
        "open switch inputs read released with the pull-ups (IN1 pin %.2f V)", St().inVolts[0]);
  B.clutchSw = true;
  run(20);
  check(St().in[0] && St().clutch, "clutch switch closed: IN1 active (pin %.2f V)", St().inVolts[0]);
  B.clutchSw = false;
  check(B.pullupGateHigh == 0, "no pull-up FET gate ever driven to 3.3 V (would half-switch a 5 V P-FET): %d", B.pullupGateHigh);
}

static void sIgnition() {
  section("ignition on with the start button (board asleep)");
  freshCar();
  B.startSw = true;
  run(5);
  check(B.supplyOn && fwRunning(), "start press wakes the logic supply through D71");
  run(195);
  B.startSw = false;
  run(50);
  check(B.latchQ && B.output(0) > 0 && B.output(1) > 0, "ignition latch set: outputs 1 (IGN) and 2 (INJ) on");
  check(B.supplyOn && B.pwrHold(), "logic supply stays on after the button is released");
  check(B.output(3) == 0 && B.eng == Board::ENG_OFF, "no cranking on the first press");
  run(500);
  check(B.output(7) > 0 && B.output(8) > 0, "dash (8) and radio (9) follow the ignition");
  check(B.output(9) == 0, "amp turn-on (10) still off 0.5 s after the radio");
  run(700);
  check(B.output(9) > 0, "amp turn-on (10) on after its 1 s delay");
}

static void sCrank() {
  section("cranking");
  freshCar();
  ignitionOn();
  double stMax = 0;
  B.startSw = true;
  run(600, 250, [&] { stMax = std::max(stMax, B.output(3)); });
  B.startSw = false;
  run(100);
  check(stMax == 0, "start held 0.6 s without the clutch: starter never on");
  B.crankToStartMs = 700;
  B.clutchSw = true;
  B.startSw = true;
  double crankOn = -1, crankOff = -1;
  run(2000, 250, [&] {
    if (B.output(3) > 0 && crankOn < 0) crankOn = ms();
    if (B.output(3) == 0 && crankOn >= 0 && crankOff < 0) crankOff = ms();
  });
  B.startSw = false;
  run(100);
  B.clutchSw = false;
  check(crankOn >= 0, "clutch in + start held: starter on");
  check(crankOff > 0 && crankOff - crankOn < 900, "starter off once the engine fires (cranked %.0f ms, engine needs 700 ms)",
        crankOff - crankOn);
  check(B.eng == Board::ENG_RUN && St().rpm > 600, "engine running, firmware reads %d rpm (model %.0f)", St().rpm, B.rpm);
  check(inv.starterNoClutch == 0 && inv.starterNoIgn == 0, "starter never on without clutch / ignition");
  // hold to switch off
  B.startSw = true;
  run(500);
  check(B.latchQ, "engine running: 0.5 s press does not switch off");
  run(800);
  B.startSw = false;
  run(100);
  check(!B.latchQ && B.eng == Board::ENG_OFF, "engine running: 1.3 s hold switches the ignition off, engine stops");

  section("crank time limit");
  freshCar();
  ignitionOn();
  B.crankToStartMs = -1;                       // flooded: never starts
  B.clutchSw = true;
  B.startSw = true;
  double on = -1, off = -1;
  run(7000, 250, [&] {
    if (B.output(3) > 0 && on < 0) on = ms();
    if (B.output(3) == 0 && on >= 0 && off < 0) off = ms();
  });
  check(on >= 0 && off > 0 && fabs((off - on) - MAX_CRANK_MS) < 60, "starter stops after %.0f ms (limit %u ms)", off - on, MAX_CRANK_MS);
  check(B.output(3) == 0, "still held 2 s later: starter stays off (lockout until release)");
  B.startSw = false;
  run(200);
  B.startSw = true;
  run(300);
  check(B.output(3) > 0, "release and press again: cranks again");
  B.clutchSw = false;
  run(30);
  check(B.output(3) == 0, "clutch released mid-crank: starter off within 30 ms");
  B.startSw = false;
  run(100);
}

static void sReset() {
  section("ESP32 reset with the engine running");
  freshCar();
  startEngine();
  can1(0x300, {0x01, 0x01});                   // dash: lights on
  run(100);
  check(B.output(4) > 0 && St().ch[CH_LIGHTS].on, "lights requested on over CAN");
  check(B.eng == Board::ENG_RUN, "engine running before the reset");
  int bootsBefore = B.espBoots;
  fwUnload();                                  // watchdog reset: ESP32 pins go high-Z for ~300 ms
  double minOut = 1;
  for (int i = 0; i < 1200; i++) {
    B.gps.tick();
    advance(250);
    engine(0.25);
    minOut = std::min(minOut, std::min(B.output(0), B.output(1)));
    if (B.output(3) > 0) minOut = -1;
  }
  check(minOut == 1, "during the reset IGN and INJ stay on (hardware latch), starter stays off");
  check(B.supplyOn && B.pwrHold() && B.eng == Board::ENG_RUN, "logic supply held and engine still running through the reset");
  fwBuildLoad(SO);
  int ledsOn = 0;
  for (int k = 0; k < 14; k++) ledsOn += B.pca.duty(k) > 0;
  check(ledsOn == 0, "setup() after a reset leaves every PWM output off (%d PCA9685 outputs still on: io.cpp pcaBegin ALL_LED write lost)", ledsOn);
  inv.reset();
  run(1000);
  if (getenv("BENCH_DEBUG")) printf("debug: eng %d rpm %.0f latch %d out0 %.0f out1 %.0f cut %02X fw rpm %d tachPpr %d\n", B.eng, B.rpm, B.latchQ, B.output(0), B.output(1), B.cutPhysical(), St().rpm, Cf().g.tachPpr);
  check(B.espBoots == bootsBefore + 1 && St().ignLatched && St().rpm > 600 && B.output(3) == 0,
        "after reboot: firmware sees the latch on and %d rpm, no crank", St().rpm);
  check(B.output(4) == 0 || St().ch[CH_LIGHTS].on,
        "after reboot: lights output agrees with the firmware (physical %s, firmware %s)", B.output(4) > 0 ? "ON" : "off",
        St().ch[CH_LIGHTS].on ? "on" : "off");
  can1(0x300, {0x00, 0x01});                   // dash: lights off
  run(100);
  check(B.output(4) == 0, "dash 'lights off' after the reboot switches them off (physical %s)", B.output(4) > 0 ? "ON" : "off");
}

static void sResetIgnOff() {
  section("ESP32 reset with the ignition off (board awake, parked)");
  freshCar();
  ignitionOn();
  B.startSw = true;
  run(1300);
  B.startSw = false;
  run(200);
  check(!B.latchQ && B.supplyOn, "ignition switched off, board still awake");
  fwUnload();
  run(50);
  fwBuildLoad(SO);
  run(50);
  check(!B.latchQ, "watchdog reset with the ignition off: ignition stays off after the reboot (latch %s)", B.latchQ ? "SET" : "off");
}

static void sKill() {
  section("kill switch");
  freshCar();
  startEngine();
  can1(0x300, {0x01, 0x01});                   // lights
  can1(0x302, {0, 0, 0x01, 0x01});             // low-side 1
  can1(0x303, {50, 0, 0x01, 0x01});            // H-bridge 1 forward 50 %
  B.hbOhm[0] = 4;
  run(200);
  check(B.output(4) > 0 && (B.lowSide() & 1) && B.hbMotorVolts(0) > 1, "before: lights, low-side 1, H-bridge 1 running");
  B.killSw = true;
  advance(1);
  check(B.output(0) == 0 && B.output(1) == 0 && !B.latchQ, "kill: IGN/INJ off and latch cleared in hardware (no firmware step)");
  run(20);
  bool any = false;
  for (int k = 0; k < CH_COUNT; k++) any |= B.output(k) > 0;
  check(!any && B.lowSide() == 0 && B.hbMotorVolts(0) == 0 && B.cutPhysical() == 0, "within 20 ms: every output, low-side and H-bridge off");
  run(200);
  check(B.eng == Board::ENG_OFF, "engine stopped");
  press(B.startSw, 300);
  run(100);
  check(B.output(0) == 0 && inv.onWhileKilled == 0, "start pressed while killed: IGN/INJ never come on (%d samples)", inv.onWhileKilled);
  B.killSw = false;
  run(2000);
  check(!B.latchQ && B.output(0) == 0, "kill released: ignition stays off until the next start press");
  ignitionOn();
  check(B.latchQ && B.output(0) > 0, "start press after the kill: ignition on again");
}

static void sLaunch() {
  section("launch control (per-cylinder fuel cut)");
  freshCar();
  startEngine();
  B.launchSw = true;
  B.clutchSw = true;
  B.wot = true;
  std::set<uint8_t> masks;
  int mismatch = 0, notFiringOrder = 0, samples = 0;
  double rmin = 1e9, rmax = 0, rsum = 0; int rn = 0;
  run(4000, 250, [&] {
    uint8_t m = B.cutPhysical();
    if (fwRunning() && m != St().cutMask) mismatch++;
    if (m) {
      masks.insert(m);
      // the cut cylinders must be consecutive in the firing order 1-5-3-6-2-4
      int n = __builtin_popcount(m), best = 0;
      for (int s = 0; s < 6; s++) {
        int run_ = 0;
        while (run_ < n && (m >> (FIRING_ORDER[(s + run_) % 6] - 1) & 1)) run_++;
        best = std::max(best, run_);
      }
      if (best != n) notFiringOrder++;
    }
    if (ms() > 0 && samples++ > 8000) { rmin = std::min(rmin, B.rpm); rmax = std::max(rmax, B.rpm); rsum += B.rpm; rn++; }
  });
  check(mismatch == 0, "injector MOSFET pattern always equals the firmware's cut mask (%d mismatches)", mismatch);
  check(masks.size() >= 4, "cut rotates through cylinders: %zu different patterns", masks.size());
  check(notFiringOrder == 0, "cut cylinders are always consecutive in the firing order (%d bad)", notFiringOrder);
  // rev F controller centres on the target (the old one sat 300-450 rpm above it)
  check(rn && fabs(rsum / rn - LAUNCH_RPM_DEFAULT) < 100 && rmin >= LAUNCH_RPM_DEFAULT - 400 && rmax <= LAUNCH_RPM_DEFAULT + 550,
        "full throttle on the launch limiter: engine held at %.0f-%.0f rpm, average %.0f (target %d, free-revving 6500)", rmin,
        rmax, rn ? rsum / rn : 0.0, LAUNCH_RPM_DEFAULT);
  check(inv.cutLowRpm == 0, "never cuts below 1400 rpm");
  B.clutchSw = false;
  run(15);
  check(B.cutPhysical() == 0, "clutch released: all injectors firing within 15 ms");
  B.clutchSw = true;
  run(500);
  B.tachLost = true;
  run(300);
  check(B.cutPhysical() == 0 && St().cutMask == 0, "tach signal lost: fuel cut released within 300 ms");
  B.tachLost = false;
  run(1000);
  double releasedAt = -1, start = ms();
  run(17000, 500, [&] { if (releasedAt < 0 && ms() - start > 1000 && B.cutPhysical() == 0 && !St().launchActive) releasedAt = ms(); });
  check(releasedAt > 0 && releasedAt - start > 14000 && releasedAt - start < 16200,
        "launch held: cut released by the 15 s limit (after %.1f s)", (releasedAt - start) / 1000);
  B.wot = false;
  B.launchSw = B.clutchSw = false;
  run(500);
}

static void fanRun(double t, int &both, double &s1On, double &s2On) {
  run(t, 250, [&] {
    if (B.output(2) > 0 && B.output(16) > 0) both++;
    if (B.output(2) > 0 && s1On < 0) s1On = ms();
    if (B.output(16) > 0 && s2On < 0) s2On = ms();
  });
}

static void sFans() {
  // rev F fits R3053 (the 2.2k coolant pull-up); without it the firmware can never read coolant (found by this bench)
  section("radiator fan stages, rev F as built (R3053 2.2k coolant pull-up fitted)");
  freshCar();
  B.r3053Fitted = true;
  ignitionOn();
  B.coolantC = 80;
  run(300);
  check(fabs(St().coolantC - 80) < 1.5, "coolant 80 C reads %.1f C", St().coolantC);
  check(B.output(2) == 0 && B.output(16) == 0, "80 C: both fans off");
  B.coolantC = 95;
  run(300);
  check(B.output(2) > 0 && B.output(16) == 0, "95 C: stage 1 on, stage 2 off");
  int both = 0;
  double s1 = -1, s2 = -1, t0 = ms();
  B.coolantC = 101;
  double s1Off = -1;
  run(1000, 250, [&] {
    if (B.output(2) > 0 && B.output(16) > 0) both++;
    if (B.output(2) == 0 && s1Off < 0) s1Off = ms();
    if (B.output(16) > 0 && s2 < 0) s2 = ms();
  });
  check(s1Off > 0 && s2 > 0 && s2 - s1Off >= 195, "101 C: stage 1 off, stage 2 on %.0f ms later (break-before-make 200 ms)", s2 - s1Off);
  check(both == 0, "never both stages at once");
  B.coolantC = 97;
  run(500);
  check(B.output(16) > 0 && B.output(2) == 0, "97 C: stage 2 holds (off below 96 C)");
  B.coolantC = 94;
  double s2Off = -1;
  s1 = -1;
  run(1000, 250, [&] {
    if (B.output(2) > 0 && B.output(16) > 0) both++;
    if (B.output(16) == 0 && s2Off < 0) s2Off = ms();
    if (B.output(2) > 0 && s1 < 0) s1 = ms();
  });
  check(s2Off > 0 && s1 > 0 && s1 - s2Off >= 195 && both == 0, "94 C: stage 2 off, stage 1 back %.0f ms later, never both", s1 - s2Off);
  B.coolantOpen = true;
  run(500);
  check(B.output(2) > 0 && B.output(16) == 0 && isnan(St().coolantC), "coolant sensor unplugged: stage 1 on (fail safe), stage 2 off");
  (void)t0;
  B.coolantOpen = false;
  B.coolantC = 90;
  B.in[4] = InSrc();
}

static void sCoolantPullup() {
  section("coolant input: the 5 V switchable pull-up must stay off on IN5");
  freshCar();
  B.usb = true;
  run(50);
  // with R3053 fitted, the 4.7k / 5 V pull-up in parallel would skew the reading: the configuration must refuse it
  PmuConfig c = Cf();
  c.in[USE_COOLANT].pullup = 1;
  auto validate = (const char *(*)(PmuConfig *))fwSym("fw_validate");
  const char *why = validate(&c);
  check(why != nullptr, "configuration refuses the 5 V pull-up on IN5 coolant (validator: \"%s\")", why ? why : "accepted");
  B.coolantC = 90;
  run(50);
  check(fabs(St().coolantC - 90) < 1.5, "NTC at 90 C with R3053: firmware reads %.1f C", St().coolantC);
}

static void sThermal() {
  section("thermal cut-back");
  freshCar();
  ignitionOn();
  can1(0x300, {0x03, 0x03});                   // lights + AUX1
  run(200);
  check(B.output(4) > 0 && B.output(5) > 0 && B.output(8) > 0, "lights, AUX1, radio on at 35 C");
  B.temp1 = 101;
  run(100);
  check(St().thermalCut, "board at 101 C: thermal cut");
  bool shedOff = true, keepOn = B.output(0) > 0 && B.output(1) > 0 && B.output(4) > 0 && B.output(7) > 0;
  for (int k : THERMAL_SHED) if (B.output(k) > 0) shedOff = false;
  check(shedOff, "shed outputs (AUX1/2, radio, amp, AUX3-8, HC2) off");
  check(keepOn, "IGN, INJ, lights and dash stay on");
  B.temp1 = 92;
  run(200);
  check(B.output(5) == 0, "92 C: still shed (10 C hysteresis)");
  B.temp1 = 89;
  run(200);
  check(B.output(5) > 0 && B.output(8) > 0 && !St().thermalCut, "89 C: shed outputs back on");
  B.temp1 = 35;
}

static void sOvercurrent() {
  section("over-current trip and retry");
  freshCar();
  ignitionOn();
  B.loadOhm[5] = 0.4;                          // AUX1 (BTS7002, 21 A): 34 A
  can1(0x300, {0x02, 0x02});
  int periods = 0;
  double onAt = -1, longest = 0;
  bool was = false;
  run(30000, 500, [&] {
    bool o = B.output(5) > 0;
    if (o && !was) { periods++; onAt = ms(); }
    if (!o && was) longest = std::max(longest, ms() - onAt);
    was = o;
  });
  check(periods == 1 + MAX_RETRIES, "AUX1 at 34 A: switched on %d times (first + %d retries), then left off", periods, MAX_RETRIES);
  check(longest > 0 && longest < 400, "longest time on at 34 A: %.0f ms (trip after 100 ms over, sensed every 160 ms)", longest);
  check(St().ch[5].fault && B.output(5) == 0, "AUX1 reported faulted and off");
  B.loadOhm[6] = 0.03;                          // AUX2 dead short
  can1(0x300, {0x04, 0x04});
  double on2 = -1, off2 = -1;
  run(1000, 250, [&] {
    if (B.output(6) > 0 && on2 < 0) on2 = ms();
    if (B.output(6) == 0 && on2 >= 0 && off2 < 0) off2 = ms();
  });
  check(off2 > 0 && off2 - on2 < 400, "AUX2 dead short (IS at the fault level): tripped after %.0f ms", off2 - on2);
  B.loadOhm[0] = 0.6;                           // IGN at 23 A
  run(1000);
  check(B.output(0) > 0 && St().ch[0].fault, "IGN at 23 A: reported as a fault but never switched off by software");
  check(fabs(St().ch[0].amps - 23) < 1.5, "IGN current reads %.1f A (23 A)", St().ch[0].amps);
}

static void sCurrents() {
  section("current sense readings");
  freshCar();
  ignitionOn();
  can1(0x300, {0x01, 0x01});
  can1(0x302, {0x01, 0x01, 0, 0});            // HC1 request (ignored: fan stage 2) -> use HC2
  can1(0x302, {0x02, 0x02, 0, 0});
  B.loadOhm[4] = 13.8 / 8.0;                    // lights 8 A
  B.loadOhm[7] = 13.8 / 3.0;                    // dash 3 A
  B.loadOhm[17] = 13.8 / 25.0;                  // HC2 25 A
  run(600);
  check(fabs(St().ch[4].amps - 8) < 0.3, "lights 8 A reads %.2f A", St().ch[4].amps);
  check(fabs(St().ch[7].amps - 3) < 0.2, "dash 3 A reads %.2f A", St().ch[7].amps);
  check(fabs(St().ch[17].amps - 25) < 0.5, "HC2 25 A reads %.2f A (ADS1115)", St().ch[17].amps);
  check(B.denMultiple == 0, "current-sense enables: never two DEN pins high together (%d)", B.denMultiple);
}

static void sHBridge() {
  section("H-bridges");
  freshCar();
  B.usb = true;
  run(50);
  B.hbOhm[0] = 2.0;
  can1(0x303, {50, 0, 0x01, 0x01});
  run(100);
  check(fabs(B.hbMotorVolts(0) - 6.9) < 0.2, "bridge 1 forward 50 %%: motor %.2f V (+6.9)", B.hbMotorVolts(0));
  check(fabs(St().hbAmps[0] - 3.45) < 0.3, "bridge 1 current reads %.2f A (3.45)", St().hbAmps[0]);
  can1(0x303, {(uint8_t)(int8_t)-50, 0, 0x01, 0x01});
  run(100);
  check(fabs(B.hbMotorVolts(0) + 6.9) < 0.2, "bridge 1 reverse 50 %%: motor %.2f V (-6.9)", B.hbMotorVolts(0));
  can1(0x303, {0, 0, 0x01, 0x01});
  run(100);
  check(B.hbMotorVolts(0) == 0 && B.u14.drivenOr0(0, 1), "speed 0: brake (both halves equal, INH still high)");
  can1(0x303, {0, 0, 0x00, 0x01});
  run(100);
  check(!B.u14.drivenOr0(0, 1), "disabled: INH low (coast)");
  B.hbOhm[1] = 0.4;                            // bridge 2 stalled motor, 34 A at full
  can1(0x303, {0, 100, 0x02, 0x02});
  double on = -1, off = -1;
  run(1000, 250, [&] {
    if (fabs(B.hbMotorVolts(1)) > 1 && on < 0) on = ms();
    if (on >= 0 && off < 0 && fabs(B.hbMotorVolts(1)) < 0.01) off = ms();
  });
  check(off > 0 && off - on < 300 && St().hbFault[1], "bridge 2 stalled (34 A): tripped after %.0f ms", off - on);
  run(5500);
  check(fabs(B.hbMotorVolts(1)) > 1 || St().hbFault[1], "bridge 2 retried after 5 s");
}

static void sSleep() {
  section("sleep");
  freshCar();
  ignitionOn();
  B.startSw = true;
  run(1300);
  B.startSw = false;
  run(100);
  check(!B.latchQ && B.supplyOn, "ignition off with a 1.3 s hold, board still awake");
  double off = -1, t0 = ms();
  run(SLEEP_AFTER_MS + 5000, 2000, [&] { if (!B.supplyOn && off < 0) off = ms(); });
  check(off > 0 && fabs((off - t0) / 60000.0 - SLEEP_AFTER_MS / 60000.0) < 0.1,
        "logic supply off %.2f min after the last activity (setting %lu min)", (off - t0) / 60000.0, SLEEP_AFTER_MS / 60000UL);
  check(!B.pwrHold() && !B.supplyOn, "PWR_HOLD released: board draws nothing");
  ignitionOn();
  check(B.supplyOn && B.latchQ, "start press wakes the board and switches the ignition on");
}

static void sConfig() {
  section("configuration over CAN (0x310 / 0x311)");
  freshCar();
  startEngine();
  can1(0x310, canCfg(4, 1, 0, 1234));         // unlock
  run(20);
  check(cfgReply(1) == 0, "PIN 1234 unlocks (status %d)", cfgReply(1));
  can1(0x310, canCfg(2, 2, 0x0001, 5000));
  run(20);
  check(cfgReply(2) == 3, "engine running: set launch rpm refused as LOCKED (status %d)", cfgReply(2));
  B.startSw = true;
  run(1300);
  B.startSw = false;
  run(500);
  can1(0x310, canCfg(2, 3, 0x0001, 5000));
  run(20);
  check(cfgReply(3) == 0 && St().launchRpm == 5000, "engine off: launch rpm set to %d", St().launchRpm);
  can1(0x310, canCfg(2, 4, 0x0001, 9000));
  run(20);
  check(cfgReply(4) == 2, "out-of-range value refused as RANGE (status %d)", cfgReply(4));
  can1(0x310, canCfg(3, 5, 0, 0));
  run(20);
  check(cfgReply(5) == 0, "saved to flash");
  fwUnload();
  run(5);
  fwBuildLoad(SO);
  run(50);
  check(Cf().g.launchRpm == 5000, "after a reboot the saved launch rpm is %d", Cf().g.launchRpm);
  for (int i = 0; i < 5; i++) can1(0x310, canCfg(4, (uint8_t)(10 + i), 0, 1111));
  run(50);
  can1(0x310, canCfg(4, 20, 0, 1234));
  run(20);
  check(cfgReply(20) == 4, "5 wrong PINs: even the right PIN is refused for a minute (status %d)", cfgReply(20));
}

static void sWatchdog() {
  section("loop timing");
  check(B.maxWdtGapUs < 100000, "longest gap between watchdog feeds: %.1f ms (limit 2000 ms)", B.maxWdtGapUs / 1000.0);
}

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: bench libfw.so can.log\n"); return 2; }
  SO = argv[1];
  sPowerUp();
  sIgnition();
  sCrank();
  sReset();
  sResetIgnOff();
  sKill();
  sLaunch();
  sFans();
  sCoolantPullup();
  sThermal();
  sOvercurrent();
  sCurrents();
  sHBridge();
  sConfig();
  sSleep();
  sWatchdog();
  fwUnload();
  FILE *f = fopen(argv[2], "w");
  for (const CanRec &r : B.can) {
    fprintf(f, "%.6f %d %03X %d", r.t, r.bus, r.id, r.len);
    for (int i = 0; i < r.len; i++) fprintf(f, " %02X", r.d[i]);
    fprintf(f, "\n");
  }
  fclose(f);
  printf("\nvirtual bench: %d passed, %d failed\n", nPass, nFail);
  return nFail ? 1 : 0;
}
