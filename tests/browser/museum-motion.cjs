'use strict';
// Real browser input, no media playback. Run against serve-browser-check --test-api.
const assert = require('node:assert/strict');
const H = require('./harness.cjs');
const base = H.arg('url');

async function check(browser) {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 }, isMobile: true, hasTouch: true, serviceWorkers: 'block'
  });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(12000);
  await p.route('**/*', route => {
    const r = route.request();
    return r.resourceType() === 'media' || !r.url().startsWith(base) ? route.abort() : route.continue();
  });
  await p.goto(base + '?releasePreview=1#about');
  await p.locator('.top-links [data-museum]').click();
  await p.waitForFunction(() => window.RinsoraMuseum?.isOpen() &&
    getComputedStyle(document.getElementById('mmLoad')).visibility === 'hidden');
  const initial = await p.evaluate(() => {
    window.originalAudio = document.querySelector('audio');
    window.initialSource = originalAudio.src;
    return RinsoraMuseum.selectedIndex();
  });
  const rows = p.locator('.mm-shelf-row');
  const count = await rows.count();
  assert.equal(count, await p.evaluate(() => RinsoraMuseum.records().length));
  assert(count >= 2, 'This interaction test needs at least two records');
  async function selected(index) {
    const expected = (index + count) % count;
    await p.waitForFunction(i => RinsoraMuseum.selectedIndex() === i, expected);
    assert.equal(await rows.nth(expected).getAttribute('aria-current'), 'true');
    assert.equal(await p.locator('.mm-shelf-row[aria-current]').count(), 1);
    assert(await p.evaluate(() => originalAudio === document.querySelector('audio') &&
      originalAudio.src === initialSource && originalAudio.paused));
  }
  await p.mouse.move(440, 420);
  await p.mouse.wheel(0, 145);
  await selected(initial + 1);
  await rows.nth(0).click();
  await selected(0);
  await p.keyboard.press('ArrowUp');
  await selected(count - 1);
  await p.locator('.mm-flip-btn').last().click();
  await selected(0);

  // A resize must not trap the record deck behind the mobile catalogue.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForFunction(() => document.getElementById('mmStage')
    .contains(document.elementFromPoint(176, 310)));
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: 176, y }]
  });
  await touch('touchStart', 310);
  await touch('touchMove', 277);
  await p.waitForTimeout(64);
  await touch('touchMove', 260);
  await touch('touchEnd');
  await selected(1);
  await p.waitForFunction(() => RinsoraMuseum.fan().pos === RinsoraMuseum.fan().to);
  await p.locator('#mmExit').tap();
  await p.waitForFunction(() => !RinsoraMuseum.isOpen() && !document.getElementById('app').inert);
  assert.deepEqual(errors, []);
  console.log('PASS museum wheel, catalogue, keyboard, wraparound, resize, touch and exit');
}

(async () => {
  await H.identity(base);
  const browser = await H.playwright().chromium.launch();
  try { await check(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
