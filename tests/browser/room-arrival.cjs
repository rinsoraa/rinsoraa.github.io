'use strict';
// Hold each real local resource separately. The overlay must survive module
// evaluation and model loading, and only hand off after the first WebGL frame.
const assert = require('node:assert/strict');
const H = require('./harness.cjs');
const base = H.arg('url'), out = H.arg('out'), engine = H.arg('browser') || 'chromium';

function hold(page, pattern) {
  let release, requested;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = new Promise(resolve => { requested = resolve; });
  const ready = page.route(pattern, async route => {
    requested();
    await gate;
    await route.continue();
  });
  return { ready, release, seen };
}

async function visit(browser, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 };
  const p = await browser.newPage({
    viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
    reducedMotion: mobile ? 'reduce' : 'no-preference'
  });
  const activate = selector => mobile ? p.tap(selector) : p.click(selector);
  const moduleGate = hold(p, '**/room/room.js*');
  const modelGate = hold(p, '**/rinsoraneko.glb*');
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await Promise.all([moduleGate.ready, modelGate.ready]);
    await p.route('https://**/*', route => route.abort());
    await p.goto(base + '?releasePreview=1#about');
    await p.waitForSelector('#app.visible');
    await activate('#heroRoom');
    await H.bounded(moduleGate.seen, 8000, 'Room module request');
    await p.waitForFunction(() => getComputedStyle(roomArrival).opacity === '1');
    assert(await p.evaluate(() => app.inert && !RinsoraRoom.isOpen() && !roomArrival.inert &&
      document.activeElement === roomArrivalCancel && roomArrival.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))));
    const animating = await p.evaluate(() => roomArrival.querySelector('.arrival-cabin').getAnimations().length > 0);
    assert.equal(animating, !mobile, 'Respect reduced motion throughout the wait');
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'roomArrivalCancel');
    if (out) await p.screenshot({ path: out + '/' + viewport.width + '-arrival.png' });
    if (mobile) await activate('#roomArrivalCancel');
    else await p.keyboard.press('Escape');
    await p.waitForFunction(() => !app.inert && !heroRoom.disabled && document.activeElement === heroRoom);
    moduleGate.release();
    await H.bounded(modelGate.seen, 15000, 'Room model request');
    await p.waitForFunction(() => RinsoraRoom.getState().moduleState === 'waiting-ready');
    assert(await p.evaluate(() => !RinsoraRoom.getState().pending && !RinsoraRoom.isOpen() && __room.isPaused()));
    await activate('#heroRoom');
    await p.waitForFunction(() => roomArrival.querySelector('[role=status]').textContent.includes('角色') &&
      getComputedStyle(roomArrival).opacity === '1');
    await p.evaluate(() => {
      window.arrivals = [];
      new MutationObserver(() => {
        arrivals.push({ loading: roomArrival.classList.contains('is-loading'), frames: __room.frames() });
      }).observe(roomArrival, { attributeFilter: ['class'] });
    });
    modelGate.release();
    await p.waitForFunction(() => RinsoraRoom.isOpen());
    assert(await p.evaluate(() => arrivals.some(state => !state.loading) &&
      arrivals.every(state => state.loading || state.frames > 0)), 'Never uncover an unpainted scene');
    await p.waitForFunction(() => getComputedStyle(roomArrival).visibility === 'hidden');
    assert(await p.evaluate(() => roomArrival.inert && document.activeElement === roomUp && app.inert));
    await activate('#roomUp');
    await p.waitForFunction(() => !app.inert && document.activeElement === heroRoom && __room.isPaused());
    await p.evaluate(() => { arrivals.length = 0; });
    await activate('#heroRoom');
    await p.waitForFunction(() => RinsoraRoom.isOpen());
    assert(await p.evaluate(() => !arrivals.some(state => state.loading) && RinsoraRoom.getState().attempt === 1),
      'Warm re-entry should reuse the painted scene without a loader');
    assert.deepEqual(errors, []);
    console.log(engine, viewport.width, 'PASS cold arrival, cancel, late module, first frame, warm re-entry');
  } finally {
    moduleGate.release();
    modelGate.release();
    await p.close();
  }
}

(async () => {
  await H.identity(base);
  if (out) H.freshOutput(out);
  const browser = await H.playwright().chromium.launch(engine === 'edge' ?
    { channel: 'msedge' } : { args: ['--enable-unsafe-swiftshader'] });
  try {
    await visit(browser, false);
    await visit(browser, true);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
