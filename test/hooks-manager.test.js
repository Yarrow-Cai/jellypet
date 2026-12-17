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

const ALL_AGENT_IDS = [
  'claude', 'hermes', 'kimi', 'pi', 'antigravity', 'minimax', 'codex',
  'codebuddy', 'qoder', 'trae', 'trae-ide', 'amp'
];

test('All 12 agents install and uninstall cleanly without touching real home', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  assert.deepEqual(mgr.listHooks(19527).agents.map((a) => a.id), ALL_AGENT_IDS);

  for (const agentId of ALL_AGENT_IDS) {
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

for (const { id, dir, label } of [
  { id: 'codebuddy', dir: '.codebuddy', label: 'CodeBuddy Code' },
  { id: 'qoder', dir: '.qoder', label: 'Qoder' }
]) {
  test(`${id}: keeps the user's hooks and settings, stays idempotent and keeps the file mode`, () => {
    const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
    const file = path.join(homeDir, dir, 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      trustedDirectories: ['/work/**'],
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-hook' }] }] }
    }, null, 2), { mode: 0o600 });
    fs.chmodSync(file, 0o600);

    const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
    const before = mgr.getAgentStatus(id);
    assert.equal(before.detected, true);
    assert.equal(before.installed, false);

    const first = mgr.toggleHookWithSummary(id, true, 19527);
    assert.equal(first.status.installed, true);
    assert.equal(first.status.partial, false);
    assert.equal(first.status.installedEvents.length, 9);
    mgr.toggleHookWithSummary(id, true, 19527);

    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(cfg.trustedDirectories, ['/work/**']);
    assert.equal(cfg.hooks.PreToolUse.length, 2, 'one user group + one JellyPet group, no duplicates');
    assert.equal(cfg.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');
    const mine = cfg.hooks.PreToolUse[1];
    assert.equal(mine.matcher, undefined, 'no matcher = every tool');
    assert.equal(mine.hooks[0].command, `"${scriptPath}" "" "${label}"`);
    assert.equal(mine.hooks[0].timeout, 5);
    // 等你确认只上报状态，不接管审批
    assert.doesNotMatch(cfg.hooks.PermissionRequest[0].hooks[0].command, /permission/);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'settings.json may hold secrets: do not widen its mode');

    mgr.toggleHookWithSummary(id, false, 19527);
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(after.trustedDirectories, ['/work/**']);
    assert.equal(after.hooks.PreToolUse.length, 1);
    assert.equal(after.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');
    assert.equal(after.hooks.Stop, undefined);
    assert.equal(mgr.getAgentStatus(id).installed, false);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
}

test('Trae CLI and Trae IDE are separate files with their own shapes', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const cliFile = path.join(homeDir, '.trae', 'cli', 'hooks.json');
  const ideFile = path.join(homeDir, '.trae', 'hooks.json');

  // 只有 ~/.trae（IDE）时，CLI 不算检测到
  fs.mkdirSync(path.join(homeDir, '.trae'), { recursive: true });
  assert.equal(mgr.getAgentStatus('trae-ide').detected, true);
  assert.equal(mgr.getAgentStatus('trae').detected, false);

  mgr.toggleHookWithSummary('trae', true, 19527);
  mgr.toggleHookWithSummary('trae-ide', true, 19527);
  assert.equal(mgr.getAgentStatus('trae').detected, true);

  const cli = JSON.parse(fs.readFileSync(cliFile, 'utf8'));
  assert.deepEqual(Object.keys(cli), ['hooks']);
  assert.deepEqual(Object.keys(cli.hooks), ['UserPromptSubmit', 'PreToolUse', 'Stop']);
  assert.equal(cli.hooks.Stop[0].hooks[0].command, `"${scriptPath}" "" "Trae"`);

  const ide = JSON.parse(fs.readFileSync(ideFile, 'utf8'));
  assert.deepEqual(Object.keys(ide), ['version', 'hooks'], 'version comes first, like the official example');
  assert.equal(ide.version, 1);
  assert.deepEqual(Object.keys(ide.hooks), ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop']);
  assert.equal(ide.hooks.Notification[0].matcher, undefined, 'no matcher = every notification type');

  // 卸载 IDE 不影响 CLI
  mgr.toggleHookWithSummary('trae-ide', false, 19527);
  assert.equal(mgr.getAgentStatus('trae-ide').installed, false);
  assert.equal(mgr.getAgentStatus('trae').installed, true);

  // 已有 version 的文件：不重复、不改
  fs.writeFileSync(ideFile, JSON.stringify({ version: 1, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  mgr.toggleHookWithSummary('trae-ide', true, 19527);
  const merged = JSON.parse(fs.readFileSync(ideFile, 'utf8'));
  assert.deepEqual(Object.keys(merged), ['version', 'hooks']);
  assert.equal(merged.hooks.Stop.length, 2);
  assert.equal(merged.hooks.Stop[0].hooks[0].command, 'echo mine');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('generic agents follow a symlinked config instead of replacing the link', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const real = path.join(tmpDir, 'dotfiles', 'qoder-settings.json');
  const link = path.join(homeDir, '.qoder', 'settings.json');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.writeFileSync(real, JSON.stringify({ model: 'x' }));
  fs.symlinkSync(real, link);

  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  mgr.toggleHookWithSummary('qoder', true, 19527);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'the link must survive');
  const cfg = JSON.parse(fs.readFileSync(real, 'utf8'));
  assert.equal(cfg.model, 'x');
  assert.ok(cfg.hooks.Stop);

  // 回滚也要写回真实文件，不把链接变成普通文件
  mgr.restoreHookBackup('qoder');
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(real, 'utf8')), { model: 'x' });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('generic agents detect a stale script path and repair it without duplicating entries', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  createHooksManager({ homeDir, backupDir, hookScriptPath: '/old/location/hooks/agent-state.sh' })
    .toggleHookWithSummary('codebuddy', true, 19527);

  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const stale = mgr.getAgentStatus('codebuddy');
  assert.equal(stale.installed, true);
  assert.equal(stale.stalePath, true);
  assert.equal(stale.needsRepair, true);

  const repaired = mgr.repairHook('codebuddy', 19527);
  assert.equal(repaired.status.stalePath, false);
  assert.equal(repaired.status.needsRepair, false);
  const cfg = JSON.parse(fs.readFileSync(path.join(homeDir, '.codebuddy', 'settings.json'), 'utf8'));
  assert.equal(cfg.hooks.Stop.length, 1);
  assert.ok(cfg.hooks.Stop[0].hooks[0].command.includes(scriptPath));

  // 只装了一部分事件 → 需要修复
  delete cfg.hooks.Stop;
  fs.writeFileSync(path.join(homeDir, '.codebuddy', 'settings.json'), JSON.stringify(cfg));
  const partial = mgr.getAgentStatus('codebuddy');
  assert.equal(partial.partial, true);
  assert.equal(partial.needsRepair, true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('generic agents refuse to touch broken or mis-shaped config', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });

  const qoderFile = path.join(homeDir, '.qoder', 'settings.json');
  fs.mkdirSync(path.dirname(qoderFile), { recursive: true });
  fs.writeFileSync(qoderFile, '{ "hooks": { oops }');
  assert.ok(mgr.getAgentStatus('qoder').configError);
  assert.throws(() => mgr.toggleHookWithSummary('qoder', true, 19527), /JSON 解析失败/);
  assert.throws(() => mgr.toggleHookWithSummary('qoder', false, 19527), /JSON 解析失败/);
  assert.equal(fs.readFileSync(qoderFile, 'utf8'), '{ "hooks": { oops }');

  const cbFile = path.join(homeDir, '.codebuddy', 'settings.json');
  fs.mkdirSync(path.dirname(cbFile), { recursive: true });
  fs.writeFileSync(cbFile, '{ "hooks": [] }');
  assert.throws(() => mgr.toggleHookWithSummary('codebuddy', true, 19527), /hooks 字段不是对象/);
  assert.equal(fs.readFileSync(cbFile, 'utf8'), '{ "hooks": [] }');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('install also sweeps JellyPet entries left under events a previous version wrote', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const file = path.join(homeDir, '.trae', 'cli', 'hooks.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    hooks: {
      PostToolUse: [
        { hooks: [{ type: 'command', command: `"${scriptPath}" "" "Trae"` }] },
        { hooks: [{ type: 'command', command: 'echo keep-me' }] }
      ]
    }
  }));
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  mgr.toggleHookWithSummary('trae', true, 19527);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(cfg.hooks.PostToolUse.length, 1, 'our stale group is gone');
  assert.equal(cfg.hooks.PostToolUse[0].hooks[0].command, 'echo keep-me');
  assert.deepEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop', 'UserPromptSubmit']);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Amp: installs the managed plugin with the port baked in, and round-trips through uninstall and restore', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const file = path.join(homeDir, '.config', 'amp', 'plugins', 'jellypet-status.ts');

  const before = mgr.getAgentStatus('amp');
  assert.equal(before.detected, false);
  assert.equal(before.installed, false);

  const on = mgr.toggleHookWithSummary('amp', true, 19530);
  assert.equal(on.status.installed, true);
  assert.deepEqual(on.status.installedEvents, ['agent.start', 'tool.call', 'tool.result', 'agent.end']);
  assert.equal(on.status.configPath, file);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith('// @jellypet-managed-amp-plugin'));
  assert.match(text, /const DEFAULT_PORT = 19530 \/\/ @jellypet-port/);

  // 重装（比如端口变了）覆盖自己的文件；非法端口退回默认值
  mgr.toggleHookWithSummary('amp', true, 'not-a-port');
  assert.match(fs.readFileSync(file, 'utf8'), /const DEFAULT_PORT = 19527 \/\/ @jellypet-port/);

  const off = mgr.toggleHookWithSummary('amp', false, 19527);
  assert.equal(off.status.installed, false);
  assert.equal(fs.existsSync(file), false);
  assert.ok(off.summary.backupPath && fs.existsSync(off.summary.backupPath));

  mgr.restoreHookBackup('amp');
  assert.equal(mgr.getAgentStatus('amp').installed, true);
  assert.equal(fs.existsSync(file), true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Amp: never overwrites or deletes a same-named plugin it did not write', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath });
  const file = path.join(homeDir, '.config', 'amp', 'plugins', 'jellypet-status.ts');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mine = 'export default function () { /* hand written */ }\n';
  fs.writeFileSync(file, mine);

  assert.equal(mgr.getAgentStatus('amp').installed, false);
  assert.throws(() => mgr.toggleHookWithSummary('amp', true, 19527), /不是 JellyPet 写入的/);
  assert.equal(fs.readFileSync(file, 'utf8'), mine);

  const off = mgr.toggleHookWithSummary('amp', false, 19527);
  assert.equal(off.status.installed, false);
  assert.equal(off.summary.backupPath, null);
  assert.equal(fs.readFileSync(file, 'utf8'), mine);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Amp: a damaged plugin template aborts the install instead of writing garbage', () => {
  const { tmpDir, homeDir, backupDir, scriptPath } = setupEnv();
  const badTemplate = path.join(tmpDir, 'bad.ts');
  fs.writeFileSync(badTemplate, '// no marker, no port placeholder\n');
  const mgr = createHooksManager({ homeDir, backupDir, hookScriptPath: scriptPath, ampPluginTemplatePath: badTemplate });
  assert.throws(() => mgr.toggleHookWithSummary('amp', true, 19527), /模板已损坏/);
  assert.equal(fs.existsSync(path.join(homeDir, '.config', 'amp', 'plugins', 'jellypet-status.ts')), false);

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

test('Hook script understands Trae: RunCommand details, path-based file tools and wait-for-you notifications', async () => {
  await withStateServer(async ({ port, received }) => {
    const run = (payload) => runHookScript(HOOK_SCRIPT, ['', 'Trae'], { port, stdin: JSON.stringify(payload) });
    const base = { session_id: 't1', cwd: '/tmp/demo-project' };
    await run({ ...base, hook_event_name: 'PreToolUse', tool_name: 'RunCommand', tool_input: { command: 'npm run build' } });
    await run({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { path: '/tmp/demo-project/src/app.ts' } });
    // idle_prompt 只是「任务完成」，不打扰；其余几种都是在等你操作
    await run({ ...base, hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Agent has completed the task' });
    for (const type of ['permission_prompt', 'ask_user_question', 'document_review', 'browser_interaction']) {
      await run({ ...base, hook_event_name: 'Notification', notification_type: type, message: `waiting: ${type}` });
    }

    assert.equal(received.length, 6, 'idle_prompt must not be posted');
    const [shell, read, ...asks] = received;
    assert.equal(shell.state, 'working');
    assert.equal(shell.agent, 'Trae');
    assert.equal(shell.toolName, 'RunCommand');
    assert.equal(shell.detail, 'npm run build');
    assert.equal(read.toolName, 'Read');
    assert.equal(read.detail, 'app.ts');
    assert.deepEqual(asks.map((a) => a.state), ['waiting', 'waiting', 'waiting', 'waiting']);
    assert.equal(asks[1].text, 'waiting: ask_user_question');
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
