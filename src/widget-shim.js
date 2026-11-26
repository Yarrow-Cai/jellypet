// 注入到 pet/index.html 的宿主适配层（在宠物脚本之前执行）
// 1) 补上 Kimi Work 的 window.DaimonWidget（对话状态 → 宠物状态）
// 2) 实现「按住 ⌥ 拖动窗口」
(() => {
  // 允许调用宠物自带的调试指令（jump/wobble 等原生动画）
  window.__DAIMON_PET_DEBUG_ENABLED__ = true;

  let statusCb = null;
  let bodyRect = null;   // 宠物本体在窗口内的真实矩形

  const conversations = {
    onStatusChange(fn) {
      statusCb = typeof fn === 'function' ? fn : null;
      if (statusCb) statusCb({ conversations: [], activeConversationId: null });
      return () => { if (statusCb === fn) statusCb = null; };
    },
    open() {},
    dismiss() {},
    dismissAll() {}
  };

  window.DaimonWidget = {
    locale: 'zh-CN',
    conversations,
    onLocaleChange() { return () => {}; }
  };

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d.type !== 'string') return;
    if (d.type === 'jellypet:status' && statusCb) {
      statusCb(d.status);
    }
    if (d.type === 'jellypet:probe-canvas') {
      (async () => {
        const el = document.getElementById('pet-three');
        const h = window.__jpHandle;
        const measure = async () => {
          const rect = el.getBoundingClientRect();
          const b0 = h.getBodyBounds();
          try { window.__daimonPetDebug?.command('action', 'jump'); } catch (e) {}
          let minY = b0.y;
          const t0 = performance.now();
          while (performance.now() - t0 < 1300) {
            const b = h.getBodyBounds();
            if (b.y < minY) minY = b.y;
            await new Promise((r) => setTimeout(r, 30));
          }
          return { canvasTop: Math.round(rect.top), canvasH: Math.round(rect.height), ballY: Math.round(b0.y), ballH: Math.round(b0.height), jumpTop: Math.round(minY) };
        };
        const base = await measure();
        // 试着把画布加高 1.9 倍
        el.style.contain = 'none';
        el.style.height = Math.round(el.getBoundingClientRect().width * 1.9) + 'px';
        try { h.resize(); } catch (e) {}
        await new Promise((r) => setTimeout(r, 500));
        const grown = await measure();
        parent.postMessage({ type: 'jellypet:probe-result', base, grown }, '*');
      })();
      return;
    }
    if (d.type === 'jellypet:test-jump') {
      try { window.__daimonPetDebug?.command?.('action', 'jump'); } catch (e) {}
      return;
    }
    if (d.type === 'jellypet:cursor') {
      try {
        if (!window.__jpCursorLogged) {
          window.__jpCursorLogged = true;
          console.log('[shim] cursor ' + d.clientX + ',' + d.clientY + ' screen=' + d.screenX + ',' + d.screenY + ' inside=' + d.inside);
        }
        window.__jpHandle?.setCursor?.(d.clientX, d.clientY, d.inside, d.screenX);
      } catch (e) {}
      return;
    }
    if (d.type === 'jellypet:test-stick') {
      applyStick(d.ax, d.ay, 1);
    }
    if (d.type === 'jellypet:probe-dock') {
      try { console.log('[shim] dock=' + JSON.stringify(window.__daimonPetDebug?.status?.().dock ?? null)); } catch (e) {}
    }
    if (d.type === 'jellypet:snap-done') {
      // 贴边落定：先变形（圆 → 贴边梯形），再播一次原生弹跳
      if (window.__JP_DEBUG_KEYS) { try { console.log('[shim] keys=' + Object.keys(window.__jpHandle || {}).join(',')); } catch (e) {} }
      animateStick(d.side && { x: d.side.x, y: -d.side.y });
      // 不再补 jump：该动作弧线超出宠物自身 243px 画布（contain:strict），必定被裁断
      setTimeout(() => {
        try { console.log('[shim] dock=' + JSON.stringify(window.__daimonPetDebug?.status?.().dock ?? null)); } catch (e) {}
      }, 700);
    }
  });

  // 拖动窗口：左键按住拖（超过 4px 才算拖，不动就是普通点击）；按住 ⌥ 时立即拖
  let pressed = null;          // {x, y} 按下时的屏幕坐标
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let movedEnough = false;

  function sendPointer(phase, e, extra) {
    const msg = {
      type: 'daimon-pet:pointer',
      phase,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      ...extra
    };
    // 发给自己：宠物页自身的 message 监听器会处理，等价于宿主下发
    window.postMessage(msg, '*');
    // 同时上报宿主，用于点击穿透的命中测试
    parent.postMessage({ type: 'jellypet:pointer', clientX: e.clientX, clientY: e.clientY }, '*');
  }

  // 贴边变形：直接驱动宠物的 setEdgeStick（原版贴边时的圆→梯形形变）
  let stickAnim = 0;
  let stickFrom = { x: 0, y: 0, blend: 0 };
  let stickTo = { x: 0, y: 0, blend: 0 };

  function applyStick(sx, sy, blend) {
    const h = window.__jpHandle;
    if (!h || typeof h.debugSlimeOverride !== 'function') return;
    try {
      h.debugSlimeOverride(blend > 0
        ? { ax: sx, ay: sy, blend, transitioning: false }
        : null);
    } catch (e) {}
  }

  function animateStick(side) {
    if (!side) return;
    stickFrom = { ...stickTo, blend: stickTo.blend };
    stickTo = { x: side.x, y: side.y, blend: 1 };
    const t0 = performance.now();
    cancelAnimationFrame(stickAnim);
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / 260);
      const e = 1 - Math.pow(1 - t, 3);
      applyStick(stickTo.x, stickTo.y, stickTo.blend * e);
      if (t < 1) stickAnim = requestAnimationFrame(tick);
    };
    stickAnim = requestAnimationFrame(tick);
  }

  function releaseStick() {
    if (stickTo.blend === 0) return;
    const from = stickTo.blend;
    const t0 = performance.now();
    cancelAnimationFrame(stickAnim);
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / 200);
      applyStick(stickTo.x, stickTo.y, from * (1 - t));
      if (t < 1) stickAnim = requestAnimationFrame(tick);
      else { stickTo = { x: 0, y: 0, blend: 0 }; applyStick(0, 0, 0); }
    };
    stickAnim = requestAnimationFrame(tick);
  }

  function beginDrag(x, y) {
    releaseStick();
    parent.postMessage({ type: 'jellypet:drag-start' }, '*');
    dragging = true;
    lastX = x;
    lastY = y;
  }

  // 真实球体位置：每 150ms 取一次，宿主用它做命中测试和吸附
  setInterval(() => {
    try {
      const r = window.__jpHandle?.getBodyBounds?.();
      if (r && r.width > 0 && r.height > 0) {
        bodyRect = { x: r.x, y: r.y, width: r.width, height: r.height };
        if (!window.__jpKeysLogged) {
          window.__jpKeysLogged = true;
          console.log('[shim] handle keys=' + Object.keys(window.__jpHandle || {}).join(','));
        }
        const cv = document.getElementById('pet-three')?.getBoundingClientRect();
        parent.postMessage({ type: 'jellypet:body', rect: bodyRect, canvas: cv ? { x: cv.left, y: cv.top, width: cv.width, height: cv.height } : null }, '*');
      }
    } catch (e) {}
  }, 150);

  function insideBody(e) {
    if (!bodyRect) return true;
    const pad = 10;
    return e.clientX >= bodyRect.x - pad && e.clientX <= bodyRect.x + bodyRect.width + pad &&
           e.clientY >= bodyRect.y - pad && e.clientY <= bodyRect.y + bodyRect.height + pad;
  }

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!insideBody(e)) return;   // 球以外的区域不拖窗口
    pressed = { x: e.screenX, y: e.screenY };
    movedEnough = false;
    if (e.altKey) {
      beginDrag(e.screenX, e.screenY);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    sendPointer('down', e, { dragging: false });
  }, true);

  window.addEventListener('mousemove', (e) => {
    if (pressed && !dragging && e.buttons === 1) {
      const dx = e.screenX - pressed.x;
      const dy = e.screenY - pressed.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        movedEnough = true;
        beginDrag(pressed.x, pressed.y);
      }
    }
    if (dragging) {
      const dx = e.screenX - lastX;
      const dy = e.screenY - lastY;
      lastX = e.screenX;
      lastY = e.screenY;
      if (dx || dy) parent.postMessage({ type: 'jellypet:drag', dx, dy }, '*');
    }
    sendPointer('move', e, { dragging });
  }, true);

  window.addEventListener('mouseup', (e) => {
    // 无论是否拖动过都要发 up：宠物靠它结束拖拽态，才会判边吸附
    sendPointer('up', e, { dragging: false });
    if (dragging) parent.postMessage({ type: 'jellypet:drag-end', rect: bodyRect }, '*');
    pressed = null;
    dragging = false;
  }, true);

  // 拖动结束时吞掉紧随其后的 click，避免拖完宠物还弹一下
  document.addEventListener('click', (e) => {
    if (movedEnough) {
      e.preventDefault();
      e.stopPropagation();
      movedEnough = false;
    }
  }, true);

  window.addEventListener('mouseenter', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: true }, '*'));
  window.addEventListener('mouseleave', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: false }, '*'));

  window.addEventListener('blur', () => { pressed = null; dragging = false; });
})();
