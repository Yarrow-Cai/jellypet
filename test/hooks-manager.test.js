const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const { createHooksManager } = require('../src/hooks-manager');

function setupEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-hooks-'));
  const homeDir = path.join(tmpDir, 'home');
  const backupDir = path.join(tmpDir, 'backups');
  const scriptPath = path.join(tmpDir, 'hooks', 'agent-state.sh');
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  fs.writeFileSync(scriptPath, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o644 });
  fs.mkdirSync(homeDir, { recursive: true });
  return { tmpDir, homeDir, backupDir, scriptPath };
}

test('Claude hooks install/uninstall is idempotent, preserves existing hooks, and restores backup', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const claudeDir = path.join(homeDir, '.claude');
  const claudeFile = path.join(claudeDir, 'settings.json');
  fs.mkdirSync(claudeDir, { recursive: true });
  const originalContent = JSON.stringify({
    theme: 'dark',
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-hook' }] }]
    }
  }, null, 2) + '\n';
  fs.writeFileSync(claudeFile, originalContent, 'utf8');

  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const before = mgr.getAgentStatus('claude');
  assert.equal(before.detected, true);
  assert.equal(before.installed, false);

  // Install twice (should not duplicate)
  const res1 = mgr.toggleHookWithSummary('claude', true, 19527);
  assert.equal(res1.status.installed, true);
  assert.equal(res1.status.partial, false);
  assert.ok(res1.summary.backupPath && fs.existsSync(res1.summary.backupPath));

  mgr.toggleHookWithSummary('claude', true, 19527);
  const afterDouble = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  assert.equal(afterDouble.theme, 'dark');
  assert.equal(afterDouble.hooks.PreToolUse.length, 2); // 1 user + 1 jellypet

  // Uninstall keeps user hook intact
  const resUn = mgr.toggleHookWithSummary('claude', false, 19527);
  assert.equal(resUn.status.installed, false);
  const afterUninstall = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  assert.equal(afterUninstall.hooks.PreToolUse.length, 1);
  assert.equal(afterUninstall.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');

  // Restore original backup (earliest backup)
  const backups = mgr.listBackups('claude');
  assert.ok(backups.length >= 2);
  const oldest = backups[backups.length - 1];
  mgr.restoreHookBackup('claude', oldest.id);
  assert.equal(fs.readFileSync(claudeFile, 'utf8'), originalContent);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Malformed JSON config aborts modification without overwriting user file', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const codexDir = path.join(homeDir, '.codex');
  const codexFile = path.join(codexDir, 'hooks.json');
  fs.mkdirSync(codexDir, { recursive: true });
  const corrupted = '{ "hooks": { bad json }';
  fs.writeFileSync(codexFile, corrupted, 'utf8');

  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const status = mgr.getAgentStatus('codex');
  assert.ok(status.configError);

  assert.throws(() => mgr.toggleHookWithSummary('codex', true, 19527), /JSON 解析失败/);
  assert.equal(fs.readFileSync(codexFile, 'utf8'), corrupted);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Detects stale hook script path and repairs cleanly', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const oldScript = '/old/location/hooks/agent-state.sh';
  const mgrOld = createHooksManager({ homeDir, backupDir, hookScriptPath: oldScript });
  mgrOld.toggleHookWithSummary('kimi', true, 19527);

  const mgrNew = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const st = mgrNew.getAgentStatus('kimi');
  assert.equal(st.installed, true);
  assert.equal(st.stalePath, true);
  assert.equal(st.needsRepair, true);

  const repaired = mgrNew.repairHook('kimi', 19527);
  assert.equal(repaired.status.stalePath, false);
  assert.equal(repaired.status.needsRepair, false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('All 7 agents install and uninstall cleanly without touching real home', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });

  for (const agentId of ['claude', 'hermes', 'kimi', 'pi', 'antigravity', 'minimax', 'codex']) {
    const on = mgr.toggleHookWithSummary(agentId, true, 19527);
    assert.equal(on.status.installed, true, `${agentId} should be installed`);
    assert.equal(on.status.partial, false, `${agentId} should not be partial`);

    const off = mgr.toggleHookWithSummary(agentId, false, 19527);
    assert.equal(off.status.installed, false, `${agentId} should be uninstalled`);
  }

  // Verify restore works for newly created files (deletes them back)
  mgr.restoreHookBackup('pi');
  assert.equal(mgr.getAgentStatus('pi').installed, true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// 钩子会把终端的 bundle id / TERM_PROGRAM 带上（用于点气泡切回终端）；测试里清掉宿主终端的值，按需注入
const TERMINAL_ENV_KEYS = ['__CFBundleIdentifier', 'TERM_PROGRAM', 'ITERM_SESSION_ID', 'JELLYPET_AGENT'];

function runHookScript(scriptPath, args, { port, stdin = '', env = {} }) {
  const baseEnv = { ...process.env };
  for (const key of TERMINAL_ENV_KEYS) delete baseEnv[key];
  return new Promise((resolve, reject) => {
    const child = spawn(scriptPath, args, {
      env: { ...baseEnv, JELLYPET_PORT: String(port), ...env },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

async function withStateServer(fn, { permissionReply = { ok: true, decision: null } } = {}) {
  const received = [];
  const permissions = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body); } catch { parsed = { raw: body }; }
      if (req.method === 'POST' && req.url === '/state') received.push(parsed);
      if (req.method === 'POST' && req.url === '/permission') {
        permissions.push(parsed);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(typeof permissionReply === 'function' ? permissionReply(parsed) : permissionReply));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn({ port: server.address().port, received, permissions });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const HOOK_SCRIPT = path.join(__dirname, '..', 'hooks', 'agent-state.sh');

test('Hook script parses hook JSON from stdin and posts inferred state', async () => {
  await withStateServer(async ({ port, received }) => {
    const payload = JSON.stringify({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'sess-42',
      cwd: '/tmp/demo-project',
      prompt: '帮我看下这个问题'
    });
    const res = await runHookScript(HOOK_SCRIPT, ['', 'Claude Code'], { port, stdin: payload });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], {
      state: 'working',
      sessionId: 'Claude Code:sess-42',
      agent: 'Claude Code',
      title: '帮我看下这个问题',
      fallbackTitle: false,
      cwd: '/tmp/demo-project',
      event: 'UserPromptSubmit'
    });
  });
});

test('Hook script reports tool details, a stable tool key and the terminal it runs in', async () => {
  await withStateServer(async ({ port, received }) => {
    const payload = {
      hook_event_name: 'PreToolUse',
      session_id: 'sess-7',
      cwd: '/tmp/demo-project',
      tool_name: 'Bash',
      tool_input: { command: 'npm test', description: 'run tests' }
    };
    const env = { __CFBundleIdentifier: 'com.googlecode.iterm2', TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: 'w0t0p0:ABC' };
    await runHookScript(HOOK_SCRIPT, ['', 'Claude Code'], { port, stdin: JSON.stringify(payload), env });
    // 同一个工具调用（键顺序不同）得到同一个 toolKey
    const reordered = { ...payload, hook_event_name: 'PostToolUse', tool_input: { description: 'run tests', command: 'npm test' } };
    await runHookScript(HOOK_SCRIPT, ['', 'Claude Code'], { port, stdin: JSON.stringify(reordered), env });
    assert.equal(received.length, 2);
    const [pre, post] = received;
    assert.equal(pre.state, 'working');
    assert.equal(pre.event, 'PreToolUse');
    assert.equal(pre.toolName, 'Bash');
    assert.equal(pre.detail, 'npm test');
    assert.match(pre.toolKey, /^[0-9a-f]{16}$/);
    assert.equal(pre.appBundleId, 'com.googlecode.iterm2');
    assert.equal(pre.termProgram, 'iTerm.app');
    assert.equal(pre.itermSessionId, 'w0t0p0:ABC');
    assert.equal(post.event, 'PostToolUse');
    assert.equal(post.state, 'working');
    assert.equal(post.toolKey, pre.toolKey);
  });
});

test('Hook script ignores notifications that are not asking for input', async () => {
  await withStateServer(async ({ port, received }) => {
    const idle = { hook_event_name: 'Notification', session_id: 's', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' };
    await runHookScript(HOOK_SCRIPT, ['', 'Claude Code'], { port, stdin: JSON.stringify(idle) });
    const ask = { hook_event_name: 'Notification', session_id: 's', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' };
    await runHookScript(HOOK_SCRIPT, ['', 'Claude Code'], { port, stdin: JSON.stringify(ask) });
    assert.equal(received.length, 1);
    assert.equal(received[0].state, 'waiting');
    assert.equal(received[0].text, 'Claude needs your permission to use Bash');
    // 通知文案不拿来当会话标题
    assert.equal(received[0].fallbackTitle, true);
  });
});

test('Hook script permission mode prints the decision made in the bubble', async () => {
  const request = {
    hook_event_name: 'PermissionRequest',
    session_id: 'sess-9',
    cwd: '/tmp/demo-project',
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf build' }
  };
  const run = async (reply) => {
    let stdout = '';
    await withStateServer(async ({ port, received, permissions }) => {
    const res = await runHookScript(HOOK_SCRIPT, ['permission', 'Claude Code'], { port, stdin: JSON.stringify(request) });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(received.length, 0, 'permission mode must not post /state');
    assert.equal(permissions.length, 1);
    assert.equal(permissions[0].toolName, 'Bash');
    assert.equal(permissions[0].detail, 'rm -rf build');
    assert.equal(permissions[0].sessionId, 'Claude Code:sess-9');
    assert.equal(permissions[0].state, undefined);
      stdout = res.stdout.trim();
    }, { permissionReply: reply });
    return stdout;
  };

  const allowOut = await run({ ok: true, decision: 'allow' });
  assert.deepEqual(JSON.parse(allowOut), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } }
  });

  const denyOut = JSON.parse(await run({ ok: true, decision: 'deny' }));
  assert.equal(denyOut.hookSpecificOutput.decision.behavior, 'deny');
  assert.match(denyOut.hookSpecificOutput.decision.message, /JellyPet/);

  // 没有决定（交还终端 / 超时）：什么都不输出，Claude Code 照常弹原生确认
  assert.equal(await run({ ok: true, decision: null }), '');
});

test('Hook script permission mode stays silent when JellyPet is not running', async () => {
  const res = await runHookScript(HOOK_SCRIPT, ['permission', 'Claude Code'], {
    port: 9, // discard 端口：连接被拒
    stdin: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'x', tool_name: 'Bash', tool_input: { command: 'ls' } })
  });
  assert.equal(res.code, 0);
  assert.equal(res.stdout.trim(), '');
});

test('Claude install wires PostToolUse and the PermissionRequest approval bridge; old installs need repair', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const claudeFile = path.join(homeDir, '.claude', 'settings.json');
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const res = mgr.toggleHookWithSummary('claude', true, 19527);
  assert.equal(res.status.installed, true);
  assert.equal(res.status.outdated, false);
  assert.equal(res.status.needsRepair, false);

  const cfg = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  assert.ok(cfg.hooks.PostToolUse, 'PostToolUse should be installed');
  const perm = cfg.hooks.PermissionRequest[0].hooks[0];
  assert.match(perm.command, /" permission "Claude Code"$/);
  assert.ok(perm.timeout >= 330, 'permission hook must outlive the bubble wait');
  assert.equal(typeof perm.statusMessage, 'string');
  const pre = cfg.hooks.PreToolUse[0].hooks[0];
  assert.match(pre.command, /" "" "Claude Code"$/);
  assert.equal(pre.timeout, 5);

  // 模拟旧版本：PermissionRequest 只上报状态，不走审批桥
  cfg.hooks.PermissionRequest[0].hooks[0] = { type: 'command', command: `"${scriptPath}" "" "Claude Code"`, timeout: 5 };
  fs.writeFileSync(claudeFile, JSON.stringify(cfg, null, 2));
  const stale = mgr.getAgentStatus('claude');
  assert.equal(stale.installed, true);
  assert.equal(stale.outdated, true);
  assert.equal(stale.needsRepair, true);

  const repaired = mgr.repairHook('claude', 19527);
  assert.equal(repaired.status.outdated, false);
  assert.equal(repaired.status.needsRepair, false);
  const after = JSON.parse(fs.readFileSync(claudeFile, 'utf8'));
  assert.equal(after.hooks.PermissionRequest.length, 1, 'repair must not duplicate entries');
  assert.match(after.hooks.PermissionRequest[0].hooks[0].command, /" permission "/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Hook script keeps explicit state/agent arguments and tolerates invalid stdin', async () => {
  await withStateServer(async ({ port, received }) => {
    const res1 = await runHookScript(HOOK_SCRIPT, ['waiting', 'Antigravity'], { port });
    assert.equal(res1.code, 0, res1.stderr);
    const res2 = await runHookScript(HOOK_SCRIPT, ['', 'Codex'], { port, stdin: '{not json' });
    assert.equal(res2.code, 0, res2.stderr);
    assert.equal(received.length, 2);
    assert.equal(received[0].state, 'waiting');
    assert.equal(received[0].agent, 'Antigravity');
    assert.equal(received[1].state, 'idle');
    assert.equal(received[1].agent, 'Codex');
    assert.equal(received[1].fallbackTitle, true);
  });
});
