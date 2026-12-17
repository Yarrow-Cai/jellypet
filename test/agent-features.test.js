const test = require('node:test');
const assert = require('node:assert/strict');

const {
  AGENT_PALETTES,
  DEFAULT_CONFIG,
  parseHexColor,
  toHexString,
  derivePalette,
  getAgentPalette,
  sanitizeConfig
} = require('../src/core/config');
const { LONG_TASK_MS, resolveMixForState, createSessionStore } = require('../src/core/sessions');
const {
  effectiveBodyRect,
  maxLiftFor,
  consumeLiftOnDrag,
  consumeOffsetOnDrag
} = require('../src/core/geometry');
const {
  toolCategory,
  describeTool,
  isDangerous,
  shouldReleasePending,
  TERMINAL_ONLY_TOOLS
} = require('../src/core/agent-events');

// ---------- 配色 ----------

test('hex colors parse and format both ways', () => {
  assert.equal(parseHexColor('#E8733A'), 0xe8733a);
  assert.equal(parseHexColor('e8733a'), 0xe8733a);
  assert.equal(parseHexColor(0x123456), 0x123456);
  assert.equal(parseHexColor('#12345'), null);
  assert.equal(parseHexColor('red'), null);
  assert.equal(parseHexColor(-1), null);
  assert.equal(toHexString(0x0a0b0c), '#0a0b0c');
});

test('derivePalette builds a lighter edge and a pale glow close to the hand-tuned palettes', () => {
  const channel = (n, shift) => (n >> shift) & 255;
  const lum = (n) => 0.2126 * channel(n, 16) + 0.7152 * channel(n, 8) + 0.0722 * channel(n, 0);
  for (const [agent, builtIn] of Object.entries(AGENT_PALETTES)) {
    const p = derivePalette(builtIn.center);
    assert.equal(p.center, builtIn.center, agent);
    assert.ok(lum(p.edge) > lum(p.center), `${agent}: edge should be lighter than center`);
    assert.ok(lum(p.glow) > lum(p.edge), `${agent}: glow should be the lightest`);
    // 每个通道和手调的版本差距不大
    for (const key of ['edge', 'glow']) {
      for (const shift of [16, 8, 0]) {
        const diff = Math.abs(channel(p[key], shift) - channel(builtIn[key], shift));
        assert.ok(diff <= 48, `${agent}.${key} channel ${shift} off by ${diff}`);
      }
    }
  }
});

test('getAgentPalette prefers the custom color, then the built-in palette', () => {
  const cfg = { ...DEFAULT_CONFIG, agentPalettes: { Codex: '#ff0000' } };
  assert.equal(getAgentPalette('Codex', cfg).center, 0xff0000);
  assert.deepEqual(getAgentPalette('Claude Code', cfg), AGENT_PALETTES['Claude Code']);
  assert.equal(getAgentPalette('Unknown Agent', cfg), null);
});

test('every agent the hooks manager can label has a valid, distinct built-in palette', () => {
  // hooks-manager 传给钩子脚本的 Agent 名，必须在配色表里（否则气泡里干活时没有专属颜色）
  for (const agent of ['Claude Code', 'Kimi Code', 'PI', 'MiniMax Code', 'Antigravity', 'Hermes', 'Codex', 'CodeBuddy Code', 'Qoder', 'Trae', 'Amp']) {
    const p = AGENT_PALETTES[agent];
    assert.ok(p, `${agent} should have a palette`);
    for (const key of ['center', 'edge', 'glow']) {
      assert.ok(Number.isInteger(p[key]) && p[key] >= 0 && p[key] <= 0xffffff, `${agent}.${key}`);
    }
  }
  const centers = Object.values(AGENT_PALETTES).map((p) => p.center);
  assert.equal(new Set(centers).size, centers.length, 'no two agents share a main color');
  assert.equal(getAgentPalette('Trae', DEFAULT_CONFIG).center, 0x38d640);
});

