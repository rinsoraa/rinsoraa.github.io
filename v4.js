/* ============================================================
   v4.js —— 视觉增强层（渐进增强，无依赖）
   ------------------------------------------------------------
   插入偶发流星和房间内的灯光 / 标题控件。
   背景视差、头像和卡片柔光共用 script.js 的指针帧。
   ============================================================ */
(() => {
  'use strict';

  const html = document.documentElement;
  html.classList.add('v4');

  /* 动画由 CSS 随系统偏好和装饰开关启停，切换时无需重建节点。 */
  for (let i = 0; i < 2; i++) {
    const meteor = document.createElement('i');
    meteor.className = 'v4-meteor' + (i === 1 ? ' m2' : '');
    meteor.setAttribute('aria-hidden', 'true');
    meteor.style.animationDelay = (i === 0 ? 2.5 : 10.5) + 's';
    document.body.appendChild(meteor);
  }

  /* ---- 房间昼夜开关和桌面端左下角的提示 ---- */
  function enhanceRoom() {
    const section = document.getElementById('roomSection');
    if (!section || section.dataset.v4Enhanced === '1') return false;
    section.dataset.v4Enhanced = '1';

    const caption = document.createElement('div');
    caption.className = 'room-caption';
    caption.innerHTML = '<i class="dot"></i><b>RINSORA\'S ROOM</b><em>点击房间里的家具 · 探索小窝</em>';
    caption.setAttribute('aria-hidden', 'true');
    section.appendChild(caption);

    const light = document.createElement('button');
    light.id = 'roomLight';
    light.type = 'button';
    light.dataset.night = '1';
    light.setAttribute('aria-pressed', 'true');
    light.setAttribute('aria-label', '切换房间灯光');
    light.innerHTML = '<span class="bulb" aria-hidden="true">☾</span><span class="label">夜灯</span>';
    const syncLightUI = (night) => {
      light.dataset.night = night ? '1' : '0';
      light.querySelector('.bulb').textContent = night ? '☾' : '☀';
      light.querySelector('.label').textContent = night ? '夜灯' : '日光';
      light.setAttribute('aria-pressed', String(night));
    };
    light.addEventListener('click', () => {
      const next = light.dataset.night !== '1';
      syncLightUI(next);
      if (window.__room && typeof window.__room.setNight === 'function') {
        window.__room.setNight(next);
      } else {
        // 场景模块还在加载：等它挂好后再执行一次，不让第一次点击丢失。
        setTimeout(() => {
          if (window.__room && typeof window.__room.setNight === 'function') window.__room.setNight(next);
        }, 500);
      }
    });
    // 房间墙上的木质按钮也能切昼夜；把 3D 内部状态同步回玻璃按钮。
    window.addEventListener('room:night', (e) => {
      if (e && e.detail && typeof e.detail.night === 'boolean') syncLightUI(e.detail.night);
    });
    section.appendChild(light);
    return true;
  }

  if (!enhanceRoom()) {
    const roomWatch = new MutationObserver(() => {
      if (enhanceRoom()) roomWatch.disconnect();
    });
    roomWatch.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => roomWatch.disconnect(), 15000);
  }

  // 给 CSS 一个「增强层已就绪」的钩子，方便后续迭代按需开动画。
  requestAnimationFrame(() => document.body.classList.add('v4-ready'));
})();
