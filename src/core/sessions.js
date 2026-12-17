const { SKINS, getAgentPalette } = require('./config');

const COMPLETED_KEEP_MS = 18000;
const REMINDER_KEEP_MS = 35000;
const SESSION_ACTIVE_TTL_MS = 10 * 60 * 1000;
const POMODORO_SESSION_ID = 'pomodoro:active';
const LONG_TASK_MS = 60 * 1000;
const MAX_MIX_COLORS = 4;

const POMODORO_PALETTES = Object.freeze({
  PomodoroFocus: { center: 0xff5a45, edge: 0xff9478, glow: 0xffd6cf },
  PomodoroBreak: { center: 0x20b886, edge: 0x62e3b8, glow: 0xc9faea }
});

function formatElapsedText(ms) {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `已完成（用时 ${sec} 秒）`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `已完成（用时 ${min} 分 ${rem} 秒）` : `已完成（用时 ${min} 分钟）`;
}

function formatCountdownText(remainingSec, mode = 'focus') {
  const sec = Math.max(0, Math.floor(Number(remainingSec) || 0));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return mode === 'break' ? `☕ 休息倒计时 ${mm}:${ss}` : `🍅 专注倒计时 ${mm}:${ss}`;
}

function toConversation(s) {
  const base = {
    id: s.id,
    title: s.title,
    turnId: s.turnId,
    ...(s.agent ? { agent: s.agent } : {}),
    ...(s.progressText ? { progressText: s.progressText } : {}),
    ...(s.text ? { text: s.text } : {}),
    // 宿主扩展字段：原版气泡忽略，widget-shim 用它画审批按钮
    ...(s.permission ? { permission: { ...s.permission } } : {})
  };
  const textPart = s.text ? { kind: 'text', text: s.text } : { kind: 'text' };
  switch (s.state) {
    case 'working':
      return { ...base, runState: 'running', latestPart: textPart };
    case 'waiting':
      return { ...base, runState: 'running', latestPart: { kind: 'interaction', interactionKind: 'question' } };
    case 'failed':
      return { ...base, runState: 'failed', latestPart: textPart };
    case 'completed':
    case 'idle':
    default:
      return { ...base, runState: 'idle', latestPart: textPart };
  }
}

function isBusy(s) {
  return s.state === 'working' || s.state === 'waiting';
}

function resolvePaletteForState(activeList, config) {
  if (config?.agentColors && Array.isArray(activeList) && activeList.length > 0) {
    const running =
      activeList.find((s) => !s.isPomodoro && isBusy(s)) ||
      activeList.find(isBusy) ||
      activeList[0];
    if (running && running.agent) {
      const agentPalette = getAgentPalette(running.agent, config);
      if (agentPalette) return agentPalette;
      if (POMODORO_PALETTES[running.agent]) return POMODORO_PALETTES[running.agent];
    }
  }
  return SKINS[config?.skin] || SKINS.classic;
}

/**
 * Palettes to blend when several different agents are busy at once (2–4 entries), else null.
 * Order follows when each agent's session started, so colors don't reshuffle on every event.
 */
function resolveMixForState(activeList, config) {
  if (!config?.agentColors || config.agentMix === false || !Array.isArray(activeList)) return null;
  const busy = activeList
    .filter((s) => isBusy(s) && !s.isPomodoro && !s.isReminder && s.agent)
    .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  const seen = new Set();
  const palettes = [];
  for (const s of busy) {
    if (seen.has(s.agent)) continue;
    const pal = getAgentPalette(s.agent, config);
    if (!pal) continue;
    seen.add(s.agent);
    palettes.push({ agent: s.agent, ...pal });
    if (palettes.length >= MAX_MIX_COLORS) break;
  }
  return palettes.length >= 2 ? palettes : null;
}

/**
 * 所有 Agent 会话里最该引起注意的状态（等确认 > 失败 > 干活 > 待机），菜单栏图标用它换脸。
 * 番茄钟和久坐提醒不是 Agent，不参与。
 */
function summarizeAgentState(list) {
  let overall = 'idle';
  for (const s of list || []) {
    if (!s || s.isPomodoro || s.isReminder) continue;
    if (s.state === 'waiting') return 'waiting';
    if (s.state === 'failed') overall = 'failed';
    else if (s.state === 'working' && overall === 'idle') overall = 'working';
  }
  return overall;
}

function statusFor(state, now = Date.now()) {
  const base = { id: 'jellypet', title: '测试任务', turnId: String(now) };
  switch (state) {
    case 'working':
      return { conversations: [{ ...base, runState: 'running', latestPart: { kind: 'text' } }], activeConversationId: 'jellypet' };
    case 'waiting':
      return { conversations: [{ ...base, runState: 'running', latestPart: { kind: 'interaction', interactionKind: 'question' } }], activeConversationId: 'jellypet' };
    case 'failed':
      return { conversations: [{ ...base, runState: 'failed', latestPart: { kind: 'text' } }], activeConversationId: 'jellypet' };
    case 'idle':
    default:
      return { conversations: [], activeConversationId: null };
  }
}

