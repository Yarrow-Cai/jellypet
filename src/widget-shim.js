// 注入到 pet/index.html 的宿主适配层（在宠物脚本之前执行）
// 1) 补上 Kimi Work 的 window.DaimonWidget（对话状态 → 宠物状态）
// 2) 实现「按住 ⌥ 拖动窗口」
(() => {
  // 允许调用宠物自带的调试指令（jump/wobble 等原生动画）
  window.__DAIMON_PET_DEBUG_ENABLED__ = true;

  let statusCb = null;
  let bodyRect = null;   // 宠物本体在窗口内的真实矩形
  let soundEnabled = true;
  let pendingPalette = null;

  // ---------- 轻量 Web Audio Q 弹音效引擎（零外部音频依赖） ----------
  let audioCtx = null;
  function getAudioCtx() {
    if (!soundEnabled) return null;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      if (!audioCtx) audioCtx = new Ctor();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch { return null; }
  }

  function playTone(freqStart, freqEnd, duration, type = 'sine', gainVal = 0.08, delay = 0) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gainVal, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    } catch {}
  }

  function playSfx(kind) {
    if (!soundEnabled) return;
    switch (kind) {
      case 'pop':
        playTone(420, 680, 0.09, 'sine', 0.07);
        break;
      case 'starry':
        playTone(587, 880, 0.11, 'triangle', 0.07, 0);
        playTone(880, 1175, 0.14, 'triangle', 0.07, 0.08);
        break;
      case 'dizzy':
        playTone(540, 290, 0.16, 'sine', 0.07, 0);
        playTone(290, 460, 0.16, 'sine', 0.06, 0.14);
        playTone(460, 240, 0.18, 'sine', 0.06, 0.28);
        break;
      case 'waiting':
        playTone(523, 523, 0.11, 'sine', 0.08, 0);
        playTone(659, 659, 0.16, 'sine', 0.08, 0.12);
        break;
      case 'done':
        playTone(523, 523, 0.09, 'triangle', 0.07, 0);
        playTone(659, 659, 0.09, 'triangle', 0.07, 0.08);
        playTone(784, 784, 0.16, 'triangle', 0.08, 0.16);
        break;
      case 'remind':
        playTone(660, 880, 0.12, 'sine', 0.09, 0);
        playTone(660, 880, 0.12, 'sine', 0.09, 0.18);
        playTone(880, 1046, 0.2, 'sine', 0.09, 0.36);
        break;
      case 'pomo_start':
        playTone(523, 659, 0.09, 'triangle', 0.08, 0);
        playTone(659, 784, 0.12, 'triangle', 0.08, 0.09);
        playTone(784, 1046, 0.16, 'triangle', 0.07, 0.18);
        break;
      case 'pomo_break':
        playTone(659, 523, 0.12, 'sine', 0.07, 0);
        playTone(523, 659, 0.16, 'sine', 0.07, 0.14);
        break;
    }
  }

  function applyPalette(palette) {
    pendingPalette = palette || null;
    try {
      if (window.__jpHandle && typeof window.__jpHandle.setPalette === 'function') {
        window.__jpHandle.setPalette(pendingPalette);
      }
    } catch {}
  }

  // ---------- 鼠标转圈头晕检测与效果 ----------
  // 追踪指针绕球心的累计角位移：1.8s 窗口内同向转满 ~2.1 圈（13.2 rad）即触发头晕（dizzy）
  const SPIN_WINDOW_MS = 1800;
  const SPIN_TRIGGER_RAD = Math.PI * 2 * 2.1;
  const SPIN_COOLDOWN_MS = 3200;
  const DIZZY_DURATION_MS = 3000;
  let spinSamples = [];     // { t, dAngle }
  let spinLastAngle = null;
  let spinLastAt = 0;
  let dizzyUntil = 0;
  let dizzyTimer = null;
  let dizzyCooldownUntil = 0;

  function resetSpin() {
    spinSamples = [];
    spinLastAngle = null;
    spinLastAt = 0;
  }

  let dizzyWobbleTimer = null;
  function triggerDizzy(durationMs = DIZZY_DURATION_MS) {
    const now = performance.now();
    dizzyUntil = now + durationMs;
    dizzyCooldownUntil = now + Math.max(durationMs, SPIN_COOLDOWN_MS);
    resetSpin();
    playSfx('dizzy');
    try {
      window.__daimonPetDebug?.command?.('expression', 'dizzy');
      window.__daimonPetDebug?.command?.('action', 'wobble');
    } catch (e) {}
    // 头晕期间保持持续渲染帧率，让蚊香眼流畅旋转
    if (dizzyWobbleTimer) clearInterval(dizzyWobbleTimer);
    dizzyWobbleTimer = setInterval(() => {
      try { window.__jpHandle?.noteActivity?.(); } catch (e) {}
    }, 120);
    if (dizzyTimer) clearTimeout(dizzyTimer);
    dizzyTimer = setTimeout(() => {
      dizzyTimer = null;
      if (dizzyWobbleTimer) { clearInterval(dizzyWobbleTimer); dizzyWobbleTimer = null; }
      try {
        const st = window.__daimonPetDebug?.status?.();
        if (st && st.expression === 'dizzy') {
          window.__daimonPetDebug?.command?.('expression', 'normal');
        }
      } catch (e) {}
    }, durationMs);
  }

  function feedSpin(clientX, clientY) {
    if (dragging || !bodyRect || bodyRect.width <= 0 || bodyRect.height <= 0) return;
    const now = performance.now();
    if (now < dizzyCooldownUntil) return;

    const cx = bodyRect.x + bodyRect.width / 2;
    const cy = bodyRect.y + bodyRect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const minR = Math.max(10, bodyRect.width * 0.14);
    const maxR = Math.max(240, bodyRect.width * 3.8);
    if (dist < minR || dist > maxR) {
      if (now - spinLastAt > 450) resetSpin();
      return;
    }

    const angle = Math.atan2(dy, dx);
    if (spinLastAngle !== null && now - spinLastAt < 350) {
      let da = angle - spinLastAngle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) > 0.02 && Math.abs(da) < Math.PI * 0.85) {
        spinSamples.push({ t: now, da });
      }
    } else if (now - spinLastAt >= 350) {
      spinSamples = [];
    }
    spinLastAngle = angle;
    spinLastAt = now;

    const cutoff = now - SPIN_WINDOW_MS;
    while (spinSamples.length && spinSamples[0].t < cutoff) spinSamples.shift();
    let total = 0;
    for (let i = 0; i < spinSamples.length; i++) total += spinSamples[i].da;
    if (Math.abs(total) >= SPIN_TRIGGER_RAD) {
      triggerDizzy();
    }
  }

  const conversations = {
    onStatusChange(fn) {
      statusCb = typeof fn === 'function' ? fn : null;
      if (statusCb) statusCb({ conversations: [], activeConversationId: null });
      return () => { if (statusCb === fn) statusCb = null; };
    },
    open(id) {
      if (typeof id === 'string' && id) parent.postMessage({ type: 'jellypet:conv-open', id }, '*');
    },
    dismiss(id) {
      if (typeof id === 'string' && id) parent.postMessage({ type: 'jellypet:conv-dismiss', id }, '*');
    },
    dismissAll() {
      parent.postMessage({ type: 'jellypet:conv-dismiss-all' }, '*');
    }
  };

  window.DaimonWidget = {
    locale: 'zh-CN',
    conversations,
    onLocaleChange() { return () => {}; }
  };

  let safeArea = null; // { left, right, top, bottom, dockSide } in iframe coords
  let crawlLook = null; // { x, y } 爬行时的前进视线方向
  let crawlLookUntil = 0;
  const cardBodyOverrides = new Map(); // convId -> custom body text (e.g. Pomodoro countdown / reminder)

  function applyCardBodyOverrides() {
    if (!cardBodyOverrides.size) return;
    const list = document.getElementById('conversation-list');
    if (!list) return;
    for (const card of list.querySelectorAll('.conversation-card')) {
      const id = card.dataset.conversationId;
      if (!id || !cardBodyOverrides.has(id)) continue;
      const custom = cardBodyOverrides.get(id);
      const bodyEl = card.querySelector('.conversation-card-body');
      if (bodyEl && custom && bodyEl.textContent !== custom) {
        bodyEl.textContent = custom;
      }
    }
  }

  function getStaticPetAnchor() {
    // 使用静态的画布几何位置（#pet-three）而不是每帧呼吸/弹跳的 bodyRect，
    // 这样气泡位置完全稳定，不会随着球体呼吸或弹跳一起上下抖动。
    // 与 pet/index.html 中的 THREE_PET_BALL_CENTER_FRACTION (0.5) / THREE_PET_BALL_RADIUS_FRACTION (0.125) 对齐。
    const cv = document.getElementById('pet-three')?.getBoundingClientRect();
    if (cv && cv.width > 0 && cv.height > 0) {
      const cx = cv.left + cv.width / 2;
      const ballCy = cv.bottom - cv.height * 0.5;
      const ballR = Math.min(cv.width, cv.height) * 0.125;
      return {
        x: cx - ballR,
        y: ballCy - ballR,
        width: ballR * 2,
        height: ballR * 2,
        cx
      };
    }
    return {
      x: window.innerWidth / 2 - 36,
      y: window.innerHeight - 180,
      width: 72,
      height: 72,
      cx: window.innerWidth / 2
    };
  }

  function clampBubbleIntoSafeArea() {
    if (!safeArea) return;
    const bubble = document.getElementById('conversation-bubble');
    const stack = document.getElementById('conversation-stack-layers');
    const toggle = document.getElementById('conversation-bubble-toggle');
    if (!bubble) return;

    const anchor = getStaticPetAnchor();
    const margin = 8;
    const minL = safeArea.left + margin;
    const maxR = safeArea.right - margin;
    const availW = Math.max(120, maxR - minL);

    // 水平方向：先把气泡宽度限在屏幕可视宽度内，再把中心点夹进 [minL + w/2, maxR - w/2]
    const targetMaxW = Math.min(320, Math.max(150, Math.floor(availW)));
    bubble.style.maxWidth = targetMaxW + 'px';
    if (stack) stack.style.maxWidth = targetMaxW + 'px';

    const bw = Math.min(targetMaxW, bubble.offsetWidth || targetMaxW);
    const clampedCenter = Math.min(maxR - bw / 2, Math.max(minL + bw / 2, anchor.cx));
    const centerPx = Math.round(clampedCenter) + 'px';
    bubble.style.marginLeft = '0px';
    bubble.style.left = centerPx;
    if (stack) {
      stack.style.marginLeft = '0px';
      stack.style.left = centerPx;
    }

    // 垂直方向：用静态锚点，贴顶放球下方，否则放球上方并锁死不动
    const isTopDock = safeArea.dockSide && safeArea.dockSide.y < 0;
    const minT = safeArea.top + margin;
    const maxB = safeArea.bottom - margin;
    bubble.style.marginBottom = '0px';
    if (isTopDock || (anchor.y - minT < 92 && maxB - (anchor.y + anchor.height) > 92)) {
      bubble.dataset.placement = 'below';
      const topPos = Math.min(maxB - 60, Math.max(minT, Math.round(anchor.y + anchor.height + 12)));
      bubble.style.top = topPos + 'px';
      bubble.style.bottom = 'auto';
    } else {
      bubble.dataset.placement = 'above';
      const bottomAnchor = Math.max(minT + 60, Math.min(maxB, Math.round(anchor.y - 12)));
      bubble.style.top = 'auto';
      bubble.style.bottom = Math.round(window.innerHeight - bottomAnchor) + 'px';
    }

    // 同步堆叠背景层（#conversation-stack-layers）的纵向位置，与原生 syncStackLayers() 布局链一致，避免上下脱节
    if (stack) {
      const list = bubble.querySelector('#conversation-list') || bubble.querySelector('.conversation-list');
      const card = bubble.querySelector('.conversation-card:not([hidden])');
      if (card && card.offsetWidth > 0 && card.offsetHeight > 0) {
        const listTop = list ? list.offsetTop : 0;
        stack.style.top = Math.round(bubble.offsetTop + listTop + card.offsetTop + 5) + 'px';
        stack.style.bottom = 'auto';
        stack.style.height = Math.round(card.offsetHeight) + 'px';
        stack.style.width = '';
      }
    }

    // 折叠角标也用静态锚点夹进屏幕安全区，贴右放球左，贴左放球右
    if (toggle) {
      const tw = toggle.offsetWidth || 30;
      const th = toggle.offsetHeight || 30;
      const preferLeft = safeArea.dockSide && safeArea.dockSide.x > 0;
      let tx = preferLeft ? (anchor.x - tw - 8) : (anchor.x + anchor.width + 8);
      if (tx < minL) tx = anchor.x + anchor.width + 8;
      if (tx + tw > maxR) tx = anchor.x - tw - 8;
      tx = Math.min(maxR - tw, Math.max(minL, tx));
      let ty = anchor.y + anchor.height * 0.15;
      ty = Math.min(maxB - th, Math.max(minT, ty));
      toggle.style.marginLeft = '0px';
      toggle.style.marginBottom = '0px';
      toggle.style.left = Math.round(tx) + 'px';
      toggle.style.top = Math.round(ty) + 'px';
    }
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d.type !== 'string') return;
    if (d.type === 'jellypet:status' && statusCb) {
      cardBodyOverrides.clear();
      const convs = d.status && Array.isArray(d.status.conversations) ? d.status.conversations : [];
      for (const conv of convs) {
        const overrideText = (typeof conv.progressText === 'string' && conv.progressText.trim())
          ? conv.progressText.trim()
          : (typeof conv.text === 'string' && conv.text.trim() ? conv.text.trim() : '');
        if (conv.id && overrideText) {
          cardBodyOverrides.set(conv.id, overrideText);
        }
      }
      statusCb(d.status);
      applyCardBodyOverrides();
      requestAnimationFrame(() => {
        applyCardBodyOverrides();
        clampBubbleIntoSafeArea();
      });
      setTimeout(() => {
        applyCardBodyOverrides();
        clampBubbleIntoSafeArea();
      }, 60);
    }
    if (d.type === 'jellypet:pomodoro-tick') {
      if (typeof d.id === 'string' && typeof d.text === 'string') {
        cardBodyOverrides.set(d.id, d.text);
        applyCardBodyOverrides();
      }
      return;
    }
    if (d.type === 'jellypet:safe-area') {
      safeArea = d.area || null;
      clampBubbleIntoSafeArea();
      return;
    }
    if (d.type === 'jellypet:fx') {
      if (typeof d.soundEnabled === 'boolean') soundEnabled = d.soundEnabled;
      if ('palette' in d) applyPalette(d.palette);
      if ('crawlMotion' in d) {
        const cm = d.crawlMotion || {};
        try { window.__jpHandle?.setCrawlMotion?.(cm); } catch {}
        if (cm.lookX || cm.lookY) {
          crawlLook = { x: Number(cm.lookX) || 0, y: Number(cm.lookY) || 0 };
          crawlLookUntil = performance.now() + 260;
          const anchor = getStaticPetAnchor();
          try {
            window.__jpHandle?.setCursor?.(
              anchor.cx + crawlLook.x * 160,
              anchor.y + anchor.height / 2 + crawlLook.y * 160,
              false,
              0
            );
          } catch {}
        } else {
          crawlLook = null;
          crawlLookUntil = 0;
        }
      }
      if (d.sfx) playSfx(d.sfx);
      if (d.action) {
        try { window.__daimonPetDebug?.command?.('action', d.action); } catch {}
      }
      if (d.expression) {
        try {
          window.__daimonPetDebug?.command?.('expression', d.expression);
          if (d.durationMs) {
            setTimeout(() => {
              try {
                const st = window.__daimonPetDebug?.status?.();
                if (st && st.expression === d.expression) {
                  window.__daimonPetDebug?.command?.('expression', 'normal');
                }
              } catch {}
            }, d.durationMs);
          }
        } catch {}
      }
      return;
    }
    if (d.type === 'jellypet:offset') {
      clampBubbleIntoSafeArea();
      return;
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
        feedSpin(d.clientX, d.clientY);
        if (!d.skipSetCursor && performance.now() > crawlLookUntil) {
          window.__jpHandle?.setCursor?.(d.clientX, d.clientY, d.inside, d.screenX);
        }
      } catch (e) {}
      return;
    }
    if (d.type === 'jellypet:test-dizzy') {
      triggerDizzy(Number(d.durationMs) || DIZZY_DURATION_MS);
      return;
    }
    if (d.type === 'jellypet:test-expr' && typeof d.expr === 'string') {
      try {
        window.__daimonPetDebug?.command?.('expression', d.expr);
        if (d.expr !== 'normal') {
          setTimeout(() => {
            try {
              const st = window.__daimonPetDebug?.status?.();
              if (st && st.expression === d.expr) {
                window.__daimonPetDebug?.command?.('expression', 'normal');
              }
            } catch (e) {}
          }, 2600);
        }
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
    resetSpin();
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
          if (pendingPalette) applyPalette(pendingPalette);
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
    } else {
      feedSpin(e.clientX, e.clientY);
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
  // 普通单击只播放轻量 Q 弹音效，不干扰原版连点 5 次触发愤怒（angry）
  document.addEventListener('click', (e) => {
    if (movedEnough) {
      e.preventDefault();
      e.stopPropagation();
      movedEnough = false;
      return;
    }
    if (e.button === 0 && insideBody(e)) {
      playSfx('pop');
    }
  }, true);

  window.addEventListener('mouseenter', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: true }, '*'));
  window.addEventListener('mouseleave', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: false }, '*'));

  window.addEventListener('blur', () => { pressed = null; dragging = false; });
})();
