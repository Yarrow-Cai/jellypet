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
      case 'dun':
        playTone(170, 80, 0.13, 'sine', 0.13);
        playTone(340, 180, 0.06, 'triangle', 0.03);
        break;
      case 'hop':
        playTone(300, 170, 0.07, 'sine', 0.055);
        break;
      case 'sad':
        playTone(720, 540, 0.24, 'triangle', 0.055, 0);
        playTone(640, 430, 0.34, 'triangle', 0.05, 0.26);
        break;
      case 'allow':
        playTone(660, 990, 0.1, 'triangle', 0.07, 0);
        playTone(990, 1320, 0.12, 'triangle', 0.06, 0.08);
        break;
      case 'deny':
        playTone(330, 220, 0.16, 'sine', 0.08);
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

  // 多个 Agent 同时干活：把它们的配色交给着色器做流动混色（<2 个则淡出）
  let pendingMix = null;
  function applyMix(list) {
    pendingMix = Array.isArray(list) && list.length >= 2 ? list.slice(0, 4) : null;
    try { window.__jpHandle?.setPaletteMix?.(pendingMix); } catch {}
  }

  // ---------- 宿主驱动的身体形变：所有效果在一个 rAF 里合成后交给 setBodyFx ----------
  const BODY_R = 0.4; // 组坐标下的球半径（与原版呼吸补偿 .4*(sy-1) 一致）：压扁时底部贴地不动
  const bodyEffects = new Set();
  let bodyRaf = 0;
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  function addBodyEffect(durMs, fn, onEnd) {
    const fx = { start: performance.now(), dur: durMs, fn, onEnd };
    bodyEffects.add(fx);
    if (!bodyRaf) bodyRaf = requestAnimationFrame(tickBodyEffects);
    return fx;
  }

  function tickBodyEffects(now) {
    bodyRaf = 0;
    let sx = 1;
    let sy = 1;
    let dx = 0;
    let dy = 0;
    let rz = 0;
    for (const fx of [...bodyEffects]) {
      const elapsed = now - fx.start;
      if (elapsed >= fx.dur) {
        bodyEffects.delete(fx);
        try { fx.onEnd?.(); } catch {}
        continue;
      }
      const v = fx.fn(Math.max(0, elapsed) / fx.dur, elapsed);
      if (!v) continue;
      sx *= v.sx ?? 1;
      sy *= v.sy ?? 1;
      dx += v.dx || 0;
      dy += v.dy || 0;
      rz += v.rz || 0;
    }
    try {
      window.__jpHandle?.setBodyFx?.(bodyEffects.size ? { sx, sy, sz: sx, dx, dy, rz } : null);
    } catch {}
    if (bodyEffects.size) bodyRaf = requestAnimationFrame(tickBodyEffects);
  }

  // 史莱姆墩墩：蓄力压扁 → 弹起拉长 → 落地“墩”地压扁 → 果冻回弹
  const DUN_MS = 560;
  const DUN_KEYS = [[0, 1], [0.18, 0.8], [0.32, 1.14], [0.5, 1.05], [0.6, 0.72], [0.72, 1.1], [0.85, 0.95], [1, 1]];
  function dunSquash(p) {
    for (let i = 1; i < DUN_KEYS.length; i++) {
      const [p1, v1] = DUN_KEYS[i];
      const [p0, v0] = DUN_KEYS[i - 1];
      if (p <= p1) {
        const k = (p - p0) / (p1 - p0);
        return v0 + (v1 - v0) * (k * k * (3 - 2 * k));
      }
    }
    return 1;
  }

  function isSideOrTopDocked() {
    return stickTo.blend > 0.5 && (stickTo.x !== 0 || stickTo.y > 0);
  }

  function playDunDun(times = 3, height = 0.16) {
    if (dragging) return;
    const n = Math.max(1, Math.min(5, Math.round(times)));
    if (isSideOrTopDocked()) {
      // 贴在侧边/倒挂时没有“地面”，换成原生的果冻晃动
      try { window.__daimonPetDebug?.command?.('action', 'wobble'); } catch {}
      return;
    }
    const landed = new Set();
    addBodyEffect(n * DUN_MS, (_p, elapsed) => {
      const idx = Math.min(n - 1, Math.floor(elapsed / DUN_MS));
      const p = (elapsed - idx * DUN_MS) / DUN_MS;
      const h = height * Math.pow(0.82, idx);
      const sy = dunSquash(p);
      const u = (p - 0.2) / 0.38;
      const hop = u > 0 && u < 1 ? h * 4 * u * (1 - u) : 0;
      if (p >= 0.58 && !landed.has(idx)) {
        landed.add(idx);
        playSfx('dun');
      }
      return { sx: 1 / Math.sqrt(sy), sy, dy: hop + BODY_R * (sy - 1) };
    });
  }

  // ---------- 蹦跳移动的形变：主进程挪窗口走轨迹，这里按同样的三段时长压扁 / 拉长 / 贴回去 ----------
  // contact 是屏幕坐标里“贴着哪一面”（与 dockSide 同义，y 向下为正）；换成组坐标要翻转 y。
  let hopRun = null; // { fx, timers }
  const smooth = (t) => t * t * (3 - 2 * t);
  const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
  const toGroup = (c) => ({ x: (c && c.x) || 0, y: -((c && c.y) ?? 1) });
  const axisOf = (cg) => (Math.abs(cg.x) > Math.abs(cg.y) ? 'x' : 'y');

  function axisScale(axis, s) {
    const o = 1 / Math.sqrt(s);
    return axis === 'x' ? { sx: s, sy: o } : { sx: o, sy: s };
  }

  function keyed(keys, u) {
    for (let i = 1; i < keys.length; i++) {
      const [u1, v1] = keys[i];
      const [u0, v0] = keys[i - 1];
      if (u <= u1) return v0 + (v1 - v0) * smooth((u - u0) / (u1 - u0));
    }
    return keys[keys.length - 1][1];
  }

  function cancelHop() {
    if (!hopRun) return;
    bodyEffects.delete(hopRun.fx);
    hopRun.timers.forEach(clearTimeout);
    hopRun = null;
  }

  function lookToward(vx, vy, ms) {
    const len = Math.hypot(vx, vy);
    if (len < 1) return;
    const a = getStaticPetAnchor();
    crawlLookUntil = performance.now() + ms;
    try {
      window.__jpHandle?.setCursor?.(a.cx + (vx / len) * 170, a.y + a.height / 2 + (vy / len) * 170, false, 0);
    } catch {}
  }

  function playHop(h) {
    cancelHop();
    stopPendulum();
    const crouch = Math.max(60, Number(h.crouchMs) || 170);
    const air = Math.max(120, Number(h.airMs) || 400);
    const land = Math.max(80, Number(h.landMs) || 220);
    const total = crouch + air + land;
    const big = Boolean(h.big);
    const drop = h.kind === 'drop';
    const squash = big ? 0.24 : 0.2;
    const stretch = big ? 0.17 : 0.13;
    const landSquash = big ? 0.38 : 0.26;
    const dc = toGroup(h.departContact);
    const lc = toGroup(h.landContact);
    const da = axisOf(dc);
    const la = axisOf(lc);
    const travel = h.travel || { x: 0, y: 0 };
    const lean = Math.abs(travel.x) > 4 ? -Math.sign(travel.x) * (h.kind === 'offWall' ? 0.26 : 0.16) : 0;
    // 挂在顶上松手前：不是压扁，而是被重量往下坠长
    const crouchEnd = drop ? 1 + 0.16 : 1 - squash;
    const airStart = axisScale('y', 1 + stretch);
    const airEndS = 1 + stretch * 0.55;

    const timers = [];
    timers.push(setTimeout(() => {
      if (stickTo.blend > 0) releaseStick();
      lookToward(travel.x, travel.y, air + land);
    }, crouch));
    timers.push(setTimeout(() => {
      if (h.landSide) animateStick({ x: h.landSide.x, y: -h.landSide.y });
      else if (stickTo.blend > 0) releaseStick();
      playSfx(h.sfx === 'dun' ? 'dun' : 'hop');
    }, crouch + air));

    const fx = addBodyEffect(total, (_p, t) => {
      let sc;          // { sx, sy }
      let contact = null;
      let weight = 0;  // 贴面补偿权重：贴着时让接触面不动
      let rz = 0;
      if (t < crouch) {
        const u = t / crouch;
        sc = axisScale(da, 1 + (crouchEnd - 1) * easeInOutSine(u));
        contact = dc;
        weight = 1;
      } else if (t < crouch + air) {
        const u = (t - crouch) / air;
        const mid = axisScale('y', u < 0.55 ? 1 + stretch + (0.02 - stretch) * smooth(Math.min(1, (u - 0.16) / 0.39)) : 1.02 + (airEndS - 1.02) * smooth((u - 0.55) / 0.45));
        if (u < 0.16) {
          // 起跳：从贴面方向的压扁过渡到竖直拉长
          const k = smooth(u / 0.16);
          const a0 = axisScale(da, crouchEnd);
          sc = { sx: a0.sx + (airStart.sx - a0.sx) * k, sy: a0.sy + (airStart.sy - a0.sy) * k };
          contact = dc;
          weight = 1 - k;
        } else if (u > 0.82) {
          // 快落地：转到落点那一面的方向
          const k = smooth((u - 0.82) / 0.18);
          const a1 = axisScale(la, airEndS);
          sc = { sx: mid.sx + (a1.sx - mid.sx) * k, sy: mid.sy + (a1.sy - mid.sy) * k };
          contact = lc;
          weight = k;
        } else {
          sc = mid;
        }
        rz = lean * Math.sin(Math.PI * u);
      } else {
        const u = (t - crouch - air) / land;
        const s = keyed([[0, airEndS], [0.2, 1 - landSquash], [0.48, 1.07], [0.74, 0.97], [1, 1]], u);
        sc = axisScale(la, s);
        contact = lc;
        weight = 1;
      }
      let dx = 0;
      let dy = 0;
      if (contact && weight > 0) {
        const along = axisOf(contact) === 'x' ? sc.sx : sc.sy;
        dx = -contact.x * BODY_R * (along - 1) * weight;
        dy = -contact.y * BODY_R * (along - 1) * weight;
      }
      return { sx: sc.sx, sy: sc.sy, dx, dy, rz };
    }, () => {
      if (hopRun && hopRun.fx === fx) hopRun = null;
    });
    hopRun = { fx, timers };
  }

  // 敲命令：一阵细碎的抖动
  function playTypingJiggle() {
    addBodyEffect(520, (p) => {
      const a = 0.035 * Math.sin(p * Math.PI * 8) * (1 - p);
      return { sx: 1 + a, sy: 1 - a, dy: -BODY_R * a };
    });
  }

  function plead(sec) {
    try {
      const h = window.__jpHandle;
      if (h && typeof h.plead === 'function') h.plead(sec);
      else window.__daimonPetDebug?.command?.('action', 'pleading');
    } catch {}
  }

  function flashExpression(expr, ms) {
    try {
      window.__daimonPetDebug?.command?.('expression', expr);
      setTimeout(() => {
        try {
          if (window.__daimonPetDebug?.status?.()?.expression === expr) {
            window.__daimonPetDebug?.command?.('expression', 'normal');
          }
        } catch {}
      }, ms);
    } catch {}
  }

  // 读文件 / 搜索：眼睛左右扫一圈
  function playLookAround() {
    const a = getStaticPetAnchor();
    const cy = a.y + a.height / 2;
    const path = [[-1, 0.15], [1, 0.15], [0.2, -0.35]];
    crawlLookUntil = performance.now() + path.length * 420 + 200;
    path.forEach(([x, y], i) => {
      setTimeout(() => {
        try { window.__jpHandle?.setCursor?.(a.cx + x * 170, cy + y * 170, false, 0); } catch {}
      }, i * 420);
    });
  }

  // ---------- 倒挂在顶边时的钟摆：用贴边剪切 rock 做衰减摆动，挂点保持不动 ----------
  let pendulumRaf = 0;
  function isTopDocked() {
    return stickTo.blend > 0.5 && stickTo.y > 0;
  }

  function stopPendulum() {
    if (!pendulumRaf) return;
    cancelAnimationFrame(pendulumRaf);
    pendulumRaf = 0;
    try { window.__jpHandle?.setCrawlMotion?.(null); } catch {}
  }

  function startPendulum(amp = 0.42, dir = Math.random() < 0.5 ? -1 : 1) {
    stopPendulum();
    const t0 = performance.now();
    const PERIOD = 1.25;
    const TAU = 1.9;
    const DUR_MS = 5600;
    const w = (Math.PI * 2) / PERIOD;
    const tick = (now) => {
      if (dragging || now - t0 > DUR_MS || !isTopDocked()) {
        pendulumRaf = 0;
        try { window.__jpHandle?.setCrawlMotion?.(null); } catch {}
        return;
      }
      const t = (now - t0) / 1000;
      const env = Math.exp(-t / TAU) * Math.min(1, t / 0.18);
      const c = Math.cos(w * t);
      try {
        window.__jpHandle?.setCrawlMotion?.({
          rock: dir * amp * env * Math.sin(w * t),
          // 摆过最低点时速度最大，身体被甩得更长一点
          squash: -0.1 * env * c * c,
          spread: -0.05 * env,
          wobble: 0.012 * env
        });
      } catch {}
      pendulumRaf = requestAnimationFrame(tick);
    };
    pendulumRaf = requestAnimationFrame(tick);
  }

  // ---------- Agent 干活时的小动作（主进程已限频） ----------
  function playToolFx(cat) {
    if (dragging || performance.now() < dizzyUntil) return;
    switch (cat) {
      case 'shell':
        if (isTopDocked()) startPendulum(0.14);
        else playTypingJiggle();
        break;
      case 'edit':
        flashExpression('cute', 1400);
        break;
      case 'read':
        playLookAround();
        break;
      case 'web':
        flashExpression('starry', 1300);
        break;
      case 'agent':
        try { window.__daimonPetDebug?.command?.('action', 'wobble'); } catch {}
        break;
    }
  }

  // ---------- 空闲小动作：没人理它、也没有 Agent 在跑时，偶尔自己动一动 ----------
  let idleAnticsEnabled = true;
  let lastUserActivityAt = performance.now();
  let activeConvCount = 0;
  let anticTimer = 0;

  function scheduleAntic() {
    clearTimeout(anticTimer);
    anticTimer = setTimeout(runAntic, (90 + Math.random() * 110) * 1000);
  }

  function runAntic() {
    scheduleAntic();
    if (!idleAnticsEnabled || dragging || document.hidden || activeConvCount > 0) return;
    if (performance.now() - lastUserActivityAt < 8000) return;
    let st = null;
    try { st = window.__daimonPetDebug?.status?.(); } catch {}
    // 睡着了就别吵醒它；正在做别的表情也不打断
    if (st && (st.crying || (st.expression && st.expression !== 'normal'))) return;
    if (isTopDocked()) {
      startPendulum(0.22);
      return;
    }
    if (isSideOrTopDocked()) {
      try { window.__daimonPetDebug?.command?.('action', 'wobble'); } catch {}
      return;
    }
    if (Math.random() < 0.7) playLookAround();
    else {
      try { window.__daimonPetDebug?.command?.('action', 'wobble'); } catch {}
    }
  }
  scheduleAntic();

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
  let petLift = 0; // 宿主通过 anchor 把宠物在页面里抬高的像素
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

  // ---------- 气泡审批：在等待授权的卡片里放「允许 / 拒绝 / 终端」 ----------
  // 原版每次状态更新都会重建卡片，所以这里用 MutationObserver 重新挂上；所有写入都是幂等的，不会自激。
  const permissionByConv = new Map(); // convId -> { id, toolName, detail, danger, interactive, expiresAt, handoff }

  const PERM_CSS = `
    .conversation-card.jp-perm-card .conversation-card-body {
      display: -webkit-box;
      white-space: normal;
      word-break: break-all;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .jp-perm {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-top: 8px;
    }
    .jp-perm button {
      appearance: none;
      border: 0;
      border-radius: 999px;
      padding: 4px 11px;
      font: 600 11px/1.3 system-ui, sans-serif;
      white-space: nowrap;
      cursor: pointer;
      transition: transform 140ms ease-out, filter 140ms ease-out, background-color 140ms ease-out;
    }
    .jp-perm button:hover { filter: brightness(1.08); }
    .jp-perm button:active { transform: scale(0.95); }
    .jp-perm button:disabled { opacity: 0.5; cursor: default; }
    .jp-perm-allow { background: #34c759; color: #fff; }
    .jp-perm-allow.jp-confirm { background: #ff9f0a; }
    .jp-perm-deny {
      background: color-mix(in srgb, var(--pet-bubble-icon-error, #ff453a) 15%, transparent);
      color: var(--pet-bubble-icon-error, #ff453a);
    }
    .jp-perm-term {
      background: color-mix(in srgb, var(--pet-bubble-card-text, #1c1c1e) 10%, transparent);
      color: var(--pet-bubble-card-text, inherit);
    }
    .jp-perm-danger {
      flex-basis: 100%;
      color: var(--pet-bubble-icon-error, #ff453a);
      font: 600 11px/1.3 system-ui, sans-serif;
    }
    .jp-perm-note {
      min-width: 0;
      overflow: hidden;
      color: var(--pet-bubble-subtext);
      font: 11px/1.3 system-ui, sans-serif;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .jp-perm-count {
      margin-left: auto;
      color: var(--pet-bubble-subtext);
      font: 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    @media (prefers-reduced-motion: reduce) {
      .jp-perm button { transition: none; }
    }
  `;

  function injectPermStyle() {
    if (document.getElementById('jp-perm-style') || !document.head) return;
    const st = document.createElement('style');
    st.id = 'jp-perm-style';
    st.textContent = PERM_CSS;
    document.head.appendChild(st);
  }

  // ---------- 隐藏气泡：整层气泡 / 折叠按钮 / 清除条都不渲染 ----------
  // 原版的可点区域取自这些元素的 getBoundingClientRect()，零尺寸就不会上报，
  // 所以隐藏之后气泡原来的位置不再挡桌面点击。宠物本身的表情、颜色、音效不受影响。
  const BUBBLES_OFF_CSS = `
    html.jp-bubbles-off #conversation-bubble,
    html.jp-bubbles-off #conversation-bubble-toggle,
    html.jp-bubbles-off #conversation-stack-layers,
    html.jp-bubbles-off #conversation-center-header,
    html.jp-bubbles-off #conversation-close-layer { display: none !important; }
  `;

  function applyBubblesVisible(show) {
    const off = show === false;
    if (!document.getElementById('jp-bubbles-style') && document.head) {
      const st = document.createElement('style');
      st.id = 'jp-bubbles-style';
      st.textContent = BUBBLES_OFF_CSS;
      document.head.appendChild(st);
    }
    if (document.documentElement.classList.contains('jp-bubbles-off') === off) return;
    document.documentElement.classList.toggle('jp-bubbles-off', off);
    // 让原版重新布局并上报点击区域，再补报我们自己的那份
    window.dispatchEvent(new Event('resize'));
    reportExtraRegions();
  }

  function permButton(cls, label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    // 不让按钮的按下/点击冒泡到卡片：卡片自己的点击是“回到终端”
    const swallow = (e) => e.stopPropagation();
    b.addEventListener('pointerdown', swallow);
    b.addEventListener('mousedown', swallow);
    b.addEventListener('keydown', swallow);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onClick(b);
    });
    return b;
  }

  function sendPermDecision(row, permId, decision) {
    if (row.dataset.sent) return;
    row.dataset.sent = '1';
    for (const b of row.querySelectorAll('button')) b.disabled = true;
    parent.postMessage({ type: 'jellypet:perm-decide', id: permId, decision }, '*');
    // 主进程那边如果已经结束了这次请求（超时 / 终端里处理了），状态更新会换掉这一行；兜底恢复按钮
    setTimeout(() => {
      if (!row.isConnected) return;
      delete row.dataset.sent;
      for (const b of row.querySelectorAll('button')) b.disabled = false;
    }, 4000);
  }

  function renderPermRow(row, perm, convId) {
    const key = [perm.id, perm.interactive ? 1 : 0, perm.danger ? 1 : 0, perm.handoff || ''].join('|');
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    delete row.dataset.sent;
    row.textContent = '';
    if (!perm.interactive) {
      const note = document.createElement('span');
      note.className = 'jp-perm-note';
      note.textContent = perm.handoff || '在终端里继续';
      row.append(note, permButton('jp-perm-term', '去终端', () => conversations.open(convId)));
      return;
    }
    if (perm.danger) {
      const tag = document.createElement('span');
      tag.className = 'jp-perm-danger';
      tag.textContent = '⚠︎ 高风险操作，请看清再允许';
      row.append(tag);
    }
    let confirmTimer = 0;
    const allow = permButton('jp-perm-allow', '允许', (b) => {
      if (perm.danger && !b.classList.contains('jp-confirm')) {
        b.classList.add('jp-confirm');
        b.textContent = '再点确认';
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          b.classList.remove('jp-confirm');
          b.textContent = '允许';
        }, 3000);
        return;
      }
      clearTimeout(confirmTimer);
      sendPermDecision(row, perm.id, 'allow');
    });
    const deny = permButton('jp-perm-deny', '拒绝', () => sendPermDecision(row, perm.id, 'deny'));
    const term = permButton('jp-perm-term', '终端', () => sendPermDecision(row, perm.id, 'terminal'));
    term.title = '回到终端里处理';
    const count = document.createElement('span');
    count.className = 'jp-perm-count';
    if (Number(perm.expiresAt) > 0) count.dataset.expiresAt = String(perm.expiresAt);
    row.append(allow, deny, term, count);
  }

  function updatePermCountdowns() {
    for (const el of document.querySelectorAll('.jp-perm-count[data-expires-at]')) {
      const left = Math.max(0, Math.ceil((Number(el.dataset.expiresAt) - Date.now()) / 1000));
      const text = left + 's';
      if (el.textContent !== text) el.textContent = text;
    }
  }

  function decorateCards() {
    applyCardBodyOverrides();
    const list = document.getElementById('conversation-list');
    if (!list) return;
    for (const card of list.querySelectorAll('.conversation-card')) {
      const id = card.dataset.conversationId;
      const perm = id ? permissionByConv.get(id) : null;
      let row = card.querySelector(':scope > .jp-perm');
      if (!perm) {
        if (row) row.remove();
        card.classList.remove('jp-perm-card');
        continue;
      }
      injectPermStyle();
      card.classList.add('jp-perm-card');
      if (!row) {
        row = document.createElement('div');
        row.className = 'jp-perm';
        const main = card.querySelector(':scope > .conversation-card-main');
        if (main) main.after(row);
        else card.append(row);
      }
      renderPermRow(row, perm, id);
    }
    updatePermCountdowns();
  }

  let decorateQueued = false;
  function queueDecorate() {
    if (decorateQueued) return;
    decorateQueued = true;
    requestAnimationFrame(() => {
      decorateQueued = false;
      decorateCards();
      clampBubbleIntoSafeArea();
      reportExtraRegions();
    });
  }

  let cardObserver = null;
  function ensureCardObserver() {
    if (cardObserver) return;
    const bubble = document.getElementById('conversation-bubble');
    if (!bubble) return;
    cardObserver = new MutationObserver(queueDecorate);
    cardObserver.observe(bubble, { childList: true, subtree: true });
  }

  // 气泡的可点区域：原版只在自己布局时上报，加了审批按钮后高度会变，这里直接补报
  let lastRegionsKey = '';
  function reportExtraRegions() {
    const regions = [];
    const stage = document.getElementById('stage');
    const bubble = document.getElementById('conversation-bubble');
    if (bubble && (!stage || stage.classList.contains('bubble-visible'))) {
      const r = bubble.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(bubble).visibility !== 'hidden') {
        regions.push({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
      }
    }
    const key = JSON.stringify(regions);
    if (key === lastRegionsKey) return;
    lastRegionsKey = key;
    parent.postMessage({ type: 'jellypet:extra-regions', regions }, '*');
  }

  setInterval(() => {
    if (permissionByConv.size) updatePermCountdowns();
    if (activeConvCount > 0 || lastRegionsKey !== '[]') reportExtraRegions();
  }, 300);

  function onDomReady() {
    ensureCardObserver();
    queueDecorate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  else onDomReady();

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
    if (d.type === 'daimon-pet:anchor') {
      // 宿主用 anchor 把宠物在页面里抬高（顶边吸附）；记下来随球体位置一起上报
      const br = Number(d.bottomRatio);
      petLift = Number.isFinite(br) ? Math.max(0, Math.round(window.innerHeight * (1 - Math.min(2, Math.max(0, br))))) : 0;
      queueDecorate();
      return;
    }
    if (d.type === 'jellypet:status' && statusCb) {
      cardBodyOverrides.clear();
      permissionByConv.clear();
      const convs = d.status && Array.isArray(d.status.conversations) ? d.status.conversations : [];
      activeConvCount = convs.length;
      for (const conv of convs) {
        // 审批卡片优先展示 text（「想运行：xxx」），不要被上一条进度文案盖住
        const progress = typeof conv.progressText === 'string' ? conv.progressText.trim() : '';
        const text = typeof conv.text === 'string' ? conv.text.trim() : '';
        const overrideText = conv.permission ? (text || progress) : (progress || text);
        if (conv.id && overrideText) {
          cardBodyOverrides.set(conv.id, overrideText);
        }
        if (conv.id && conv.permission && typeof conv.permission.id === 'string') {
          permissionByConv.set(conv.id, conv.permission);
        }
      }
      statusCb(d.status);
      ensureCardObserver();
      decorateCards();
      queueDecorate();
      setTimeout(queueDecorate, 60);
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
      if (typeof d.idleAntics === 'boolean') idleAnticsEnabled = d.idleAntics;
      if (typeof d.showBubbles === 'boolean') applyBubblesVisible(d.showBubbles);
      if ('palette' in d) applyPalette(d.palette);
      if ('mix' in d) applyMix(d.mix);
      if (Number(d.plead) > 0) plead(Number(d.plead));
      if (Number(d.dundun) > 0) playDunDun(Number(d.dundun));
      if (typeof d.toolFx === 'string') playToolFx(d.toolFx);
      if (Number(d.pendulum) > 0 && isTopDocked()) startPendulum(Math.min(0.6, Number(d.pendulum)));
      if (d.hop && typeof d.hop === 'object') playHop(d.hop);
      if (d.hopCancel) cancelHop();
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
    if (d.type === 'jellypet:dropped') {
      // 松手后不再原地跳；歇几秒后由主进程的调度自己蹦跳着走
      dragDistance = 0;
      return;
    }
    if (d.type === 'jellypet:snap-done') {
      // 贴边落定：先变形（圆 → 贴边梯形），再播一次原生弹跳
      if (window.__JP_DEBUG_KEYS) { try { console.log('[shim] keys=' + Object.keys(window.__jpHandle || {}).join(',')); } catch (e) {} }
      animateStick(d.side && { x: d.side.x, y: -d.side.y });
      // 倒挂到顶边：落定后荡一荡
      if (d.side && d.side.y < 0) setTimeout(() => startPendulum(0.42), 280);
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
  let dragDistance = 0;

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
    stopPendulum();
    cancelHop();
    releaseStick();
    dragDistance = 0;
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
          if (pendingMix) applyMix(pendingMix);
        }
        const cv = document.getElementById('pet-three')?.getBoundingClientRect();
        parent.postMessage({ type: 'jellypet:body', rect: bodyRect, lift: petLift, canvas: cv ? { x: cv.left, y: cv.top, width: cv.width, height: cv.height } : null }, '*');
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
    lastUserActivityAt = performance.now();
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
      dragDistance += Math.hypot(dx, dy);
      if (dx || dy) parent.postMessage({ type: 'jellypet:drag', dx, dy }, '*');
    } else {
      feedSpin(e.clientX, e.clientY);
    }
    lastUserActivityAt = performance.now();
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
      // 倒挂时戳一下会荡起来
      if (isTopDocked()) startPendulum(0.32, e.clientX < (bodyRect ? bodyRect.x + bodyRect.width / 2 : e.clientX) ? 1 : -1);
    }
  }, true);

  window.addEventListener('mouseenter', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: true }, '*'));
  window.addEventListener('mouseleave', () => window.postMessage({ type: 'daimon-pet:pointer-presence', inside: false }, '*'));

  window.addEventListener('blur', () => { pressed = null; dragging = false; });
})();
