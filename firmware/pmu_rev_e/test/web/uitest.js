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
  await b.close();
  console.log(results.join('\n'));
})();
