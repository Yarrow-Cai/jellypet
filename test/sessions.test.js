const test = require('node:test');
const assert = require('node:assert/strict');

const { SKINS, AGENT_PALETTES } = require('../src/core/config');
const {
  POMODORO_SESSION_ID,
  POMODORO_PALETTES,
  formatElapsedText,
  formatCountdownText,
  resolvePaletteForState,
  summarizeAgentState,
  createSessionStore
} = require('../src/core/sessions');

test('formatElapsedText formats seconds and minutes cleanly', () => {
  assert.equal(formatElapsedText(500), '已完成（用时 1 秒）');
  assert.equal(formatElapsedText(12000), '已完成（用时 12 秒）');
  assert.equal(formatElapsedText(60000), '已完成（用时 1 分钟）');
  assert.equal(formatElapsedText(95000), '已完成（用时 1 分 35 秒）');
});

test('session state machine handles lifecycle, priorities, and fallback titles', () => {
  let now = 10000;
  const store = createSessionStore({ nowFn: () => now });

  // Start Claude session with real title
  const r1 = store.updateSessionState({
    sessionId: 'claude:1',
    agent: 'Claude Code',
    title: 'Fix auth bug',
    state: 'working'
  });
  assert.equal(r1.status.conversations.length, 1);
  assert.equal(r1.status.activeConversationId, 'claude:1');

  // Fallback title should NOT overwrite real title
  store.updateSessionState({
    sessionId: 'claude:1',
    agent: 'Claude Code',
    title: 'Claude Code · repo',
    fallbackTitle: true,
    state: 'working'
  });
  assert.equal(store.sessions.get('claude:1').title, 'Fix auth bug');

  // Waiting session from Codex should take priority over working session
  now = 12000;
  const r2 = store.updateSessionState({
    sessionId: 'codex:2',
    agent: 'Codex',
    title: 'Need approval',
    state: 'waiting'
  });
  assert.equal(r2.status.activeConversationId, 'codex:2');
  assert.deepEqual(r2.triggerFx, { action: 'wink_jump_tilt', sfx: 'waiting' });

  // Completing Claude session after 5s transitions to completed + done sfx
  now = 15000;
  const r3 = store.updateSessionState({
    sessionId: 'claude:1',
    state: 'idle'
  });
  assert.equal(store.sessions.get('claude:1').state, 'completed');
  assert.equal(store.sessions.get('claude:1').text, '已完成（用时 5 秒）');
  assert.deepEqual(r3.triggerFx, { action: 'wink_jump_tilt', sfx: 'done' });

  // Completed session expires after 18s
  now = 34000;
  const afterPrune = store.buildStatusPayload();
  assert.equal(store.sessions.has('claude:1'), false);
  assert.equal(afterPrune.conversations.length, 1);
  assert.equal(afterPrune.activeConversationId, 'codex:2');
});

test('resolvePaletteForState uses agent palette when enabled and falls back to skin', () => {
  const active = [
    { id: 'c1', agent: 'Claude Code', state: 'working' }
  ];
  assert.deepEqual(resolvePaletteForState(active, { agentColors: true, skin: 'mint' }), AGENT_PALETTES['Claude Code']);
  assert.deepEqual(resolvePaletteForState(active, { agentColors: false, skin: 'mint' }), SKINS.mint);
  assert.deepEqual(resolvePaletteForState([], { agentColors: true, skin: 'sakura' }), SKINS.sakura);
});

test('pomodoro session tracks countdown, yields priority/palette to coding agents, and stops cleanly', () => {
  let now = 50000;
  const store = createSessionStore({ nowFn: () => now });

  assert.equal(formatCountdownText(125, 'focus'), '🍅 专注倒计时 02:05');
  assert.equal(formatCountdownText(65, 'break'), '☕ 休息倒计时 01:05');

  const started = store.startPomodoroSession({ mode: 'focus', durationMin: 25, remainingSec: 1500 });
  assert.equal(started.activeConversationId, POMODORO_SESSION_ID);
  assert.equal(started.conversations[0].progressText, '🍅 专注倒计时 25:00');
  assert.deepEqual(
    resolvePaletteForState(store.getActiveSessions(), { agentColors: true, skin: 'classic' }),
    POMODORO_PALETTES.PomodoroFocus
  );

  // Ticking updates countdown text in place
  const tick = store.updatePomodoroCountdown(1499, 'focus');
  assert.deepEqual(tick, { id: POMODORO_SESSION_ID, text: '🍅 专注倒计时 24:59' });

  // Pruning must not evict active pomodoro even after 15 minutes
  now += 15 * 60 * 1000;
  store.pruneSessions();
  assert.equal(store.sessions.has(POMODORO_SESSION_ID), true);

  // Coding agent working takes top priority and palette over Pomodoro
  store.updateSessionState({ sessionId: 'claude:9', agent: 'Claude Code', title: 'Write tests', state: 'working' });
  const combined = store.buildStatusPayload();
  assert.equal(combined.activeConversationId, 'claude:9');
  assert.equal(combined.conversations.length, 2);
  assert.deepEqual(
    resolvePaletteForState(store.getActiveSessions(), { agentColors: true, skin: 'classic' }),
    AGENT_PALETTES['Claude Code']
  );

  const stopped = store.stopPomodoroSession();
  assert.equal(stopped.conversations.length, 1);
  assert.equal(store.sessions.has(POMODORO_SESSION_ID), false);
});

test('summarizeAgentState picks the state that most needs attention and ignores pomodoro / reminders', () => {
  const working = { state: 'working' };
  const waiting = { state: 'waiting' };
  const failed = { state: 'failed' };
  assert.equal(summarizeAgentState([]), 'idle');
  assert.equal(summarizeAgentState(undefined), 'idle');
  assert.equal(summarizeAgentState([{ state: 'completed' }]), 'idle');
  assert.equal(summarizeAgentState([working]), 'working');
  assert.equal(summarizeAgentState([working, failed]), 'failed');
  assert.equal(summarizeAgentState([failed, working, waiting]), 'waiting');
  // 番茄钟在「干活」、久坐提醒在「等待」，但它们不是 Agent，菜单栏图标不该为它们换脸
  assert.equal(summarizeAgentState([{ state: 'working', isPomodoro: true }]), 'idle');
  assert.equal(summarizeAgentState([{ state: 'waiting', isReminder: true }, working]), 'working');

  // 和真实的会话仓库配合：收工后回到待机
  const store = createSessionStore();
  store.updateSessionState({ sessionId: 'a', agent: 'Codex', state: 'working' });
  assert.equal(summarizeAgentState(store.getActiveSessions()), 'working');
  store.updateSessionState({ sessionId: 'a', agent: 'Codex', state: 'waiting', text: '要确认' });
  assert.equal(summarizeAgentState(store.getActiveSessions()), 'waiting');
  store.updateSessionState({ sessionId: 'a', agent: 'Codex', state: 'idle' });
  assert.equal(summarizeAgentState(store.getActiveSessions()), 'idle');
});
