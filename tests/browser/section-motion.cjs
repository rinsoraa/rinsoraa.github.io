'use strict';
// Native input on the local release configuration. Check positions during
// the overlap: measuring only after both animations finish misses layout jumps.
const assert = require('node:assert/strict');
const H = require('./harness.cjs');
const base = H.arg('url'), engine = H.arg('browser') || 'chromium';

async function visit(browser, width, reduced) {
  const mobile = width <= 860;
  const p = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile,
    reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block'
  });
  const faults = [];
  p.on('pageerror', e => faults.push(e.message));
  p.setDefaultTimeout(8000);
  const nav = mobile ? '.mobile-nav' : '.top-links';
  const activate = locator => mobile ? locator.tap() : locator.click();
  try {
    await p.route('https://**/*', route => route.abort());
    await p.goto(base + '?releasePreview=1#about');
    await p.waitForFunction(() => document.documentElement.dataset.coverController === 'ready' &&
      document.querySelector('#app.visible') && document.querySelector('#coverStage.art-ready'));
    await p.evaluate(() => document.fonts.ready);
    if (!mobile && !reduced) {
      await p.mouse.move(width / 2, 370);
      await p.evaluate(() => {
        const home = document.getElementById('about');
        window.travel = [];
        window.addEventListener('wheel', () => {
          const start = performance.now();
          function record() {
            window.travel.push(Math.round(home.getBoundingClientRect().top));
            if (performance.now() - start < 750) requestAnimationFrame(record);
          }
          record();
        }, { once: true });
      });
      await p.mouse.wheel(0, -90);
      await p.waitForFunction(() => document.documentElement.dataset.coverState === 'PEEKING');
      await p.waitForFunction(() => !document.getElementById('about').getAnimations().length);
      const positions = await p.evaluate(() => window.travel);
      assert(new Set(positions).size >= 3, 'A single wheel notch should have intermediate frames');
      assert(positions.at(-1) - positions[0] > 30);
      await p.mouse.wheel(0, -900);
      await p.waitForFunction(() => document.documentElement.dataset.coverState === 'REVEALED');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => document.documentElement.dataset.coverState === 'CLOSED' &&
        !document.getElementById('about').getAnimations().length);
    }
    const layout = () => p.evaluate(nav => {
      const bar = document.querySelector('.topbar').getBoundingClientRect();
      const tab = document.querySelector(nav + ' [data-target="blog"]').getBoundingClientRect();
      const buttons = Array.from(document.querySelectorAll(nav + ' button'));
      return [bar.x, bar.y, bar.width, bar.height, tab.x, tab.y,
        Math.max(...buttons.map(b => b.getBoundingClientRect().y)) - tab.y];
    }, nav);
    const start = await layout();
    assert.equal(start.at(-1), 0, 'All five destinations should fit in one row');
    for (const id of ['blog', 'projects', 'moments', 'about']) {
      const button = p.locator(nav + ' [data-target="' + id + '"]');
      await button.evaluate((node, id) => node.addEventListener('click', () => {
        const page = document.getElementById(id);
        const old = document.querySelector('.page-section.leaving');
        window.overlap = {
          exit: old && getComputedStyle(old).position, inert: old?.inert,
          top: page.getBoundingClientRect().top, scrollWidth: document.documentElement.scrollWidth,
          moving: page.getAnimations().length > 0
        };
      }, { once: true }), id);
      await activate(button);
      const first = await p.evaluate(() => window.overlap);
      assert.equal(first.moving, !reduced);
      assert.equal(first.exit, reduced ? null : 'absolute');
      if (!reduced) assert(first.inert);
      assert(first.scrollWidth <= width, 'Motion should fit the viewport');
      await p.waitForFunction(id => document.getElementById(id).classList.contains('active') &&
        !RinsoraHome.AppState.isTransitioning && !document.querySelector('.leaving'), id);
      const end = await p.locator('#' + id).boundingBox();
      assert(Math.abs(first.top - end.y) < 15, 'Outgoing page must not push the next below the fold');
      assert.deepEqual(await layout(), start, 'Changing sections must keep navigation in place');
    }
    await p.evaluate(() => ['blog','projects','moments','about'].forEach(id => RinsoraHome.navigateTo(id)));
    await p.waitForFunction(() => !RinsoraHome.AppState.isTransitioning);
    assert.equal(await p.locator('.page-section.active:not([inert])').count(), 1);
    assert.equal(await p.locator('.page-section.leaving').count(), 0);
    assert.equal(await p.locator('#about.active').count(), 1);
    assert.deepEqual(faults, []);
    console.log(engine, width, reduced ? 'reduced' : 'normal', 'PASS section motion and interruption');
  } finally {
    await p.close();
  }
}

(async () => {
  await H.identity(base);
  const pw = H.playwright();
  const b = await (engine === 'edge' ? pw.chromium.launch({ channel: 'msedge' }) : pw[engine].launch());
  try {
    await visit(b, 1440, false);
    await visit(b, 390, false);
    await visit(b, 390, true);
  } finally { await b.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