function createSessionStore({ nowFn = () => Date.now() } = {}) {
  const sessions = new Map();
  let lastState = 'idle';

  function pruneSessions() {
    const now = nowFn();
    for (const [id, s] of sessions.entries()) {
      if (s.isPomodoro) continue;
      if (s.isReminder) {
        if (now - s.updatedAt > REMINDER_KEEP_MS) sessions.delete(id);
        continue;
      }
      if (s.state === 'completed') {
        if (now - (s.completedAt || s.updatedAt) > COMPLETED_KEEP_MS) sessions.delete(id);
        continue;
      }
      const ttl = s.state === 'working' || s.state === 'waiting' ? SESSION_ACTIVE_TTL_MS : COMPLETED_KEEP_MS;
      if (now - s.updatedAt > ttl) sessions.delete(id);
    }
  }

  function buildStatusPayload() {
    pruneSessions();
    const active = [...sessions.values()].filter((s) => s.state !== 'idle');
    if (active.length === 0) {
      lastState = 'idle';
      return { conversations: [], activeConversationId: null };
    }
    // 优先级：waiting > failed > working（普通Agent）> pomodoro > completed
    const pri = (s) => {
      if (s.state === 'waiting') return 5;
      if (s.state === 'failed') return 4;
      if (s.isPomodoro) return 2;
      if (s.state === 'working') return 3;
      return 1;
    };
    active.sort((a, b) => pri(b) - pri(a) || b.updatedAt - a.updatedAt);
    lastState = active[0].state === 'completed' ? 'idle' : active[0].state;
    return {
      conversations: active.map(toConversation),
      activeConversationId: active[0].id
    };
  }

  function updateSessionState(payload = {}) {
    const state = typeof payload.state === 'string' ? payload.state : 'idle';
    const id = (typeof payload.sessionId === 'string' && payload.sessionId.trim())
      ? payload.sessionId.trim()
      : (typeof payload.id === 'string' && payload.id.trim())
        ? payload.id.trim()
        : (typeof payload.agent === 'string' && payload.agent.trim())
          ? payload.agent.trim()
          : 'default';

    const prev = sessions.get(id);
    const now = nowFn();
    let triggerFx = null;

    if (state === 'idle') {
      if (prev && isBusy(prev) && !payload.silent) {
        const elapsed = now - (prev.startedAt || prev.updatedAt || now);
        sessions.set(id, {
          ...prev,
          state: 'completed',
          progressText: '',
          text: formatElapsedText(elapsed),
          permission: null,
          waitingSince: 0,
          completedAt: now,
          updatedAt: now
        });
        if (elapsed >= LONG_TASK_MS) {
          // 长任务收工：墩墩三连 + 星星眼
          triggerFx = { dundun: 3, expression: 'starry', durationMs: 2400, sfx: 'done' };
        } else if (elapsed >= 3000) {
          triggerFx = { action: 'wink_jump_tilt', sfx: 'done' };
        }
      } else {
        sessions.delete(id);
      }
    } else {
      const incomingTitle = typeof payload.title === 'string' ? payload.title.trim().slice(0, 64) : '';
      const isFallbackTitle = payload.fallbackTitle === true;
      let title;
      let hasRealTitle;
      if (incomingTitle && !isFallbackTitle) {
        title = incomingTitle;
        hasRealTitle = true;
      } else if (prev?.hasRealTitle && prev.title) {
        title = prev.title;
        hasRealTitle = true;
      } else {
        title = incomingTitle || (typeof payload.agent === 'string' && payload.agent.trim()) || prev?.title || '未命名会话';
        hasRealTitle = false;
      }
      const progressText = typeof payload.progressText === 'string' && payload.progressText.trim()
        ? payload.progressText.trim().slice(0, 80)
        : '';
      let text = typeof payload.text === 'string' && payload.text.trim()
        ? payload.text.trim().slice(0, 120)
        : '';
      const pick = (key) => (typeof payload[key] === 'string' && payload[key].trim()) || prev?.[key] || '';
      const agent = pick('agent');
      const wasWaiting = prev && prev.state === 'waiting';
      const wasFailed = prev && prev.state === 'failed';
      const startedAt = (prev && isBusy(prev)) ? prev.startedAt : now;

      // 审批卡片 / 带工具名的确认文案比之后到来的 Notification 文案更具体：等待期间保留它
      let permission = null;
      const toolAsk = state === 'waiting' && typeof payload.toolName === 'string' && payload.toolName.trim() !== '';
      if (state === 'waiting') {
        if (payload.permission && typeof payload.permission === 'object') {
          permission = payload.permission;
        } else if (prev?.permission) {
          permission = prev.permission;
          text = prev.text || text;
        } else if (wasWaiting && prev.toolAsk && !toolAsk) {
          text = prev.text || text;
        }
      }

      sessions.set(id, {
        id,
        agent,
        title,
        hasRealTitle,
        state,
        progressText,
        text,
        cwd: pick('cwd'),
        appName: pick('appName'),
        appBundleId: pick('appBundleId'),
        termProgram: pick('termProgram'),
        itermSessionId: pick('itermSessionId'),
        permission,
        toolAsk: state === 'waiting' && (toolAsk || Boolean(permission) || Boolean(wasWaiting && prev.toolAsk)),
        waitingSince: state === 'waiting' ? (wasWaiting && prev.waitingSince ? prev.waitingSince : now) : 0,
        startedAt,
        updatedAt: now,
        completedAt: null,
        turnId: prev?.turnId || String(now)
      });

      if (state === 'waiting' && !wasWaiting) {
        triggerFx = { action: 'wink_jump_tilt', sfx: 'waiting' };
      } else if (state === 'failed' && !wasFailed) {
        // 任务失败：哭唧唧
        triggerFx = { plead: 3.2, sfx: 'sad' };
      }
    }

    const status = buildStatusPayload();
    return { status, triggerFx, lastState };
  }

  function pushReminder(title, text) {
    const now = nowFn();
    const id = 'reminder:' + now;
    sessions.set(id, {
      id,
      agent: '',
      title,
      hasRealTitle: true,
      state: 'waiting',
      progressText: '',
      text,
      isReminder: true,
      startedAt: now,
      updatedAt: now,
      turnId: String(now)
    });
    return buildStatusPayload();
  }

  function startPomodoroSession({ mode = 'focus', durationMin = 25, remainingSec = durationMin * 60 } = {}) {
    const now = nowFn();
    const isBreak = mode === 'break';
    const text = formatCountdownText(remainingSec, isBreak ? 'break' : 'focus');
    sessions.set(POMODORO_SESSION_ID, {
      id: POMODORO_SESSION_ID,
      agent: isBreak ? 'PomodoroBreak' : 'PomodoroFocus',
      title: isBreak ? `☕ 番茄休息（${durationMin} 分钟）` : `🍅 番茄专注（${durationMin} 分钟）`,
      hasRealTitle: true,
      state: 'working',
      progressText: text,
      text,
      isPomodoro: true,
      startedAt: now,
      updatedAt: now,
      turnId: String(now)
    });
    return buildStatusPayload();
  }

  function updatePomodoroCountdown(remainingSec, mode = 'focus') {
    const existing = sessions.get(POMODORO_SESSION_ID);
    if (!existing) return null;
    const text = formatCountdownText(remainingSec, mode);
    existing.progressText = text;
    existing.text = text;
    existing.updatedAt = nowFn();
    return { id: POMODORO_SESSION_ID, text };
  }

  function stopPomodoroSession() {
    const removed = sessions.delete(POMODORO_SESSION_ID);
    return removed ? buildStatusPayload() : null;
  }

  function getActiveSessions() {
    return [...sessions.values()].filter((s) => s.state !== 'idle');
  }

  /** Attach or clear the pending-approval card data on a session without touching its state. */
  function setPermission(id, permission) {
    const s = sessions.get(id);
    if (!s) return null;
    s.permission = permission || null;
    s.updatedAt = nowFn();
    return buildStatusPayload();
  }

  /** Sessions that have sat in `waiting` longer than `ms` (reminders excluded). */
  function listStaleWaiting(ms) {
    const now = nowFn();
    return [...sessions.values()].filter(
      (s) => s.state === 'waiting' && !s.isReminder && s.waitingSince && now - s.waitingSince >= ms
    );
  }

  return {
    sessions,
    pruneSessions,
    buildStatusPayload,
    updateSessionState,
    setPermission,
    listStaleWaiting,
    pushReminder,
    startPomodoroSession,
    updatePomodoroCountdown,
    stopPomodoroSession,
    getActiveSessions,
    getLastState: () => lastState,
    setLastState: (st) => { lastState = st; }
  };
}

module.exports = {
  COMPLETED_KEEP_MS,
  REMINDER_KEEP_MS,
  SESSION_ACTIVE_TTL_MS,
  POMODORO_SESSION_ID,
  POMODORO_PALETTES,
  LONG_TASK_MS,
  formatElapsedText,
  formatCountdownText,
  toConversation,
  resolvePaletteForState,
  resolveMixForState,
  summarizeAgentState,
  statusFor,
  createSessionStore
};