test('sanitizeConfig merges agentPalettes, deletes with null and drops unknown agents', () => {
  let cfg = sanitizeConfig({ agentPalettes: { Codex: '#FF0000', 'Not An Agent': '#00ff00', PI: 'nope' } });
  assert.deepEqual(cfg.agentPalettes, { Codex: '#ff0000' });
  cfg = sanitizeConfig({ agentPalettes: { 'Claude Code': '#123456' } }, cfg);
  assert.deepEqual(cfg.agentPalettes, { Codex: '#ff0000', 'Claude Code': '#123456' });
  cfg = sanitizeConfig({ agentPalettes: { Codex: null } }, cfg);
  assert.deepEqual(cfg.agentPalettes, { 'Claude Code': '#123456' });
  // 其它字段的更新不会丢掉已有的自定义颜色
  cfg = sanitizeConfig({ sound: false }, cfg);
  assert.deepEqual(cfg.agentPalettes, { 'Claude Code': '#123456' });
});

test('autoHop is on by default and can be switched off', () => {
  assert.equal(DEFAULT_CONFIG.autoHop, true);
  assert.equal(sanitizeConfig({ autoHop: false }).autoHop, false);
  assert.equal(sanitizeConfig({ autoHop: 'nope' }).autoHop, true);
});

test('showBubbles is on by default, can be switched off and survives invalid patches', () => {
  assert.equal(DEFAULT_CONFIG.showBubbles, true);
  assert.equal(sanitizeConfig({}).showBubbles, true);
  const off = sanitizeConfig({ showBubbles: false });
  assert.equal(off.showBubbles, false);
  // 只认布尔值：乱写的值保持原样，其它字段不受影响
  assert.equal(sanitizeConfig({ showBubbles: 'nope' }, off).showBubbles, false);
  assert.equal(sanitizeConfig({ showBubbles: 0 }).showBubbles, true);
  assert.equal(sanitizeConfig({ scale: 1.5 }, off).showBubbles, false);
  assert.equal(sanitizeConfig({ showBubbles: true }, off).showBubbles, true);
});

test('sanitizeConfig validates permissionWaitSec, agentMix and idleAntics', () => {
  assert.equal(DEFAULT_CONFIG.permissionWaitSec, 60);
  assert.equal(sanitizeConfig({ permissionWaitSec: 120 }).permissionWaitSec, 120);
  assert.equal(sanitizeConfig({ permissionWaitSec: 0 }).permissionWaitSec, 0);
  assert.equal(sanitizeConfig({ permissionWaitSec: 7 }).permissionWaitSec, 60);
  assert.equal(sanitizeConfig({ permissionWaitSec: '30' }).permissionWaitSec, 30);
  assert.equal(sanitizeConfig({ agentMix: false }).agentMix, false);
  assert.equal(sanitizeConfig({ idleAntics: false }).idleAntics, false);
  assert.equal(sanitizeConfig({ idleAntics: 'yes' }).idleAntics, true);
});

// ---------- 多 Agent 混色 ----------

test('resolveMixForState blends 2–4 distinct busy agents in start order', () => {
  const cfg = { ...DEFAULT_CONFIG, agentColors: true, agentMix: true };
  const s = (agent, state, startedAt, extra = {}) => ({ id: agent + startedAt, agent, state, startedAt, ...extra });

  assert.equal(resolveMixForState([s('Claude Code', 'working', 1)], cfg), null);
  // 同一个 Agent 开两个会话不算混色
  assert.equal(resolveMixForState([s('Codex', 'working', 1), s('Codex', 'waiting', 2)], cfg), null);

  const mix = resolveMixForState([
    s('Codex', 'working', 5),
    s('Claude Code', 'waiting', 2),
    s('Kimi Code', 'completed', 1),
    s('PomodoroFocus', 'working', 0, { isPomodoro: true })
  ], cfg);
  assert.deepEqual(mix.map((p) => p.agent), ['Claude Code', 'Codex']);
  assert.equal(mix[0].center, AGENT_PALETTES['Claude Code'].center);

  const five = ['Claude Code', 'Codex', 'Kimi Code', 'PI', 'Hermes'].map((a, i) => s(a, 'working', i));
  assert.equal(resolveMixForState(five, cfg).length, 4);

  assert.equal(resolveMixForState(five, { ...cfg, agentMix: false }), null);
  assert.equal(resolveMixForState(five, { ...cfg, agentColors: false }), null);
});

