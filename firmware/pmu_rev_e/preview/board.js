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
const st = store.get('pmu.sim2', {mode: 'parked', in: [0, 0, 0, 0, 0, 0, 0], clt: 85, fanov: 0, hb: [[0, 0], [0, 0]], lrpm: cfg.p[1],
  want: [], ls: 0, logs: [['LOG000.CSV', 18342], ['LOG001.CSV', 4921034], ['LOG002.CSV', 812233]]});
const ctl = L.makeControl(cfg);
st.want.forEach((w, k) => w && ctl.request(k, true));
for (let i = 0; i < 8; i++) if ((st.ls >> i) & 1) ctl.requestLowSide(i, true);
const save = () => { st.want = Array.from({length: L.CH_COUNT}, (_, k) => ctl.wanted(k)); store.set('pmu.cfg2', cfg); store.set('pmu.sim2', st); };
const LOAD = [6, 5, 11, 0, 9, 6.5, 6.5, 1.2, 3, 0.2, 2, 2, 3, 4, 1, 1, 22, 18];   // typical amps when on
const t0 = performance.now();
let t = 0, kmh = 0, tps = 0, ax = 0, ay = 0, yaw = 0;
const S = ctl.S;
S.tempC = [41, 47];

function physics() {
  t = (performance.now() - t0) / 1000;
  const m = st.mode;
  S.ignLatched = m !== 'parked';
  kmh = 0; tps = 0; ax = 0; ay = 0; yaw = 0; S.rpm = 0;
  if (m === 'idle') S.rpm = 820 + Math.round(15 * Math.sin(t * 3));
  if (m === 'drive') {
    kmh = 70 + 35 * Math.sin(t / 4); S.rpm = Math.round(1800 + kmh * 32 + 400 * Math.sin(t * 1.3)); tps = 30 + 30 * Math.sin(t / 2);
    ax = 0.25 * Math.cos(t / 4); ay = 0.6 * Math.sin(t / 2.3); yaw = 22 * Math.sin(t / 2.3);
  }
  if (m === 'launch') { S.rpm = st.lrpm + Math.round(60 * Math.sin(t * 9)); tps = 100; }
  S.coolantC = st.clt;
  S.in = st.in.slice();
  S.ain = [0.62, 2.48, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
  S.fanOverride = !!st.fanov;
}
setInterval(() => { physics(); ctl.step(50); }, 50);
physics();

const accepts = k => L.acceptsRequest(cfg, k);

function api() {
  const run = S.rpm > 0, ign = S.ignLatched;
  const ch = cfg.on.map((n, k) => {
    const on = k < 2 ? ign : S.chOn[k];
    const duty = S.pwmPct[k] ? S.pwmPct[k] / 100 : 1;
    return {n, on: on ? 1 : 0, a: on ? LOAD[k] * duty * (0.95 + 0.05 * Math.sin(t * 2 + k)) : 0, f: 0,
      r: accepts(k) ? 1 : 0, w: ctl.wanted(k) ? 1 : 0};
  });
  const ain = S.ain.map((v, i) => v + (run && i < 2 ? 0.15 * Math.sin(t + i) : 0));
  return {rpm: S.rpm, kmh, slip: st.mode === 'drive' ? 2 + 2 * Math.abs(Math.sin(t)) : 0, tps, vbat: run ? 14.1 : ign ? 12.4 : 12.6,
    clt: S.coolantC, ign: ign ? 1 : 0, kill: 0, launch: st.mode === 'launch' ? 1 : 0, flat: 0, cut: st.mode === 'launch' ? 2 : 0,
    lrpm: st.lrpm, fanov: st.fanov, ch, ax, ay, yaw, imu: 1, gfix: ign ? 3 : 0, gsat: ign ? 9 : 0, gkmh: kmh * 0.99, s5: 5.02, ls: S.lsMask,
    ain, au: ain.map((v, i) => i === 0 ? v * 25 : i === 1 ? (v - 0.5) * 25 : v * 20), an: cfg.in.slice(7, 15), un: cfg.iu.slice(7, 15),
    t1: S.tempC[0], t2: S.tempC[1], tw: S.thermalWarn ? 1 : 0, tc: S.thermalCut ? 1 : 0, vbi: run ? 14.0 : 12.5,
    hbs: st.hb.map(h => h[0] ? h[1] : 0), hba: st.hb.map(h => h[0] && h[1] ? Math.abs(h[1]) / 12 : 0), hbf: [0, 0]};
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
    on: cfg.on, lim: L.CH_LIMIT_A, in: cfg.in, iu: cfg.iu, iv: [S.ignLatched ? 12.1 : 0.1, 0.2, 0.1, S.ain[1], S.ain[0], 0.1, 0.1].map((v, i) => st.in[i] && i !== 3 && i !== 4 ? 0.1 : v),
    av: S.ain};
}

function route(url, method, body) {
  const r = route2(url, method, body);
  if (url.indexOf('/api') < 0) { physics(); ctl.step(5); }   // the firmware applies a request on its next 5 ms tick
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
    if (q.ch === 'fan') st.fanov = q.on === '1' ? 1 : 0;
    else { const k = parseInt(q.ch, 10); if (!(k >= L.CH_LIGHTS && k < L.CH_COUNT)) return T('only outputs 5-18 and the fan override', 400); ctl.request(k, q.on === '1'); }
    save(); return T('ok');
  }
  if (p === '/set') { const v = parseInt(q.launch, 10); if (!(v >= 2000 && v <= 7000)) return T('launch rpm 2000-7000', 400); st.lrpm = v; save(); return T('ok'); }
  if (p === '/ls') { const i = parseInt(q.i, 10); if (!(i >= 0 && i < 8)) return T('low-side outputs 0-7', 400); ctl.requestLowSide(i, q.on === '1'); st.ls = q.on === '1' ? st.ls | (1 << i) : st.ls & ~(1 << i); save(); return T('ok'); }
  if (p === '/hb') { const bb = parseInt(q.b, 10), sp = parseInt(q.sp, 10); if (!(bb >= 0 && bb <= 1) || !(sp >= -100 && sp <= 100)) return T('b 0-1, sp -100..100', 400); st.hb[bb] = [q.en === '1' ? 1 : 0, sp]; save(); return T('ok'); }
  if (p === '/cfg' && method === 'GET') return J(cfgView());
  if (p === '/cfg' && method === 'POST') {
    if (!pinOk(b.pin)) return J({error: 'wrong PIN (5 wrong tries lock it for a minute)'});
    const r = L.configPost(cfg, [...form.entries()], allowed());
    if (r.ok) { st.lrpm = cfg.p[1]; save(); }
    return J(r);
  }
  if (p === '/cfg/reset') {
    if (!pinOk(b.pin)) return J({error: 'wrong PIN'});
    if (!allowed()) return J({error: 'engine running or car moving'});
    Object.assign(cfg, fresh()); st.lrpm = cfg.p[1]; save(); return J({ok: true});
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

window.PMUBoard = {
  route, upload, api,
  get mode() { return st.mode; },
  setMode(m) { st.mode = m; save(); },
  get inputs() { return st.in.slice(); },
  setInput(i, on) { st.in[i] = on ? 1 : 0; save(); },
  get coolant() { return st.clt; },
  setCoolant(v) { st.clt = v; save(); },
  inputNames: () => cfg.in.slice(0, 7),
};
})();
