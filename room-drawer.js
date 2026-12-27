(function () {
  'use strict';
  var coarse = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  var mobile = coarse || /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent);
  // Explicit ownership: Cover preview owns home pull-up. Buttons still enter this room.
  var previewQuery = new URLSearchParams(location.search);
  var coverOwnsPull = previewQuery.get('ui02') === '1' && previewQuery.get('cover') === '1';
  var labPreview = previewQuery.get('ui02') === '1' && previewQuery.get('lab') === '1';
  var memoryPreview = previewQuery.get('ui02') === '1' && previewQuery.get('memory') === '1';

  ['roomDrawer', 'roomDrawerSpacer', 'roomDrawerMount', 'roomHint', 'roomUp', 'roomCloseBtn', 'roomPullHint', 'roomRotateHint'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });

  // 房间固定在视口里、层级低于主页各层 —— 主页整体下滑时露出来。
  // 关键：完全不改动文档滚动（不再插 100vh 的流内块），因此站点自身的滚动联动逻辑不受影响。
  var section = document.createElement('section');
  section.id = 'roomSection';
  section.setAttribute('aria-label', '空凛的 3D 小窝');
  section.inert = true;
  section.setAttribute('aria-hidden', 'true');
  var mount = document.createElement('div');
  mount.id = 'roomDrawerMount';
  section.appendChild(mount);
  document.body.appendChild(section);

  // 不再把 <html> 内联成固定深色：页面底色交给主题变量 / .scene，
  // 房间自己的 #roomSection 已有独立深色背景，离开房间时不会留下黑边。
  window.__ROOM_OPTIONS__ = { embed: true, root: '#roomDrawerMount', embedClass: false };
  var moduleAttempt = null, moduleNumber = 0, moduleState = 'idle';
  var pendingEntry = null, entryGeneration = 0, lastOutcome = 'idle';
  var messages = {
    waiting: '正在准备房间…',
    'character-failed': '角色模型加载失败，请检查网络后再次点击进入。',
    'resource-failed': '房间资源加载失败，可再次点击进入重试。',
    'parse-failed': '房间脚本无法执行，可再次点击进入重试。',
    'execution-failed': '房间初始化异常，当前页面不能安全重建，请手动刷新后再试。',
    'unverified-module': '房间脚本状态异常，请手动刷新后再试。',
    'resource-timeout': '房间资源仍在加载，本次进入已超时；稍后可再次尝试。',
    'scene-timeout': '场景尚未就绪，本次进入已超时；稍后可再次尝试。',
    available: '房间已准备好，可以再次进入。'
  };
  function publish(outcome) {
    if (outcome) lastOutcome = outcome;
    var root = document.documentElement;
    if (root && root.dataset) {
      root.dataset.roomModule = moduleState;
      root.dataset.roomEntry = pendingEntry ? 'waiting' : open ? 'open' : 'idle';
    }
    if (outcome) {
      var status = document.getElementById('heroRoomStatus');
      if (status) status.textContent = messages[lastOutcome] || '';
    }
    if (pendingEntry && pendingEntry.showingArrival) updateArrival();
  }
  function sceneReady() {
    return !!(window.__room && typeof window.__room.resume === 'function' && window.__room.character && window.__room.character.children && window.__room.character.children.length);
  }
  function stopModulePoll(attempt) {
    clearInterval(attempt.poll); clearTimeout(attempt.pollLimit);
  }
  function failModule(attempt, kind, retryable) {
    if (attempt !== moduleAttempt || attempt.failed) return;
    attempt.failed = true; attempt.failure = kind; attempt.retryable = retryable;
    moduleState = retryable ? 'failed-before-execution' : 'execution-failed';
    stopModulePoll(attempt); syncRoomLifecycle();
    if (retryable && attempt.node.parentNode) attempt.node.parentNode.removeChild(attempt.node);
    if (pendingEntry) finishEntry(pendingEntry, false, kind);
    else publish();
  }
  // A fresh URL is used only after a confirmed pre-execution failure; failed
  // ES-module fetches can remain cached in the browser module map.
  function startModule() {
    if (moduleAttempt && !moduleAttempt.retryable) return;
    var mod = document.createElement('script');
    var attempt = { id: ++moduleNumber, node: mod, executed: false, loaded: false, failed: false, retryable: false };
    mod.type = 'module'; mod.src = '/room/room.js?v=atelier-2&attempt=' + attempt.id;
    moduleAttempt = attempt; moduleState = 'loading';
    mod.addEventListener('error', function () {
      failModule(attempt, attempt.executed ? 'execution-failed' : 'resource-failed', !attempt.executed);
    });
    mod.addEventListener('load', function () {
      if (attempt !== moduleAttempt || attempt.failed) return;
      attempt.loaded = true;
      if (attempt.parseFailed && !attempt.executed) { failModule(attempt, 'parse-failed', true); return; }
      if (!attempt.executed) { failModule(attempt, 'unverified-module', false); return; }
      moduleState = sceneReady() ? 'initialized' : 'waiting-ready';
      if (pendingEntry && pendingEntry.check) pendingEntry.check();
      syncRoomLifecycle(); publish();
      if (!pendingEntry && /timeout$/.test(lastOutcome) && sceneReady()) publish('available');
    });
    attempt.poll = setInterval(function () {
      if (attempt !== moduleAttempt || attempt.failed || syncRoomLifecycle()) stopModulePoll(attempt);
    }, 250);
    attempt.pollLimit = setTimeout(function () { stopModulePoll(attempt); }, 20000);
    publish();
    document.head.appendChild(mod);
  }
  window.addEventListener('rinsora:room-evaluating', function (e) {
    var attempt = moduleAttempt;
    if (!attempt || attempt.failed || e.detail !== attempt.node.src) return;
    attempt.executed = true; moduleState = 'initializing'; publish();
  });
  window.addEventListener('rinsora:room-ready', function (e) {
    var attempt = moduleAttempt;
    if (!attempt || attempt.failed || e.detail !== attempt.node.src) return;
    syncRoomLifecycle();
    if (attempt.loaded && pendingEntry && pendingEntry.check) pendingEntry.check();
  });
  window.addEventListener('error', function (e) {
    var attempt = moduleAttempt;
    if (!attempt || attempt.failed || attempt.loaded || e.filename !== attempt.node.src) return;
    if (!attempt.executed && e.error && e.error.name === 'SyntaxError') attempt.parseFailed = true;
    else if (attempt.executed) failModule(attempt, 'execution-failed', false);
  });
  // The scene is invisible until entry. Both desktop and mobile use the same
  // existing readiness/retry path, avoiding its startup parse and texture cost.

  var hint = document.createElement('div');
  hint.id = 'roomHint';
  hint.innerHTML = '<span>SCROLL UP TO ENTER MY ROOM</span>';
  document.body.appendChild(hint);

  var up = document.createElement('button');
  up.id = 'roomUp';
  up.type = 'button';
  up.setAttribute('aria-label', '回到主页');
  up.tabIndex = -1;
  up.setAttribute('aria-hidden', 'true');
  up.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5V12M8 12l-4-4M8 12l4-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  up.innerHTML += '<span>返回主页</span>';
  document.body.appendChild(up);

  // This small illustration is independent of the renderer, model and textures.
  // Create it only for a cold visit so the entry itself needs no extra request.
  var arrival, arrivalStatus, arrivalCancel;
  function roomIllustration() {
    return `<div class="arrival-art" aria-hidden="true">
      <svg viewBox="0 0 460 356" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="raSky" x2="0" y2="1">
            <stop stop-color="#494478"/><stop offset="1" stop-color="#dc89aa"/>
          </linearGradient>
          <linearGradient id="raWall" x2="0" y2="1">
            <stop stop-color="#bd7063"/><stop offset=".56" stop-color="#ffc686"/><stop offset="1" stop-color="#ac625c"/>
          </linearGradient>
          <linearGradient id="raFloor" x2=".1" y2="1">
            <stop stop-color="#b86657"/><stop offset="1" stop-color="#ffbf80"/>
          </linearGradient>
          <radialGradient id="raLight">
            <stop stop-color="#fff9c2"/><stop offset=".25" stop-color="#ffdf8b" stop-opacity=".7"/>
            <stop offset="1" stop-color="#ffc76b" stop-opacity="0"/>
          </radialGradient>
          <path id="raStar" d="M0-9Q1-1 7 0Q1 1 0 9Q-1 1-7 0Q-1-1 0-9" fill="#ffe7ad"/>
          <g id="raBulb">
            <circle r="15" fill="url(#raLight)"/><circle r="2.6" fill="#fffbdc"/>
          </g>
        </defs>
        <g class="arrival-sparks">
          <use href="#raStar" x="63" y="71"/><use href="#raStar" x="374" y="47"/>
          <use href="#raStar" x="431" y="194"/><use href="#raStar" x="113" y="303"/>
          <path d="M32 175h.1M120 24h.1M173 51h.1M341 311h.1M386 285h.1M432 110h.1" stroke="#ffdfbb" stroke-linecap="round" stroke-width="4"/>
        </g>
        <g class="arrival-cabin" stroke-linejoin="round">
          <!-- Walls, floorboards and bevelled timber base -->
          <path d="M44 108 230 23l186 85v138L230 331 44 246Z" fill="#ffcd93"/>
          <path d="M44 108 230 193v148L44 256Z" fill="#854353"/>
          <path d="M230 193 416 108v148L230 341Z" fill="#572f47"/>
          <path d="M50 112 230 30v130L50 242Z" fill="#c58178"/>
          <path d="m230 30 180 82v130l-180-82Z" fill="url(#raWall)"/>
          <path d="M50 242 230 160l180 82-180 82Z" fill="url(#raFloor)" stroke="#ffca85" stroke-width="2"/>
          <g transform="matrix(1 .455 -1 .455 230 160)">
            <path d="M20 0v180M40 0v180M60 0v180M80 0v180M100 0v180M120 0v180M140 0v180M160 0v180" stroke="#9d504a" opacity=".5"/>
            <path d="M88 68h73v84H88Z" fill="#a4475a"/>
            <path d="M94 74h61v72H94Z" stroke="#f28c79" stroke-width="2"/>
          </g>
          <!-- Moonlit sash window -->
          <g transform="matrix(1 -.455 0 1 50 112)">
            <path fill="#764055" d="M31 15h115v91H31Z"/>
            <path fill="url(#raSky)" d="M37 20h103v79H37Z"/>
            <path d="M37 91 57 72l12 10 18-16 22 21 16-16 15 8v20H37Z" fill="#615087"/>
            <path d="M72 32a12 12 0 1 0 9 18q-15 1-9-18" fill="#fff3bd"/>
            <use href="#raStar" transform="translate(111 42) scale(.66)"/>
            <path d="M87 19v82M36 61h106" stroke="#ffc491" stroke-width="4"/>
            <path d="M25 15h25L40 69l10 34H20l4-33ZM130 15h23l-1 53 5 34h-29l10-34Z" fill="#ec8d90"/>
            <path d="m38 18-6 52 3 31m105-83 6 52-2 31" stroke="#ffb099" stroke-width="5"/>
            <path d="M15 11h146v6H15zm-3 90h151v6H12z" fill="#783851"/>
          </g>
          <!-- Garlands, wall clock and bookshelf -->
          <g transform="matrix(1 .455 0 1 230 30)">
            <path d="M2 8q35 30 79 9t97-8" stroke="#704149" stroke-width="2"/>
            <g class="arrival-glow">
              <use href="#raBulb" x="12" y="15"/><use href="#raBulb" x="34" y="24"/>
              <use href="#raBulb" x="59" y="25"/><use href="#raBulb" x="84" y="16"/>
              <use href="#raBulb" x="111" y="7"/><use href="#raBulb" x="139" y="4"/>
              <use href="#raBulb" x="165" y="6"/>
            </g>
            <circle cx="142" cy="42" r="16" fill="#ffd2a0" stroke="#9a4e4b" stroke-width="4"/>
            <path d="M142 32v10l8 2" stroke="#693b53" stroke-width="2.5" stroke-linecap="round"/>
            <path d="M13 55h48v5H13Z" fill="#874158"/>
            <path d="M19 38h7v17h-7Z" fill="#b75160"/><path d="M26 40h5v15h-5Z" fill="#f6d888"/>
            <path d="M31 35h7v20h-7Z" fill="#6a5169"/><path d="m42 39 6-2 6 16-6 2Z" fill="#6f9b89"/>
          </g>
          <!-- A desk with a tiny dusk landscape on the monitor -->
          <path d="M222 156v37l8 4v-37m112 50v38l8 4v-44m32-14v35l7 4v-43" fill="#69394b"/>
          <path d="M216 152 260 132l133 60-44 20Z" fill="#fed393"/>
          <path d="m216 152 133 60v8l-133-60Z" fill="#a4564b"/>
          <path d="m349 212 44-20v8l-44 20Z" fill="#80404b"/>
          <path d="m293 168 16-7 18 8-16 8Z" fill="#704455"/>
          <g transform="matrix(1 .455 0 1 280 104)">
            <path d="M28 44h8v10h-8Z" fill="#653a4b"/>
            <rect width="64" height="46" rx="3" fill="#4c324f"/>
            <path fill="url(#raSky)" d="M4 4h56v36H4Z"/>
            <circle cx="42" cy="24" r="7" fill="#ffd58f"/>
            <path d="m4 36 18-11 16 9 11-6 11 8v4H4Z" fill="#64456c"/>
          </g>
          <path d="m263 166 9-4 38 17-9 4Z" fill="#fff1c8" stroke="#966264" stroke-width="2"/>
          <path d="M369 176v7l-15 7-15-7v-7l15-6Z" fill="#c76151"/>
          <path d="M354 181v-27" stroke="#734454" stroke-width="4"/>
          <circle class="arrival-glow" cx="354" cy="157" r="37" fill="url(#raLight)"/>
          <path d="M344 141h20l6 16h-32Z" fill="#fff4ba"/>
          <!-- Little bed and a sleeping cat -->
          <path d="m178 143 68 31v38l-68-31Z" fill="#8c4c52" stroke="#eda975" stroke-width="3"/>
          <path d="m72 213 68 31v27l-68-31Z" fill="#914c50"/>
          <path d="m140 244 106-48v27l-106 48Z" fill="#773e4e"/>
          <path d="m72 213 106-48 68 31-106 48Z" fill="#ffdcab"/>
          <path d="m157 170 22-10 51 23-22 10Z" fill="#fff0cf"/>
          <path d="m72 213 69-31 68 31-69 31Z" fill="#a79ad4"/>
          <path d="m72 213 68 31v16l-68-31Z" fill="#8375b0"/>
          <path d="m140 244 69-31v16l-69 31Z" fill="#675b93"/>
          <path d="m130 187 68 31v16" stroke="#edc6d3" stroke-width="5"/>
          <use href="#raStar" transform="translate(150 223) scale(.69)"/>
          <ellipse cx="121" cy="212" rx="21" ry="7" fill="#77517e" opacity=".45"/>
          <ellipse cx="128" cy="204" rx="15" ry="10" fill="#ffe7cd"/>
          <path d="m102 205 2-15 7 6 9-5 1 14q-9 11-19 0" fill="#fff4d7"/>
          <path d="M106 202q2 2 4 0m4 0q2 2 4 0" stroke="#7c4c63" stroke-width="1.5"/>
          <path d="M141 204q1 10-20 8" stroke="#fff6df" stroke-width="5" stroke-linecap="round"/>
          <!-- Heart-backed chair -->
          <path d="M275 236v25m-18-1 18-5 18 5m-18-5-8 11" stroke="#65384b" stroke-width="5" stroke-linecap="round"/>
          <path d="m246 233 32-15 30 14-32 15Z" fill="#f09386"/>
          <path d="m246 233 30 14v6l-30-14Zm30 14 32-15v6l-32 15Z" fill="#8c3d55"/>
          <path d="m245 198 31 14v34l-31-14Z" fill="#cf5b6e" stroke="#f68d83" stroke-width="3"/>
          <path d="m260 231-8-13c-3-9 5-8 8-2 5-4 12 4 8 9Z" fill="#ffdeb5"/>
        </g>
      </svg>
      <span>RINSORA’S ROOM</span>
    </div>`;
  }
  function createArrival() {
    arrival = document.createElement('div');
    arrival.id = 'roomArrival';
    arrival.setAttribute('role', 'dialog');
    arrival.setAttribute('aria-modal', 'true');
    arrival.setAttribute('aria-label', '进入空凛的 3D 小窝');
    arrival.innerHTML = roomIllustration();
    arrivalStatus = document.createElement('p');
    arrivalStatus.setAttribute('role', 'status');
    arrival.appendChild(arrivalStatus);
    arrivalCancel = document.createElement('button');
    arrivalCancel.type = 'button';
    arrivalCancel.id = 'roomArrivalCancel';
    arrivalCancel.innerHTML = up.innerHTML;
    arrivalCancel.addEventListener('click', leaveRoom);
    arrival.appendChild(arrivalCancel);
    arrival.addEventListener('wheel', function (event) { event.stopPropagation(); }, { passive: true });
    document.body.appendChild(arrival);
  }
  function updateArrival() {
    var text = pendingEntry.awaitingPaint ? '正在点亮小窝' :
      moduleState === 'waiting-ready' ? '正在载入角色' :
      moduleState === 'initializing' ? '正在搭建场景' : '正在准备小窝';
    if (arrivalStatus.textContent !== text) arrivalStatus.textContent = text;
  }
  function showArrival(entry) {
    if (!arrival) createArrival();
    entry.showingArrival = true;
    if (background) { backgroundWasInert = background.inert; background.inert = true; }
    arrival.inert = false;
    arrival.setAttribute('aria-hidden', 'false');
    arrival.classList.add('is-loading');
    updateArrival();
    arrivalCancel.focus({ preventScroll: true });
  }
  function dismissArrival(entry, entered) {
    arrival.classList.remove('is-loading');
    arrival.inert = true;
    arrival.setAttribute('aria-hidden', 'true');
    if (entered) return;
    if (background) background.inert = backgroundWasInert;
    if (entry.awaitingPaint) syncRoomLifecycle();
    if (!entry.trigger || entry.restoreFocus === false) return;
    // The hero releases its disabled state when the entry promise settles.
    var generation = entryGeneration;
    setTimeout(function () {
      if (generation !== entryGeneration || open || pendingEntry || !sameScope(entry.scope) || otherInputOwner()) return;
      if ((document.activeElement === document.body || document.activeElement === arrivalCancel) && focusableTarget(entry.trigger)) {
        entry.trigger.focus({ preventScroll: true });
      }
    }, 0);
  }

  var progress = 0, idleTimer = null, open = false, hintSeen = false, ready = false, returnFocus = null, returnScope = null, returnScrollY = 0;
  var background = document.getElementById('app'), backgroundWasInert = false;
  var STEP = 0.055, IDLE_MS = 1000;
  var hintTimer = null, hintResetTimer = null;

  // 3D 场景常驻在 z-index:-1 的视口层里；用户没进房间时它不应该继续 60fps 渲染。
  // 这里把「抽屉状态」翻译成 __room.pause()/resume()，等模块 ready 后执行一次初始暂停。
  function syncRoomLifecycle() {
    if (!window.__room || typeof window.__room.pause !== 'function') return false;
    if (open || (pendingEntry && pendingEntry.awaitingPaint)) window.__room.resume();
    else window.__room.pause();
    return true;
  }

  // 开屏 / 欢迎页期间：既不允许进入房间，也不显示进度
  function welcomeVisible() {
    var ids = ['welcomeScreen', 'bootScreen'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (!el) continue;
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      if (el.classList.contains('done') || el.classList.contains('hidden')) continue;
      var r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return true;
      if (r.height > window.innerHeight * 0.5) return true;
    }
    return false;
  }

  function render() {
    hint.style.setProperty('--p', progress.toFixed(4));
    hint.classList.toggle('is-on', progress > 0.002);
    document.body.style.setProperty('--p', progress.toFixed(4));
    up.classList.toggle('is-on', open);
    section.inert = !open;
    section.setAttribute('aria-hidden', String(!open));
    up.tabIndex = open ? 0 : -1;
    up.setAttribute('aria-hidden', String(!open));
  }
  function reset() { clearTimeout(idleTimer); idleTimer = null; progress = 0; render(); }

  // Lab owns list/detail/media scrolling, including before its async bootstrap
  // has finished. Do not change the legacy non-Lab column gesture contract.
  function otherInputOwner(event) {
    var memoryDetail = document.getElementById('memoryDetail');
    var moments = document.getElementById('moments');
    var detail = document.getElementById('labDetail');
    var lightbox = document.getElementById('labLightbox');
    var settings = document.getElementById('settingsPanel');
    var projects = document.getElementById('projects');
    var page = window.RinsoraHome && window.RinsoraHome.AppState;
    var hash = String(location.hash || '');
    if (document.body.classList.contains('memory-detail-open') || (memoryDetail && memoryDetail.open)) return true;
    if (memoryPreview && ((page && page.currentPage === 'moments') || (moments && moments.classList.contains('active')) || /^#moments$/i.test(hash))) return true;
    if (document.body.classList.contains('lab-detail-open') || (detail && detail.open) || (lightbox && lightbox.open)) return true;
    if (labPreview && ((page && page.currentPage === 'projects') || (projects && projects.classList.contains('active')) || /^#(?:projects|\/lab\/.*)$/i.test(hash))) return true;
    if (document.body.classList.contains('museum-open') || document.body.classList.contains('spa-post-open') || (settings && settings.classList.contains('open'))) return true;
    var target = event && event.target;
    return !!(target && target.closest && target.closest('#creativeLab, #labDetail, #labLightbox, #memoryGalleryMount, #memoryDetail, #settingsPanel, .spa-post, #mmScene'));
  }
  function gestureUnavailable(event) {
    return coverOwnsPull || mobile || otherInputOwner(event) || welcomeVisible();
  }
  function scope() {
    var state = window.RinsoraHome && window.RinsoraHome.AppState;
    var ids = ['labDetail', 'labLightbox', 'memoryDetail', 'settingsPanel'];
    return { page: state && state.currentPage, hash: location.hash,
      owners: ['museum-open', 'spa-post-open', 'lab-detail-open', 'memory-detail-open'].map(function (c) { return document.body.classList.contains(c); }).join(',') +
        ids.map(function (id) { var el = document.getElementById(id); return !!(el && (el.open || el.classList.contains('open'))); }).join(',') };
  }
  function sameScope(saved) {
    var current = scope();
    return !!saved && saved.page === current.page && saved.hash === current.hash && saved.owners === current.owners;
  }
  function focusableTarget(el) {
    if (!el || !el.isConnected || el.disabled || el.hidden || !el.focus || el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
    var css = getComputedStyle(el);
    return css.display !== 'none' && css.visibility !== 'hidden' && el.getClientRects().length > 0;
  }
  function finishEntry(entry, result, outcome) {
    if (entry.done) return;
    entry.done = true; clearTimeout(entry.timer);
    if (pendingEntry === entry) {
      pendingEntry = null;
      if (entry.showingArrival) dismissArrival(entry, result);
      if (!result && entry.source === 'gesture') reset();
      publish(outcome || (result ? 'entered' : 'cancelled'));
    }
    entry.resolve(result);
  }
  function relinquishGesture() {
    clearTimeout(hintTimer); clearTimeout(hintResetTimer);
    hintTimer = hintResetTimer = null; hintSeen = true;
    if (pendingEntry && pendingEntry.source === 'gesture') {
      entryGeneration++; finishEntry(pendingEntry, false);
    }
    reset();
  }
  function syncGestureOwnership() {
    if (open && !sameScope(returnScope)) {
      leaveRoom({ restoreFocus: false, restoreScroll: false });
    }
    if (pendingEntry && !sameScope(pendingEntry.scope)) {
      entryGeneration++; finishEntry(pendingEntry, false, 'cancelled'); reset();
    }
    if (!open && gestureUnavailable()) relinquishGesture();
  }

  function bump(d) {
    progress = Math.max(0, Math.min(1, progress + d));
    render();
    if (progress >= 1) { enterRoom('gesture'); return; }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { reset(); hintSeen = true; }, IDLE_MS);
  }
  function revealRoom(entry) {
    clearTimeout(idleTimer);
    returnFocus = entry.trigger;
    returnScope = entry.scope;
    returnScrollY = window.scrollY;
    // Tab can scroll the Hero into view. Start the viewport-sized drawer at the
    // top, then restore this reading position on exit, so the sheet clears it.
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (background && !entry.showingArrival) { backgroundWasInert = background.inert; background.inert = true; }
    open = true; hintSeen = true; progress = 0;
    document.body.classList.toggle('room-from-arrival', !!entry.showingArrival);
    document.body.classList.add('room-open');
    syncRoomLifecycle();
    render();
    up.focus({ preventScroll: true });
  }
  function leaveRoom(options) {
    options = options || {};
    entryGeneration++;
    if (pendingEntry) {
      pendingEntry.restoreFocus = options.restoreFocus;
      finishEntry(pendingEntry, false);
    }
    clearTimeout(idleTimer); idleTimer = null;
    var wasOpen = open;
    open = false;
    if (wasOpen && background) background.inert = backgroundWasInert;
    document.body.classList.remove('room-open');
    document.body.classList.remove('room-from-arrival');
    syncRoomLifecycle();
    progress = 0;
    render();
    if (wasOpen && options.restoreScroll !== false && sameScope(returnScope)) window.scrollTo({ top: returnScrollY, behavior: 'instant' });
    if (wasOpen && options.restoreFocus !== false && !otherInputOwner()) {
      var target = sameScope(returnScope) && focusableTarget(returnFocus) ? returnFocus : document.getElementById('sectionTitle');
      if (focusableTarget(target)) {
        if (target !== returnFocus) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      } else if (document.activeElement === up) up.blur();
    } else if (wasOpen && document.activeElement === up) up.blur();
    returnFocus = returnScope = null;
    publish('closed');
  }
  function enterRoom(source, options) {
    options = options || {};
    if (welcomeVisible() || document.body.classList.contains('museum-open')) return Promise.resolve(false);
    if (source === 'gesture' && gestureUnavailable()) { relinquishGesture(); return Promise.resolve(false); }
    if (source !== 'gesture' && window.RinsoraHome && window.RinsoraHome.closeSettings) window.RinsoraHome.closeSettings({ restoreFocus: false });
    if (open) return Promise.resolve(true);
    if (pendingEntry) {
      // A real button click can intentionally adopt an already-loading gesture.
      if (source !== 'gesture' && pendingEntry.source === 'gesture') {
        pendingEntry.source = 'explicit'; pendingEntry.trigger = options.trigger || document.activeElement;
        pendingEntry.scope = scope();
      }
      return pendingEntry.promise;
    }
    if (moduleAttempt && moduleAttempt.failed && (!moduleAttempt.retryable || source === 'gesture')) {
      reset(); publish(moduleAttempt.failure); return Promise.resolve(false);
    }
    clearTimeout(idleTimer); idleTimer = null;
    var entry = { source: source === 'gesture' ? 'gesture' : 'explicit', generation: entryGeneration, timer: null, done: false,
      trigger: source === 'gesture' ? null : options.trigger || document.activeElement, scope: scope() };
    entry.promise = new Promise(function (resolve) { entry.resolve = resolve; });
    pendingEntry = entry;
    if (!sceneReady() || window.__room.frames?.() === 0) showArrival(entry);
    publish('waiting');
    startModule();
    if (moduleAttempt && moduleAttempt.loaded && window.__room && window.__room.characterLoadFailed) {
      window.__room.retryCharacter();
    }
    var started = Date.now();
    function check() {
      if (entry.done) return;
      clearTimeout(entry.timer);
      if (entry !== pendingEntry || entry.generation !== entryGeneration || !sameScope(entry.scope) || welcomeVisible() || document.body.classList.contains('museum-open') || (entry.source === 'gesture' && gestureUnavailable())) {
        finishEntry(entry, false); return;
      }
      if (moduleAttempt && moduleAttempt.failed) { finishEntry(entry, false, moduleAttempt.failure); return; }
      if (moduleAttempt && moduleAttempt.loaded && window.__room && window.__room.characterLoadFailed) {
        finishEntry(entry, false, 'character-failed'); return;
      }
      if (moduleAttempt && moduleAttempt.loaded && sceneReady()) {
        moduleState = 'initialized'; stopModulePoll(moduleAttempt);
        // Model parsing finishes before the first shader compilation. Keep the
        // illustration over the viewport until the renderer has drawn a frame.
        if (window.__room.frames?.() !== 0) {
          section.classList.add('room-ready');
          revealRoom(entry); finishEntry(entry, true); return;
        }
        if (!entry.awaitingPaint) {
          entry.awaitingPaint = true;
          syncRoomLifecycle(); publish();
        }
      }
      if (Date.now() - started >= 20000) { finishEntry(entry, false, moduleAttempt && moduleAttempt.loaded ? 'scene-timeout' : 'resource-timeout'); return; }
      entry.timer = setTimeout(check, 100);
    }
    entry.check = check; check();
    return entry.promise;
  }
  window.RinsoraRoom = {
    enter: function (options) { return enterRoom('explicit', options); }, leave: leaveRoom, isOpen: function () { return open; },
    getState: function () { return { moduleState: moduleState, attempt: moduleNumber,
      executed: !!(moduleAttempt && moduleAttempt.executed), loaded: !!(moduleAttempt && moduleAttempt.loaded),
      pending: !!pendingEntry, source: pendingEntry && pendingEntry.source, lastOutcome: lastOutcome,
      failure: moduleAttempt && moduleAttempt.failure || null, canRetryModule: !!(moduleAttempt && moduleAttempt.retryable),
      message: messages[lastOutcome] || '' }; }
  };
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' || /^[1-4]$/.test(e.key)) leaveRoom(); });
  window.addEventListener('hashchange', function () { leaveRoom({ restoreFocus: false, restoreScroll: false }); });

  // 手势：页面顶端（scrollY<=2）+ 向上滚 → 累积进度环 → 满则主页整体下滑露出房间
  window.addEventListener('wheel', function (e) {
    if (gestureUnavailable(e)) { relinquishGesture(); return; }
    if (e.defaultPrevented || e.ctrlKey || e.cancelable === false || !e.deltaY || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY)) return;
    if (open) { e.preventDefault(); return; }         // 房间内滚轮不返回
    if (e.deltaY > 0) { if (progress > 0) { e.preventDefault(); document.body.classList.remove('room-pulling'); bump(-STEP * 0.8); } return; }
    if (window.scrollY > 2) return;
    e.preventDefault();
    bump(STEP);
  }, { passive: false });

  var lastY = null;
  window.addEventListener('touchstart', function (e) { lastY = e.touches[0].clientY; }, { passive: true });
  window.addEventListener('touchmove', function (e) {
    if (gestureUnavailable(e)) { lastY = null; relinquishGesture(); return; }
    if (open) { e.preventDefault(); return; }
    if (lastY == null) return;
    var dy = e.touches[0].clientY - lastY;
    if (dy > 0 && window.scrollY <= 2) {
      e.preventDefault(); lastY = e.touches[0].clientY;
        bump(dy / 460);
    }
  }, { passive: false });
  window.addEventListener('touchend', function () { lastY = null; }, { passive: true });

  up.addEventListener('click', leaveRoom);
  // The return button lives outside the negative-stacking-context scene.
  // Keep Tab inside the visible controls even when a camera hides some pins.
  window.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.key !== 'Tab' || e.altKey || e.metaKey || e.ctrlKey) return;
    if (pendingEntry && pendingEntry.showingArrival) {
      e.preventDefault(); arrivalCancel.focus({ preventScroll: true }); return;
    }
    if (!open) return;
    var controls = [up].concat(Array.from(section.querySelectorAll('button')).filter(focusableTarget));
    var index = controls.indexOf(document.activeElement);
    var next = (index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
    e.preventDefault();
    controls[index < 0 ? 0 : next].focus({ preventScroll: true });
  });

  // pushState does not emit hashchange. Observe only the few ownership surfaces,
  // not the whole animated DOM, and cancel gesture requests before late readiness.
  if (typeof MutationObserver === 'function') {
    var ownershipObserver = new MutationObserver(syncGestureOwnership);
    [document.body, document.getElementById('about'), document.getElementById('blog'), document.getElementById('projects'), document.getElementById('moments'), document.getElementById('settingsPanel')].forEach(function (el) {
      if (el) ownershipObserver.observe(el, { attributes: true, attributeFilter: ['class'] });
    });
  }

  // 站点导航点击：站点会把滚动拉回顶部。房间在层级下方且文档没有偏移，
  // 因此这里无需再做任何校准，也不会出现「进一半再弹回」。
  document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document.body) {
      if (t.getAttribute && (t.getAttribute('data-target') || t.getAttribute('data-museum'))) { leaveRoom({ restoreFocus: false, restoreScroll: false }); return; }
      t = t.parentNode;
    }
  }, true);

  // 房间显形：等欢迎页真正离开后再显示，避免进站闪一次房间
  var tick = setInterval(function () {
    if (ready || welcomeVisible()) return;
    ready = true;
    section.classList.add('room-ready');
    clearInterval(tick);
  }, 200);
  setTimeout(function () { if (!ready) { ready = true; section.classList.add('room-ready'); clearInterval(tick); } }, 12000);

  hintTimer = setTimeout(function () {
    hintTimer = null;
    if (gestureUnavailable()) { relinquishGesture(); return; }
    if (hintSeen) return;
    // ⚠️ 必须 > 0.002：render() 的显隐判据是 progress > 0.002，写 0.002 时这段是死代码（环永不出现）。
    // 收回时若用户已经开始滚动（progress 已涨过 0.06），就不要清掉他的进度。
    progress = 0.06; render();
    hintResetTimer = setTimeout(function () { hintResetTimer = null; if (!open && progress <= 0.061) reset(); hintSeen = true; }, 1600);
  }, 1600);

  window.addEventListener('room:hotspot', function (e) {
    var d = e.detail || {};
    // The drawer owns routing. Do not also let the scene navigate the window.
    if (e.cancelable) e.preventDefault();
    if (d.id === 'music') {
      var mb = document.querySelector('[data-museum]');
      if (mb) { mb.click(); return; }
      if (d.url) location.href = d.url;
      return;
    }
    leaveRoom();
    var generation = entryGeneration;
    setTimeout(function () {
      if (generation !== entryGeneration || pendingEntry || open || otherInputOwner()) return;
      var btn = document.querySelector('[data-target="' + d.id + '"]');
      if (btn) { btn.click(); return; }
      if (d.url && d.url.charAt(0) === '#') {
        var el = document.querySelector(d.url);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620);
  });

  render();
  syncGestureOwnership();
})();