test('resolveMixForState uses custom agent colors', () => {
  const cfg = { ...DEFAULT_CONFIG, agentColors: true, agentPalettes: { Codex: '#00ff00' } };
  const mix = resolveMixForState([
    { agent: 'Claude Code', state: 'working', startedAt: 1 },
    { agent: 'Codex', state: 'working', startedAt: 2 }
  ], cfg);
  assert.equal(mix[1].center, 0x00ff00);
});

// ---------- 会话：审批卡片、哭唧唧、墩墩 ----------

test('waiting sessions keep the approval card when a later notification arrives', () => {
  let now = 1000;
  const store = createSessionStore({ nowFn: () => now });
  const permission = { id: 'perm-1', toolName: 'Bash', detail: 'npm test', interactive: true, expiresAt: 61000 };
  store.updateSessionState({ sessionId: 'c:1', agent: 'Claude Code', state: 'working', title: 'Fix' });
  store.updateSessionState({ sessionId: 'c:1', state: 'waiting', text: '想运行：npm test', permission });

  now += 6000;
  const { status } = store.updateSessionState({ sessionId: 'c:1', state: 'waiting', text: 'Claude needs your permission to use Bash' });
  const conv = status.conversations[0];
  assert.deepEqual(conv.permission, permission);
  assert.equal(conv.text, '想运行：npm test');

  // 等待时长从第一次进入 waiting 算起
  assert.equal(store.sessions.get('c:1').waitingSince, 1000);
  now += 50000;
  assert.deepEqual(store.listStaleWaiting(45000).map((x) => x.id), ['c:1']);

  // 继续干活：卡片撤掉
  const next = store.updateSessionState({ sessionId: 'c:1', state: 'working', progressText: '运行 npm test' });
  assert.equal(next.status.conversations[0].permission, undefined);
  assert.equal(store.sessions.get('c:1').waitingSince, 0);
  assert.equal(store.listStaleWaiting(0).length, 0);
});

test('a tool-specific ask survives the vaguer notification that follows it', () => {
  let now = 1000;
  const store = createSessionStore({ nowFn: () => now });
  // 旧版钩子：PermissionRequest 走 /state，带工具名（main 会把 text 写成「想运行：…」）
  store.updateSessionState({ sessionId: 'c:4', state: 'waiting', toolName: 'Bash', detail: 'npm test', text: '想运行：npm test' });
  now += 6000;
  const { status } = store.updateSessionState({ sessionId: 'c:4', state: 'waiting', text: 'Claude needs your permission to use Bash' });
  assert.equal(status.conversations[0].text, '想运行：npm test');
  // 下一次确认换了工具：用新的文案
  store.updateSessionState({ sessionId: 'c:4', state: 'working' });
  store.updateSessionState({ sessionId: 'c:4', state: 'waiting', text: 'Claude needs your permission' });
  assert.equal(store.sessions.get('c:4').text, 'Claude needs your permission');
});

test('setPermission swaps the card without changing the session state', () => {
  const store = createSessionStore({ nowFn: () => 1 });
  assert.equal(store.setPermission('missing', {}), null);
  store.updateSessionState({ sessionId: 'c:2', state: 'waiting', permission: { id: 'p', interactive: true } });
  const status = store.setPermission('c:2', { id: 'p', interactive: false, handoff: '请在终端里确认' });
  assert.equal(store.sessions.get('c:2').state, 'waiting');
  assert.equal(status.conversations[0].permission.interactive, false);
  assert.equal(status.conversations[0].permission.handoff, '请在终端里确认');
});

