'use strict';
// Run against tools/serve-browser-check.py --test-api. Simulate the mask
// classes in an isolated page so WebGL and museum assets aren't prerequisites.
const assert = require('node:assert/strict');
const H = require('./harness.cjs');
const base = H.arg('url');
const engine = H.arg('browser') || 'chromium';

async function main() {
  await H.identity(base);
  const browser = await H.playwright()[engine].launch({ headless: true });
  try {
    const p = await browser.newPage({
      viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference',
      serviceWorkers: 'block'
    });
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.route('https://**/*', route => route.abort());
    await p.goto(base + '#blog');
    await p.waitForFunction(() => window.RinsoraHome && document.querySelector('#app.visible'));
    await p.evaluate(() => {
      const card = document.querySelector('.blog-card');
      const rect = card.getBoundingClientRect.bind(card);
      const ctx = document.getElementById('starCanvas').getContext('2d');
      const clear = ctx.clearRect.bind(ctx);
      window.probe = {
        reads: 0, draws: 0,
        burst() {
          this.reads = 0;
          for (let i = 0; i < 30; i++) {
            card.dispatchEvent(new PointerEvent('pointermove', {
              bubbles: true, pointerType: 'mouse', clientX: 500 + i, clientY: 222
            }));
          }
        },
        async sample() {
          const start = this.draws;
          for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
          return {
            cursor: document.body.classList.contains('cursor-on'),
            tilt: !!card.style.getPropertyValue('--tx'),
            spot: !!card.style.getPropertyValue('--spot-x'),
            frames: this.draws - start, reads: this.reads
          };
        }
      };
      card.getBoundingClientRect = () => { probe.reads++; return rect(); };
      ctx.clearRect = (...args) => { probe.draws++; return clear(...args); };
    });
    const sample = () => p.evaluate(() => { probe.burst(); return probe.sample(); });
    const paused = { cursor: false, tilt: false, spot: false, frames: 0, reads: 0 };
    const checkActive = async () => {
      await p.waitForFunction(before => probe.draws > before, await p.evaluate(() => probe.draws));
      const { frames, ...state } = await sample();
      assert.deepEqual(state, { cursor: true, tilt: true, spot: true, reads: 1 });
    };
    await checkActive();
    for (const mask of ['room-open', 'museum-open', 'spa-post-open']) {
      await p.evaluate(mask => document.body.classList.add(mask), mask);
      assert.deepEqual(await sample(), paused, mask);
      assert(await p.evaluate(() => ['cursorDot', 'cursorRing', 'ambientGlow'].every(
        id => getComputedStyle(document.getElementById(id)).pointerEvents === 'none'
      )), 'Invisible pointer layers must never intercept room interactions');
      await p.evaluate(mask => document.body.classList.remove(mask), mask);
      await checkActive();
    }
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.waitForFunction(() => document.body.classList.contains('no-tilt'));
    assert.deepEqual(await sample(), paused);
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.waitForFunction(() => !document.body.classList.contains('no-tilt'));
    await checkActive();
    const set = (key, on) => p.evaluate(([key, on]) => RinsoraHome.setEffect(key, on), [key, on]);
    await set('particles', false);
    assert.equal((await sample()).frames, 0);
    await set('cursor', false);
    assert.deepEqual(await sample(), { ...paused, tilt: true, spot: true, reads: 1 });
    await set('tilt', false);
    assert.deepEqual(await sample(), paused);
    await set('cursor', true);
    assert.deepEqual(await sample(), { ...paused, cursor: true });
    await set('particles', true);
    await set('tilt', true);
    await checkActive();
    assert.deepEqual(errors, []);
    console.log('PASS', engine, 'home motion lifecycle, live preferences, pointer coalescing');
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
