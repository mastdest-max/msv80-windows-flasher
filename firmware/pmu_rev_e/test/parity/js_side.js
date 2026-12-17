// Parity driver, preview side: the same scenario script through preview/pmu_logic.js
const fs = require('fs');
const L = require('../../preview/pmu_logic.js');
const DEF = JSON.parse(fs.readFileSync(__dirname + '/../../preview/defaults.json', 'utf8'));
const fresh = () => ({p: Object.assign({}, ...Object.entries(DEF.p).map(([k, v]) => ({[+k]: v}))), on: DEF.on.slice(), in: DEF.in.slice(), iu: DEF.iu.slice(), pin: 1234});
const cfg = fresh();
const ctl = L.makeControl(cfg);
const S = ctl.S;
const out = [];
const dec = s => decodeURIComponent(s.replace(/\+/g, ' '));
for (const raw of fs.readFileSync(process.argv[2], 'utf8').split('\n')) {
  const w = raw.trim().split(/\s+/);
  const c = w[0];
  if (!c || c[0] === '#') continue;
  const v = parseFloat(w[1]);
  if (c === 'defaults') { Object.assign(cfg, fresh()); ctl.configChanged(); }
  else if (c === 'ign') S.ignLatched = !!v;
  else if (c === 'rpm') S.rpm = v | 0;
  else if (c === 'clt') S.coolantC = w[1] === 'nan' ? NaN : v;
  else if (c === 'temp') S.tempC = [v, v];
  else if (c === 'kill') S.kill = !!v;
  else if (c === 'fanov') S.fanOverride = !!v;
  else if (c === 'in') S.in[+w[1]] = +w[2] ? 1 : 0;
  else if (c === 'inx') S.inX[+w[1]] = !!+w[2];
  else if (c === 'mod') S.mod[+w[1]] = !!+w[2];
  else if (c === 'modon') S.modOnline = !!+w[1];
  else if (c === 'ain') S.ain[+w[1]] = +w[2];
  else if (c === 'req') ctl.request(+w[1], !!+w[2]);
  else if (c === 'lsreq') ctl.requestLowSide(+w[1], !!+w[2]);
  else if (c === 'clutch') S.clutch = !!v;
  else if (c === 'arm') S.launchArm = !!v;
  else if (c === 'start') S.startBtn = !!v;
  else if (c === 'fanbtn') S.fanBtn = !!v;
  else if (c === 'kmh') S.vehicleKmh = v;
  else if (c === 'tps') S.tpsPct = v;
  else if (c === 'canbtn') ctl.canButtonsFrame(v | 0);
  else if (c === 'lrpm') S.launchRpm = v | 0;
  else if (c === 'step') ctl.step(+w[1]);
  else if (c === 'post') {
    const args = (w[1] || '').split('&').filter(x => x).map(kv => { const i = kv.indexOf('='); return i < 0 ? [dec(kv), ''] : [dec(kv.slice(0, i)), dec(kv.slice(i + 1))]; });
    const r = L.configPost(cfg, args, S.rpm === 0);
    if (r.ok) ctl.configChanged();
    out.push('post ' + (r.ok ? 'ok' : 'error ' + r.error));
  } else if (c === 'dump') {
    let on = '';
    for (let k = 2; k < L.CH_COUNT; k++) on += S.chOn[k] ? 1 : 0;
    let pwm = '';
    for (let k = L.CH_LIGHTS; k < L.CH_COUNT; k++) pwm += S.pwmPct[k] + ',';
    let acc = '';
    for (let k = L.CH_LIGHTS; k < L.CH_COUNT; k++) acc += `${L.acceptsRequest(cfg, k) ? 1 : 0}${ctl.wanted(k) ? 1 : 0}`;
    const h2 = n => n.toString(16).toUpperCase().padStart(2, '0'), b = x => x ? 1 : 0;
    out.push(`t=${ctl.now()} on=${on} pwm=${pwm} ls=${S.lsMask} cut=${S.thermalCut ? 1 : 0} acc=${acc} ign=${b(S.ignLatched)} crank=${b(S.cranking)}` +
      ` fanov=${b(S.fanOverride)} launch=${b(S.launchActive)}${b(S.launchArmCan)} flat=${b(S.flatShiftActive)} cut=${S.cutCount}/${h2(S.cutMask)}` +
      ` shift=${b(S.shiftLight)} sleep=${b(S.sleeping)} lr=${S.launchRpm}`);
  }
}
console.log(out.join('\n'));
