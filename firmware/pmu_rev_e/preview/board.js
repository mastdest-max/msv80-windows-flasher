// The simulated board behind the preview. One instance lives in the preview's outer page, so its state survives
// switching between the dashboard and the setup page; both pages talk to it through mock.js. The outputs come from
// pmu_logic.js, the line-for-line port of the firmware's control.cpp / settings code that test/parity checks.
(function () {
if (window.PMUBoard) return;
try { if (window.parent !== window && window.parent.PMUBoard) { window.PMUBoard = window.parent.PMUBoard; return; } } catch (e) {}
const L = window.PMULogic, DEF = window.PMU_DEFAULTS;
const store = {
  get(k, d) { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const fresh = () => ({p: Object.fromEntries(Object.entries(DEF.p).map(([k, v]) => [+k, v])), on: DEF.on.slice(), in: DEF.in.slice(),
  iu: DEF.iu.slice(), pin: 1234});
const cfg = store.get('pmu.cfg2', fresh());
const st = store.get('pmu.sim3', {mode: 'parked', ign: 0, eng: 0, kill: 0, in: [0, 0, 0, 0, 0, 0, 0], launchSet: 0, clt: 85, fanov: 0,
  hb: [[0, 0], [0, 0]], lrpm: cfg.p[1], cb: 0, cbp: 0, cd: 0, im: 0, imIn: new Array(16).fill(0),
  want: [], ls: 0, logs: [['LOG000.CSV', 18342], ['LOG001.CSV', 4921034], ['LOG002.CSV', 812233]]});
const ctl = L.makeControl(cfg);
st.want.forEach((w, k) => w && ctl.request(k, true));
for (let i = 0; i < 8; i++) if ((st.ls >> i) & 1) ctl.requestLowSide(i, true);
const S = ctl.S;
S.ignLatched = !!st.ign; S.fanOverride = !!st.fanov; S.launchRpm = st.lrpm;
const save = () => {
  st.want = Array.from({length: L.CH_COUNT}, (_, k) => ctl.wanted(k)); st.ign = S.ignLatched ? 1 : 0; st.fanov = S.fanOverride ? 1 : 0;
  st.lrpm = S.launchRpm; store.set('pmu.cfg2', cfg); store.set('pmu.sim3', st);
};
const LOAD = [6, 5, 11, 0, 9, 6.5, 6.5, 1.2, 3, 0.2, 2, 2, 3, 4, 1, 1, 22, 18];   // typical amps when on
const t0 = performance.now();
let t = 0, kmh = 0, tps = 0, ax = 0, ay = 0, yaw = 0, rpmF = st.eng ? 820 : 0, crankT = 0, simMs = 0;
S.tempC = [41, 47];

// A simple engine: the stock DME fuels it whenever the ignition is on (and the kill switch is off). The PMU only sees
// the tach signal, exactly as on the car, and its per-cylinder cut takes away power one cylinder at a time.
const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };
function engine(dt) {
  const m = st.mode, fuel = S.ignLatched && !S.kill;
  kmh = 0; tps = 0; ax = 0; ay = 0; yaw = 0;
  if (!fuel) st.eng = 0;
  if (!st.eng) {
    if (fuel && S.cranking) {
      crankT += dt; rpmF = 230 + 25 * Math.sin(t * 40);
      if (crankT > 0.8) { st.eng = 1; rpmF = 950; st.mode = 'idle'; }          // it catches; the PMU stops cranking at 500 rpm
    } else { crankT = 0; rpmF = Math.max(0, rpmF - (1500 + 1.5 * rpmF) * dt); }   // no fuel: spins down in well under a second
    S.rpm = rpmF < 150 ? 0 : Math.round(rpmF);
    return;
  }
  crankT = 0;
  const power = (6 - bits(S.cutMask)) / 6;                                  // cylinders still getting fuel
  if (m === 'drive') {
    kmh = 70 + 35 * Math.sin(t / 4); tps = 30 + 30 * Math.sin(t / 2);
    const target = 1800 + kmh * 32 + 400 * Math.sin(t * 1.3);
    rpmF += (target * (0.4 + 0.6 * power) - rpmF) * Math.min(1, dt * 8);
    ax = 0.25 * Math.cos(t / 4); ay = 0.6 * Math.sin(t / 2.3); yaw = 22 * Math.sin(t / 2.3);
  } else {
    tps = m === 'launch' ? 100 : 0;                                         // launch: foot flat on the floor, clutch in
    rpmF += (14000 * tps / 100 * power - 2 * (rpmF - 820)) * dt;
    if (rpmF > 6800) rpmF = 6600;                                           // the DME's own rev limiter
  }
  S.rpm = Math.round(rpmF + (tps ? 0 : 15 * Math.sin(t * 3)));
}

// Simulated CAN: the PMU sends about 330 frames a second on each bus. A frame only counts as sent once another
// device acknowledges it, so with nothing connected the bus shows "no reply" (error passive, TEC 128).
const bus = [{tx: 0, txf: 0, rx: 0, acc: 0}, {tx: 0, txf: 0, rx: 0, acc: 0}];
const seen = [];
function note(id, b) {
  bus[b].rx++;
  let e = seen.find(x => x.id === id && x.b === b);
  if (!e) { e = {id, b, n: 0, last: 0}; seen.push(e); }
  e.n++; e.last = simMs;
}
function canTick(dt) {
  const anyDev = [!!(st.cb || st.cd || st.im), false];
  bus.forEach((x, b) => { x.acc += 330 * dt; const n = Math.floor(x.acc); x.acc -= n; anyDev[b] ? x.tx += n : x.txf += n; });
  if (st.cb && simMs % 100 === 0) { ctl.canButtonsFrame(st.cbp ? 1 : 0); note(0x305, 0); }   // CAN launch button, 10 Hz
  if (st.cd && simMs % 1000 === 0) note(0x310, 0);                                          // dash display asking for status
  if (st.im && simMs % 20 === 0) for (let n = 0; n < 4; n++) note(0x384 + n, 0);              // CAN input module, 50 Hz
  if (st.im && simMs % 100 === 0) note(0x380, 0);
}

function inputs() {
  S.in = st.in.slice();
  S.clutch = !!st.in[0]; S.launchArm = !!st.in[1]; S.startBtn = !!st.in[2]; S.fanBtn = !!st.in[5];   // io.cpp USE_* roles
  S.kill = !!st.kill;
  S.coolantC = st.clt;
  S.ain = [0.62, 2.48, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
  S.vehicleKmh = kmh; S.tpsPct = tps;
  S.modOnline = !!st.im;                                                    // io.cpp: module inputs from its CAN volts
  for (let k = 0; k < 16; k++) S.mod[k] = S.modOnline && readDigital(30 + k, modVolts()[k]);
}
// io.cpp readDigital(): the configured type and threshold decide what a voltage means
function readDigital(i, v) {
  const type = cfg.p[0x0400 + i * 16], th = cfg.p[0x0400 + i * 16 + 2] / 1000;
  return type === 1 ? v > th : type === 0 ? v < th : false;
}
// simulated module wiring: a ticked input is a closed switch to ground; open, it sits on its pull-up (or at 0 V without)
const modVolts = () => st.imIn.map((on, k) => !st.im ? 0 : on ? 0.1 : cfg.p[0x0400 + (30 + k) * 16 + 1] ? 4.6 : 0);
function run(ms) {                                                          // the firmware's 5 ms loop
  for (let i = 0; i < ms; i += 5) {
    simMs += 5; t = (performance.now() - t0) / 1000;
    inputs(); canTick(0.005); ctl.step(5); engine(0.005);
  }
}
let lastSave = 0;
setInterval(() => { run(50); if (simMs - lastSave >= 1000) { lastSave = simMs; save(); } }, 50);
run(5);

const accepts = k => L.acceptsRequest(cfg, k);
const inVolts = () => st.in.map((on, i) => i === 3 ? 0.5 + 4 * tps / 100 : i === 4 ? 2.1 - st.clt / 100 : on ? 0.1 : 4.9);

function api() {
  const run = S.rpm > 0, ign = S.ignLatched;
  const ch = cfg.on.map((n, k) => {
    const on = k < 2 ? ign : S.chOn[k];
    const duty = S.pwmPct[k] ? S.pwmPct[k] / 100 : 1;
    return {n, on: on ? 1 : 0, a: on ? LOAD[k] * duty * (0.95 + 0.05 * Math.sin(t * 2 + k)) : 0, f: 0,
      r: accepts(k) ? 1 : 0, w: ctl.wanted(k) ? 1 : 0};
  });
  const ain = S.ain.map((v, i) => v + (run && i < 2 ? 0.15 * Math.sin(t + i) : 0));
  const dev = !!(st.cb || st.cd || st.im);
  const canSt = b => [!dev || b ? 3 : 1, !dev || b ? 128 : 0, 0, bus[b].rx, bus[b].tx, bus[b].txf];
  return {rpm: S.rpm, kmh, slip: st.mode === 'drive' && st.eng ? 2 + 2 * Math.abs(Math.sin(t)) : 0, tps, vbat: run ? 14.1 : ign ? 12.4 : 12.6,
    clt: S.coolantC, ign: ign ? 1 : 0, kill: S.kill ? 1 : 0, launch: S.launchActive ? 1 : 0, flat: S.flatShiftActive ? 1 : 0, cut: S.cutCount,
    lrpm: S.launchRpm, fanov: S.fanOverride ? 1 : 0, ch, ax, ay, yaw, imu: 1, gfix: ign ? 3 : 0, gsat: ign ? 9 : 0, gkmh: kmh * 0.99, s5: 5.02, ls: S.lsMask,
    ain, au: ain.map((v, i) => i === 0 ? v * 25 : i === 1 ? (v - 0.5) * 25 : v * 20), an: cfg.in.slice(7, 15), un: cfg.iu.slice(7, 15),
    t1: S.tempC[0], t2: S.tempC[1], tw: S.thermalWarn ? 1 : 0, tc: S.thermalCut ? 1 : 0, vbi: run ? 14.0 : 12.5,
    hbs: st.hb.map(h => h[0] ? h[1] : 0), hba: st.hb.map(h => h[0] && h[1] ? Math.abs(h[1]) / 12 : 0), hbf: [0, 0],
    in: S.in.map(v => v ? 1 : 0), iv: inVolts(), inn: cfg.in.slice(0, 7), cl: S.clutch ? 1 : 0, arm: S.launchArm ? 1 : 0,
    armc: S.launchArmCan ? 1 : 0, cm: S.cutMask, sl: S.shiftLight ? 1 : 0, crank: S.cranking ? 1 : 0,
    can: [canSt(0), canSt(1)], dev: seen.map(e => [e.id, e.b, e.n, simMs - e.last]),
    hx: 0, xs: new Array(15).fill(0), xv: new Array(15).fill(0), mo: st.im ? 1 : 0, ms: S.mod.map(v => v ? 1 : 0),
    mv: modVolts(), xn: cfg.in.slice(15)};
}

const allowed = () => S.rpm === 0 && kmh < 1;              // configChangeAllowed()
const parked = () => !S.ignLatched && allowed();          // the Files tab's rule (webfiles.inc)
let pinFails = 0, pinLockUntil = 0;
function pinOk(p) {                                       // webconfig.inc pinOk()
  if (Date.now() < pinLockUntil) return false;
  if (p !== undefined && p !== '' && parseInt(p, 10) === cfg.pin) { pinFails = 0; return true; }
  if (++pinFails >= 5) { pinLockUntil = Date.now() + 60000; pinFails = 0; }
  return false;
}
function cfgView() {
  return {version: 1, rev: 0, dirty: 0, allowed: allowed() ? 1 : 0, p: Object.fromEntries(Object.entries(cfg.p).filter(([k]) => +k !== 13)),
    on: cfg.on, lim: L.CH_LIMIT_A, in: cfg.in, iu: cfg.iu, iv: inVolts(),
    av: S.ain, xv: new Array(15).fill(0), mv: modVolts(), hx: 0, mo: st.im ? 1 : 0};
}

function route(url, method, body) {
  const r = route2(url, method, body);
  if (url.indexOf('/api') < 0) run(5);   // the firmware applies a request on its next 5 ms tick
  return r;
}
function route2(url, method, body) {
  const u = new URL(url, 'http://pmu.local'), p = u.pathname, q = Object.fromEntries(u.searchParams);
  const form = body ? new URLSearchParams(body) : new URLSearchParams();
  const b = Object.fromEntries(form);
  const J = o => ({status: 200, type: 'application/json', body: JSON.stringify(o)});
  const T = (s, c) => ({status: c || 200, type: 'text/plain', body: s});
  if (p === '/api') return J(api());
  if (p === '/out') {
    if (q.ch === 'fan') S.fanOverride = q.on === '1';
    else { const k = parseInt(q.ch, 10); if (!(k >= L.CH_LIGHTS && k < L.CH_COUNT)) return T('only outputs 5-18 and the fan override', 400); ctl.request(k, q.on === '1'); }
    save(); return T('ok');
  }
  if (p === '/set') { const v = parseInt(q.launch, 10); if (!(v >= 2000 && v <= 7000)) return T('launch rpm 2000-7000', 400); S.launchRpm = v; save(); return T('ok'); }
  if (p === '/ls') { const i = parseInt(q.i, 10); if (!(i >= 0 && i < 8)) return T('low-side outputs 0-7', 400); ctl.requestLowSide(i, q.on === '1'); st.ls = q.on === '1' ? st.ls | (1 << i) : st.ls & ~(1 << i); save(); return T('ok'); }
  if (p === '/hb') { const bb = parseInt(q.b, 10), sp = parseInt(q.sp, 10); if (!(bb >= 0 && bb <= 1) || !(sp >= -100 && sp <= 100)) return T('b 0-1, sp -100..100', 400); st.hb[bb] = [q.en === '1' ? 1 : 0, sp]; save(); return T('ok'); }
  if (p === '/cfg' && method === 'GET') return J(cfgView());
  if (p === '/cfg' && method === 'POST') {
    if (!pinOk(b.pin)) return J({error: 'wrong PIN (5 wrong tries lock it for a minute)'});
    const r = L.configPost(cfg, [...form.entries()], allowed());
    if (r.ok) { ctl.configChanged(); save(); }
    return J(r);
  }
  if (p === '/cfg/reset') {
    if (!pinOk(b.pin)) return J({error: 'wrong PIN'});
    if (!allowed()) return J({error: 'engine running or car moving'});
    Object.assign(cfg, fresh()); ctl.configChanged(); save(); return J({ok: true});
  }
  if (p === '/fw') return J({version: 'pmu_rev_e (preview)', slot: 'app0', max: 1310720, allowed: parked() ? 1 : 0, sd: 1,
    current: st.logs[st.logs.length - 1][0], logs: st.logs.map(([n, s]) => ({n, s}))});
  if (p === '/log') {
    if (!pinOk(q.pin)) return J({error: 'wrong PIN'});
    if (!parked()) return J({error: 'switch the ignition off, stop the engine and the car first'});
    return {status: 200, type: 'text/csv', body: 'ms,rpm,speed_kmh\n0,0,0\n'};
  }
  if (p === '/log/delete') {
    if (!pinOk(b.pin)) return J({error: 'wrong PIN'});
    if (!parked()) return J({error: 'switch the ignition off, stop the engine and the car first'});
    const cur = st.logs[st.logs.length - 1][0], before = st.logs.length;
    st.logs = st.logs.filter(([n]) => n === cur || (b.all !== '1' && n !== b.f));
    save(); return J({ok: true, deleted: before - st.logs.length});
  }
  return T('not found', 404);
}

const MARKER = 'M50-PMU-FIRMWARE/rev-e-f/1';
async function upload(pin, file, progress) {               // webfiles.inc rules, with a simulated transfer
  if (!pinOk(pin)) return {error: 'wrong PIN (5 wrong tries lock it for a minute)'};
  if (!parked()) return {error: 'switch the ignition off, stop the engine and the car first'};
  if (!file || !/\.bin$/.test(file.name)) return {error: 'choose the firmware .bin file'};
  const buf = new Uint8Array(await file.arrayBuffer());
  const has = new TextDecoder('latin1').decode(buf).includes(MARKER);
  for (let i = 1; i <= 20; i++) { await new Promise(r => setTimeout(r, 60)); progress(buf.length * i / 20, buf.length); }
  return has ? {ok: true, bytes: buf.length} : {error: "that file isn't M50 PMU firmware (the dash display has its own)"};
}

function setMode(m) {                                      // the scenario buttons: key position plus what the driver does
  if (st.launchSet && m !== 'launch') { st.in[0] = 0; st.in[1] = 0; st.launchSet = 0; }
  if (m === 'parked') { ctl.ignitionClear(); st.eng = 0; }
  else ctl.ignitionSet();
  if (m === 'ign') st.eng = 0;
  if (m === 'idle' || m === 'drive' || m === 'launch') if (S.ignLatched && !S.kill) { st.eng = 1; if (rpmF < 700) rpmF = 820; }
  if (m === 'launch' && !st.launchSet) { st.in[0] = 1; st.in[1] = 1; st.launchSet = 1; }   // clutch in + launch switch on
  st.mode = m; run(5); save();
}
window.PMUBoard = {
  route, upload, api,
  get mode() { if (!S.ignLatched) return 'parked'; if (!st.eng) return 'ign'; return st.mode === 'drive' || st.mode === 'launch' ? st.mode : 'idle'; },
  setMode,
  get inputs() { return st.in.slice(); },
  setInput(i, on) { st.in[i] = on ? 1 : 0; if (i < 2) st.launchSet = 0; run(5); save(); },
  get coolant() { return st.clt; },
  setCoolant(v) { st.clt = v; save(); },
  get kill() { return !!st.kill; },
  setKill(on) { st.kill = on ? 1 : 0; run(5); save(); },
  get can() { return {button: !!st.cb, pressed: !!st.cbp, dash: !!st.cd, module: !!st.im}; },
  setCan(k, on) { st[{button: 'cb', pressed: 'cbp', dash: 'cd', module: 'im'}[k]] = on ? 1 : 0; save(); },
  get modInputs() { return st.imIn.slice(); },
  setModInput(k, on) { st.imIn[k] = on ? 1 : 0; run(5); save(); },
  modNames: () => cfg.in.slice(30, 46),
  status() { return {rpm: S.rpm, ign: S.ignLatched, crank: S.cranking, launch: S.launchActive, cut: S.cutCount, lrpm: S.launchRpm, kill: S.kill}; },
  inputNames: () => cfg.in.slice(0, 7),
};
})();
