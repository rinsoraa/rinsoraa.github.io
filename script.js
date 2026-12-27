/* ============================================================
   空凛 · Rinsora 的小窝 —— 首页界面层（V3）
   ------------------------------------------------------------
   这一份脚本只负责「界面层」，不碰任何数据层。职责划分：

     AppState            当前分栏 / 上一个分栏 / 是否在转场中
     navigateTo(page)    唯一的分栏入口（转场也在这里编排）
     initTheme()         主题引擎（data-theme × 明暗 × 色相）
     initNavigation()    极坐标扇形导航 + hash 路由
     initMoments()       碎碎念时间线
     initClock()         世界时钟（今日 / 本周 / 本月 / 今年）
     initSettings()      设置抽屉（外观 / 特效 / 关于）
     initEffects()       星尘 / 光标 / 涟漪 / 卡片倾斜
     initReveal()        滚动进场（IntersectionObserver）
     initPageTransitions()  跨文档转场遮罩
     initA11y()          键盘与焦点
     initPage()          页面级初始化（跨文档转场后也调它）

   数据层仍在各自的文件里：
     播放器（音乐 + 歌词）→ music.js
     项目树               → projects.js
     添加音乐弹窗         → music-upload.js
     碎碎念数据           → moments-data.js
   通过 window.RinsoraHome 对外暴露少量接口。
   ============================================================ */
