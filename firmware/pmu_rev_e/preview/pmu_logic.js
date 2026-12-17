// The PMU's output logic and settings checks, ported line for line from the firmware so the preview behaves like the
// board:  control.cpp (thermal, fanStages, fan, configuredOutputs), settings_core.cpp (configSet, configValidate)
// and webconfig.inc (cfgPostHandler). test/parity/run.sh runs the same scripted cases through the real C++ and
// through this file and fails if a single output state or settings answer differs. Change both together.
(function (root) {
const CH_COUNT = 18, CH_LIGHTS = 4, CFG_INPUTS = 46, CH_FAN = 2;
const IN_X_FIRST = 15, IN_M_FIRST = 30, HAS_INPUT_MUX = false;   // settings.h / config.h (the preview is a rev F board)
const CH_LIMIT_A = [15, 12, 21, 5, 21, 21, 21, 10, 10, 2, 21, 21, 15, 15, 15, 15, 40, 40];
const THERMAL_SHED = [5, 6, 9, 10, 11, 12, 13, 14, 15, 17];
const SRC = {OFF: 0, ON: 1, IGN: 2, INPUT: 3, REQUEST: 4, TEMP: 5, RUNNING: 6, FOLLOW: 7, FAN2: 8, COUNT: 9};
const USE_START_BTN = 2, USE_TPS = 3, USE_COOLANT = 4;
// config.h
const MAX_CRANK_MS = 5000, CRANK_DONE_RPM = 500, IGN_OFF_HOLD_MS = 1000, CH_START = 3;
const LAUNCH_MAX_KMH = 5, FLAT_SHIFT_MIN_RPM = 4000, FLAT_SHIFT_MIN_KMH = 15, FLAT_SHIFT_MIN_TPS = 80;
const CUT_STEP_RPM = 150, CUT_HOLD_BAND = 30, CUT_HARD_RPM = 600, CUT_MIN_RPM = 1500, FIRING_ORDER = [1, 5, 3, 6, 2, 4], CAN_BUTTON_TIMEOUT_MS = 300;
const INT_SW_GND = 0, INT_ANALOG = 2, INT_COUNT = 3;

// ---------------------------------------------------------------- parameter table (settings_core.cpp field())
// type: i8 u8 i16 u16 i32
function fieldType(id) {
  const g = {1: 'i16', 2: 'i16', 3: 'i8', 4: 'i8', 5: 'u16', 6: 'i8', 7: 'i8', 8: 'i8', 9: 'i8', 10: 'i8', 11: 'u16', 12: 'u8', 13: 'u16'};
  if (g[id]) return g[id];
  if (id >= 0x0100 && id < 0x0100 + CH_COUNT * 16) return ['u8', 'i16', 'u8', 'u8', 'u16', 'u8', 'u16', 'u8', 'u16', 'u8'][id & 15] || null;
  if (id >= 0x0400 && id < 0x0400 + CFG_INPUTS * 16) return ['u8', 'u8', 'i16', 'i16', 'i32', 'i16', 'i32'][id & 15] || null;
  return null;
}
const RANGE = {i8: [-128, 127], u8: [0, 255], i16: [-32768, 32767], u16: [0, 65535], i32: [-2147483648, 2147483647]};
const out = (c, k, f) => c.p[0x0100 + k * 16 + f];
const inp = (c, i, f) => c.p[0x0400 + i * 16 + f];

function configValidate(c) {
  for (let k = 0; k < CH_COUNT; k++) {
    const id = f => 0x0100 + k * 16 + f;
    if (c.p[id(4)] > CH_LIMIT_A[k] * 10) c.p[id(4)] = CH_LIMIT_A[k] * 10;   // hardware rating wins
    if (c.p[id(4)] < 5) return 'output limit under 0.5 A';
    if (k < CH_LIGHTS) continue;
    const src = c.p[id(0)], param = c.p[id(1)];
    if (src >= SRC.COUNT) return 'output source';
    if (src === SRC.INPUT && (param < 1 || param > CFG_INPUTS)) return 'output input number';
    if (src === SRC.TEMP && (param < 20 || param > 130)) return 'output temperature';
    if (src === SRC.FAN2) {
      if (param < 60 || param > 130) return 'fan stage 2 temperature';
      if (CH_LIMIT_A[k] < 30) return 'fan stage 2 needs a 40 A output (17 or 18)';
      c.p[id(2)] = 0;
      for (let j = CH_LIGHTS; j < k; j++) if (out(c, j, 0) === SRC.FAN2) return 'only one fan stage 2 output';
    }
    if ((src === SRC.TEMP || src === SRC.FAN2) && (c.p[id(9)] < 1 || c.p[id(9)] > 20)) return 'temperature hysteresis';
    if (src === SRC.FOLLOW && (param < 1 || param > CH_COUNT || param === k + 1)) return 'output to follow';
    if (c.p[id(5)] > 100) return 'PWM duty';
    if (c.p[id(6)] > 5000) return 'soft start';
    if (c.p[id(7)] > 100) return 'flash rate';
    if (c.p[id(8)] > 30000) return 'delay';
    if (c.p[id(2)] > 1 || c.p[id(3)] > 1) return 'flag';
  }
  for (let i = 0; i < CFG_INPUTS; i++) {
    const type = inp(c, i, 0), pullup = inp(c, i, 1), th = inp(c, i, 2), v1 = inp(c, i, 3), v2 = inp(c, i, 5);
    if (type >= INT_COUNT) return 'input type';
    if (i === USE_START_BTN && type !== INT_SW_GND) return 'IN3 is the start button: switch to ground only';
    if ((i === USE_TPS || i === USE_COOLANT) && type !== INT_ANALOG) return 'IN4/IN5 are TPS/coolant: analog only';
    if (i === USE_COOLANT && pullup) return 'IN5 coolant uses its own 2.2k pull-up';
    if (pullup > 1) return 'pull-up flag';
    if (th < 100 || th > 14000) return 'threshold';
    if (v1 < 0 || v2 > 15000 || v2 - v1 < 100) return 'calibration volts';
  }
  const g = id => c.p[id];
  if (g(1) < 2000 || g(1) > 7000) return 'launch rpm';
  if (g(2) < 3000 || g(2) > 7500) return 'shift rpm';
  if (g(3) < 60 || g(3) > 110 || g(4) >= g(3) || g(4) < 50) return 'fan temperatures';
  if (g(5) < 1 || g(5) > 240) return 'sleep time';
  if (g(6) < 50 || g(6) > 100 || g(7) < g(6) + 5 || g(7) > 110) return 'board temperatures';
  let seen = 0;
  for (let i = 0; i < 3; i++) {
    const a = Math.abs(g(8 + i));
    if (a < 1 || a > 3) return 'IMU axis';
    seen |= 1 << a;
  }
  if (seen !== 0x0E) return 'IMU axes must use X, Y and Z once each';
  if (g(11) < 1500 || g(11) > 2500) return 'tyre circumference';
  if (g(12) < 1 || g(12) > 6) return 'tach pulses';
  if ((c.pin || 0) > 9999) return 'PIN';
  return null;
}

const cloneCfg = c => ({p: Object.assign({}, c.p), on: c.on.slice(), in: c.in.slice(), iu: c.iu.slice(), pin: c.pin});

// returns true (CS_OK) or false (CS_UNKNOWN / CS_RANGE), like configSet()
function configSet(c, id, v) {
  const t = fieldType(id);
  if (!t) return false;
  if (id >= 0x0100 && id < 0x0100 + CH_LIGHTS * 16 && (id & 15) !== 4) return false;
  if (t !== 'i32' && (v < RANGE[t][0] || v > RANGE[t][1])) return false;
  if (t === 'i32') v = v | 0;
  const n = cloneCfg(c);
  if (id === 13) n.pin = v; else n.p[id] = v;
  if (configValidate(n)) return false;
  Object.assign(c.p, n.p); c.pin = n.pin;
  return true;
}

// the board's POST /cfg (webconfig.inc cfgPostHandler), after the PIN check. args: [[name, value], ...]
// allowed = configChangeAllowed(): engine stopped (rpm 0), car still, not cranking
function configPost(cfg, args, allowed) {
  if (!allowed) return {error: 'engine running or car moving'};
  const c = cloneCfg(cfg);
  for (let pass = 0; pass < 2; pass++) {
    for (const [n, val] of args) {
      if (n.length < 2 || n[0] !== 'p' || n === 'pin') continue;
      const id = parseInt(n.slice(1), 10) & 0xFFFF;
      const isSource = id >= 0x0100 && id < 0x0400 && (id & 15) === 0;
      if ((pass === 0) === isSource) continue;
      if (id === 13 && val.length === 0) continue;
      if (id >= 0x0100 && id < 0x0100 + CH_LIGHTS * 16 && (id & 15) !== 4) continue;
      const v = parseInt(val, 10) || 0;                     // Arduino String::toInt()
      if (!configSet(c, id, v)) return {error: 'value ' + id + ' out of range'};
    }
  }
  const has = n => args.find(a => a[0] === n);
  for (let k = 0; k < CH_COUNT; k++) { const a = has('no' + k); if (a) c.on[k] = a[1].slice(0, 11); }
  for (let i = 0; i < CFG_INPUTS; i++) {
    let a = has('ni' + i); if (a) c.in[i] = a[1].slice(0, 11);
    a = has('iu' + i); if (a) c.iu[i] = a[1].slice(0, 5);
  }
  const why = configValidate(c);
  if (why) return {error: why};
  Object.assign(cfg, c);
  return {ok: true};
}

// ---------------------------------------------------------------- control.cpp (the parts that drive outputs 3-18)
function makeControl(cfg) {
  const S = {ignLatched: false, kill: false, rpm: 0, coolantC: 25, in: [0, 0, 0, 0, 0, 0, 0], ain: [0, 0, 0, 0, 0, 0, 0, 0],
    inX: new Array(15).fill(false), mod: new Array(16).fill(false), modOnline: false,
    tempC: [25, 25], thermalWarn: false, thermalCut: false, fanOverride: false, chOn: new Array(CH_COUNT).fill(false),
    pwmPct: new Array(CH_COUNT).fill(0), lsMask: 0,
    clutch: false, launchArm: false, startBtn: false, fanBtn: false, launchArmCan: false, vehicleKmh: 0, tpsPct: 0,
    cranking: false, crankLockout: false, launchRpm: cfg.p[1], launchActive: false, flatShiftActive: false,
    cutTarget: 0, cutCount: 0, cutMask: 0, shiftLight: false, sleeping: false, lastActivityMs: 0};
  const want = new Array(CH_COUNT).fill(false), onSince = new Array(CH_COUNT).fill(0), tempHot = new Array(CH_COUNT).fill(false);
  let wantLs = 0, fan2 = 'OFF', fan2Since = 0, fan2Hot = false, fanHot = false, now = 1000;
  let canButtons = 0, canButtonsMs = 0;
  // control.cpp struct Debounce
  const debounce = () => ({state: false, last: false, pressed: false, released: false, changed: 0, since: 0,
    update(raw) {
      raw = !!raw;
      this.pressed = this.released = false;
      if (raw !== this.last) { this.last = raw; this.changed = now; }
      if (now - this.changed > 30 && raw !== this.state) {
        this.state = raw;
        if (raw) { this.pressed = true; this.since = now; } else this.released = true;
      }
    },
    held() { return this.state ? now - this.since : 0; }});
  const startBtn = debounce(), fanBtn = debounce();
  let ssHandled = false, crankStart = 0;                                        // startStop() statics
  let cycleStart = 0, cutSince = 0, offset = 0, flatTarget = 0, wasFlat = false; // fuelCut() statics
  const ignitionSet = () => { if (!S.kill) S.ignLatched = true; };             // the hardware latch (kill holds it off)
  const ignitionClear = () => { S.ignLatched = false; };
  const O = (k, f) => cfg.p[0x0100 + k * 16 + f];
  const inputActive = i => {
    if (i < 0 || i >= CFG_INPUTS) return false;
    if (i < 7) return !!S.in[i];
    if (i >= IN_M_FIRST) return S.modOnline && !!S.mod[i - IN_M_FIRST];        // CAN input module
    if (i >= IN_X_FIRST) return HAS_INPUT_MUX && !!S.inX[i - IN_X_FIRST];      // rev G IN8-IN22
    return S.ain[i - 7] * 1000 >= cfg.p[0x0400 + i * 16 + 2];
  };
  const engineRunning = () => S.rpm > 400;
  const outputIsOn = k => k < 2 ? S.ignLatched : S.chOn[k];
  const shed = k => S.thermalCut && THERMAL_SHED.includes(k);
  const setCh = (k, on) => { S.chOn[k] = S.kill ? false : on; };
  function thermal() {
    const t = Math.max(isNaN(S.tempC[0]) ? -40 : S.tempC[0], isNaN(S.tempC[1]) ? -40 : S.tempC[1]);
    S.thermalWarn = t >= cfg.p[6];
    if (t >= cfg.p[7]) S.thermalCut = true;
    else if (t < cfg.p[7] - 10) S.thermalCut = false;
  }
  function fan2Output() { for (let k = CH_LIGHTS; k < CH_COUNT; k++) if (O(k, 0) === SRC.FAN2) return k; return -1; }
  function fanStages() {
    const k = fan2Output();
    let w = false;
    if (k >= 0 && S.ignLatched && !isNaN(S.coolantC)) {
      if (S.coolantC >= O(k, 1)) fan2Hot = true;
      else if (S.coolantC < O(k, 1) - O(k, 9)) fan2Hot = false;
      w = fan2Hot && !shed(k);
    } else fan2Hot = false;
    if (fan2 === 'OFF') { if (w) { fan2 = 'STARTING'; fan2Since = now; } }
    else if (fan2 === 'STARTING') { if (!w) fan2 = 'OFF'; else if (now - fan2Since >= 200) fan2 = 'ON'; }
    else if (fan2 === 'ON') { if (!w) { fan2 = 'STOPPING'; fan2Since = now; } }
    else if (fan2 === 'STOPPING') { if (now - fan2Since >= 200) fan2 = 'OFF'; }
  }
  function fan() {
    fanBtn.update(S.fanBtn);
    if (fanBtn.pressed) S.fanOverride = !S.fanOverride;
    if (isNaN(S.coolantC)) fanHot = true;
    else if (S.coolantC >= cfg.p[3]) fanHot = true;
    else if (S.coolantC < cfg.p[4]) fanHot = false;
    let stage1 = S.ignLatched && (fanHot || S.fanOverride);
    if (fan2 !== 'OFF' && !isNaN(S.coolantC)) stage1 = false;
    setCh(CH_FAN, stage1);
  }
  function configuredOutputs() {
    for (let k = CH_LIGHTS; k < CH_COUNT; k++) {
      const source = O(k, 0), param = O(k, 1);
      let src = false;
      switch (source) {
        case SRC.ON: src = true; break;
        case SRC.IGN: src = S.ignLatched; break;
        case SRC.INPUT: src = inputActive(param - 1); break;
        case SRC.TEMP:
          if (isNaN(S.coolantC)) tempHot[k] = true;
          else if (S.coolantC >= param) tempHot[k] = true;
          else if (S.coolantC < param - O(k, 9)) tempHot[k] = false;
          src = tempHot[k];
          break;
        case SRC.RUNNING: src = engineRunning(); break;
        case SRC.FAN2: src = fan2 === 'ON'; break;
        case SRC.FOLLOW: {
          const f = param - 1;
          src = f >= 0 && f < CH_COUNT && outputIsOn(f) && (f < 2 ? true : !!onSince[f] && now - onSince[f] >= O(k, 8));
          break;
        }
        default: break;
      }
      if (O(k, 3) && (source === SRC.INPUT || source === SRC.TEMP || source === SRC.RUNNING)) src = !src;
      let on = src || (source !== SRC.FAN2 && (O(k, 2) || source === SRC.REQUEST) && want[k]);
      on = on && !shed(k);
      if (on && !onSince[k]) onSince[k] = now;
      if (!on) onSince[k] = 0;
      const flash = O(k, 7);
      if (on && flash) on = Math.floor(((now - onSince[k]) * flash) / 5000) % 2 === 0;
      const base = O(k, 5);
      let duty = (base === 0 || base >= 100) ? 100 : base;
      const soft = O(k, 6);
      if (soft && onSince[k] && now - onSince[k] < soft) duty = Math.max(10, Math.floor((duty * (now - onSince[k])) / soft));
      S.pwmPct[k] = duty >= 100 ? 0 : duty;
      setCh(k, on);
    }
  }
  function startStop() {
    startBtn.update(S.startBtn);
    if (startBtn.pressed) ssHandled = false;
    let crank = false;
    if (!S.ignLatched) {
      if (startBtn.pressed) { ignitionSet(); ssHandled = true; }
    } else if (engineRunning() && !S.cranking) {
      if (startBtn.state && !ssHandled && startBtn.held() > IGN_OFF_HOLD_MS) { ignitionClear(); ssHandled = true; }
    } else if (startBtn.state && !ssHandled) {
      if (S.clutch && !S.crankLockout) {
        if (!crankStart) crankStart = now;
        crank = true;
        if (S.rpm >= CRANK_DONE_RPM || now - crankStart > MAX_CRANK_MS) { S.crankLockout = true; crank = false; ssHandled = true; }
      } else if (!S.clutch && startBtn.held() > IGN_OFF_HOLD_MS) {
        ignitionClear();
        ssHandled = true;
      }
    }
    if (!startBtn.state) { S.crankLockout = false; crankStart = 0; }
    S.cranking = crank && !S.kill;
    setCh(CH_START, S.cranking);
  }
  function sleepCheck() {
    if (S.ignLatched || S.startBtn) S.lastActivityMs = now;
    const sleep = now - S.lastActivityMs > cfg.p[5] * 60000;
    if (sleep !== S.sleeping) S.sleeping = sleep;
  }
  function fuelCut() {
    const tachOk = S.rpm > 0;                                   // a tach edge in the last 200 ms
    S.launchArmCan = !!(canButtons & 1) && !!canButtonsMs && now - canButtonsMs < CAN_BUTTON_TIMEOUT_MS;
    const launch = (S.launchArm || S.launchArmCan) && S.clutch && S.vehicleKmh < LAUNCH_MAX_KMH;
    const flat = !launch && S.clutch && S.vehicleKmh > FLAT_SHIFT_MIN_KMH && S.tpsPct > FLAT_SHIFT_MIN_TPS;
    if (flat && !wasFlat) flatTarget = Math.max(S.rpm, FLAT_SHIFT_MIN_RPM);
    wasFlat = flat;
    const target = launch ? S.launchRpm : flat ? flatTarget : 0;
    let allowed = !!target && S.ignLatched && !S.kill && tachOk && S.rpm >= CUT_MIN_RPM;
    if (!allowed) cutSince = 0;
    else if (!cutSince) cutSince = now;
    if (allowed && now - cutSince > 15000) allowed = false;
    S.launchActive = launch && allowed;
    S.flatShiftActive = flat && allowed;
    S.cutTarget = allowed ? target : 0;
    if (!allowed) { S.cutCount = 0; S.cutMask = 0; return; }
    const cycleMs = Math.floor(120000 / Math.max(S.rpm, 1));
    if (now - cycleStart < cycleMs) return;
    cycleStart = now;
    const over = S.rpm - target;
    if (over > CUT_HARD_RPM) S.cutCount = Math.max(S.cutCount, Math.min(6, 3 + Math.trunc((over - CUT_HARD_RPM) / CUT_STEP_RPM)));
    else if (over > 0) S.cutCount = Math.min(6, S.cutCount + 1 + Math.trunc(over / CUT_STEP_RPM));
    else if (over < -200) S.cutCount = 0;
    else if (over < -CUT_HOLD_BAND) S.cutCount = Math.max(0, S.cutCount - 1 - Math.trunc(-over / CUT_STEP_RPM));
    let mask = 0;
    for (let i = 0; i < S.cutCount; i++) mask |= 1 << (FIRING_ORDER[(offset + i) % 6] - 1);
    offset = (offset + 1) % 6;
    S.cutMask = mask;
  }
  function update() {                    // one controlUpdate() (5 ms tick)
    thermal();
    sleepCheck();
    if (S.kill || S.sleeping) {
      for (let k = CH_FAN; k < CH_COUNT; k++) setCh(k, false);
      S.lsMask = 0;
      S.cutMask = 0;
      S.cranking = false;
      if (S.sleeping) startStop();
      return;
    }
    startStop();
    fanStages();
    fan();
    configuredOutputs();
    S.lsMask = S.thermalCut ? 0 : wantLs;
    fuelCut();
    let shift = S.rpm >= cfg.p[2];
    if (S.rpm >= cfg.p[2] + 300) shift = Math.floor(now / 100) % 2 === 1;
    S.shiftLight = S.ignLatched && shift;
  }
  return {
    S,
    request(k, on) { if (k >= CH_LIGHTS && k < CH_COUNT) want[k] = !!on; S.lastActivityMs = now; },
    requestLowSide(i, on) { wantLs = on ? (wantLs | (1 << i)) : (wantLs & ~(1 << i)); S.lastActivityMs = now; },
    canButtonsFrame(bits) { canButtons = bits; canButtonsMs = now; },          // controlCanButtons()
    configChanged() { S.launchRpm = cfg.p[1]; },                                // controlConfigChanged()
    ignitionSet, ignitionClear,
    wanted: k => want[k],
    step(ms) { for (let i = 0; i < ms; i += 5) { now += 5; update(); } },
    now: () => now,
  };
}

// control.cpp controlAcceptsRequest()
function acceptsRequest(cfg, k) {
  if (k < CH_LIGHTS || k >= CH_COUNT) return false;
  const src = cfg.p[0x0100 + k * 16], orq = cfg.p[0x0100 + k * 16 + 2];
  return src !== SRC.FAN2 && (!!orq || src === SRC.REQUEST);
}

const api = {CH_COUNT, CH_LIGHTS, CH_LIMIT_A, SRC, configValidate, configSet, configPost, makeControl, fieldType, acceptsRequest};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PMULogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
