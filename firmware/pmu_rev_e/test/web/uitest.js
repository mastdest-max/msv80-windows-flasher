const {chromium} = require('playwright');
(async () => {
  const b = await chromium.launch();
  const results = [];
  const ok = (c, m) => { results.push((c ? 'PASS ' : 'FAIL ') + m); };
  for (const vp of [{name: 'phone', width: 390, height: 844}, {name: 'desktop', width: 1280, height: 900}]) {
    const p = await b.newPage({viewport: {width: vp.width, height: vp.height}});
    const errs = [];
    p.on('pageerror', e => errs.push('pageerror: ' + e.message));
    p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto('http://127.0.0.1:8765/config');
    await p.waitForTimeout(800);
    const tabs = await p.$$eval('#tabs button, nav button', bs => bs.map(x => x.textContent.trim()));
    ok(tabs.length >= 4, `${vp.name}: tabs shown (${tabs.join(', ')})`);
    for (const t of tabs) {
      await p.click(`text=${t}`);
      await p.waitForTimeout(200);
      const n = await p.$$eval('#m input, #m select', xs => xs.length);
      ok(n > 0 || /backup/i.test(t), `${vp.name}: tab "${t}" renders ${n} fields`);
      await p.screenshot({path: `${vp.name}-${t.replace(/\W+/g, '_')}.png`, fullPage: true});
    }
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    ok(!overflow, `${vp.name}: no horizontal overflow`);
    ok(errs.length === 0, `${vp.name}: no JavaScript errors ${errs.join(' | ')}`);
    await p.close();
  }
  // save flow: wrong PIN, then a valid change, then an invalid one
  const p = await b.newPage({viewport: {width: 390, height: 844}});
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:8765/config'); await p.waitForTimeout(600);
  const tabs = await p.$$eval('#tabs button, nav button', bs => bs.map(x => x.textContent.trim()));
  const settingsTab = tabs.find(t => /setting/i.test(t)) || tabs[tabs.length - 2];
  await p.click(`text=${settingsTab}`); await p.waitForTimeout(200);
  const launch = await p.$('[data-id="1"], #p1, input[name="p1"]');
  ok(!!launch, 'settings: launch rpm field found');
  await p.fill('#pin', '0000');
  if (launch) await launch.fill('5000');
  await p.click('button:has-text("Apply and save")'); await p.waitForTimeout(500);
  let msg = await p.textContent('#msg');
  ok(/pin/i.test(msg), `wrong PIN rejected: "${msg.trim()}"`);
  await p.fill('#pin', '1234'); await p.click('button:has-text("Apply and save")'); await p.waitForTimeout(500);
  msg = await p.textContent('#msg');
  const after = await (await fetch('http://127.0.0.1:8765/cfg')).json();
  ok(after.p['1'] === 5000, `valid change saved: launch rpm now ${after.p['1']} (message "${msg.trim()}")`);
  await p.waitForTimeout(400);
  const launch2 = await p.$('[data-id="1"]');
  if (launch2) await launch2.fill('99999');
  await p.click('button:has-text("Apply and save")'); await p.waitForTimeout(500);
  msg = await p.textContent('#msg');
  const after2 = await (await fetch('http://127.0.0.1:8765/cfg')).json();
  ok(after2.p['1'] === 5000 && /range|invalid|error/i.test(msg), `out-of-range value refused: "${msg.trim()}"`);
  ok(errs.length === 0, 'save flow: no JavaScript errors ' + errs.join(' | '));
  // ---- Files tab: firmware update and logs
  const fs = require('fs');
  const q = await b.newPage({viewport: {width: 390, height: 844}, acceptDownloads: true});
  const ferrs = []; q.on('pageerror', e => ferrs.push(e.message)); q.on('dialog', d => d.accept());
  await q.goto('http://127.0.0.1:8765/config'); await q.waitForTimeout(500);
  await q.click('nav button:has-text("Files")'); await q.waitForTimeout(500);
  let txt = await q.textContent('#m');
  ok(/Running: pmu_rev_e mock/.test(txt) && /LOG001\.CSV/.test(txt) && /LOG002\.CSV \(now\)/.test(txt), 'files: version and the 3 logs listed, current one marked');
  await q.screenshot({path: 'phone-Files.png', fullPage: true});
  await q.fill('#pin', '0000');
  await q.click('#lgc label:has-text("LOG001.CSV") button:has-text("Download")'); await q.waitForTimeout(400);
  let m = await q.textContent('#msg'); ok(/not downloaded: wrong pin/i.test(m), `download with a wrong PIN refused: "${m.trim()}"`);
  await q.fill('#pin', '1234');
  const [dl] = await Promise.all([q.waitForEvent('download'), q.click('#lgc label:has-text("LOG001.CSV") button:has-text("Download")')]);
  const pth = await dl.path(); const body = fs.readFileSync(pth, 'utf8');
  ok(dl.suggestedFilename() === 'LOG001.CSV' && body.startsWith('ms,rpm') && body.split('\n').length > 3000, `log downloaded: ${dl.suggestedFilename()}, ${body.length} bytes`);
  ok(!(await q.$('#lgc label:has-text("LOG002.CSV") button:has-text("Delete")')), 'files: the log being written has no Delete button');
  await q.click('#lgc label:has-text("LOG000.CSV") button:has-text("Delete")'); await q.waitForTimeout(500);
  txt = await q.textContent('#m'); m = await q.textContent('#msg');
  ok(!/LOG000/.test(txt) && /Deleted 1 log/.test(m), `one log deleted: "${m.trim()}"`);
  // firmware upload: wrong PIN, wrong file, then the real compiled image
  const fwBin = process.env.FW_BIN;
  fs.writeFileSync('/tmp/not-pmu.bin', Buffer.alloc(200000, 7));
  await q.fill('#pin', '0000'); await q.setInputFiles('#fwf', fwBin); await q.click('button:has-text("Install update")'); await q.waitForTimeout(1500);
  m = await q.textContent('#msg'); ok(/not installed: wrong pin/i.test(m), `update with a wrong PIN refused: "${m.trim()}"`);
  await q.fill('#pin', '1234'); await q.setInputFiles('#fwf', '/tmp/not-pmu.bin'); await q.click('button:has-text("Install update")'); await q.waitForTimeout(1500);
  m = await q.textContent('#msg'); ok(/isn't M50 PMU firmware/i.test(m), `a file without the PMU marker refused: "${m.trim()}"`);
  await q.setInputFiles('#fwf', fwBin); await q.click('button:has-text("Install update")'); await q.waitForTimeout(2500);
  m = await q.textContent('#msg'); const w = await q.$eval('#pb', e => e.style.width);
  ok(/updated/i.test(m) && w === '100%', `real firmware image accepted, progress ${w}: "${m.trim()}"`);
  // locked while the ignition is on
  await fetch('http://127.0.0.1:8765/test/park', {method: 'POST', body: '0'});
  await q.goto('http://127.0.0.1:8765/config'); await q.waitForTimeout(400);
  await q.click('nav button:has-text("Files")'); await q.waitForTimeout(500);
  const dis = await q.$eval('button:has-text("Install update")', e => e.disabled);
  txt = await q.textContent('#m');
  ok(dis && /locked/.test(txt), 'files: update and downloads locked with the ignition on');
  await q.screenshot({path: 'phone-Files-locked.png', fullPage: true});
  ok(ferrs.length === 0, 'files: no JavaScript errors ' + ferrs.join(' | '));
  await b.close();
  console.log(results.join('\n'));
})();
