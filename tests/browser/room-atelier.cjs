'use strict';
// Exercise the public homepage and the real WebGL scene on a loopback test server.
const assert = require('node:assert/strict');
const H = require('./harness.cjs');
const base = H.arg('url'), out = H.arg('out'), engine = H.arg('browser') || 'edge';

async function checkCharacterRetry(browser) {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  let models = 0, modules = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/room/room.js') modules++;
  });
  await page.route('https://**/*', route => route.abort());
  await page.route('**/rinsoraneko.glb*', async route => {
    if (++models === 1) return route.abort('connectionreset');
    await gate;
    await route.continue();
  });
  try {
    await page.goto(base + '?releasePreview=1#about');
    await page.click('#heroRoom');
    await page.waitForFunction(() => RinsoraRoom.getState().lastOutcome === 'character-failed' &&
      !heroRoom.disabled && heroRoomStatus.textContent.includes('角色模型'), null, { timeout: 10000 });
    assert.equal(models, 1);
    assert(await page.evaluate(() => !RinsoraRoom.isOpen() && __room.isPaused()));
    const retry = page.waitForRequest('**/rinsoraneko.glb*');
    await page.click('#heroRoom');
    await retry;
    // Cancel and reenter while the new download is still pending.
    await page.keyboard.press('Escape');
    await page.click('#heroRoom');
    release();
    await page.waitForFunction(() => RinsoraRoom.isOpen() && __room.frames() > 0);
    assert.equal(modules, 1);
    assert.equal(models, 2);
    assert.equal(await page.locator('#roomDrawerMount canvas').count(), 1);
    assert.equal(await page.evaluate(() => __room.character.children.length), 1);
    console.log(engine, 'PASS character download recovery');
  } finally {
    release();
    await page.close();
  }
}

async function visit(browser, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 };
  const p = await browser.newPage({
    viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block',
    reducedMotion: mobile ? 'reduce' : 'no-preference'
  });
  const errors = [];
  let loads = 0;
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', message => {
    if (/WebGLProgram: Shader Error|VALIDATE_STATUS false/.test(message.text())) errors.push(message.text());
  });
  p.on('request', request => {
    if (new URL(request.url()).pathname === '/room/room.js') loads++;
  });
  await p.route('https://**/*', route => route.abort());
  const activate = selector => mobile ? p.tap(selector) : p.click(selector);
  const shot = async name => {
    if (out) await p.screenshot({ path: out + '/' + viewport.width + '-' + name + '.png' });
  };
  const enter = async () => {
    await activate('#heroRoom');
    await p.waitForFunction(() => window.RinsoraRoom?.isOpen() && window.__room?.frames() > 0);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'roomUp');
    assert.equal(await p.locator('#roomDrawerMount canvas').count(), 1);
    assert.equal(loads, 1);
  };
  const view = async key => {
    await activate('.room-views [data-view=' + key + ']');
    // Wait for the lens to finish its arc before targeting projected controls.
    await p.waitForFunction(name => {
      const camera = __roomDebug.camera();
      const button = document.querySelector('.room-views [aria-pressed=true]');
      const rect = button.getBoundingClientRect();
      return !camera.moving && camera.view === name && button.dataset.view === name && rect.left >= 0 && rect.right <= innerWidth &&
        rect.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
    }, key);
  };
  try {
    await p.goto(base + '?releasePreview=1#about');
    await p.waitForSelector('#app.visible');
    assert.equal(loads, 0);
    await enter();
    assert.equal(await p.evaluate(() => __roomDebug.camera().view), mobile ? 'bed' : 'wide');
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'roomLight');
    await p.keyboard.press('Shift+Tab');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'roomUp');
    const night = await p.evaluate(() => __room.getNight());
    await activate('#roomLight');
    assert.equal(await p.evaluate(() => __room.getNight()), !night);
    await activate('#roomGuide');
    assert.equal(await p.locator('.room-pin:visible').count(), 0);
    await activate('#roomGuide');
    await view('wide');
    await p.waitForFunction(() => document.querySelectorAll('.room-pin:not([hidden])').length === 5);
    await shot('wide');
    await view('bed');
    await activate('[data-pin=cat]');
    await p.waitForTimeout(300);
    await shot('cat');
    assert(await p.evaluate(() => RinsoraRoom.isOpen()));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => __room.isPaused() && document.activeElement.id === 'heroRoom');
    for (const [key, pin, hash] of [
      ['bed', 'blog', '#blog'], ['bed', 'moments', '#moments'],
      ['desk', 'projects', '#projects'], ['vinyl', 'music', '#museum']
    ]) {
      await enter();
      await view(key);
      const target = '[data-pin=' + pin + ']';
      await activate(mobile ? target + ' span' : target);
      await p.waitForFunction(target => location.hash === target && __room.isPaused(), hash);
      assert.equal(new URL(p.url()).origin, new URL(base).origin);
      assert.equal(await p.locator('audio').count(), 1);
      if (hash === '#museum') {
        await p.waitForFunction(() => window.RinsoraMuseum?.isOpen());
        // The first Escape dismisses the record detail before the exhibition.
        if (await p.evaluate(() => RinsoraMuseum.detailOpen())) {
          await p.keyboard.press('Escape');
          assert(await p.evaluate(() => !RinsoraMuseum.detailOpen() && RinsoraMuseum.isOpen()));
        }
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !RinsoraHome.AppState.museumOpen);
      } else {
        await activate((mobile ? '.mobile-nav' : '.top-links') + ' [data-target=about]');
        await p.waitForFunction(() => RinsoraHome.AppState.currentPage === 'about');
      }
    }
    assert.deepEqual(errors, []);
    console.log(engine, viewport.width, 'PASS');
  } catch (error) {
    console.error(viewport.width, errors, await H.diagnosticState(p));
    await shot('failure');
    throw error;
  } finally {
    await p.close();
  }
}

(async () => {
  if (!['edge', 'chromium'].includes(engine)) throw Error('Use --browser edge or --browser chromium');
  await H.identity(base);
  if (out) H.freshOutput(out);
  const browser = await H.playwright().chromium.launch(engine === 'edge' ?
    { channel: 'msedge' } : { args: ['--enable-unsafe-swiftshader'] });
  try {
    await checkCharacterRetry(browser);
    for (const mobile of [true, false]) await visit(browser, mobile);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