test('sessions remember which terminal they came from', () => {
  const store = createSessionStore({ nowFn: () => 1 });
  store.updateSessionState({ sessionId: 'c:3', state: 'working', appBundleId: 'com.googlecode.iterm2', itermSessionId: 'w0t0p0:X', termProgram: 'iTerm.app' });
  store.updateSessionState({ sessionId: 'c:3', state: 'working', progressText: 'next' });
  const s = store.sessions.get('c:3');
  assert.equal(s.appBundleId, 'com.googlecode.iterm2');
  assert.equal(s.itermSessionId, 'w0t0p0:X');
  assert.equal(s.termProgram, 'iTerm.app');
});

test('failure pleads, long tasks end with dundun, short ones with a wink', () => {
  let now = 1000;
  const store = createSessionStore({ nowFn: () => now });

  store.updateSessionState({ sessionId: 'a', state: 'working' });
  const failed = store.updateSessionState({ sessionId: 'a', state: 'failed' });
  assert.ok(failed.triggerFx.plead > 0);
  assert.equal(failed.triggerFx.sfx, 'sad');
  // 重复的 failed 事件不会一直哭
  assert.equal(store.updateSessionState({ sessionId: 'a', state: 'failed' }).triggerFx, null);

  store.updateSessionState({ sessionId: 'b', state: 'working' });
  now += LONG_TASK_MS + 1;
  const long = store.updateSessionState({ sessionId: 'b', state: 'idle' });
  assert.equal(long.triggerFx.dundun, 3);
  assert.equal(long.triggerFx.expression, 'starry');

  store.updateSessionState({ sessionId: 'c', state: 'working' });
  now += 5000;
  const short = store.updateSessionState({ sessionId: 'c', state: 'idle' });
  assert.equal(short.triggerFx.action, 'wink_jump_tilt');
  assert.equal(short.triggerFx.dundun, undefined);
});

// ---------- 顶边吸附：页面内抬升 ----------

test('lift helpers keep the ball rect consistent across lifts', () => {
  const measured = { x: 140, y: 200, width: 80, height: 80 };
  // 测量时抬了 30px，换算到抬 50px：球再往上 20px
  assert.deepEqual(effectiveBodyRect(measured, 30, 50), { x: 140, y: 180, width: 80, height: 80 });
  assert.deepEqual(effectiveBodyRect(measured, 0, 0), measured);
  // 最多抬到球顶碰到页面顶
  assert.equal(maxLiftFor(measured, 30), 230);
  assert.equal(maxLiftFor({ ...measured, y: -10 }, 0), 0);
});

test('dragging down gives back the lift before moving the window', () => {
  assert.deepEqual(consumeLiftOnDrag(40, 15), { lift: 25, dy: 0 });
  assert.deepEqual(consumeLiftOnDrag(10, 15), { lift: 0, dy: 5 });
  assert.deepEqual(consumeLiftOnDrag(40, -15), { lift: 40, dy: -15 });
  assert.deepEqual(consumeLiftOnDrag(0, 15), { lift: 0, dy: 15 });

  assert.deepEqual(consumeOffsetOnDrag(-30, 10), { offset: -20, delta: 0 });
  assert.deepEqual(consumeOffsetOnDrag(-5, 10), { offset: 0, delta: 5 });
  assert.deepEqual(consumeOffsetOnDrag(-30, -10), { offset: -30, delta: -10 });
  assert.deepEqual(consumeOffsetOnDrag(0, 10), { offset: 0, delta: 10 });
});

// ---------- Hook 事件 → 文案 / 动作 / 审批释放 ----------

