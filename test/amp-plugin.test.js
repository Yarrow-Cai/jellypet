const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

const { createHooksManager } = require('../src/hooks-manager');

const PLUGIN = path.join(__dirname, '..', 'hooks', 'jellypet-amp-plugin.ts');
const DRIVER = path.join(__dirname, 'fixtures', 'amp-plugin-driver.mjs');
const NODE_TS_FLAGS = ['--experimental-strip-types', '--no-warnings'];

// 插件是 .ts，测试要靠 Node 的类型擦除直接运行它（Node 22.18+ 默认支持）；更老的 Node 上整组跳过
function nodeCanRunTypeScript() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-ts-probe-'));
  try {
    const file = path.join(dir, 'probe.ts');
    fs.writeFileSync(file, "import type { Foo } from 'nowhere'\nconst n: number = 41\nconsole.log(n + 1)\nexport {}\n");
    const res = spawnSync(process.execPath, [...NODE_TS_FLAGS, file], { encoding: 'utf8' });
    return res.status === 0 && res.stdout.trim() === '42';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const skip = nodeCanRunTypeScript() ? false : 'this Node cannot run .ts files directly';

const HOST_ENV_KEYS = ['__CFBundleIdentifier', 'TERM_PROGRAM', 'ITERM_SESSION_ID', 'JELLYPET_PORT', 'FAKE_WORKSPACE'];

/** Run the plugin against the fake Amp API and a stand-in for JellyPet's /state endpoint. */
async function runPlugin(pluginPath, steps, { env = {}, port: fixedPort } = {}) {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/state') {
        try { received.push(JSON.parse(body)); } catch { received.push({ raw: body }); }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const baseEnv = { ...process.env };
  for (const key of HOST_ENV_KEYS) delete baseEnv[key];
  const childEnv = { ...baseEnv, ...env };
  if (fixedPort !== null) childEnv.JELLYPET_PORT = String(fixedPort ?? port);

  const child = spawn(process.execPath, [...NODE_TS_FLAGS, DRIVER, pluginPath], { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c) => { stdout += c; });
  child.stderr.on('data', (c) => { stderr += c; });
  child.stdin.end(JSON.stringify(steps));
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
  const out = stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(code, 0, `driver failed\n${stderr}`);
  return { received, out, port };
}

const thread = { id: 'T-1' };
const startStep = (message = '修一下登录页') => ({ on: 'agent.start', event: { thread, message, id: 'm-1' } });
const callStep = (tool, input) => ({ on: 'tool.call', event: { thread, toolUseID: 'u-1', tool, input } });
const resultStep = (tool, input, status = 'done') => ({ on: 'tool.result', event: { thread, toolUseID: 'u-1', tool, input, status } });
const endStep = (status = 'done') => ({ on: 'agent.end', event: { thread, message: 'x', id: 'm-1', status, messages: [] } });

test('plugin loads and registers the lifecycle events', { skip }, async () => {
  const { out } = await runPlugin(PLUGIN, []);
  assert.deepEqual(out[0].events, ['agent.start', 'tool.call', 'tool.result', 'agent.end']);
  assert.match(out[0].description, /JellyPet/);
});

test('a normal turn reports working, tool details and idle; tool.call always allows', { skip }, async () => {
  const env = { __CFBundleIdentifier: 'com.googlecode.iterm2', TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: 'w0t0p0:ABC' };
  const { received, out } = await runPlugin(PLUGIN, [
    startStep('  帮我 修一下\n登录页的 bug  '),
    callStep('shell_command', { cmd: 'npm test', cwd: '/work/demo-project' }),
    resultStep('shell_command', { cmd: 'npm test' }),
    callStep('edit_file', { path: '/work/demo-project/src/login.ts' }),
    endStep('done')
  ], { env });

  assert.deepEqual(received.map((r) => r.state), ['working', 'working', 'working', 'working', 'idle']);
  assert.deepEqual(received.map((r) => r.event), ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PreToolUse', 'Stop']);

  const first = received[0];
  assert.equal(first.sessionId, 'Amp:T-1');
  assert.equal(first.agent, 'Amp');
  assert.equal(first.title, '帮我 修一下 登录页的 bug');
  assert.equal(first.fallbackTitle, false);
  assert.equal(first.cwd, '/work/demo-project');
  // 点气泡切回终端要用到
  assert.equal(first.appBundleId, 'com.googlecode.iterm2');
  assert.equal(first.termProgram, 'iTerm.app');
  assert.equal(first.itermSessionId, 'w0t0p0:ABC');

  assert.equal(received[1].toolName, 'Bash');
  assert.equal(received[1].detail, 'npm test');
  assert.equal(received[2].toolName, 'Bash');
  assert.equal(received[3].toolName, 'Edit');
  assert.equal(received[3].detail, 'login.ts');

  // 只观察不干预：tool.call 必须放行
  const calls = out.filter((o) => o.on === 'tool.call');
  assert.equal(calls.length, 2);
  for (const c of calls) assert.deepEqual(c.result, { action: 'allow' });
});

test('awaiting-approval on the thread state stream becomes a waiting bubble; running brings it back', { skip }, async () => {
  const { received } = await runPlugin(PLUGIN, [
    startStep(),
    callStep('shell_command', { cmd: 'rm -rf build' }),
    { state: 'T-1', value: 'awaiting-approval' },
    { state: 'T-1', value: 'awaiting-approval' }, // 重复的不再发
    { state: 'T-1', value: 'running' },
    endStep('done')
  ]);
  assert.deepEqual(received.map((r) => r.state), ['working', 'working', 'waiting', 'working', 'idle']);
  const waiting = received[2];
  assert.equal(waiting.toolName, 'Bash');
  assert.equal(waiting.detail, 'rm -rf build');
  assert.equal(waiting.sessionId, 'Amp:T-1');
  // 回到 working 时不带 event，不会被当成「这个工具已完成」
  assert.equal(received[3].event, undefined);
});

test('idle is never repeated: a second idle would wipe the completed bubble', { skip }, async () => {
  const { received } = await runPlugin(PLUGIN, [
    startStep(),
    endStep('done'),
    { state: 'T-1', value: 'idle' }, // Amp 的线程状态流随后也会说 idle
    endStep('done')
  ]);
  assert.deepEqual(received.map((r) => r.state), ['working', 'idle']);
});

test('a failed turn stays failed until the next turn, then recovers normally', { skip }, async () => {
  const { received } = await runPlugin(PLUGIN, [
    startStep(),
    endStep('error'),
    { state: 'T-1', value: 'idle' }, // 失败后线程回到 idle，不能把「失败」气泡立刻清掉
    startStep('再来一次'),
    endStep('done')
  ]);
  assert.deepEqual(received.map((r) => r.state), ['working', 'failed', 'working', 'idle']);
  assert.equal(received[1].event, 'StopFailure');
  assert.equal(received[2].title, '再来一次');
});

test('only threads that started a turn in this process are tracked (sub-agent threads stay silent)', { skip }, async () => {
  const other = { id: 'T-child' };
  const { received } = await runPlugin(PLUGIN, [
    startStep(),
    { on: 'tool.call', event: { thread: other, toolUseID: 'c-1', tool: 'shell_command', input: { cmd: 'ls' } } },
    { on: 'tool.result', event: { thread: other, toolUseID: 'c-1', tool: 'shell_command', input: { cmd: 'ls' }, status: 'done' } },
    { on: 'agent.end', event: { thread: other, message: 'x', id: 'c', status: 'done', messages: [] } }
  ]);
  assert.deepEqual(received.map((r) => r.sessionId), ['Amp:T-1']);
});

test('Amp tools are mapped to the names the pet understands', { skip }, async () => {
  const { received } = await runPlugin(PLUGIN, [
    startStep(),
    callStep('Read', { path: '/work/demo-project/README.md' }),
    callStep('create_file', { path: '/work/demo-project/src/new.ts', content: 'x' }),
    callStep('Grep', { pattern: 'TODO', path: '/work/demo-project' }),
    callStep('glob', { filePattern: 'src/**/*.ts' }),
    callStep('read_web_page', { url: 'https://example.com/docs' }),
    callStep('web_search', { objective: 'jelly physics' }),
    callStep('oracle', { task: '审查这次改动' }),
    callStep('mcp__hindsight__retain', { content: 'x' })
  ]);
  const tools = received.filter((r) => r.event === 'PreToolUse').map((r) => [r.toolName, r.detail]);
  assert.deepEqual(tools, [
    ['Read', 'README.md'],
    ['Write', 'new.ts'],
    ['Grep', 'TODO'],
    ['Glob', 'src/**/*.ts'],
    ['WebFetch', 'example.com/docs'],
    ['WebSearch', 'jelly physics'],
    ['Task', '审查这次改动'],
    ['mcp__hindsight__retain', '']
  ]);
});

test('without a title the pet falls back to the project name', { skip }, async () => {
  const { received } = await runPlugin(PLUGIN, [startStep('   ')]);
  assert.equal(received[0].title, 'Amp · demo-project');
  assert.equal(received[0].fallbackTitle, true);
});

test('dispose releases the state-stream subscriptions', { skip }, async () => {
  const { out } = await runPlugin(PLUGIN, [startStep(), { dispose: true }]);
  assert.deepEqual(out.find((o) => o.disposed), { step: 1, disposed: true, subscribers: 0 });
});

test('stays silent and never blocks Amp when JellyPet is not running', { skip }, async () => {
  const started = Date.now();
  const { received, out } = await runPlugin(PLUGIN, [
    startStep(),
    callStep('shell_command', { cmd: 'ls' }),
    endStep('done')
  ], { port: 9 }); // discard 端口：连接被拒
  assert.equal(received.length, 0);
  assert.deepEqual(out.find((o) => o.on === 'tool.call').result, { action: 'allow' });
  assert.ok(Date.now() - started < 5000, 'plugin must not stall the agent');
});

test('the installed copy has the port baked in and works without JELLYPET_PORT', { skip }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-amp-'));
  const homeDir = path.join(tmp, 'home');
  fs.mkdirSync(homeDir, { recursive: true });
  const scriptPath = path.join(tmp, 'agent-state.sh');
  fs.writeFileSync(scriptPath, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });

  // 先开一个收包服务拿到端口，再把这个端口装进插件
  const probe = http.createServer((req, res) => { res.end('{}'); });
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const bakedPort = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));

  const mgr = createHooksManager({ homeDir, backupDir: path.join(tmp, 'bk'), hookScriptPath: scriptPath });
  mgr.toggleHookWithSummary('amp', true, bakedPort);
  const installed = path.join(homeDir, '.config', 'amp', 'plugins', 'jellypet-status.ts');
  assert.match(fs.readFileSync(installed, 'utf8'), new RegExp(`const DEFAULT_PORT = ${bakedPort} // @jellypet-port`));

  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { received.push(JSON.parse(body)); res.end('{"ok":true}'); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(bakedPort, '127.0.0.1', resolve); });
  try {
    await runPlugin(installed, [startStep()], { port: null });
    assert.equal(received.length, 1);
    assert.equal(received[0].state, 'working');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