(() => {
  'use strict';

  /* ---------------------------------------------------- 小工具 ---- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const store = {
    get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* 隐私模式下忽略 */ } }
  };
  const session = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  };
  const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const pointerQuery = window.matchMedia?.('(pointer: fine)');
  const reduceMotion = () => !!motionQuery?.matches;
  const rAF2 = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------------------------------------------------- 元素引用 ---- */
  const html = document.documentElement;
  const body = document.body;
  const welcome = $('#welcomeScreen');
  const app = $('#app');
  const landingPlayer = $('#landingPlayer');
  const floatingPlayer = $('#floatingPlayer');
  const enterBtn = $('#enterBtn');
  const navWrap = $('#avatarNavWrap');
  const avatarButton = $('#avatarButton');
  const radialNav = $('#radialNav');
  const themeBtn = $('#themeBtn');
  const themeLabel = $('#themeLabel');
  const settingsPanel = $('#settingsPanel');
  const settingsMask = $('#settingsMask');
  const pageProgress = $('#pageProgress');
  const boot = $('#bootScreen');
  /* Room Reveal 入场动画的两件套：光晕扩散层 + 粒子轨迹画布。
     都挂在 body 上（.app 之外），绝不参与 .app 的层叠 / 包含块。 */
  const roomReveal = $('#roomReveal');
  const entryCanvas = $('#entryParticles');
  /* 站内看文章的浮层（不换文档 → 音乐不断），逻辑见下面「站内打开文章」一节 */
  const spaPost = $('#spaPost');
  const spaPostView = $('#spaPostView');
  const spaPostBody = $('#spaPostBody');

  const THEMES = ['candy', 'sunset', 'lavender', 'mint', 'night'];
  /* 旧代码 / 回归装置还在用 pal-xxx 这套类名，映射表负责两边都写 */
  const PALETTE_OF = { candy: 'candy', sunset: 'sunset', lavender: 'lilac', lilac: 'lilac', mint: 'mint' };
  const PALETTES = ['candy', 'sunset', 'lilac', 'mint'];

  // 只暂停首页装饰，房间、展厅和文章各自管理自身交互。
  const homeCovered = () => html.dataset.roomEntry === 'waiting' ||
    body.matches('.room-open,.museum-open,.spa-post-open');
  let covered = homeCovered();
  const motionPaused = () => covered || document.hidden || reduceMotion();

  /* ============================================================
     AppState —— 页面状态机
     ------------------------------------------------------------
     以前分栏切换就是「给旧的摘 .active、给新的加 .active」，
     一瞬间就切完了，没有任何状态可查，也没法阻止连点造成的错乱。
     现在把「当前在哪、从哪来、是不是正在转场」显式记下来。
     ============================================================ */
  const AppState = {
    currentPage: 'about',
    previousPage: null,
    isEntering: false,
    entered: false,
    isTransitioning: false,
    museumOpen: false,      /* 是否在「音乐博物馆」浮层里（见下面 enterMuseum 区块） */
    theme: 'candy',
    effects: {}
  };

  /* ---------------------------------------------------- 状态 ---- */
  const state = {
    section: 'about',
    museumOpen: false,      /* 与 AppState.museumOpen 同步维护，见 enterMuseum */
    night: store.get('rinsora-theme') === 'night',
    palette: (() => {
      const p = store.get('rinsora-palette', 'candy');
      return PALETTES.indexOf(p) === -1 ? 'candy' : p;
    })(),
    hue: Number(store.get('rinsora-hue', '0')) || 0,
    effects: {
      particles: store.get('rinsora-effect-particles', 'on') !== 'off',
      cursor: store.get('rinsora-effect-cursor', 'on') !== 'off',
      tilt: store.get('rinsora-effect-tilt', 'on') !== 'off',
      ripple: store.get('rinsora-effect-ripple', 'on') !== 'off',
      aurora: store.get('rinsora-effect-aurora', 'on') !== 'off',
      decor: store.get('rinsora-effect-decor', 'on') !== 'off'
    }
  };

  /* ---------------------------------------------------- 开屏 ---- */
  /* 进度条现在吃**真实加载**：资源没就绪（window load 没到）之前最多爬到 90%，
     load 事件到了才放行到 100%。快网络下这段就是「最短仪式感」（BOOT_MIN_MS），
     慢网络下它如实反映加载，不再是与加载无关的假进度。
     回访（本会话里已经看过一次开屏，head 内联脚本在首帧就挂了 .no-boot）
     和直达分栏的访客整段跳过 —— 见下面的 skipBoot 分支。 */
  let bootPct = 0;
  const BOOT_MIN_MS = 700;
  const nowMs = () => (window.performance && performance.now ? performance.now() : Date.now());
  const bootT0 = nowMs();
  let bootLoaded = document.readyState === 'complete';
  if (!bootLoaded) window.addEventListener('load', () => { bootLoaded = true; });
  // 兜底：任何一个外部字体 / 音频 metadata 卡住都会让 load 永不到来。
  // 7 秒后放行开屏，避免用户永远停在 90%；真实资源仍会在后台继续加载。
  setTimeout(() => { bootLoaded = true; }, 7000);

  const bootTimer = setInterval(() => {
    let next = bootPct + (bootPct < 70 ? 9 : 5);
    if (!bootLoaded || nowMs() - bootT0 < BOOT_MIN_MS) next = Math.min(next, 90);
    bootPct = Math.min(100, next);
    const bar = $('#bootProgress'), pct = $('#bootPercent');
    if (bar) bar.style.width = bootPct + '%';
    if (pct) pct.textContent = bootPct + '%';
    if (bootPct >= 100) {
      clearInterval(bootTimer);
      try { sessionStorage.setItem('rinsora-booted', '1'); } catch (e) {}
      setTimeout(() => boot && boot.classList.add('done'), 260);
    }
  }, 70);

  /* 走直达链接（#about / #blog / #projects / #moments）进来时，开屏整段跳过：
     停掉进度计时器 + 关掉过渡 + 立刻按掉。CSS 的 .no-boot 负责兜住第一帧，
     这里负责把还在跑的计时器收掉，免得它在后台把进度条推到 100%。
     回访跳过也走这里：head 里已经把 .no-boot 挂上了，这趟只需要收尾。 */
  function skipBoot() {
    clearInterval(bootTimer);
    try { sessionStorage.setItem('rinsora-booted', '1'); } catch (e) {}
    if (!boot) return;
    boot.style.transition = 'none';
    boot.classList.add('done');
    setTimeout(() => { boot.style.display = 'none'; }, 20);
  }
  if (document.documentElement.classList.contains('no-boot')) skipBoot();

  /* ============================================================
     initTheme —— 主题引擎
     ------------------------------------------------------------
     主题 = 调色板（candy / sunset / lavender / mint）× 明暗（day / night）
     两者独立存储，但对外只用**一个** data-theme 字符串表达最终结果：
       data-theme="candy" | "sunset" | "lavender" | "mint" | "night"
     夜间时 data-theme="night"（night 本身就是第 5 套配色，不是「叠加」）。
     旧的 .pal-x / .night 类名同步写上，老 CSS 和回归装置都不受影响。
     ============================================================ */
  function themeName() {
    if (state.night) return 'night';
    return ({ lilac: 'lavender' })[state.palette] || state.palette;
  }

  function applyTheme(persist) {
    const name = themeName();
    AppState.theme = name;
    html.setAttribute('data-theme', name);
    body.setAttribute('data-theme', name);
    /* 兼容层：老类名继续维护 */
    const legacy = PALETTE_OF[state.palette] || 'candy';
    PALETTES.forEach((p) => {
      html.classList.toggle('pal-' + p, p === legacy);
      body.classList.toggle('pal-' + p, p === legacy);
    });
    html.classList.toggle('night', state.night);
    body.classList.toggle('night', state.night);
    if (themeLabel) themeLabel.textContent = state.night ? '日间模式' : '夜间模式';
    if (themeBtn) themeBtn.title = state.night ? '切换日间模式' : '切换夜间模式';
    const ns = $('#nightSwitch');
    if (ns) { ns.classList.toggle('on', state.night); ns.setAttribute('aria-pressed', String(state.night)); }
    /* 设置面板里 5 个主题按钮的高亮 + 「当前主题」文字 */
    $$('.theme-grid button').forEach((b) => {
      b.classList.toggle('active', (b.dataset.theme || b.dataset.palette) === name);
      b.setAttribute('aria-pressed', String((b.dataset.theme || b.dataset.palette) === name));
    });
    const nowLabel = $('#themeNow');
    if (nowLabel) nowLabel.textContent = name;
    /* 同步 <meta name="theme-color">，手机浏览器地址栏跟着变色 */
    const tc = $('meta[name="theme-color"]');
    if (tc) {
      const cs = getComputedStyle(html).getPropertyValue('--accent-primary').trim();
      if (cs) tc.setAttribute('content', cs);
    }
    if (persist) {
      store.set('rinsora-palette', state.palette);
      store.set('rinsora-theme', state.night ? 'night' : 'light');
    }
  }

  /* 只切换调色板（不含明暗） */
  function applyPalette(name, persist) {
    const next = PALETTES.indexOf(name) === -1 ? 'candy' : name;
    state.palette = next;
    applyTheme(persist);
  }

  function applyNight(night, persist) {
    state.night = !!night;
    applyTheme(persist);
  }

  function applyHue(deg, persist) {
    html.style.setProperty('--hue', deg + 'deg');
    const out = $('#hueValue');
    if (out) out.textContent = (deg > 0 ? '+' : '') + deg + '°';
    if (persist) { state.hue = deg; store.set('rinsora-hue', deg); }
  }

  /* 换了主题要重开一次视图过渡的「圆扩散」，从按钮位置揭出来。
     ① 更新回调里等两帧再 resolve —— 浏览器是等回调 resolve 之后才拍
        「新」快照的，太快 resolve 会拍到毛玻璃还没按新配色重新合成的
        那一帧，看起来就像「毛玻璃先消失 → 变色 → 毛玻璃再回来」。
     ② 外面再挂一个定时器兜底：万一某个环境里视图过渡的回调根本没执行
        （无头 / 虚拟时间的浏览器就是这样），至少主题要切过去。
     ③ 不支持 View Transition API 的浏览器直接换 —— 这就是 fallback。 */
  function withViewTransition(mutate) {
    if (!document.startViewTransition || reduceMotion()) { mutate(); return; }
    const r = themeBtn ? themeBtn.getBoundingClientRect() : null;
    const x = r ? r.left + r.width / 2 : innerWidth / 2;
    const y = r ? r.top + r.height / 2 : 0;
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 30;

    let applied = false;
    const once = () => { if (!applied) { applied = true; mutate(); } };

    const vt = document.startViewTransition(() => new Promise((done) => {
      once();
      rAF2(done);
      setTimeout(done, 180);
    }));
    vt.ready.then(() => {
      html.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
        { duration: 680, easing: 'cubic-bezier(.2,.8,.2,1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
    setTimeout(once, 220);
  }

  function toggleTheme() {
    const next = !state.night;
    withViewTransition(() => applyNight(next, true));
  }
  themeBtn && themeBtn.addEventListener('click', toggleTheme);

  /* ============================================================
     initEffects —— 特效开关
     ============================================================ */
  function applyEffects() {
    const fx = state.effects;
    AppState.effects = Object.assign({}, fx);
    body.classList.toggle('no-particles', !fx.particles);
    body.classList.toggle('no-ripple', !fx.ripple);
    body.classList.toggle('no-aurora', !fx.aurora);
    body.classList.toggle('no-decor', !fx.decor);
    /* 只同步「特效开关」，夜间那个 .switch 没有 data-setting，不归这里管 */
    $$('.switch').forEach((b) => {
      if (b.dataset.setting) { b.classList.toggle('on', !!fx[b.dataset.setting]); b.setAttribute('aria-pressed', String(!!fx[b.dataset.setting])); }
    });
    syncMotion();
  }

  /* ============================================================
     initNavigation —— 极坐标扇形导航
     ------------------------------------------------------------
     旧实现是 nth-child + 写死 translate，第 4 个节点就得手算一组新数字。
     现在按极坐标算：

       angle = startAngle + i * step         （i = 0..n-1）
       x     = cos(angle) * radius
       y     = sin(angle) * radius
       rot   = angle / 10                    （跟着弧线轻轻转，别太夸张）

     ⚠️ 下面这几个数不是「看着差不多」调出来的，是解出来的。
        扇形要同时避开四块东西，而侧栏只有 248px 宽（头像就占 132px）：

          · 头像      page (50.5,121)-(196.5,267)   半径 66，锚点就在它中心
          · 侧栏署名  page (39,316)-(208,405)       ← 在头像正下方
          · 联系方式  page (35.5,419)-(211.5,457)   ← 4 颗按钮一排
          · ONLINE    page (77.5,473)-(169.5,509)
          · 内容首栏  page x >= 300                 ← 硬边界（真的压住内容）
                                    x >= 248 是侧栏右缘，但 248~300 是
                                    .content 的 padding，探进去不压东西

        卡片绕头像摆一圈，靠手调是调不出来的：半径小了压头像（卡片内缘
        必须 >= 头像半径 66 + 8px 间隙），半径大了顶出侧栏。
        5 张卡（4 个分栏 + 音乐博物馆）比 4 张挤得多，所以整组参数用
        `_navfit.py` 重解过 —— 那个脚本把上面每块都写成了几何约束再搜。

        现行值：72x42 卡片、R=136、start=-128°、arc=148°（每 37° 一个）。
        这一组只在 **≥1151px** 生效；861~1150px 见下面的 NAV_CFG_COMPACT。

        ⚠️ 自转系数固定 **angle/10**（见下面 layoutRadialNav 里那行），
        这个不用搜 —— 卡片沿圆周切线取向，本来就该是极角本身。
        搜出来的是「位置」：把自转固定成 angle/10 之后，5 张卡刚好
        均匀铺在 148° 上（-128° / -91° / -54° / -17° / +20°），
        间距全部够宽，没有任何两张挨上（最近一对还留 6.2px）。

        ⚠️ 头像必须按**展开态**建模，不能按静态 132x132：
        `.avatar-nav-wrap.open .avatar-sidebar` 会加
        `translateY(-4px) scale(1.07) rotate(-2deg)`，真实 bbox 变成
        146x146、中心从 y=198 抬到 194。按静态值建模会让求解器
        「以为离头像 10.4px」，实测只有 3.1px —— 差的就是那 7%。
        改头像样式后请跑 `_navgeom.js` 看 zones.avatar 再同步。

        位置和自转必须一起想 —— 单独调其中任何一个都会撞。

        ⚠️ 搜索参数与生产参数**必须一致**：`_navfit.py` 里 PROD_ROT_K
        就是这里的 10。曾经求解器按 6 搜、生产用 10，于是「搜出来无重叠」
        的参数在线上是真叠的（blog/projects 叠 4.66px），而且不报错。
        改这里那行，务必同步改 PROD_ROT_K，再重跑求解器。

        ⚠️ 边界也别写错（踩过两次）：硬边界是「内容真正开始的地方」
        page x = 300；写成 248（侧栏右缘）会导致**全域无解**，
        写成 297.5 会卡在临界。`_navfit.py` 的 MAX_X / RAIL_SOFT 有详注。

        节点多的时候单圈会挤在一起，所以奇偶分两圈
        （内圈 / 外圈差 58px），相邻两项永远落在不同半径上，不会叠。
        参数都在下面 NAV_CFG 里，改一个数就能整圈变形 —— 但改完请重跑
        `_navfit.py` 与 `_navcheck.py`，别只靠眼睛。
        ============================================================ */
  const NAV_CFG = {
    startAngle: -128,  /* 一度为单位；-90 是正上方，0 是正右，90 是正下方 */
    arc: 148,          /* 扇形张开的总角度 → 5 个节点每 37° 一个 */
    radius: 136,       /* 内圈半径 */
    ringGap: 58,       /* 两圈之间的半径差（节点 >6 时才用） */
    twoRingAbove: 6    /* 超过这个数量就分两圈 */
  };

  /* ------------------------------------------------------------
     compact-radial —— 861~1150px 那一档
     ------------------------------------------------------------
     210px 的侧栏里塞不下 72×42 的文字卡（缺口约 100px），
     所以这一档整组换成 44px 圆点 + tooltip，参数**另解一组**。
     详情与求解过程写在 v3.css 第 21.b 节。

     ⚠️ 这三条必须和 v3.css 的 @media (min-width:861px) and
     (max-width:1150px) 一一对应：JS 负责把 --nx/--ny/--nr 写到
     极坐标位置，CSS 负责把节点画成 44px 圆；两边任一改动都要重跑
     `_navscan_sz.js` + `_navfit_soft.py`，改完再用
     `_compactfinal.js` 复核（跟宽屏那组的规矩一样）。

     ⚠️ navScale 不是在「缩放整个扇形」，而是把 .radial-nav 的
     transform 从宽屏档的 scale(.85) 明确**还原**成 scale(1)。
     别的档位靠残留的 .85 把半径和卡片一起缩，紧凑档的半径/尺寸
     本来就是按 210px 侧栏解出来的，再缩一层会把 44px 圆压到 37px。 */
  const NAV_CFG_COMPACT = {
    startAngle: -80,
    arc: 204,
    radius: 144,
    ringGap: 58,
    twoRingAbove: 6,
    navScale: 1
  };

  /* 唯一的口径：低于这个宽度就进紧凑档。
     必须写在 JS 里而不是每处 innerWidth 判断里 ——
     否则「解算用的断点」和「运行时用的断点」各写一份，早晚漂移。
     同一个数字在 CSS 里对应 v3.css 的两条 @media，改一处要同步三处。 */
  const COMPACT_MAX = 1150;

  function activeNavCfg() {
    return window.innerWidth <= COMPACT_MAX ? NAV_CFG_COMPACT : NAV_CFG;
  }

  function layoutRadialNav() {
    if (!radialNav) return;
    const items = $$('.radial-item', radialNav);
    if (!items.length) return;
    radialNav.classList.remove('no-js');

    const cfg = activeNavCfg();
    const n = items.length;
    const twoRing = n > cfg.twoRingAbove;
    const step = n > 1 ? cfg.arc / (n - 1) : 0;
    const start = cfg.startAngle;

    /* 档位缩放挂在 .radial-nav 上（宽屏 .85 / 紧凑 1），
       这样 resize 跨过断点时不需要重算任何极坐标。 */
    if (cfg.navScale != null) radialNav.style.transform = 'scale(' + cfg.navScale + ')';

    items.forEach((el, i) => {
      const angle = n === 1 ? start + cfg.arc / 2 : start + step * i;
      const rad = (angle * Math.PI) / 180;
      const radius = cfg.radius + (twoRing && i % 2 ? cfg.ringGap : 0);
      el.style.setProperty('--nx', (Math.cos(rad) * radius).toFixed(1) + 'px');
      el.style.setProperty('--ny', (Math.sin(rad) * radius).toFixed(1) + 'px');
      el.style.setProperty('--nr', (angle / 10).toFixed(1) + 'deg');
      /* 从左到右依次弹出，做出 stagger */
      el.style.setProperty('--d', (i * 42) + 'ms');
    });
  }

  /* ============================================================
     navigateTo —— 唯一的分栏入口
     ------------------------------------------------------------
     切换时同步更新选中状态。动画只作用在栏目上，导航、播放器和浮层保留原位。
     ============================================================ */
  const TITLES = { about: '主页', blog: '博客 / 随笔', projects: '项目', moments: '碎碎念' };
  const LAB_PREVIEW = new URLSearchParams(location.search).get('ui02') === '1' && new URLSearchParams(location.search).get('lab') === '1';
  const MEMORY_PREVIEW = new URLSearchParams(location.search).get('ui02') === '1' && new URLSearchParams(location.search).get('memory') === '1';
  const WIDTHS = { about: 25, blog: 50, projects: 75, moments: 100 };

  let pageMotion = [];
  function sectionEl(id) { return document.getElementById(id); }

  function runTransition(from, to, initial, scrollTarget) {
    const out = from && from !== to ? sectionEl(from) : null;
    const into = sectionEl(to);
    if (!into) return;
    // Preserve the departing view when a link was clicked far down a page.
    const offset = scrollTarget - window.scrollY;
    const canMove = !initial && !reduceMotion() && !body.classList.contains('reduce-motion') && !!into.animate;
    const forward = WIDTHS[to] > WIDTHS[from] ? 1 : -1;
    // Keep the slide inside the page gutters, including narrow touch screens.
    const dx = forward * (innerWidth <= 860 ? 12 : innerWidth <= 1150 ? 28 : 36);
    const previous = out && pageMotion.find(a => a.effect?.target === out);
    const opacity = previous ? getComputedStyle(out).opacity : '1';

    for (const animation of pageMotion) animation.cancel();
    pageMotion = [];
    function removeExit(section) {
      section.classList.remove('leaving');
      section.inert = false;
    }
    $$('.page-section.leaving').forEach(removeExit);
    out?.classList.remove('active');
    into.classList.add('active');
    AppState.isTransitioning = canMove;
    if (!canMove) return;

    // Individual translate composes with the cover's vertical transform. The
    // browser can interpolate both without reading layout to restart a preset.
    const departing = out && Number(opacity) > .05;
    if (departing) {
      out.inert = true;
      out.classList.add('leaving');
      const exit = out.animate([
        { opacity, translate: '0 ' + offset + 'px' },
        { opacity: 0, translate: -dx * .7 + 'px ' + (offset - 5) + 'px' }
      ], { duration: 210, easing: 'cubic-bezier(.4,0,.5,1)', fill: 'forwards' });
      exit.onfinish = () => {
        if (!pageMotion.includes(exit)) return;
        removeExit(out);
        exit.cancel();
      };
      pageMotion.push(exit);
    }
    const arrival = into.animate([
      { opacity: 0, translate: dx + 'px 10px' },
      { opacity: 1, translate: '0 0' }
    ], { duration: 440, delay: departing ? 95 : 0, easing: 'cubic-bezier(.2,.72,.22,1)', fill: 'backwards' });
    const label = $('#sectionTitle')?.animate([
      { opacity: .3, translate: '0 5px' }, { opacity: 1, translate: '0 0' }
    ], { duration: 320, easing: 'ease-out' });
    if (label) pageMotion.push(label);
    pageMotion.push(arrival);
    arrival.onfinish = () => {
      if (!pageMotion.includes(arrival)) return;
      if (out?.classList.contains('leaving')) removeExit(out);
      AppState.isTransitioning = false;
      pageMotion = [];
    };
  }

  function navigateTo(page, opts) {
    const focusLeavesSection = document.activeElement?.closest('.page-section');
    window.RinsoraRoom?.leave({ restoreFocus: false, restoreScroll: false });
    const o = { ...(opts || {}) };
    const articleReturn = hidePost();
    if (articleReturn?.origin.page === page && o.scrollY == null) o.scrollY = articleReturn.origin.y;
    if (!TITLES[page]) page = 'about';
    if (settingsFocus.isOpen() && (page !== settingsFocus.page() || settingsFocus.owner() || o.labDetail || o.force)) closeSettings({ restoreFocus: false });
    window.RinsoraMemory?.pageChanged(page, o);
    const labReturn = LAB_PREVIEW && !o.labDetail && window.RinsoraLab?.hide();
    if (labReturn && labReturn.page === page && o.scrollY == null) o.scrollY = labReturn.y;
    /* 切分栏 = 退出音乐博物馆浮层。放在最前面（比「已经在目标分栏」的
       提前返回还早）：在博物馆里点键盘 1~4 想回小窝，如果先提前返回，
       展厅会一直盖在上面，看着像按键失灵。 */
    if (AppState.museumOpen || museumEntry) exitMuseum();

    if (page === AppState.currentPage && !o.force) {
      /* 已经在目标分栏：不用转场，但**必须**照样把首帧兜底交班，
         否则 #about 这类「目标就是初始分栏」的直达链接会被
         html[data-pre-section] 一直按着（欢迎页被 display:none）。 */
      html.removeAttribute('data-pre-section');
      if (!o.silent) closeNav(true);
      syncA11y(page);
      if (o.scrollY != null) window.scrollTo({ top: o.scrollY, behavior: 'instant' });
      document.title = TITLES[page] + ' · 空凛 · Rinsora 的小窝';
      if (labReturn && o.push !== false && history.replaceState) history.replaceState(null, '', '#' + page);
      if (labReturn) window.RinsoraLab.restoreFocus(page);
      if (articleReturn && !labReturn && !o.labDetail) restorePostFocus(articleReturn, page);
      return true;
    }

    const from = AppState.currentPage;
    const initial = html.dataset.preSection === page;

    /* Article already released above. */          /* 切分栏 = 退出文章浮层（浏览器后退也走这里） */
    html.removeAttribute('data-pre-section');     /* 首帧那层 CSS 兜底到此交班 */

    AppState.previousPage = from;
    AppState.currentPage = page;
    state.section = page;

    runTransition(from, page, initial, o.scrollY ?? 0);

    $$('.radial-item').forEach((b) => b.classList.toggle('active', b.dataset.target === page));
    $$('.mobile-nav button').forEach((b) => b.classList.toggle('active', b.dataset.target === page));
    syncA11y(page);

    const title = $('#sectionTitle');
    if (title) title.textContent = TITLES[page];
    if (pageProgress) pageProgress.style.width = (WIDTHS[page] || 25) + '%';
    document.title = TITLES[page] + ' · 空凛 · Rinsora 的小窝';

    if (o.push !== false && history.replaceState) history.replaceState(null, '', '#' + page);

    window.scrollTo({ top: o.scrollY ?? 0, behavior: 'instant' });
    if (labReturn) window.RinsoraLab.restoreFocus(page);
    if (articleReturn && !labReturn && !o.labDetail) restorePostFocus(articleReturn, page);

    // A link in the outgoing section must not leave keyboard focus on body.
    // Navigation controls outside that section retain their existing focus.
    if (focusLeavesSection && focusLeavesSection.id !== page && !labReturn && !o.labDetail && title) {
      title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true });
    }

    /* 进入某个分栏时按需重新扫一遍滚动进场的目标 */
    observeReveal();

    return true;
  }

  /* 兼容旧接口：showSection 就是 navigateTo，第二参沿用「是否写 hash」的语义 */
  function showSection(id, push) {
    return navigateTo(id, { push: push !== false });
  }

  /* -------------------------------------------------- 导航交互 --- */
  $$('.radial-item,.mobile-nav button,.top-links button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      /* 音乐博物馆那一项进的是 overlay 场景，不是分栏 ——
         它带 data-museum 而不是 data-target，所以不能走 navigateTo。
         （走 navigateTo 会被 TITLES 兜底成「主页」，正好是最糟的结果。） */
      if (btn.dataset.museum) { enterMuseum({ trigger: btn }); return; }
      if (!btn.dataset.target) return;
      navigateTo(btn.dataset.target);
      closeNav(true);
    });
  });

  function openNav(on) {
    if (!navWrap) return;
    navWrap.classList.toggle('open', on);
    navWrap.classList.remove('nav-closed');   /* 主动展开时清掉「已被显式收起」的抑制类 */
    avatarButton?.setAttribute('aria-expanded', String(on));
  }
  function closeNav(soft) {
    if (!navWrap) return;
    navWrap.classList.remove('open');
    /* soft=true：点空白收起，顺手压住 :hover 的自动展开；鼠标离开就复位 */
    navWrap.classList.toggle('nav-closed', !!soft);
    avatarButton?.setAttribute('aria-expanded', 'false');
    if (document.activeElement?.closest('.radial-nav')) avatarButton?.focus({ preventScroll: true });
  }
  navWrap?.addEventListener('focusin', e => { if (e.target.closest('.radial-item')) openNav(true); });
  avatarButton && avatarButton.addEventListener('click', (e) => {
    e.stopPropagation();
    if (navWrap.classList.contains('open')) closeNav(true);
    else openNav(true);
  });
  navWrap && navWrap.addEventListener('mouseleave', () => navWrap.classList.remove('nav-closed'));
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#avatarNavWrap')) closeNav(true);
  });

  /* -------------------------------------------------- hash 路由 --- */
  /* 直达链接：#about / #blog / #projects / #moments 跳过欢迎页，
     #museum / #musicmuseum 直达音乐博物馆，
     #/post/xxx.html 直达某一篇文章（站内打开的地址形式），
     #admin / #write / #editor / #project 跳后台页 */
  function openLab(id) {
    window.RinsoraMemory?.hide();
    const lab = window.RinsoraLab;
    if (!LAB_PREVIEW || !lab?.enabled || !lab.isReady() || !window.RinsoraLabModel.validId(id)) return false;
    closeSettings({ restoreFocus: false });
    const replace = lab.isOpen(), origin = lab.captureReturn();
    history[replace ? 'replaceState' : 'pushState']({ rinsoraLab: { origin } }, '', window.RinsoraLabModel.href(id));
    return routeHash();
  }
  function closeLab(mode) {
    const lab = window.RinsoraLab;
    if (!LAB_PREVIEW || !lab?.isOpen()) return false;
    if (lab.isMediaOpen()) { lab.closeMedia(); if (mode !== 'list') return true; }
    if (mode !== 'list' && history.state?.rinsoraLab?.origin && history.length > 1) { history.back(); return true; }
    history.replaceState(null, '', '#projects');
    return routeHash();
  }
  function routeHash() {
    const raw = (location.hash || '').replace(/^#/, '');
    const h = raw.toLowerCase();
    if (h === 'admin' || h === 'write' || h === 'editor') { location.href = 'editor.html'; return true; }
    if (h === 'project' || h === 'newproject') { location.href = 'project-editor.html'; return true; }
    if (LAB_PREVIEW && /^\/lab\//i.test(raw)) {
      skipBoot(); enterApp(true);
      navigateTo('projects', { push: false, silent: true, labDetail: true, scrollY: 0 });
      if (window.RinsoraLab?.enabled && document.documentElement.dataset.labLoadState === 'ready') window.RinsoraLab.openRoute(location.hash);
      else window.RinsoraLabReady?.then(ok => { if (ok && location.hash.replace(/^#/, '') === raw) routeHash(); });
      return true;
    }
    /* 音乐博物馆：先进小窝（不然侧栏/播放器都没上场，退出来是一片欢迎页），
       再盖上展厅浮层。用 instant 进小窝 —— 这里已经在等一个加载动画了，
       再叠一层 Room Reveal 会很啰嗦。 */
    if (h === 'museum' || h === 'musicmuseum') {
      skipBoot(); enterApp(true);
      enterMuseum();
      return true;
    }
    /* 文章：先落回博客分栏（首帧 CSS 已经把欢迎页按住了），再盖上浮层 */
    const pm = /^\/post\/([^/?#]+\.html)$/i.exec(raw);
    if (pm) {
      skipBoot(); enterApp(true);
      if (!postUrl) navigateTo('blog', { push: false, silent: true });
      openPost('posts/' + pm[1], false);
      return true;
    }
    if (TITLES[h]) { skipBoot(); enterApp(true); navigateTo(h, { push: false, silent: true }); return true; }
    return false;
  }
  window.addEventListener('pageshow', e => { if (e.persisted && /^#\/post\//i.test(location.hash)) routeHash(); });
  window.addEventListener('hashchange', () => {
    /* 没命中任何路由也要把浮层收掉：从「主页」的最近发布点进文章时，
       进站时的 hash 本来就是空的，后退回来只会把 hash 清掉，
       不在这里收就永远卡在文章上。 */
    if (!routeHash()) {
      const returned = hidePost();
      if (returned) { navigateTo(returned.origin.page, { push: false, silent: true, scrollY: returned.origin.y }); restorePostFocus(returned, returned.origin.page); }
      if (LAB_PREVIEW) window.RinsoraLab?.hide({ restoreFocus: true });
      /* hash 被清掉（浏览器后退）时，博物馆也该跟着退场 —— 否则
         地址已经不是 #museum 了，展厅还盖在上面，进退两难。 */
      if ((AppState.museumOpen || museumEntry) && (location.hash || '') !== '#museum') exitMuseum();
    }
  });

  /* ============================================================
     initEntry —— 「进入小窝」（Room Reveal / 头像唤醒）
     ------------------------------------------------------------
     彻底废弃旧的「头像飞行」方案：那个方案会 cloneNode + 量两个头像的
     getBoundingClientRect，把一个头像 DOM 从欢迎页「飞」到侧栏 ——
     依赖两个不同元素之间的坐标转移，脆弱、难维护、还带着一堆旧
     fallback。本次不再修补它，直接删掉。

     新方案：头像不移动。以中央头像为视觉中心，用「蓄力 → 光晕扩散 →
     头像淡出 → 粒子引导 → 侧栏头像显影 → 导航错峰 → 内容错峰」，
     制造「头像化成光、唤醒整个小窝」的完整幻觉。

     时序（总长约 1.2s）：
       0ms    按钮禁用；body.room-entering 触发头像蓄力 + reveal 扩散
       0ms    welcome 大播放器向下淡出（landingPlayer.exit）
       430ms  .app 显示（侧栏头像 / 导航 / 内容各自入场）
       480ms  粒子轨迹从中央头像流向侧栏（纯装饰引导线，头像本身不动）
       520ms  welcome 整块淡出
       620ms  导航做一次「欢迎展开」（复用极坐标 + --d stagger）
       680ms  右下角播放器从下方向上淡入
       1250ms 收尾：导航收起、摘 room-entering、销毁粒子、状态落定

     状态由两个标记 + 一个自增 token 管：
       AppState.isEntering（动画中）、AppState.entered（已进入）
       entryToken 保证旧一轮的定时器不再动 DOM（连点 / 重入安全）。
     ⚠️ .app 上不能有 transform —— 侧栏/播放器都是 position:fixed。
     ============================================================ */

  let entered = false;
  let entryToken = 0;
  let entryRaf = 0;

  /* 粒子轨迹：一条从「中央头像」指向「侧栏头像」的粉→黄→紫光点流。
     纯视觉引导线，不移动任何头像；跑完自动清场。颜色读主题变量，
     换主题后入场粒子也跟着变。 */
  function spawnEntryParticles() {
    if (!entryCanvas || motionPaused() || !state.effects.particles) return;
    const from = $('.avatar-large', welcome);
    const to = $('.avatar-sidebar', app);
    if (!from || !to) return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ctx = entryCanvas.getContext('2d');
    if (!ctx) return;
    entryCanvas.width = Math.round(innerWidth * dpr);
    entryCanvas.height = Math.round(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
    const ex = b.left + b.width / 2, ey = b.top + b.height / 2;
    const count = innerWidth < 600 ? 12 : 26;
    const cs = getComputedStyle(body);
    const palette = [
      cs.getPropertyValue('--accent-primary').trim() || '#ff9dc6',
      cs.getPropertyValue('--accent-secondary').trim() || '#ffe294',
      cs.getPropertyValue('--accent-tertiary').trim() || '#d6c5ff',
      '#ffffff'
    ];
    const parts = [];
    for (let i = 0; i < count; i++) {
      parts.push({
        t: Math.random(),
        s: 1.5 + Math.random() * 2.6,
        p: palette[i % palette.length],
        o: .35 + Math.random() * .65,
        drift: (Math.random() - .5) * 60
      });
    }
    const t0 = performance.now();
    const dur = 620;

    function frame(now) {
      const k = Math.min(1, (now - t0) / dur);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      parts.forEach(function (pt) {
        const tt = Math.max(0, Math.min(1, pt.t + k * .95));
        const ease = tt;
        const x = sx + (ex - sx) * ease + Math.sin(tt * 6 + pt.t * 10) * pt.drift * (1 - tt);
        const y = sy + (ey - sy) * ease + Math.cos(tt * 7 + pt.t * 9) * pt.drift * (1 - tt);
        ctx.globalAlpha = Math.max(0, Math.sin(tt * Math.PI) * pt.o);
        ctx.fillStyle = pt.p;
        ctx.beginPath();
        ctx.arc(x, y, pt.s * (1 - tt * .4), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      if (k < 1) entryRaf = requestAnimationFrame(frame);
      else clearEntryParticles();
    }
    entryRaf = requestAnimationFrame(frame);
  }

  function clearEntryParticles() {
    if (entryRaf) { cancelAnimationFrame(entryRaf); entryRaf = 0; }
    if (entryCanvas) {
      const ctx = entryCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, entryCanvas.width, entryCanvas.height);
      /* 尺寸归零，彻底释放这块显存（粒子只在入场那一小段用） */
      entryCanvas.width = 0;
      entryCanvas.height = 0;
    }
  }

  function finishRoomEntry() {
    AppState.isEntering = false;
    AppState.entered = true;
    if (body) body.classList.remove('room-entering');
    clearEntryParticles();
    if (enterBtn) { enterBtn.disabled = false; enterBtn.removeAttribute('aria-disabled'); }
    layoutRadialNav();
  }

  function startRoomEntry() {
    if (AppState.isEntering || AppState.entered) return;
    AppState.isEntering = true;
    const token = ++entryToken;
    try { window.RinsoraMusic && window.RinsoraMusic.collapse && window.RinsoraMusic.collapse(); } catch (e) {}

    if (reduceMotion()) return enterApp(true);

    /* reveal 光晕的中心 = 中央头像中心。这里只用于给光晕/粒子定位，
       头像本身原地不动 —— 这是和旧「头像飞行」方案的本质区别。 */
    const big = $('.avatar-large', welcome);
    if (big && roomReveal) {
      const r = big.getBoundingClientRect();
      if (r.width) {
        roomReveal.style.setProperty('--reveal-x', ((r.left + r.width / 2) / innerWidth * 100).toFixed(2) + '%');
        roomReveal.style.setProperty('--reveal-y', ((r.top + r.height / 2) / innerHeight * 100).toFixed(2) + '%');
      }
    }

    /* ① 按钮反馈 + 触发整套 CSS 动画（头像蓄力 / reveal 扩散 / 头像淡出） */
    if (enterBtn) { enterBtn.disabled = true; enterBtn.setAttribute('aria-disabled', 'true'); }
    body.classList.add('room-entering');

    /* ② welcome 大播放器向下淡出（独立状态，不跟头像飞绑定） */
    if (landingPlayer) landingPlayer.classList.add('exit');

    /* ③ 粒子引导线（头像淡出后启动，画完自毁；reduced-motion 不画） */
    if (!reduceMotion()) {
      setTimeout(() => { if (token === entryToken) spawnEntryParticles(); }, 480);
    }

    /* ④ .app 显示 —— 侧栏头像 / 导航 / 内容开始各自的入场动画 */
    setTimeout(() => {
      if (token !== entryToken) return;
      if (app) app.classList.add('visible');
    }, 430);

    /* ⑤ 导航做一次「欢迎展开」：复用极坐标 + --d stagger，之后收起 */
    setTimeout(() => {
      if (token !== entryToken) return;
      openNav(true);
    }, 620);

    /* ⑥ welcome 整块淡出（头像淡出后，文字/按钮/简介也一起隐去） */
    setTimeout(() => {
      if (token !== entryToken) return;
      if (welcome) { welcome.classList.add('hidden'); welcome.setAttribute('aria-hidden', 'true'); }
    }, 520);

    /* ⑦ 右下播放器从下方向上淡入（独立状态，不依赖头像飞行；双 rAF + 定时兜底） */
    setTimeout(() => {
      if (token !== entryToken) return;
      if (floatingPlayer) {
        void floatingPlayer.offsetHeight;
        rAF2(() => floatingPlayer.classList.add('visible'));
      }
    }, 680);
    setTimeout(() => { if (token === entryToken && floatingPlayer) floatingPlayer.classList.add('visible'); }, 940);

    /* ⑧ 收尾：导航收起、状态落定。主兜底 + 再兜一层，幂等，
       即便动画在后台标签页被降频，也保证最终状态完整。 */
    setTimeout(() => {
      if (token !== entryToken) return;
      closeNav(true);
      finishRoomEntry();
    }, 1250);
    setTimeout(() => { if (token === entryToken) finishRoomEntry(); }, 1600);
  }

  /* 兼容旧接口：回归装置 / 直达链接走 instant=true，直接落到最终态。
     instant 不播任何动画，但保证 welcome 隐藏、app 可见、
     侧栏头像 / 播放器都在位、导航几何量过。 */
  function enterApp(instant) {
    if (entered) return;
    if (instant) {
      entered = true;
      AppState.isEntering = false;
      AppState.entered = true;
      body.classList.remove('room-entering');
      clearEntryParticles();
      if (welcome) { welcome.classList.add('hidden'); welcome.setAttribute('aria-hidden', 'true'); }
      if (landingPlayer) landingPlayer.classList.add('exit');
      if (app) app.classList.add('visible');
      if (floatingPlayer) floatingPlayer.classList.add('visible');
      layoutRadialNav();
      return;
    }
    startRoomEntry();
  }
  enterBtn && enterBtn.addEventListener('click', () => startRoomEntry());

  /* ============================================================
     音乐博物馆 —— 页面入口 / 状态 / 开关
     ------------------------------------------------------------
     这个区块**只做接线**，一行场景逻辑都不写。分工：

       script.js（这里）               music-museum.js
       ────────────────────           ─────────────────────────
       页面入口（扇形导航 / 移动端底栏） 加载层进度
       页面状态（AppState.museumOpen）  资源预加载
       打开 / 关闭的时机                场景渲染与唱片对象
       与小窝淡出 / 路由 / Esc 的配合    点击唱片 → 复用现有播放器

     三条不变量（破坏了整个站就散架）：
       ① **绝不创建第二个 <audio>**。点唱片只是 RinsoraMusic.playIndex(i)，
          所以进博物馆时音乐一直在播、不断不重来。
       ② **绝不给 .app 或它的祖先加 transform / filter**。侧栏 / 悬浮播放器 /
          歌词栏都是 position:fixed，加了会把它们的包含块改掉推飞出屏。
          所以「小窝淡出」走的是**改子元素**（.side-rail / .content），
          不是给 .app 本身加 filter。
       ③ **不换文档**。这是站内浮层，location.href 一换 <audio> 就随旧文档销毁。

     场景层（music-museum.css / music-museum-data.js / music-museum.js，
     共 ~200KB 源码）是**按需加载**的：index.html 里不再放这三个标签，
     首次进馆时由 loadMuseum() 注入。它的选择器全部圈在 .mm-* /
     body.museum-open 里，晚到的 CSS 不影响主页面的任何样式；
     music-museum.js 自己也兼容「DOMContentLoaded 之后才执行」。
     ============================================================ */
  let museumLoading = null;
  let museumEntry = null;
  let museumReturnFocus = null, museumReturnPage = null, museumAppAria = null, museumAriaOwned = false;
  let museumEntryToken = 0;
  const museumAssets = new Map();
  // Keep the lazy gallery on the same cache revision as its host.
  const museumRevision = document.currentScript?.src ? new URL(document.currentScript.src).search : '';

  function loadMuseumAsset(kind, src) {
    const key = kind + ':' + src;
    if (museumAssets.has(key)) return museumAssets.get(key);
    const node = document.createElement(kind);
    node.dataset.museumAsset = src;
    if (kind === 'link') { node.rel = 'stylesheet'; node.href = src + museumRevision; }
    else node.src = src + museumRevision;
    const pending = new Promise((resolve, reject) => {
      let timer = null;
      const finish = (error) => {
        clearTimeout(timer);
        node.onload = node.onerror = null;
        if (error) {
          museumAssets.delete(key);
          node.remove();
          reject(error);
        } else {
          node.dataset.museumReady = 'true';
          resolve(true);
        }
      };
      node.onload = () => finish();
      node.onerror = () => finish(new Error('加载失败：' + src));
      // Removing a timed-out stylesheet is safe. Scripts use their native error
      // event: retrying a still-running script could register duplicate handlers.
      if (kind === 'link') timer = setTimeout(() => finish(new Error('样式加载超时')), 15000);
      document.head.appendChild(node);
    });
    museumAssets.set(key, pending);
    return pending;
  }

  function loadMuseum() {
    if (!museumLoading) {
      museumLoading = loadMuseumAsset('link', 'music-museum.css')
        .then(() => loadMuseumAsset('script', 'music-museum-data.js'))
        .then(() => loadMuseumAsset('script', 'music-museum.js'))
        .then(() => {
          /* 「退出展厅」必须由宿主关（见下面 exitMuseum 的注释）。
             museum 是懒加载的，注册时机跟着搬到加载完成这里。 */
          if (!window.RinsoraMuseum) throw new Error('博物馆初始化失败');
          window.RinsoraMuseum.onExitRequest(exitMuseum);
          return true;
        }).catch((error) => {
          museumLoading = null;
          throw error;
        });
    }
    return museumLoading;
  }

  function enterMuseum(opts) {
    const o = opts || {};
    if (!museumEntry && !AppState.museumOpen) { museumReturnFocus = o.trigger || document.activeElement; museumReturnPage = AppState.currentPage; }
    closeSettings({ restoreFocus: false });
    window.RinsoraRoom?.leave({ restoreFocus: false, restoreScroll: false });
    window.RinsoraMemory?.hide();
    if (window.RinsoraLab?.enabled && window.RinsoraLab.isOpen()) closeLab('list');
    if (museumEntry) return museumEntry;
    if (window.RinsoraMuseum && window.RinsoraMuseum.isOpen() && !o.force) {
      return Promise.resolve(window.RinsoraMuseum.records());
    }
    const token = ++museumEntryToken;
    body.classList.add('museum-pending');
    const attempt = loadMuseum().then(() => {
      if (token !== museumEntryToken) return false;
      body.classList.remove('museum-pending');
      const M = window.RinsoraMuseum;

      closeNav(true);
      hidePost();
      closeSettings({ restoreFocus: false });

      AppState.museumOpen = true;
      state.museumOpen = true;
      /* 小窝淡出只作用于侧栏与内容；不改变 .app 的包含块。 */
      body.classList.add('museum-open');
      museumAppAria = app.getAttribute('aria-hidden'); museumAriaOwned = true;
      app.setAttribute('aria-hidden', 'true');
      if (history.replaceState) history.replaceState(null, '', '#museum');

      return Promise.resolve(M.enter(o)).then((list) => {
        /* Museum and host tokens both reject stale entry completion. */
        if (token !== museumEntryToken) return false;
        if (!M.isOpen() && !M.isEntering()) exitMuseum();
        return list;
      });
    }).catch(() => {
      if (token === museumEntryToken) {
        exitMuseum();
        toast('音乐博物馆加载失败，请点击入口重试');
      }
      return false;
    }).finally(() => {
      if (museumEntry === attempt) museumEntry = null;
    });
    museumEntry = attempt;
    return attempt;
  }

  function museumFocusUsable(el) {
    if (!el?.isConnected || ['BODY','HTML'].includes(el.tagName) || el.disabled ||
        el.closest('[hidden],[inert],[aria-hidden="true"]') || !el.getClientRects().length) return false;
    const css = getComputedStyle(el), r = el.getBoundingClientRect();
    return css.visibility !== 'hidden' && css.display !== 'none' && Number(css.opacity) !== 0 &&
      r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }
  function exitMuseum(options) {
    const M = window.RinsoraMuseum;
    const was = !!(museumEntry || AppState.museumOpen || (M && (M.isOpen() || M.isEntering())));
    if (!was) return false;
    const token = ++museumEntryToken, original = museumReturnFocus, originPage = museumReturnPage;
    museumEntry = null; // Cancel pending assets and never revive an old entry.
    body.classList.remove('museum-pending');
    const restore = () => {
      if (options?.restoreFocus === false || token !== museumEntryToken || AppState.museumOpen ||
          body.classList.contains('room-open') || body.classList.contains('spa-post-open') ||
          document.querySelector('dialog[open],#musicModal.open,#settingsPanel.open')) return;
      // Do not take a newly acquired valid focus away from the active page.
      if (museumFocusUsable(document.activeElement)) return;
      const source = originPage === AppState.currentPage ? original : null;
      const candidates = [source, $('#sectionTitle'), sectionEl(AppState.currentPage)?.querySelector('h2,h3'),
        $('#heroRoom'), $('#settingsBtn')];
      let target = candidates.find(museumFocusUsable);
      if (!target) { window.scrollTo({ top: 0, behavior: 'instant' }); target = candidates.slice(1).find(museumFocusUsable); }
      if (target) {
        if (target.tabIndex < 0) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    };
    AppState.museumOpen = false; state.museumOpen = false;
    body.classList.remove('museum-open');
    if (museumAriaOwned && app) {
      if (app.getAttribute('aria-hidden') === 'true') {
        if (museumAppAria === null) app.removeAttribute('aria-hidden');
        else app.setAttribute('aria-hidden', museumAppAria);
      }
      museumAriaOwned = false; museumAppAria = null;
    }
    museumReturnFocus = null; museumReturnPage = null;
    if (/^#(?:museum|musicmuseum)$/i.test(location.hash) && history.replaceState) {
      history.replaceState(null, '', '#' + (AppState.currentPage || 'about'));
    }
    // The existing Museum curtain owns its finish timer; focus only after it is gone.
    if (!M || !M.exit({ onClosed: restore })) restore();
    return true;
  }

  /* 移动端底栏那一项也走同一个入口（上面的委托已经覆盖，这里只是兜底：
     万一将来节点结构变了，`data-museum` 仍然认得出来）。 */
  $$('[data-museum]').forEach((b) => {
    if (b.classList.contains('radial-item') || b.closest('.mobile-nav,.top-links')) return;
    b.addEventListener('click', (e) => { e.stopPropagation(); enterMuseum({ trigger: b }); });
  });

  /* ============================================================
     展厅自己的「退出展厅」按钮 —— 也交给 exitMuseum()
     ------------------------------------------------------------
     ⚠️⚠️ 为什么必须接这一根线（用户反馈 4）：
       退出展厅这件事是**两套状态**一起关：本文件管「小窝淡出」
       （body.museum-open 的模糊/降透明度）与 URL 里的 #museum，
       music-museum.js 只管它自己那层场景 + 加载层。
       按钮原来在 music-museum.js 里直接调 exit()，只关了后一半 ——
       于是人退出来了，页面却还糊着（而且 #museum 还在 URL 上，
       刷新会又弹回展厅），要再按一次 Esc 才被这里的 exitMuseum 收拾干净。
       Esc 之所以一直正常，正因为那次按键走的就是 exitMuseum()。

       所以让展厅**请宿主来关**（onExitRequest），而不是自己关一半。
       注册时机在 loadMuseum() 里 —— 博客场景层是懒加载的，
       加载完成的那一刻就把这根线接上。 */

  /* ============================================================
     站内打开文章 —— 内容换掉，文档不换
     ------------------------------------------------------------
     博客卡片的 href 是真的 posts/xxx.html。直接点就是「换文档」，
     <audio> 会跟着旧文档一起销毁，音乐必然停 —— 这是「点进文章音乐
     就断」的根因。所以这里把站内点击接管下来：fetch 回文章页，
     只把 .post-wrap 搬进 #spaPost 浮层，地址记成 #/post/xxx.html。
     文档自始至终是同一个，播放器当然一直播。
     真链接一个没动：新标签页 / 中键 / Ctrl+点 / 无脚本访问 / SEO
     全都还是 posts/xxx.html 那个真页面。
     ============================================================ */
  const POST_HREF = /^posts\/[^/?#]+\.html$/i;
  let postUrl = '';

  // The reader lives in the same document as the player. Keep its scroll
  // tracking local to the active article, including during retries.
  function createReader(modal, view, content) {
    const percent = $('#postPercent', modal), type = $('#postType', modal);
    const bar = $('.spa-post-bar', modal);
    let sections = [], frame = 0, active = null, resize, departure;
    function measure() {
      frame = 0;
      const y = view.scrollTop, height = view.clientHeight;
      const range = view.scrollHeight - height;
      const ratio = range > 1 ? Math.max(0, Math.min(1, y / range)) : 1;
      const mark = y + height * .22;
      // offsetTop is independent of the sheet's entrance transform.
      let current = null;
      for (const item of sections) {
        if (ratio < .999 && item.heading.offsetTop + item.card.offsetTop > mark) break;
        current = item.button;
      }
      if (current !== active) {
        active?.removeAttribute('aria-current');
        current?.setAttribute('aria-current', 'location');
        active = current;
      }
      modal.classList.toggle('post-reading', y > 128);
      bar.style.setProperty('--read', ratio);
      const value = Math.round(100 * ratio) + '%';
      if (percent && percent.textContent !== value) percent.textContent = value;
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(measure); }
    type?.addEventListener('click', () => {
      // Keep the first visible paragraph in place when the type reflows.
      const edge = view.getBoundingClientRect().top;
      const anchor = view.scrollTop && Array.from(content.querySelectorAll('.post-body > *'))
        .find(el => el.getBoundingClientRect().bottom > edge);
      const top = anchor && anchor.getBoundingClientRect().top;
      const large = modal.classList.toggle('post-large');
      type.setAttribute('aria-pressed', String(large));
      type.setAttribute('aria-label', large ? '恢复正文字号' : '放大正文字号');
      if (anchor) view.scrollTop += anchor.getBoundingClientRect().top - top;
      schedule();
    });
    function reset() {
      resize?.disconnect();
      view.removeEventListener('scroll', schedule);
      if (frame) cancelAnimationFrame(frame);
      frame = 0; sections = []; active = null;
    }
    function start(trigger) {
      reset();
      departure?.cancel(); departure = null;
      modal.classList.remove('post-return', 'post-reading');
      bar.style.setProperty('--read', 0);
      if (percent) percent.textContent = '0%';
      const rect = trigger?.closest('.blog-card, a[href]')?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 - innerWidth / 2 : 0;
      const y = rect ? rect.top + rect.height / 2 : innerHeight / 2;
      modal.style.setProperty('--post-x', Math.max(-64, Math.min(64, x * .16)) + 'px');
      modal.style.setProperty('--post-y', Math.max(24, Math.min(76, y * .12)) + 'px');
    }
    function present(wrap) {
      // The standalone page has its own back link. Here the fixed bar owns it.
      wrap.querySelector('.post-top')?.remove();
      const card = wrap.querySelector('.post-card');
      const headings = Array.from(wrap.querySelectorAll('.post-body h2'));
      if (card && headings.length > 1) {
        const nav = document.createElement('nav');
        nav.className = 'post-index'; nav.setAttribute('aria-label', '文章目录');
        const label = document.createElement('strong');
        label.textContent = '文章目录'; nav.append(label);
        sections = headings.map(heading => {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = heading.textContent.trim().replace(/^[一二三四五六七八九十]+、/, '');
          button.addEventListener('click', () => {
            view.scrollTo({ top: heading.offsetTop + card.offsetTop - 32,
              behavior: reduceMotion() || body.classList.contains('reduce-motion') ? 'instant' : 'smooth' });
          });
          nav.append(button);
          return { heading, card, button };
        });
        wrap.append(nav);
      }
      view.addEventListener('scroll', schedule, { passive: true });
      if ('ResizeObserver' in window) {
        resize ||= new ResizeObserver(schedule);
        resize.observe(view); resize.observe(content);
      }
      schedule();
    }
    function leave(animate) {
      reset();
      if (!animate || reduceMotion() || body.classList.contains('reduce-motion')) return;
      // Only the paint survives dismissal. Focus, history, and the hidden and
      // inert flags have already been restored. A new request cancels this exit.
      modal.classList.add('post-return');
      departure = modal.getAnimations?.().find(a => a.animationName === 'post-return');
      if (!departure) { modal.classList.remove('post-return'); return; }
      const animation = departure;
      const finish = () => {
        if (departure !== animation) return;
        departure = null; modal.classList.remove('post-return'); content.replaceChildren();
      };
      animation.finished.then(finish, finish);
      return true;
    }
    return { start, present, leave };
  }

  /* article-modal-controller:start -- exercised from this exact factory */
  function createArticleModalController(w, d, modal, view, content, context) {
    let session = null, epoch = 0, request = null, observer = null, shields = [];
    let returnJob = null, returnFrame = 0;
    function cancelReturn() {
      returnJob = null;
      if (returnFrame) w.cancelAnimationFrame?.(returnFrame);
      returnFrame = 0;
    }
    const documentKey = w.crypto?.randomUUID?.() || 'doc-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    const selector = 'a[href],button,input,select,textarea,[tabindex]';
    const closeButton = modal?.querySelector('[data-post-close]');
    const label = modal?.querySelector('#spaPostTitle'), status = modal?.querySelector('#spaPostStatus');
    function usable(el, viewport) {
      if (!el?.isConnected || el.disabled || el === d.body || el === d.documentElement ||
          el.closest('[hidden],[inert],[aria-hidden="true"]') || !el.getClientRects().length) return false;
      const css = w.getComputedStyle(el), r = el.getBoundingClientRect();
      return css.display !== 'none' && css.visibility !== 'hidden' &&
        (!viewport || (r.bottom > 0 && r.top < w.innerHeight && r.right > 0 && r.left < w.innerWidth));
    }
    function focusInside() { (closeButton || modal)?.focus({ preventScroll: true }); }
    function shield() {
      // Hide sibling branches, never #app or any ancestor of the article.
      // Keyboard/pointer guards provide modality without whole-app inert/layout work.
      for (let branch = modal; branch?.parentElement; branch = branch.parentElement) {
        for (const node of branch.parentElement.children) {
          if (node === branch || /^(SCRIPT|STYLE|LINK|AUDIO|DIALOG)$/.test(node.tagName)) continue;
          shields.push({ node, value: node.getAttribute('aria-hidden') });
          node.setAttribute('aria-hidden', 'true');
        }
        if (branch.parentElement === d.body) break;
      }
    }
    function unshield() {
      for (const { node, value } of shields) {
        if (node.getAttribute('aria-hidden') !== 'true') continue; // a new owner changed it
        if (value === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', value);
      }
      shields = [];
    }
    function validOrigin(raw) {
      return raw && ['about','blog','projects','moments'].includes(raw.page) &&
        Number.isFinite(raw.y) && raw.y >= 0 && raw.y <= 1e7 && typeof raw.hash === 'string' &&
        /^(?:#(?:about|blog|projects|moments)?)?$/.test(raw.hash);
    }
    function hide(animate) {
      cancelReturn();
      if (!session) return null;
      const ticket = { origin: session.origin, epoch: ++epoch };
      session = null; request?.abort(); request = null; observer?.disconnect(); observer = null;
      modal.inert = true; modal.hidden = true; modal.classList.remove('on');
      modal.setAttribute('aria-hidden', 'true'); content.setAttribute('aria-busy', 'false');
      d.body.classList.remove('spa-post-open'); unshield(); context.state('');
      if (!context.reader?.leave(animate === true)) content.replaceChildren();
      return ticket;
    }
    function restore(ticket, page) {
      if (!ticket) return;
      cancelReturn();
      const job = { ticket, page, hash: w.location.hash, target: null, y: null, frame: 0 };
      returnJob = job;
      const valid = () => returnJob === job && !session && epoch === ticket.epoch &&
        !context.owner() && context.page() === page && w.location.hash === job.hash;
      function settle(initial) {
        if (!valid()) { if (returnJob === job) cancelReturn(); return false; }
        // A real input or a newer owner wins; never reclaim a different control.
        if (!initial && d.activeElement !== job.target && d.activeElement !== d.body &&
            d.activeElement !== d.documentElement && usable(d.activeElement, true)) { cancelReturn(); return false; }
        const origin = ticket.origin;
        if (initial && origin.page === page) job.y = origin.y;
        if (job.y != null && Math.abs(w.scrollY - job.y) > 1) w.scrollTo({ top: job.y, behavior: 'instant' });
        let target = origin.page === page && usable(origin.trigger, true) ? origin.trigger : null;
        if (!target && origin.page === page && origin.href) {
          target = context.links(page).find(el => el.getAttribute('href') === origin.href && usable(el, true));
        }
        if (!target) {
          target = context.fallback(page).find(el => usable(el, true));
          if (!target) { job.y = 0; w.scrollTo({ top: 0, behavior: 'instant' }); target = context.fallback(page).find(el => usable(el, true)); }
          // A fallback heading must be fully visible, not a clipped strip.
          if (target) {
            const r = target.getBoundingClientRect();
            if (r.top < 0 || r.bottom > w.innerHeight) {
              job.y = Math.max(0, w.scrollY + (r.top < 0 ? r.top - 16 : r.bottom - w.innerHeight + 16));
              w.scrollTo({ top: job.y, behavior: 'instant' });
            }
          }
        }
        job.target = target;
        if (target && d.activeElement !== target) {
          if (target.tabIndex < 0) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }
        return true;
      }
      w.queueMicrotask(() => {
        if (!settle(true)) return;
        // Native fragment/history scrolling may commit after the return microtask.
        // Reconcile at two bounded paint boundaries, not on subsequent scrolling.
        function frame() {
          returnFrame = 0;
          if (!settle(false)) return;
          if (++job.frame < 2 && w.requestAnimationFrame) returnFrame = w.requestAnimationFrame(frame);
          else cancelReturn();
        }
        if (w.requestAnimationFrame) returnFrame = w.requestAnimationFrame(frame); else cancelReturn();
      });
    }
    function takeover() {
      const ticket = hide();
      if (ticket && /^#\/post\//i.test(w.location.hash)) { w.history.replaceState(null, '', '#' + context.page()); context.title?.(context.page()); }
      return ticket;
    }
    function current(token) {
      if (!session || token !== epoch) return false;
      if (context.owner()) { takeover(); return false; }
      return true;
    }
    function load() {
      const token = ++epoch, url = session.url;
      request?.abort(); request = w.AbortController ? new w.AbortController() : null;
      if (content.contains(d.activeElement)) focusInside();
      context.reader?.start(session.origin.trigger);
      content.replaceChildren(); content.setAttribute('aria-busy', 'true');
      label.textContent = '阅读文章'; status.textContent = '正在打开文章…';
      const options = { credentials: 'same-origin' }; if (request) options.signal = request.signal;
      return w.fetch(url, options).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(text => {
        if (!current(token)) return false;
        const doc = new w.DOMParser().parseFromString(text, 'text/html'), wrap = doc.querySelector('.post-wrap');
        if (!wrap) throw new Error('missing post-wrap');
        const article = d.importNode(wrap, true);
        context.reader?.present(article);
        content.replaceChildren(article); content.setAttribute('aria-busy', 'false');
        label.textContent = wrap.querySelector('h1')?.textContent || '阅读文章';
        status.textContent = '文章已打开。按 Escape 或返回按钮关闭。';
        if (doc.title) d.title = doc.title;
        return true; // Async completion never moves focus.
      }).catch(error => {
        if (!current(token) || error.name === 'AbortError') return false;
        content.replaceChildren(); content.setAttribute('aria-busy', 'false');
        label.textContent = '文章暂时没有打开'; status.textContent = '加载失败，可重试或返回博客。';
        const message = d.createElement('p'); message.textContent = '文章暂时无法读取，请检查网络后重试。';
        const retry = d.createElement('button'); retry.type = 'button'; retry.className = 'soft-btn'; retry.textContent = '重试读取'; retry.addEventListener('click', load);
        const original = d.createElement('a'); original.href = url; original.target = '_blank'; original.rel = 'noopener noreferrer'; original.textContent = '在新标签页打开原文';
        const errorBox = d.createElement('div'); errorBox.className = 'spa-post-error'; errorBox.append(message, retry, original); content.append(errorBox);
        return false; // No implicit document navigation, including stale failures.
      });
    }
    function open(url, options) {
      options = options || {};
      if (!modal || !/^posts\/[^\s/?#\\%<>"']+\.html$/u.test(url)) return false;
      if (session?.closing) return false;
      if (session?.url === url) return true;
      cancelReturn();
      const previous = session, stored = w.history.state?.rinsoraPost;
      const trusted = stored?.version === 1 && stored.documentKey === documentKey && typeof stored.key === 'string' && validOrigin(stored.origin);
      const origin = previous?.origin || (options.push !== false ? {
        page: context.page(), y: w.scrollY, hash: w.location.hash,
        trigger: options.trigger || d.activeElement, href: (options.trigger || d.activeElement)?.getAttribute?.('href') || ''
      } : trusted ? { ...stored.origin, trigger: null } : { page: 'blog', y: 0, hash: '#blog', trigger: null, href: '' });
      const key = previous?.key || (trusted ? stored.key : 'post-' + Date.now() + '-' + (++epoch));
      const back = options.push !== false ? (previous ? previous.back : true) : !!(trusted && stored.back);
      session = { url, origin, key, back, closing: false }; context.state(url);
      if (options.push !== false) {
        const meta = { version: 1, documentKey, key, back, origin: { page: origin.page, y: origin.y, hash: origin.hash, href: origin.href } };
        w.history[previous ? 'replaceState' : 'pushState']({ rinsoraPost: meta }, '', '#/post/' + url.slice(6));
      }
      if (!previous) {
        modal.hidden = false; modal.inert = false; modal.setAttribute('aria-hidden', 'false');
        void modal.offsetHeight; // Preserve the existing local opening fade, not a startup scan.
        modal.classList.add('on'); d.body.classList.add('spa-post-open');
        focusInside(); shield();
        if (w.MutationObserver) {
          observer = new w.MutationObserver(() => { if (session && context.owner()) takeover(); });
          observer.observe(d.body, { attributes: true, attributeFilter: ['class'], childList: true });
          for (const dialog of d.querySelectorAll('dialog')) observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
        }
      }
      view.scrollTop = 0; load(); return true;
    }
    function close() {
      if (!session || session.closing) return false;
      if (session.back && w.history.state?.rinsoraPost?.key === session.key) {
        session.closing = true; ++epoch; request?.abort(); request = null; w.history.back(); return true;
      }
      const ticket = hide(true); w.history.replaceState(null, '', '#blog');
      context.navigate('blog', { push: false, scrollY: ticket.origin.page === 'blog' ? ticket.origin.y : 0 });
      restore(ticket, 'blog'); return true;
    }
    d.addEventListener('keydown', e => {
      if (!session || context.owner()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const controls = Array.from(modal.querySelectorAll(selector)).filter(el => el.tabIndex >= 0 && usable(el, false));
      e.preventDefault(); e.stopImmediatePropagation();
      const index = controls.indexOf(d.activeElement), next = index < 0 ? (e.shiftKey ? controls.length - 1 : 0) : (index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
      (controls[next] || closeButton || modal).focus();
    }, true);
    d.addEventListener('focusin', e => {
      if (!session || modal.contains(e.target)) return;
      if (context.owner()) takeover(); else focusInside();
    }, true);
    for (const name of ['pointerdown','click']) d.addEventListener(name, e => {
      if (!session || modal.contains(e.target)) return;
      if (context.owner()) { takeover(); return; }
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    d.addEventListener('beforetoggle', e => { if (session && e.target.tagName === 'DIALOG' && e.newState === 'open') takeover(); }, true);
    for (const name of ['wheel','touchstart','pointerdown','keydown']) d.addEventListener(name, () => { if (returnJob?.target) cancelReturn(); }, { capture: true, passive: true });
    w.addEventListener('pagehide', hide); closeButton?.addEventListener('click', close);
    return { open, close, hide, restore, takeover, isOpen: () => !!session };
  }
  /* article-modal-controller:end */
  const postModal = createArticleModalController(window, document, spaPost, spaPostView, spaPostBody, {
    reader: spaPost && createReader(spaPost, spaPostView, spaPostBody),
    page: () => AppState.currentPage,
    owner: () => body.matches('.room-open,.museum-open') || settingsPanel?.classList.contains('open') ||
      document.querySelector('dialog[open],#musicModal.open'),
    state: url => { postUrl = url; }, navigate: navigateTo,
    title: page => { document.title = TITLES[page] + ' · 空凛 · Rinsora 的小窝'; },
    links: page => $$('a[href]', sectionEl(page)),
    fallback: page => [$('#sectionTitle'), sectionEl(page)?.querySelector('h2,h3')]
  });
  function hidePost() { return postModal.hide(true); }
  function restorePostFocus(ticket, page) { postModal.restore(ticket, page); }
  function cancelPostForOwner() { postModal.takeover(); }
  function postOf(a) {
    const href = a?.getAttribute?.('href') || '';
    if (POST_HREF.test(href)) return href;
    if (postUrl && spaPost?.contains(a)) {
      try {
        const u = new URL(href, new URL(postUrl, location.href)), dir = new URL('posts/', location.href);
        const name = u.pathname.slice(dir.pathname.length);
        if (u.origin === dir.origin && u.pathname.startsWith(dir.pathname) && !u.search && !u.hash && /^[^/?#]+\.html$/i.test(name)) return 'posts/' + name;
      } catch (_) {}
    }
    return '';
  }
  function preparePostLinks(root) {
    if (!root) return;
    for (const link of root.querySelectorAll('a[href]')) {
      if (POST_HREF.test(link.getAttribute('href') || '') && !link.hasAttribute('tabindex')) link.tabIndex = 0;
    }
  }
  function openPost(url, push, trigger) {
    if (!/^posts\/[^\s/?#\\%<>"']+\.html$/u.test(url)) return false;
    const source = trigger || document.activeElement;
    window.RinsoraRoom?.leave({ restoreFocus: false, restoreScroll: false });
    window.RinsoraMemory?.hide();
    if (LAB_PREVIEW && window.RinsoraLab?.isOpen()) closeLab('list');
    if (AppState.museumOpen || museumEntry) exitMuseum({ restoreFocus: false });
    closeSettings({ restoreFocus: false, preserveArticle: true });
    return postModal.open(url, { push: push !== false, trigger: source });
  }
  function closePost() { return postModal.close(); }
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a');
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    if (postUrl && spaPost?.contains(a) && /(?:^|\/)index\.html#blog$/i.test(a.getAttribute('href') || '')) {
      e.preventDefault(); closePost(); return;
    }
    const url = postOf(a); if (!url) return;
    e.preventDefault(); openPost(url, true, a);
  });

  /* ============================================================
     initSettings —— 外观 / 特效 / 关于
     ============================================================ */
  /* settings-focus-controller:start -- tested from this exact implementation */
  function createSettingsFocusController(w, d, panel, mask, context) {
    let session = null, epoch = 0, retry = null, moving = false, focusCheck = null, stopOwnerWatch = null, background = [], returnRetry = null;
    const selector = 'a[href],button,input,select,textarea,[tabindex]';
    const isOpen = () => !!session && panel.classList.contains('open');
    function available(el) {
      return !!(el && el.nodeType === 1 && el.isConnected && !el.disabled && !el.hidden &&
        !el.closest('[inert],[hidden],[aria-hidden="true"]') && el.getClientRects().length &&
        w.getComputedStyle(el).visibility !== 'hidden');
    }
    function shieldBackground() {
      // Walk sibling branches on the ancestry path; never hide/inert an ancestor.
      for (let branch = panel; branch?.parentElement; branch = branch.parentElement) {
        for (const node of branch.parentElement.children) {
          if (node === branch || node === mask || /^(SCRIPT|STYLE|LINK|AUDIO)$/.test(node.tagName)) continue;
          background.push({ node, aria: node.getAttribute('aria-hidden') });
          node.setAttribute('aria-hidden', 'true');
        }
        if (branch.parentElement === d.body) break;
      }
    }
    function releaseBackground() {
      for (const { node, aria } of background) {
        if (node.getAttribute('aria-hidden') !== 'true') continue;
        if (aria === null) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', aria);
      }
      background = [];
    }
    function returnTarget(el) {
      if (!available(el) || ['BODY','HTML'].includes(el.tagName)) return false;
      if (!w.innerHeight || !w.innerWidth) return true;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < w.innerHeight && r.right > 0 && r.left < w.innerWidth;
    }
    function focusPanelTarget(target) {
      target.focus({ preventScroll: true });
      if (!panel.contains(d.activeElement) || d.activeElement === panel) return;
      const rect = d.activeElement.getBoundingClientRect(), box = panel.getBoundingClientRect();
      const delta = rect.top < box.top + 8 ? rect.top - box.top - 8 :
        rect.bottom > box.bottom - 8 ? rect.bottom - box.bottom + 8 : 0;
      if (delta) panel.scrollTop = Math.max(0, panel.scrollTop + delta);
    }
    function focusInside() {
      if (!isOpen() || moving || panel.contains(d.activeElement)) return;
      moving = true;
      const target = panel.querySelector('.set-tab.active') || panel.querySelector('button') || panel;
      focusPanelTarget(target);
      if (!panel.contains(d.activeElement)) panel.focus({ preventScroll: true });
      moving = false;
    }
    function close(options) {
      if (!session) {
        if (options?.restoreFocus === false && returnRetry !== null) { w.cancelAnimationFrame(returnRetry); returnRetry = null; ++epoch; }
        return false;
      }
      const saved = session, restore = options?.restoreFocus !== false;
      session = null; epoch++; focusCheck = null;
      if (retry !== null) w.cancelAnimationFrame(retry);
      retry = null;
      stopOwnerWatch?.(); stopOwnerWatch = null;
      panel.classList.remove('open'); mask?.classList.remove('open');
      d.body.style.overflow = saved.overflow;
      releaseBackground();
      const token = epoch, closePage = context.page();
      const returnFocus = () => {
        if (!restore || token !== epoch || closePage !== context.page() || saved.owner !== context.owner()) return;
        const active = d.activeElement;
        if (!panel.contains(active) && returnTarget(active) && (!context.accept || context.accept(active))) return;
        const target = saved.origin.page === context.page() && saved.origin.owner === context.owner() && returnTarget(saved.trigger) && (!context.accept || context.accept(saved.trigger)) ? saved.trigger :
          context.fallback().find(returnTarget);
        if (target) {
          if (target !== saved.trigger && !target.matches(selector)) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }
      };
      returnFocus();
      if (panel.contains(d.activeElement)) d.activeElement.blur();
      panel.inert = true; panel.setAttribute('aria-hidden', 'true');
      // One cancellable paint-boundary check handles native fragment focus clearing.
      if (returnRetry !== null) w.cancelAnimationFrame(returnRetry);
      returnRetry = restore ? w.requestAnimationFrame(() => { returnRetry = null; returnFocus(); }) : null;
      return true;
    }
    function open(trigger, origin) {
      if (!panel) return false;
      if (isOpen()) { focusInside(); return true; }
      if (returnRetry !== null) w.cancelAnimationFrame(returnRetry);
      returnRetry = null;
      const token = ++epoch;
      session = { trigger: trigger && !['BODY','HTML'].includes(trigger.tagName) && !panel.contains(trigger) ? trigger : null,
        page: context.page(), owner: context.owner(), origin: origin || { page: context.page(), owner: context.owner() }, overflow: d.body.style.overflow };
      stopOwnerWatch = context.watch?.(() => {
        if (session && epoch === token && session.owner !== context.owner()) close({ restoreFocus: false });
      });
      moving = true;
      panel.inert = false; panel.setAttribute('aria-hidden', 'false');
      // Modal focus must not wait outside the viewport for a compositor transition.
      panel.classList.add('focus-direct');
      panel.classList.add('open'); mask?.classList.add('open');
      d.body.style.overflow = 'hidden';
      moving = false;
      focusInside();
      shieldBackground();
      // Only a failed synchronous attempt gets one cancellable paint retry.
      // Neither correctness nor return-focus ownership depends on an animation.
      if (!panel.contains(d.activeElement)) retry = w.requestAnimationFrame(() => {
        retry = null;
        if (session && epoch === token && session.page === context.page() && session.owner === context.owner()) focusInside();
      });
      return true;
    }
    d.addEventListener('keydown', e => {
      if (!isOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation(); close(); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); e.stopImmediatePropagation(); focusInside(); return;
      }
      if (e.key !== 'Tab') return;
      const targets = Array.from(panel.querySelectorAll(selector)).filter(el => el.tabIndex >= 0 && available(el));
      e.preventDefault(); e.stopImmediatePropagation();
      const at = targets.indexOf(d.activeElement);
      const next = at < 0 ? (e.shiftKey ? targets.length - 1 : 0) :
        (at + (e.shiftKey ? -1 : 1) + targets.length) % targets.length;
      focusPanelTarget(targets[next] || panel);
    }, true);
    // The existing full-viewport mask blocks pointers; this capture guard also
    // rejects controls above it. Tab/focus guards and the scroll lock complete
    // the modal contract without restyling every background descendant as inert.
    for (const type of ['pointerdown','click']) d.addEventListener(type, e => {
      if (isOpen() && e.target !== mask && !panel.contains(e.target)) {
        e.preventDefault(); e.stopImmediatePropagation();
      }
    }, true);
    d.addEventListener('focusin', e => {
      if (isOpen() && !moving && !panel.contains(e.target)) {
        if (session.owner !== context.owner() || e.target.closest?.('[role="dialog"][aria-modal="true"]')) close({ restoreFocus: false });
        else focusInside();
      }
    }, true);
    // The browser may clear focus during its initial fragment commit without
    // dispatching a new focusin. Recheck ownership after that focusout task.
    panel.addEventListener('focusout', e => {
      // A pointer can move focus between controls before mouseup. Returning
      // focus to the top tab here would scroll the pressed control away.
      if (e.relatedTarget && panel.contains(e.relatedTarget)) return;
      if (!isOpen() || focusCheck === epoch) return;
      const token = epoch; focusCheck = token;
      w.queueMicrotask(() => {
        if (focusCheck === token) focusCheck = null;
        if (!session || epoch !== token || d.visibilityState === 'hidden') return;
        if (session.page !== context.page() || session.owner !== context.owner()) close({ restoreFocus: false });
        else focusInside();
      });
    });
    d.addEventListener('beforetoggle', e => {
      if (isOpen() && e.target.tagName === 'DIALOG' && e.newState === 'open') close({ restoreFocus: false });
    }, true);
    w.addEventListener('pagehide', () => close({ restoreFocus: false }));
    return { open, close, isOpen, page: () => session?.page, owner: () => session?.owner };
  }
  /* settings-focus-controller:end */
  const settingsContext = {
    page: () => html.dataset.preSection || AppState.currentPage,
    owner: () => document.querySelector('dialog[open]')?.id || $('#musicModal.open')?.id ||
      (body.classList.contains('room-open') ? 'room' : AppState.museumOpen ? 'museum' : postUrl || ''),
    watch: notify => {
      if (!window.MutationObserver) return null;
      let live = true;
      const watchPopup = () => {
        const popup = $('#musicModal');
        if (popup) observer.observe(popup, { attributes: true, attributeFilter: ['class'] });
      };
      const observer = new MutationObserver(() => {
        if (!live) return;
        watchPopup(); notify();
      });
      observer.observe(body, { childList: true }); watchPopup();
      return () => { live = false; observer.disconnect(); };
    },
    accept: el => {
      const owner = settingsContext.owner();
      const root = document.getElementById(owner) || (owner === 'museum' ? $('#mmScene') : owner === postUrl ? spaPost : null);
      return !owner || !!root?.contains(el);
    },
    fallback: () => {
      const owner = settingsContext.owner();
      const root = document.getElementById(owner) || (owner === 'museum' ? $('#mmScene') : owner === postUrl ? spaPost : null);
      return owner ? Array.from(root?.querySelectorAll('button,a[href],[tabindex]') || []) :
        [$('.mobile-nav [data-target="' + AppState.currentPage + '"]'), $('#sectionTitle'), sectionEl(AppState.currentPage)?.querySelector('h2,h3'),
          ...$$('a[href],button,[tabindex]', sectionEl(AppState.currentPage)), enterBtn];
    }
  };
  const settingsFocus = createSettingsFocusController(window, document, settingsPanel, settingsMask, settingsContext);
  function openSettings(event) {
    // Welcome has no settings entry; never lock it behind an invisible drawer.
    if (!app?.classList.contains('visible') && !html.hasAttribute('data-pre-section')) return false;
    if (settingsFocus.isOpen()) return settingsFocus.open();
    // These foreground owners cover #app; never focus settings behind them.
    if (AppState.museumOpen || $('#musicModal.open') || document.querySelector('dialog[open]:not(#labDetail):not(#labLightbox):not(#memoryDetail)')) return false;
    const trigger = event?.currentTarget?.nodeType === 1 ? event.currentTarget : document.activeElement;
    const origin = { page: settingsContext.page(), owner: settingsContext.owner() };
    window.RinsoraRoom?.leave({ restoreFocus: false, restoreScroll: false });
    window.RinsoraMemory?.hide();
    cancelPostForOwner();
    if (LAB_PREVIEW && window.RinsoraLab?.isOpen()) closeLab('list');
    if (museumEntry && !AppState.museumOpen) exitMuseum();
    return settingsFocus.open(trigger, origin);
  }
  function closeSettings(options) {
    if (postUrl && options?.restoreFocus === false && !options.preserveArticle) cancelPostForOwner();
    return settingsFocus.close(options);
  }
  $$('.settings-open').forEach((b) => b.addEventListener('click', openSettings));
  $('#settingsClose') && $('#settingsClose').addEventListener('click', closeSettings);
  settingsMask && settingsMask.addEventListener('click', closeSettings);

  $$('.set-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.set-tab').forEach((x) => x.classList.remove('active'));
      $$('.set-pane').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      const pane = $('.set-pane[data-pane="' + btn.dataset.tab + '"]');
      pane && pane.classList.add('active');
    });
  });

  $$('.theme-grid button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.theme || btn.dataset.palette || 'candy';
      withViewTransition(() => {
        if (name === 'night') applyNight(true, true);
        else { state.night = false; applyPalette(PALETTE_OF[name] || name, true); }
      });
      toast('已换上「' + btn.textContent.trim().split('\n')[0] + '」 ✦');
    });
  });

  const hueRange = $('#hueRange');
  if (hueRange) {
    hueRange.value = state.hue;
    hueRange.addEventListener('input', (e) => applyHue(Number(e.target.value) || 0, true));
  }

  $$('.switch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.setting;
      if (!k) return;                        /* 夜间开关走 toggleTheme，不在这里 */
      state.effects[k] = !state.effects[k];
      store.set('rinsora-effect-' + k, state.effects[k] ? 'on' : 'off');
      applyEffects();
    });
  });
  const nightSwitch = $('#nightSwitch');
  nightSwitch && nightSwitch.addEventListener('click', toggleTheme);

  /* ============================================================
     星尘（真 canvas，不是一堆 ✦）
     ============================================================ */
  const starfield = (() => {
    const canvas = $('#starCanvas');
    const ctx = canvas?.getContext('2d');
    if (!ctx) return { sync() {} };

    const colors = ['#ff96c2', '#ffd57f', '#c3b2ff', '#9fe1d2', '#9aceff'];
    const rand = (a, b) => Math.random() * (b - a) + a;
    const interval = 1000 / 30;
    let w = 0, h = 0, dpr = 0, dots = [], sprites = [], needsResize = true;
    let raf = 0, previous = 0, next = 0, elapsed = 0;

    /* 五种色彩、两种形状各画一次。帧内只需贴图，避开逐颗创建路径和模糊。 */
    function sprite(color, star) {
      const image = document.createElement('canvas');
      image.width = image.height = Math.ceil(48 * dpr);
      const pen = image.getContext('2d');
      pen.setTransform(dpr, 0, 0, dpr, 24 * dpr, 24 * dpr);
      pen.fillStyle = pen.shadowColor = color;
      pen.shadowBlur = (star ? 12 : 9) * dpr;
      if (star) {
        pen.rotate(rand(-.5, .5));
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4, r = i % 2 ? 1.3 : 3.8;
          pen.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
      } else {
        pen.arc(0, 0, 2.2, 0, Math.PI * 2);
      }
      pen.fill();
      return image;
    }

    function resize() {
      needsResize = false;
      // 限制高分屏的透明画布开销，窗口尺寸不变时保留粒子位置。
      const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4e6 / Math.max(1, innerWidth * innerHeight)));
      if (innerWidth === w && innerHeight === h && ratio === dpr) return;
      if (dpr !== ratio) {
        dpr = ratio;
        sprites = colors.map(color => [sprite(color, false), sprite(color, true)]);
      }
      w = innerWidth; h = innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round((w <= 760 ? 56 : 108) + Math.min(32, w * h / 40000));
      dots = Array.from({ length: count }, () => ({
        x: rand(0, w), y: rand(0, h),
        vx: rand(-7, 7), vy: rand(-6, 6),
        size: rand(22, 52), alpha: rand(.34, .88),
        phase: rand(0, Math.PI * 2), speed: rand(1, 2.4),
        image: sprites[Math.floor(Math.random() * sprites.length)][Math.random() < .34 ? 1 : 0]
      }));
    }
    window.addEventListener('resize', () => { needsResize = true; }, { passive: true });

    function drawStars(now) {
      raf = requestAnimationFrame(drawStars);
      if (now < next - 1) return;
      // 按秒积分，让高刷屏和低帧率设备保持同样的漂移和呼吸节奏。
      const dt = previous ? Math.min(.1, (now - previous) / 1000) : 0;
      previous = now;
      next = next + interval > now ? next + interval : now + interval;
      elapsed += dt;
      if (needsResize) resize();
      ctx.clearRect(0, 0, w, h);
      for (const p of dots) {
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x < -12) p.x = w + 12; else if (p.x > w + 12) p.x = -12;
        if (p.y < -12) p.y = h + 12; else if (p.y > h + 12) p.y = -12;
        const pulse = .75 + .25 * Math.sin(p.phase + elapsed * p.speed);
        const size = p.size * (.65 + .35 * pulse);
        ctx.globalAlpha = p.alpha * pulse;
        ctx.drawImage(p.image, p.x - size / 2, p.y - size / 2, size, size);
      }
    }

    function sync() {
      if (!state.effects.particles || motionPaused()) {
        if (raf) cancelAnimationFrame(raf);
        raf = previous = next = 0;
        // 抽屉转场保留静帧，显式关闭粒子或减少动态效果时释放画布。
        if ((!state.effects.particles || reduceMotion()) && w) {
          canvas.width = canvas.height = w = h = dpr = 0;
          dots = []; sprites = [];
          needsResize = true;
        }
      } else if (!raf) {
        raf = requestAnimationFrame(drawStars);
      }
    }
    return { sync };
  })();

  /* ============================================================
     initClock —— 世界时钟
     ------------------------------------------------------------
     今日 / 本周 / 本月 / 今年 四条真实进度（按自然周期算，不是估算）。
     最后更新时间由 latestUpdate() 从博客卡片 ∪ 项目数据的最大日期取；
     一个都没有时回落到今天的日期 —— 绝不显示「Last update —」。
     ============================================================ */
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function pad(n) { return String(n).padStart(2, '0'); }

  /* 某个日期在当年的第几天（用于年进度） */
  function dayOfYear(d) {
    const start = new Date(d.getFullYear(), 0, 1);
    return Math.floor((d - start) / 86400000) + 1;
  }
  function daysInYear(y) {
    return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365;
  }
  /* 本周从周一算起 */
  function weekProgress(now) {
    const dow = (now.getDay() + 6) % 7;                        /* 周一 = 0 */
    const passed = dow * 86400000 + now.getHours() * 3600000 + now.getMinutes() * 60000 + now.getSeconds() * 1000;
    return (passed / (7 * 86400000)) * 100;
  }

  function updateClock() {
    const now = new Date();
    const clock = $('#liveClock'), date = $('#liveDate');
    if (clock) clock.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes());
    if (date) {
      date.textContent = now.getFullYear() + '.' + pad(now.getMonth() + 1) + '.' + pad(now.getDate()) +
        ' · ' + DAY_NAMES[now.getDay()];
    }

    const dayPct = ((now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86400) * 100;
    const pctOfMonth = ((now.getDate() - 1) * 86400000 +
      (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) * 1000) /
      (new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() * 86400000) * 100;
    const yearPct = ((dayOfYear(now) - 1) * 86400000 +
      (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) * 1000) /
      (daysInYear(now.getFullYear()) * 86400000) * 100;

    const set = (id, v) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.width = Math.max(0, Math.min(100, v)).toFixed(2) + '%';
      const out = document.getElementById(id + 'Pct');
      if (out) out.textContent = Math.floor(v) + '%';
    };
    set('dayBar', dayPct);
    set('weekBar', weekProgress(now));
    set('monthBar', pctOfMonth);
    set('yearBar', yearPct);

    /* 兼容旧结构（那条单独的今日进度条） */
    const bar = $('#timeProgress'), label = $('#dayPercent');
    if (bar) bar.style.width = dayPct.toFixed(2) + '%';
    if (label) label.textContent = Math.floor(dayPct) + '%';

    /* 世界时钟那句「今天」 */
    const todayLine = $('#todayLine');
    if (todayLine) {
      todayLine.textContent = DAY_NAMES[now.getDay()] + ' · ' + now.getDate() + ' ' + MONTH_NAMES[now.getMonth()];
    }
    const zone = $('#timeZone');
    if (zone && !zone.dataset.done) {
      let tz = '';
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
      const off = -now.getTimezoneOffset() / 60;
      zone.textContent = (tz ? tz + ' · ' : '') + 'UTC' + (off >= 0 ? '+' : '') + off;
      zone.dataset.done = '1';
    }
  }

  /* ============================================================
     initMoments —— 碎碎念
     ------------------------------------------------------------
     数据在 moments-data.js（window.RINSORA_MOMENTS）。首页 #about 里
     那三条「一点碎碎念」和独立分栏 #moments 读同一份数据，
     不在两处各写一份。
     ============================================================ */
  function momentItems() {
    const raw = window.RINSORA_MOMENTS;
    let list = [];
    if (raw && Array.isArray(raw.items)) list = raw.items.slice();
    if (!list.length) {
      /* 数据文件没加载（手滑删了 / CDN 挂了）时的兜底，不让页面空掉 */
      list = [{ date: '今天', text: '这里会慢慢记下一些小事情 ✦', mood: '✦', tags: [] }];
    }
    return list
      .map((m) => ({
        date: String(m.date || '').trim(),
        text: String(m.text || '').trim(),
        mood: String(m.mood || '✦').trim(),
        tags: Array.isArray(m.tags) ? m.tags.map(String).filter(Boolean) : []
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  function renderMoments() {
    const list = momentItems();

    /* --- 独立分栏：时间线 --- */
    const host = $('#momentsGrid');
    if (host) {
      host.innerHTML = list.map((m, i) =>
        '<article class="moment-entry reveal" style="--rd:' + Math.min(i * 70, 420) + 'ms">' +
          '<div class="moment-card card">' +
            '<div class="moment-time"><i>' + esc(m.mood) + '</i>' + esc(m.date) + '</div>' +
            '<p class="moment-body">' + esc(m.text).replace(/\n/g, '<br>') + '</p>' +
            (m.tags.length
              ? '<div class="moment-tags">' + m.tags.map((t) => '<span>' + esc(t) + '</span>').join('') + '</div>'
              : '') +
            '<span class="moment-mood" aria-hidden="true">' + esc(m.mood) + '</span>' +
          '</div>' +
        '</article>').join('');

      const count = $('#momentsCount');
      if (count) count.textContent = list.length;
      const last = $('#momentsLast');
      if (last) last.textContent = list[0] ? list[0].date : '—';
    }

    /* --- 主页的「一点碎碎念」：取最新的三条 --- */
    const teaser = $('#momentsTeaser') || $('#about .moments-grid');
    if (teaser && teaser.id !== 'momentsGrid') {
      teaser.innerHTML = list.slice(0, 3).map((m) =>
        '<article class="moment-card card tilt-card">' +
          '<div class="moment-date">' + esc(m.date) + '</div>' +
          '<p>' + esc(m.text).replace(/\n/g, '<br>') + '</p>' +
          '<span class="moment-icon">' + esc(m.mood) + '</span>' +
        '</article>').join('');
    }
    observeReveal();
  }

  /* ============================================================
     最近发布 / 博客筛选
     ============================================================ */
  function readRecentPosts(limit) {
    return $$('#blog .blog-grid .blog-card').map((card) => {
      const a = $('.card-title-link', card), d = $('.date', card), p = card.querySelector('p');
      if (!a) return null;
      return { title: a.textContent.trim(), href: a.getAttribute('href') || '#', date: d ? d.textContent.trim() : '', desc: p ? p.textContent.trim() : '', category: card.dataset.cat || '' };
    }).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit || 3);
  }
  function readRecentProjects(limit) {
    const raw = window.RINSORA_PROJECTS || {};
    const items = Array.isArray(raw.items) ? raw.items.slice() : [];
    const sorter = (window.RinsoraProjects && window.RinsoraProjects.newestFirst) ||
      ((list) => list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))));
    return sorter(items).slice(0, limit || 3);
  }
  function latestUpdate() {
    const dates = [];
    $$('#blog .blog-grid .blog-card .date').forEach((x) => dates.push(x.textContent.trim()));
    ((window.RINSORA_PROJECTS || {}).items || []).forEach((x) => { if (x && x.date) dates.push(String(x.date)); });
    /* 碎碎念也算一次更新 —— 只写了碎碎念也是「在做事情」 */
    momentItems().forEach((m) => { if (m.date) dates.push(m.date); });
    dates.sort();
    if (dates.length) return dates[dates.length - 1];
    /* 什么都没写过时用今天，绝不显示「Last update —」 */
    const n = new Date();
    return n.getFullYear() + '.' + pad(n.getMonth() + 1) + '.' + pad(n.getDate());
  }
  function buildRecent() {
    const host = $('#recentFeed');
    if (!host) return;
    const posts = readRecentPosts(3);
    const projects = readRecentProjects(3);
    if (window.RinsoraUI02) {
      host.innerHTML = window.RinsoraUI02.renderRecent(posts, projects);
      preparePostLinks(host);
      return;
    }
    if (!posts.length && !projects.length) { host.innerHTML = ''; return; }

    /* ⚠️ 每个区块是「recent-grid-wrap > (recent-sub + recent-grid)」两层，
       结尾必须写两个 </div>。少写一个的话浏览器会把第二块解析成第一块的子元素
       （嵌套），于是「博客卡片 → 最新项目线」之间那段间距直接变成 0，
       而 .recent-grid-wrap 的 margin 只作用在整块之后 —— 改 CSS 怎么改都没反应。 */
    let out = '<div class="section-heading fancy-heading"><span>✧</span><h3>最近发布</h3><small>RECENT</small><span class="line"></span></div>';
    if (posts.length) {
      out += '<div class="recent-grid-wrap"><div class="recent-sub"><i></i>最新博客<span class="rt-line"></span></div><div class="recent-grid">' +
        posts.map((p) =>
          '<a class="recent-card" href="' + esc(p.href) + '">' +
            '<span class="rc-kind">BLOG</span>' +
            '<b class="rc-title">' + esc(p.title) + '</b>' +
            '<span class="rc-desc">' + esc(p.desc) + '</span>' +
            '<span class="rc-foot"><span>' + esc(p.date) + '</span><span>READ MORE ↗</span></span>' +
          '</a>').join('') + '</div></div>';
    }
    if (projects.length) {
      out += '<div class="recent-grid-wrap"><div class="recent-sub"><i class="k-proj"></i>最新项目<span class="rt-line"></span></div><div class="recent-grid">' +
        projects.map((p) => {
          const tag = p.url ? 'a' : 'div';
          const attr = p.url ? ' href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer"' : '';
          return '<' + tag + ' class="recent-card"' + attr + '>' +
            '<span class="rc-kind k-proj">PROJECT</span>' +
            '<b class="rc-title">' + esc(p.name || '未命名') + '</b>' +
            '<span class="rc-desc">' + esc(p.desc || '') + '</span>' +
            '<span class="rc-foot"><span>' + esc(p.date || '') + '</span><span>' + (p.url ? 'OPEN ↗' : '') + '</span></span>' +
          '</' + tag + '>';
        }).join('') + '</div></div>';
    }
    host.innerHTML = out;
    preparePostLinks(host);
  }

  function blogCards() { return $$('#blog .blog-grid .blog-card'); }
  function applyBlogFilter(cat) {
    let visible = 0;
    blogCards().forEach((card) => {
      const hit = !cat || (card.dataset.cat || '') === cat;
      card.hidden = !hit;
      if (hit) visible++;
    });
    const empty = $('#blogEmpty');
    if (empty) empty.hidden = visible > 0;
  }
  function buildBlogFilter() {
    preparePostLinks($('#blog'));
    const host = $('#blogFilter');
    if (!host) return;
    const cats = Array.from(new Set(blogCards().map((c) => (c.dataset.cat || '').trim()).filter(Boolean)));
    if (cats.length < 2) { host.innerHTML = ''; applyBlogFilter(''); return; }
    host.innerHTML = ['全部'].concat(cats).map((c, i) =>
      '<button class="bf-chip' + (i === 0 ? ' active' : '') + '" type="button" data-cat="' + esc(i ? c : '') + '">' + esc(c) + '</button>'
    ).join('');
    /* 事件委托：筛选条会随着新文章重新渲染，绑在 host 上才不会失效 */
    host.onclick = (e) => {
      const btn = e.target.closest('.bf-chip');
      if (!btn) return;
      $$('.bf-chip', host).forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      applyBlogFilter(btn.dataset.cat || '');
    };
    applyBlogFilter('');
  }

  /* ============================================================
     initReveal —— 滚动进场（IntersectionObserver）
     ------------------------------------------------------------
     只有「当前不在视口里」的元素才加 .reveal（也就是才隐藏）。
     已经在首屏内的元素直接标 .in，从来不会被隐藏 ——
     这样即便 IO 完全不回调，首屏也一定是可见的。
     另外还有一条 1.2s 的兜底：到点把所有还没 .in 的都补上。
     ============================================================ */
  let revealIO = null;
  function observeReveal() {
    if (reduceMotion() || !('IntersectionObserver' in window)) return;
    if (!body.classList.contains('fx-reveal')) body.classList.add('fx-reveal');

    if (!revealIO) {
      revealIO = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (!en.isIntersecting) return;
          en.target.classList.add('in');
          revealIO.unobserve(en.target);
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: .08 });
    }

    const vh = innerHeight || 800;
    // Read the whole batch before changing classes. Alternating a geometry read
    // and .in writes forced a fresh style/layout pass for each timeline card.
    const pending = $$('.reveal:not(.in)').filter(el => !el.dataset.rv)
      .map(el => ({ el, rect: el.getBoundingClientRect() }));
    pending.forEach(({ el, rect: r }) => {
      el.dataset.rv = '1';
      /* 首屏（含一点余量）内的不藏，直接算「已进场」 */
      if (r.top < vh * 1.15 && r.bottom > -40) {
        el.classList.add('in');
        return;
      }
      revealIO.observe(el);
    });

    clearTimeout(observeReveal._t);
    observeReveal._t = setTimeout(() => {
      $$('.reveal:not(.in)').forEach((el) => el.classList.add('in'));
    }, 1400);
  }

  /* ============================================================
     initEffects —— 鼠标：卡片倾斜 / 光晕 / 涟漪 / 心形爆开
     ============================================================ */
  const cursorDot = $('#cursorDot'), cursorRing = $('#cursorRing'), ambientGlow = $('#ambientGlow');
  const scene = $('.scene'), sky = $('#starCanvas'), mascot = $('#landingMascot');
  const hoverTargets = 'a,button,.card,.mp-btn,.mp-disc,.avatar-button,.radial-item,.bf-chip,input,textarea,select';
  let mx = 0, my = 0, rx = 0, ry = 0, glowX = 0, glowY = 0;
  let cursorRaf = 0, lastFrame = 0, pointerTarget = null, hoverCard = null;
  const finePointer = () => pointerQuery?.matches !== false;

  // 抽屉会给 body 的直接子节点加 translate 过渡并重启命中测试。
  // 光标层自行定位，既不能多延迟半秒，也不能隐身后挡住房间热区。
  for (const layer of [cursorDot, cursorRing, ambientGlow]) {
    if (layer) layer.style.pointerEvents = 'none';
  }
  if (cursorDot) cursorDot.style.transitionProperty = 'none';
  if (cursorRing) cursorRing.style.transitionProperty = 'transform, border-color, background';
  if (ambientGlow) {
    ambientGlow.style.left = ambientGlow.style.top = '0';
    ambientGlow.style.transitionProperty = 'opacity';
  }

  function resetCard() {
    if (!hoverCard) return;
    for (const name of ['--tx', '--ty', '--spot-x', '--spot-y']) hoverCard.style.removeProperty(name);
    hoverCard = null;
  }

  function resetTilt() {
    resetCard();
    for (const el of [scene, sky]) {
      el?.style.removeProperty('--v4-bg-x');
      el?.style.removeProperty('--v4-bg-y');
    }
    mascot?.style.removeProperty('--v4-rx');
    mascot?.style.removeProperty('--v4-ry');
  }

  function resetPointer() {
    if (cursorRaf) cancelAnimationFrame(cursorRaf);
    cursorRaf = lastFrame = 0;
    pointerTarget = null;
    body.classList.remove('cursor-hover', 'cursor-on');
    resetTilt();
  }

  function syncMotion() {
    const { tilt, cursor, particles, ripple } = state.effects;
    const paused = motionPaused();
    body.classList.toggle('no-tilt', !tilt || reduceMotion() || !finePointer());
    if (entryRaf && (paused || !particles)) clearEntryParticles();
    if (paused || !ripple) $$('.click-ripple,.cursor-burst').forEach(el => el.remove());
    if (paused || !finePointer() || (!cursor && !tilt)) {
      resetPointer();
    } else {
      if (!tilt) resetTilt();
      if (!cursor) body.classList.remove('cursor-hover', 'cursor-on');
    }
    starfield.sync();
  }
  motionQuery?.addEventListener?.('change', syncMotion);
  pointerQuery?.addEventListener?.('change', syncMotion);
  document.addEventListener('visibilitychange', syncMotion);
  const motionCover = new MutationObserver(() => {
    const next = homeCovered();
    if (covered === next) return;
    covered = next;
    syncMotion();
  });
  motionCover.observe(body, { attributes: true, attributeFilter: ['class'] });
  motionCover.observe(html, { attributes: true, attributeFilter: ['data-room-entry'] });

  function trackPointer(e) {
    if (e.pointerType === 'touch' || !finePointer() || motionPaused()) return;
    if (!state.effects.cursor && !state.effects.tilt) return;
    mx = e.clientX; my = e.clientY;
    pointerTarget = e.target;
    if (!cursorRaf) cursorRaf = requestAnimationFrame(cursorLoop);
  }
  document.addEventListener('pointermove', trackPointer, { passive: true });
  document.addEventListener('pointerover', trackPointer, { passive: true });
  document.addEventListener('pointerleave', resetPointer);
  window.addEventListener('blur', resetPointer);

  /* 一帧只量一次卡片，同时更新高光和倾角。视差变量仅写在实际使用它们的层。 */
  function cursorLoop(now) {
    cursorRaf = 0;
    const { cursor, tilt } = state.effects;
    if (pointerTarget) {
      const card = tilt && pointerTarget.closest?.('.tilt-card,.card');
      const rect = card && card.getBoundingClientRect();
      if (card !== hoverCard) resetCard();
      if (rect?.width && rect.height) {
        const x = (mx - rect.left) / rect.width, y = (my - rect.top) / rect.height;
        card.style.setProperty('--tx', (x - .5).toFixed(3));
        card.style.setProperty('--ty', (y - .5).toFixed(3));
        card.style.setProperty('--spot-x', (x * 100).toFixed(1) + '%');
        card.style.setProperty('--spot-y', (y * 100).toFixed(1) + '%');
        hoverCard = card;
      }
      if (cursor) {
        if (!body.classList.contains('cursor-on')) {
          rx = glowX = mx; ry = glowY = my;
          body.classList.add('cursor-on');
        }
        body.classList.toggle('cursor-hover', !!pointerTarget.closest?.(hoverTargets));
        if (cursorDot) cursorDot.style.translate = mx + 'px ' + my + 'px';
      }
      pointerTarget = null;
    }

    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .1) : 1 / 60;
    const follow = 1 - Math.exp(-6 * dt);
    glowX += (mx - glowX) * follow;
    glowY += (my - glowY) * follow;
    if (cursor) {
      const ring = 1 - Math.exp(-14 * dt);
      rx += (mx - rx) * ring; ry += (my - ry) * ring;
      if (cursorRing) cursorRing.style.translate = rx + 'px ' + ry + 'px';
      if (ambientGlow) ambientGlow.style.translate = glowX + 'px ' + glowY + 'px';
    }
    if (tilt && html.classList.contains('v4')) {
      const x = glowX / Math.max(1, innerWidth) * 2 - 1;
      const y = glowY / Math.max(1, innerHeight) * 2 - 1;
      for (const el of [scene, sky]) {
        if (!el || (el === sky && !state.effects.particles)) continue;
        el.style.setProperty('--v4-bg-x', (-x * 7).toFixed(2) + 'px');
        el.style.setProperty('--v4-bg-y', (-y * 5).toFixed(2) + 'px');
      }
      if (mascot && !AppState.entered) {
        mascot.style.setProperty('--v4-rx', (-y * 2.4).toFixed(2) + 'deg');
        mascot.style.setProperty('--v4-ry', (x * 3.6).toFixed(2) + 'deg');
      }
    }
    lastFrame = 0;
    if (Math.max(Math.abs(mx - glowX), Math.abs(my - glowY)) > .1) {
      lastFrame = now;
      cursorRaf = requestAnimationFrame(cursorLoop);
    }
  }

  document.addEventListener('pointerdown', (e) => {
    if (!state.effects.ripple || motionPaused() || e.button !== 0) return;
    if (e.target.closest && e.target.closest('input,textarea,select')) return;

    const el = document.createElement('span');
    el.className = 'click-ripple';
    el.style.left = e.clientX + 'px';
    el.style.top = e.clientY + 'px';
    body.appendChild(el);
    setTimeout(() => el.remove(), 650);

    /* 心形小爆开：6 个粒子、620ms 生命，不是拖尾 */
    if (!body.classList.contains('cursor-on')) return;
    for (let i = 0; i < 6; i++) {
      const sp = document.createElement('span');
      sp.className = 'cursor-burst';
      sp.setAttribute('aria-hidden', 'true');
      sp.textContent = i % 2 ? '♡' : '✦';
      const ang = (i / 6) * Math.PI * 2 + Math.random() * .5;
      const dist = 22 + Math.random() * 16;
      sp.style.setProperty('--bx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      sp.style.setProperty('--by', (Math.sin(ang) * dist).toFixed(1) + 'px');
      sp.style.left = e.clientX + 'px';
      sp.style.top = e.clientY + 'px';
      sp.style.animationDelay = (i * 18) + 'ms';
      body.appendChild(sp);
      setTimeout(() => sp.remove(), 800);
    }
  }, { passive: true });

  /* ============================================================
     提示条 / 键盘 / 无障碍
     ============================================================ */
  let toastEl, toastTimer;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'blog-toast';
      body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = 'blog-toast show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = 'blog-toast'; }, 2400);
  }

  /* 侧栏联系方式：GitHub / Bilibili 是真实 <a>（新标签打开，不用 JS），
     QQ / 邮箱走剪贴板复制 + toast 反馈。 */
  function copyText(text, label) {
    const ok = () => toast('已复制' + label + '：' + text);
    const no = () => toast('复制失败，请手动复制：' + text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok).catch(no);
      return;
    }
    /* 旧浏览器 / 非安全上下文 fallback：textarea + execCommand */
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-999px;opacity:0';
      body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const done = document.execCommand('copy');
      body.removeChild(ta);
      done ? ok() : no();
    } catch (e) { no(); }
  }
  $$('.side-link[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copy, btn.dataset.label || ''));
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSettings(e); return; }
    if (settingsFocus.isOpen()) return; // The modal owns keyboard input until close or navigation.
    if (e.key === 'Escape') {
      /* Escape 的收口顺序：
         音乐博物馆 → 文章浮层 → 设置抽屉 → 导航 → 添加音乐弹窗。
         博物馆排最前：它是「最外面那一层」，Esc 应该先退它。
         两边都幂等，误调不会出事。 */
      if (museumEntry || AppState.museumOpen || (window.RinsoraMuseum && window.RinsoraMuseum.isOpen())) {
        exitMuseum();
        return;
      }
      if (window.RinsoraMemory?.isOpen()) { e.preventDefault(); window.RinsoraMemory.close(); return; }
      if (LAB_PREVIEW && window.RinsoraLab?.isOpen()) { e.preventDefault(); closeLab('back'); return; }
      if (postUrl) { closePost(); return; }
      closeSettings();
      closeNav(true);
      if (window.RinsoraMusicUpload && window.RinsoraMusicUpload.close) window.RinsoraMusicUpload.close();
      return;
    }
    if (postUrl || typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '1') navigateTo('about');
    if (e.key === '2') navigateTo('blog');
    if (e.key === '3') navigateTo('projects');
    if (e.key === '4') navigateTo('moments');
  });

  /* ============================================================
     initPageTransitions —— 跨文档转场
     ------------------------------------------------------------
     站内看文章走的是 #spaPost 浮层（不换文档）。真正会换文档的是：
       · 从文章页点「回到博客列表」→ index.html#blog
       · 文章之间互跳 / 直接打开某篇
       · 进后台页（editor / project-editor）
     这些没法不刷新，但可以把「白屏那一瞬」盖住：
     点下去 → 遮罩淡入（200ms）→ 真正跳转；
     新文档 <head> 里的内联脚本看到 sessionStorage 标记后挂 data-enter，
     由一条纯 CSS 动画把遮罩掀开（万一脚本没跑，fill:forwards 也会掀）。
     ============================================================ */
  const NAV_FLAG = 'rinsora-nav';
  function initPageTransitions() {
    /* 本页已经接管过就别重复绑 */
    if (html.dataset.navReady) return;
    html.dataset.navReady = '1';

    /* ⚠️ 这里**必须是冒泡阶段**，不能用捕获（第三个参数传 true 会踩坑）：
       文章浮层那套（openPost / closePost）是在 document 的冒泡监听里做的，
       而它注册得更早。挂捕获就会**抢在浮层之前**执行 —— 浮层里
       「回到博客列表」的 href 是 `../index.html#blog`，按「跨文档链接」
       一处理就把页面真的导航走了：<audio> 被销毁、音乐断掉，
       正好把浮层存在的意义抹掉（探针 ① 就是被这个打红的）。
       冒泡阶段 + 依赖 e.defaultPrevented，顺序就永远是确定的：
       浮层先处理，处理掉的自会 preventDefault，这里直接放行。 */
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a) return;
      /* 兜底：浮层打开时，浮层内部的一切链接都归浮层管 */
      if (postUrl && spaPost && spaPost.contains(a)) return;
      const href = a.getAttribute('href') || '';
      if (!href || a.target === '_blank' || a.hasAttribute('download')) return;
      if (/^(#|mailto:|tel:|javascript:)/i.test(href)) return;
      if (a.dataset.noSwup != null) return;                     /* 显式排除 */
      /* 站内文章已经由浮层接管，这里不再插手 */
      if (POST_HREF.test(href)) return;

      let target;
      try { target = new URL(a.href, location.href); } catch (err) { return; }
      if (target.origin !== location.origin) return;
      /* 同页只换 hash 的链接交给 hash 路由，不要遮罩 */
      if (target.pathname === location.pathname && target.hash) return;
      /* 文章页之间互跳：交给浮层的那条会走不到这里，剩下的才做遮罩 */
      if (reduceMotion()) return;

      e.preventDefault();
      session.set(NAV_FLAG, target.pathname);                    /* 给下一个文档留标记 */
      const cover = $('#pageCover');
      if (cover) cover.classList.add('on');
      setTimeout(() => { location.href = target.href; }, 210);
    });
  }

  /* ============================================================
     initA11y / initPage
     ============================================================ */
  /* 底栏 / 扇形导航都带 aria-current，读屏软件能报「当前在哪一栏」。
     写成独立函数（而不是关在 initA11y 里）是因为 navigateTo 也要调它 ——
     否则只有「鼠标点的」那次会更新，程序化切换（深链、后退、
     代码调用 API）之后 aria-current 会一直停在上一栏。
     函数声明会提升，navigateTo 里可以放心先引用。 */
  function syncA11y(page) {
    $$('.radial-item,.mobile-nav button,.top-links button').forEach((b) => {
      if (b.dataset.target === page) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }

  function initA11y() {
    syncA11y(AppState.currentPage);
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.radial-item,.mobile-nav button,.top-links button');
      if (b?.dataset.target) syncA11y(AppState.currentPage);
    });
    /* 侧栏头像本身是个按钮，把状态说清楚 */
    if (avatarButton) {
      avatarButton.setAttribute('aria-expanded', 'false');
      navWrap && navWrap.addEventListener('mouseenter', () => avatarButton.setAttribute('aria-expanded', 'true'));
      navWrap && navWrap.addEventListener('mouseleave', () => avatarButton.setAttribute('aria-expanded', 'false'));
      avatarButton.addEventListener('click', () => {
        avatarButton.setAttribute('aria-expanded', navWrap.classList.contains('open') ? 'true' : 'false');
      });
    }
  }

  /* 页面级初始化：跨文档转场后（如果将来改成不刷新）也要能重跑一遍 */
  function initPage() {
    renderMoments();
    buildRecent();
    buildBlogFilter();
    updateClock();
    applyEffects();
    layoutRadialNav();
    observeReveal();
    const n = $('#nowUpdate');
    if (n) n.textContent = latestUpdate();
  }

  /* ============================================================
     对外接口 + 启动
     ============================================================ */
  window.RinsoraHome = {
    AppState,
    navigateTo,
    routeHash,
    openLab,
    closeLab,
    openPost,
    closePost,
    initPage,
    initApp,
    observeReveal,
    refreshRecent() {
      buildRecent();
      const n = $('#nowUpdate');
      if (n) n.textContent = latestUpdate();
      observeReveal();
    },
    refreshBlogFilter: buildBlogFilter,
    refreshMoments: renderMoments,
    layoutRadialNav,
    /* 扇形导航的展开 / 收起。暴露出来是为了让回归装置能走**真实入口** ——
       直接 classList.add('open') 会被别的路径挂上的 .nav-closed 压住
       （两条规则特异性相同、.nav-closed 写在后面），量出来还是收起态。 */
    openNav: () => openNav(true),
    closeNav: (soft) => closeNav(soft !== false),
    /* 音乐博物馆：入口在 script.js，场景在 music-museum.js。
       暴露出来是为了让回归装置能走**真实入口**，而不是直接改类名。 */
    enterMuseum,
    exitMuseum,
    showSection,
    enterApp,
    openSettings,
    closeSettings,
    setPalette: (p) => applyPalette(p, true),
    setTheme: (name) => {
      if (name === 'night') applyNight(true, true);
      else { state.night = false; applyPalette(PALETTE_OF[name] || name, true); }
    },
    setNight: (n) => applyNight(!!n, true),
    setEffect(k, on) {
      if (!(k in state.effects)) return;
      state.effects[k] = !!on;
      store.set('rinsora-effect-' + k, on ? 'on' : 'off');
      applyEffects();
    },
    state
  };

  /* ============================================================
     initApp —— 唯一的启动入口
     ------------------------------------------------------------
     顺序是有讲究的，别随手调换：

       1) 主题先落定      —— 首帧那份在 head 的内联脚本里跑，这里同步 JS 侧
                            状态（设置面板高亮、meta theme-color 等）
       2) 常驻 UI         —— 扇形导航布局 / 无障碍 / 时钟
       3) initPage()      内容层：最近发布 / 博客筛选 / 项目树 / Moments
       4) 动效层          —— 滚动进场 + 跨文档转场
       5) 深链兜底        —— 带 hash 进来时延后一点再路由，别和开屏抢帧

     这里**不放**任何「每次换页都要重做」的事 —— 那些归 initPage()。
     浏览器前进 / 后退走的是 hashchange → routeHash() → navigateTo()，
     不会重跑 initApp()，所以播放器 / 头像 / 主题这些常驻 UI 不会被重建
     （这正是「音乐不会因为翻页而断」的结构性保证）。
     ============================================================ */
  function initApp() {
    /* 1) 主题 */
    applyTheme(false);
    applyHue(state.hue, false);

    /* 2) 常驻 UI */
    layoutRadialNav();
    initA11y();
    updateClock();
    setInterval(updateClock, 1000);
    setInterval(() => {
      /* 「最后更新」不用每秒算，但也不能只在加载时算一次 —— 每 60s 校一次，
         站长刚发完文章切回来就能看到数字变了。 */
      const n = $('#nowUpdate');
      if (n) n.textContent = latestUpdate();
    }, 60000);

    /* 3) 内容层 */
    initPage();

    /* 4) 动效层 */
    observeReveal();
    initPageTransitions();

    /* 5) 字体换完再量一次导航，否则字体落位后扇形会偏 */
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => layoutRadialNav()).catch(() => {});
    }
    window.addEventListener('resize', () => layoutRadialNav(), { passive: true });

    /* 6) 深链兜底 */
    if (location.hash) {
      if (MEMORY_PREVIEW && html.dataset.preSection === 'moments') routeHash();
      else setTimeout(routeHash, 50);
    }
  }

  initApp();
})();
