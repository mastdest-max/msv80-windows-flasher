// Simulated PMU for the phone-app preview. Loaded before the real page script: it answers the page's
// fetch() and XMLHttpRequest calls the way the board's web server does (web.cpp, webconfig.inc, webfiles.inc).
{
const DEF = window.PMU_DEFAULTS;
const clone = o => JSON.parse(JSON.stringify(o));
const store = {
  get(k, d) { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
let cfg = store.get('pmu.cfg', clone(DEF));
let st = store.get('pmu.st', {mode: 'parked', on: {}, ls: 0, fanov: 0, hb: [[0, 0], [0, 0]], lrpm: cfg.p['1'] || 4500,
  logs: [['LOG000.CSV', 18342], ['LOG001.CSV', 4921034], ['LOG002.CSV', 812233]]});
const save = () => { store.set('pmu.cfg', cfg); store.set('pmu.st', st); };
const LIM = cfg.lim;
const LOAD = [6, 5, 11, 0, 9, 6.5, 6.5, 1.2, 3, 0.2, 2, 2, 3, 4, 1, 1, 22, 0];   // typical amps when on
const t0 = performance.now();

window.addEventListener('message', e => {
  if (e.data && e.data.pmuMode) { st.mode = e.data.pmuMode; if (st.mode === 'parked') st.on = {}; save(); }
});

function sim() {
  const t = (performance.now() - t0) / 1000, m = st.mode;
  const ign = m !== 'parked', run = m === 'idle' || m === 'drive' || m === 'launch';
  let rpm = 0, kmh = 0, tps = 0, ax = 0, ay = 0, yaw = 0;
  if (m === 'idle') { rpm = 820 + Math.round(15 * Math.sin(t * 3)); tps = 0; }
  if (m === 'drive') {
    kmh = 70 + 35 * Math.sin(t / 4); rpm = Math.round(1800 + kmh * 32 + 400 * Math.sin(t * 1.3)); tps = 30 + 30 * Math.sin(t / 2);
    ax = 0.25 * Math.cos(t / 4); ay = 0.6 * Math.sin(t / 2.3); yaw = 22 * Math.sin(t / 2.3);
  }
  if (m === 'launch') { rpm = st.lrpm + Math.round(60 * Math.sin(t * 9)); tps = 100; }
  const clt = ign ? Math.min(96, 78 + (run ? t * 0.4 : 0)) : 24;
  const fanOn = st.fanov || clt > (cfg.p['3'] || 92);
  const ch = cfg.on.map((n, k) => {
    let on = k < 2 ? ign : !!st.on[k];
    if (k === 2) on = fanOn;
    if (k === 7 || k === 8) on = on || ign;               // dash and radio follow the ignition by default
    const a = on ? LOAD[k] * (0.92 + 0.08 * Math.sin(t * 2 + k)) : 0;
    return {n, on: on ? 1 : 0, a, f: 0};
  });
  const ain = [0.62, 2.48, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5].map((v, i) => v + (run && i < 2 ? 0.15 * Math.sin(t + i) : 0));
  return {rpm, kmh, slip: m === 'drive' ? 2 + 2 * Math.abs(Math.sin(t)) : 0, tps, vbat: run ? 14.1 : ign ? 12.4 : 12.6, clt,
    ign: ign ? 1 : 0, kill: 0, launch: m === 'launch' ? 1 : 0, flat: 0, cut: m === 'launch' ? 2 : 0, lrpm: st.lrpm, fanov: st.fanov,
    ch, ax, ay, yaw, imu: 1, gfix: m === 'parked' ? 0 : 3, gsat: m === 'parked' ? 0 : 9, gkmh: kmh * 0.99, s5: 5.02, ls: st.ls,
    ain, au: ain.map((v, i) => i === 0 ? v * 25 : i === 1 ? (v - 0.5) * 25 : v * 20), an: cfg.in.slice(7, 15), un: cfg.iu.slice(7, 15),
    t1: ign ? 41 + (run ? t * 0.05 : 0) : 22, t2: ign ? 47 : 22, tw: 0, tc: 0, vbi: run ? 14.0 : 12.5,
    hbs: st.hb.map(h => h[0] ? h[1] : 0), hba: st.hb.map(h => h[0] && h[1] ? Math.abs(h[1]) / 12 : 0), hbf: [0, 0]};
}

const parked = () => st.mode === 'parked';
const json = o => new Response(JSON.stringify(o), {headers: {'Content-Type': 'application/json'}});
const text = (s, code) => new Response(s, {status: code || 200, headers: {'Content-Type': 'text/plain'}});
const qs = u => Object.fromEntries(new URL(u, 'http://pmu.local').searchParams);
let pinFails = 0;
const pinOk = p => { if (p === String(cfg.pin || 1234)) { pinFails = 0; return true; } pinFails++; return false; };

function cfgView() {
  const c = clone(cfg); delete c.pin;
  const s = sim();
  c.allowed = s.rpm === 0 && s.kmh < 1 ? 1 : 0;
  c.iv = [s.ign ? 12.1 : 0.1, 0.2, 0.1, s.ain[1], s.ain[0], 0.1, 0.1];
  c.av = s.ain;
  return c;
}

async function route(url, opt) {
  const u = new URL(url, 'http://pmu.local'), p = u.pathname, q = qs(url), method = (opt && opt.method) || 'GET';
  let body = {};
  if (opt && opt.body) body = Object.fromEntries(new URLSearchParams(opt.body));
  if (p === '/api') return json(sim());
  if (p === '/out') {
    if (q.ch === 'fan') st.fanov = q.on === '1' ? 1 : 0;
    else { const k = +q.ch; if (k < 4 || k >= 18) return text('only outputs 5-18 and the fan override', 400); st.on[k] = q.on === '1'; }
    save(); return text('ok');
  }
  if (p === '/set') { const v = +q.launch; if (v < 2000 || v > 7000) return text('launch rpm 2000-7000', 400); st.lrpm = v; save(); return text('ok'); }
  if (p === '/ls') { const i = +q.i; st.ls = q.on === '1' ? st.ls | (1 << i) : st.ls & ~(1 << i); save(); return text('ok'); }
  if (p === '/hb') { st.hb[+q.b] = [q.en === '1' ? 1 : 0, +q.sp]; save(); return text('ok'); }
  if (p === '/cfg' && method === 'GET') return json(cfgView());
  if (p === '/cfg' && method === 'POST') {
    if (!pinOk(body.pin)) return json({error: 'wrong PIN (5 wrong tries lock it for a minute)'});
    if (!cfgView().allowed) return json({error: 'engine running or car moving: changes are locked'});
    for (const [k, v] of Object.entries(body)) {
      if (k === 'pin' || v === '') continue;
      if (k[0] === 'p' && /^\d+$/.test(k.slice(1))) { if (k === 'p13') { if (+v > 0) cfg.pin = +v; } else cfg.p[k.slice(1)] = +v; }
      if (/^no\d+$/.test(k)) cfg.on[+k.slice(2)] = v.slice(0, 11);
      if (/^ni\d+$/.test(k)) cfg.in[+k.slice(2)] = v.slice(0, 11);
      if (/^iu\d+$/.test(k)) cfg.iu[+k.slice(2)] = v.slice(0, 5);
    }
    if (cfg.p['1']) st.lrpm = cfg.p['1'];
    save(); return json({ok: true});
  }
  if (p === '/cfg/reset') { if (!pinOk(body.pin)) return json({error: 'wrong PIN'}); cfg = clone(DEF); save(); return json({ok: true}); }
  if (p === '/fw') return json({version: 'pmu_rev_e (preview)', slot: 'app0', max: 1310720, allowed: parked() ? 1 : 0, sd: 1,
    current: st.logs[st.logs.length - 1][0], logs: st.logs.map(([n, s]) => ({n, s}))});
  if (p === '/log') {
    if (!pinOk(q.pin)) return json({error: 'wrong PIN'});
    if (!parked()) return json({error: 'switch the ignition off, stop the engine and the car first'});
    return new Response('ms,rpm,speed_kmh\n0,0,0\n', {headers: {'Content-Type': 'text/csv'}});
  }
  if (p === '/log/delete') {
    if (!pinOk(body.pin)) return json({error: 'wrong PIN'});
    if (!parked()) return json({error: 'switch the ignition off, stop the engine and the car first'});
    const cur = st.logs[st.logs.length - 1][0], before = st.logs.length;
    st.logs = st.logs.filter(([n]) => n === cur || (body.all !== '1' && n !== body.f));
    save(); return json({ok: true, deleted: before - st.logs.length});
  }
  return text('not found', 404);
}
window.fetch = (url, opt) => new Promise(res => setTimeout(() => res(route(String(url), opt)), 60));

// firmware upload: same checks as webfiles.inc, with a simulated transfer
const MARKER = 'M50-PMU-FIRMWARE/rev-e-f/1';
window.XMLHttpRequest = class {
  constructor() { this.upload = {}; this.status = 0; this.responseText = ''; }
  open(m, url) { this.url = url; }
  async send(fd) {
    const q = qs(this.url), f = fd.get('firmware');
    const done = (o) => { this.status = 200; this.responseText = JSON.stringify(o); this.onload && this.onload(); };
    if (!pinOk(q.pin)) return setTimeout(() => done({error: 'wrong PIN (5 wrong tries lock it for a minute)'}), 300);
    if (!parked()) return setTimeout(() => done({error: 'switch the ignition off, stop the engine and the car first'}), 300);
    if (!f || !/\.bin$/.test(f.name)) return setTimeout(() => done({error: 'choose the firmware .bin file'}), 300);
    const buf = new Uint8Array(await f.arrayBuffer());
    const hasMarker = new TextDecoder('latin1').decode(buf).includes(MARKER);
    let i = 0;
    const step = () => {
      i++; this.upload.onprogress && this.upload.onprogress({lengthComputable: true, loaded: buf.length * i / 20, total: buf.length});
      if (i < 20) return setTimeout(step, 90);
      done(hasMarker ? {ok: true, bytes: buf.length} : {error: "that file isn't M50 PMU firmware (the dash display has its own)"});
    };
    step();
  }
};

// the preview runs in a sandboxed frame: no confirm() dialogs and no downloads
window.confirm = () => true;
const toast = t => {
  let d = document.getElementById('pmu-toast');
  if (!d) { d = document.createElement('div'); d.id = 'pmu-toast';
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:76px;background:#ffcf5a;color:#111;padding:10px 12px;border-radius:8px;font:600 14px system-ui;z-index:9';
    document.body.appendChild(d); }
  d.textContent = t; d.style.display = 'block'; clearTimeout(d.t); d.t = setTimeout(() => d.style.display = 'none', 2600);
};
const aclick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {          // download links made in script (often never added to the page)
  if (this.download) { toast('Preview: downloads are switched off here. On the board this saves ' + this.download); return; }
  return aclick.call(this);
};
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a');
  if (!a) return;
  if (a.download) { e.preventDefault(); toast('Preview: downloads are switched off here. On the board this saves ' + a.download); return; }
  const h = a.getAttribute('href');
  if (h === '/' || h === '/config') {
    e.preventDefault();
    const page = h === '/' ? 'dash' : 'setup';
    parent.postMessage({pmuPage: page}, '*');
    location.href = page === 'dash' ? 'dash.html' : 'config.html';
  }
}, true);
}