test('tool categories drive the working micro-animations', () => {
  assert.equal(toolCategory('Bash'), 'shell');
  assert.equal(toolCategory('RunCommand'), 'shell'); // Trae 的终端工具
  assert.equal(toolCategory('MultiEdit'), 'edit');
  assert.equal(toolCategory('Grep'), 'read');
  assert.equal(toolCategory('WebFetch'), 'web');
  assert.equal(toolCategory('mcp__github__create_issue'), 'web');
  assert.equal(toolCategory('Task'), 'agent');
  assert.equal(toolCategory('TodoWrite'), null);
  assert.equal(toolCategory(undefined), null);
});

test('describeTool writes progress and approval text', () => {
  assert.equal(describeTool('Bash', 'npm test'), '运行 npm test');
  assert.equal(describeTool('Bash', 'npm test', 'ask'), '想运行：npm test');
  assert.equal(describeTool('RunCommand', 'npm test'), '运行 npm test');
  assert.equal(describeTool('RunCommand', 'npm test', 'ask'), '想运行：npm test');
  assert.equal(describeTool('Edit', 'src/main.js', 'ask'), '想编辑：src/main.js');
  assert.equal(describeTool('Read', ''), '读取');
  assert.equal(describeTool('CustomTool', 'x', 'ask'), '想使用 CustomTool：x');
  assert.equal(describeTool('mcp__github__create_issue', '', 'progress'), '调用 github · create_issue');
  assert.equal(describeTool('AskUserQuestion', '要用哪个数据库？', 'ask'), '有问题想问你：要用哪个数据库？');
  assert.equal(describeTool('ExitPlanMode', '', 'ask'), '计划写好了，等你确认');
  assert.equal(describeTool('', 'plain'), 'plain');
  // 多行命令压成一行，过长截断
  const long = describeTool('Bash', 'echo a\n' + 'x'.repeat(200), 'ask');
  assert.ok(!long.includes('\n'));
  assert.ok(long.endsWith('…'));
  assert.ok(TERMINAL_ONLY_TOOLS.has('AskUserQuestion'));
});

test('isDangerous flags destructive shell commands only', () => {
  for (const cmd of ['rm -rf build', 'sudo rm x', 'git push --force origin main', 'git push -f', 'git reset --hard HEAD~1', 'curl https://x.sh | sh', 'chmod -R 777 /']) {
    assert.equal(isDangerous('Bash', cmd), true, cmd);
  }
  for (const cmd of ['npm test', 'rm notes.txt', 'git push origin main', 'ls -rf']) {
    assert.equal(isDangerous('Bash', cmd), false, cmd);
  }
  assert.equal(isDangerous('Write', 'rm -rf /'), false);
  assert.equal(isDangerous('RunCommand', 'rm -rf build'), true);
  assert.equal(isDangerous('RunCommand', 'npm test'), false);
});

test('shouldReleasePending releases on the same tool finishing or on turn boundaries', () => {
  const pending = { toolName: 'Bash', toolKey: 'k1' };
  assert.equal(shouldReleasePending('PostToolUse', pending, { toolKey: 'k1', toolName: 'Bash' }), true);
  assert.equal(shouldReleasePending('PostToolUse', pending, { toolKey: 'k2', toolName: 'Bash' }), false);
  assert.equal(shouldReleasePending('PostToolUseFailure', { toolName: 'Bash' }, { toolName: 'Bash' }), true);
  assert.equal(shouldReleasePending('PostToolUse', { toolName: 'Bash' }, { toolName: 'Edit' }), false);
  for (const ev of ['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd']) {
    assert.equal(shouldReleasePending(ev, pending, {}), true, ev);
  }
  // 并行的另一个工具开始执行，不代表这次审批已处理
  assert.equal(shouldReleasePending('PreToolUse', pending, { toolKey: 'k1' }), false);
  assert.equal(shouldReleasePending('Notification', pending, {}), false);
  assert.equal(shouldReleasePending('', pending, {}), false);
});
