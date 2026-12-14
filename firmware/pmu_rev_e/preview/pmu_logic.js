// The PMU's output logic and settings checks, ported line for line from the firmware so the preview behaves like the
// board:  control.cpp (thermal, fanStages, fan, configuredOutputs), settings_core.cpp (configSet, configValidate)
// and webconfig.inc (cfgPostHandler). test/parity/run.sh runs the same scripted cases through the real C++ and
// through this file and fails if a single output state or settings answer differs. Change both together.
(function (root) {
const CH_COUNT = 18, CH_LIGHTS = 4, CFG_INPUTS = 15, CH_FAN = 2;
const CH_LIMIT_A = [15, 12, 21, 5, 21, 21, 21, 10, 10, 2, 21, 21, 15, 15, 15, 15, 40, 40];
const THERMAL_SHED = [5, 6, 9, 10, 11, 12, 13, 14, 15, 17];
const SRC = {OFF: 0, ON: 1, IGN: 2, INPUT: 3, REQUEST: 4, TEMP: 5, RUNNING: 6, FOLLOW: 7, FAN2: 8, COUNT: 9};
const USE_START_BTN = 2, USE_TPS = 3, USE_COOLANT = 4;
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
    tempC: [25, 25], thermalWarn: false, thermalCut: false, fanOverride: false, chOn: new Array(CH_COUNT).fill(false),
    pwmPct: new Array(CH_COUNT).fill(0), lsMask: 0};
  const want = new Array(CH_COUNT).fill(false), onSince = new Array(CH_COUNT).fill(0), tempHot = new Array(CH_COUNT).fill(false);
  let wantLs = 0, fan2 = 'OFF', fan2Since = 0, fan2Hot = false, fanHot = false, now = 1000;
  const O = (k, f) => cfg.p[0x0100 + k * 16 + f];
  const inputActive = i => {
    if (i < 0 || i >= CFG_INPUTS) return false;
    if (i < 7) return !!S.in[i];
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
  function update() {                    // one controlUpdate() (5 ms tick), output parts only
    thermal();
    if (S.kill) {
      for (let k = CH_FAN; k < CH_COUNT; k++) setCh(k, false);
      S.lsMask = 0;
      return;
    }
    fanStages();
    fan();
    configuredOutputs();
    S.lsMask = S.thermalCut ? 0 : wantLs;
  }
  return {
    S,
    request(k, on) { if (k >= CH_LIGHTS && k < CH_COUNT) want[k] = !!on; },
    requestLowSide(i, on) { wantLs = on ? (wantLs | (1 << i)) : (wantLs & ~(1 << i)); },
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
