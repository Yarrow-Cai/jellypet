const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ELECTRON_BIN = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
const MOCK_PET_DIR = path.join(__dirname, 'fixtures', 'mock-pet');

function listenTempServer(port = 0) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ srv, port: addr.port });
    });
  });
}

test('Electron smoke test: launches with mock pet, handles port conflict fallback, transitions states, drags, and scales settings', { timeout: 30000 }, async () => {
  assert.ok(fs.existsSync(ELECTRON_BIN), 'electron binary must exist in node_modules/.bin');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jp-smoke-'));
  const userDataDir = path.join(tmpDir, 'userData');
  const outJson = path.join(tmpDir, 'smoke-out.json');

  // Occupy a state port and web port beforehand to test EADDRINUSE fallback
  const occupiedState = await listenTempServer(0);
  const occupiedWeb = await listenTempServer(0);

  try {
    const child = spawn(
      ELECTRON_BIN,
      [
        '.',
        `--user-data-dir=${userDataDir}`,
        '--smoke-test',
        outJson
      ],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          JELLYPET_PET_DIR: MOCK_PET_DIR,
          JELLYPET_PORT: String(occupiedState.port),
          JELLYPET_WEB_PORT: String(occupiedWeb.port),
          JELLYPET_ALLOW_MULTI_INSTANCE: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const exitCode = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
    });

    assert.equal(exitCode, 0, `Electron exited with ${exitCode}\nstdout:\n${stdout}\nstderr:\n${stderr}`);
    assert.ok(fs.existsSync(outJson), `smoke output missing\nstdout:\n${stdout}\nstderr:\n${stderr}`);

    const summary = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(summary.ok, true);
    assert.notEqual(summary.statePort, occupiedState.port, 'statePort should fall back when occupied');
    assert.notEqual(summary.webPort, occupiedWeb.port, 'webPort should fall back when occupied');
    assert.equal(summary.statesSeen.length, 4);
    assert.deepEqual(summary.statesSeen.map((s) => s.state), ['working', 'waiting', 'failed', 'idle']);
    assert.equal(summary.dragDelta.dx, -30);
    assert.equal(summary.dragDelta.dy, -20);
    assert.equal(summary.settingsLoaded, true);
    assert.equal(summary.scaledBounds.width, 450);
    assert.equal(summary.scaledBounds.height, 525);
    assert.equal(summary.pomoActiveSessions, 1);
    assert.equal(summary.pomoAfterStopSessions, 0);
    assert.equal(summary.permissionAllow.decision, 'allow');
    assert.equal(summary.permissionAllow.cardText, '想运行：npm test');
    assert.equal(summary.permissionAllow.cardInteractive, true);
    assert.equal(summary.permissionAllow.stateAfter, 'working');
    assert.match(summary.permissionAllow.progressAfter, /^已允许/);
    assert.equal(summary.permissionDeny.decision, 'deny');
    assert.match(summary.permissionDeny.progressAfter, /^已拒绝/);
    assert.equal(summary.agentGridItems, 11);
    // 关掉「显示任务气泡」：宠物页隐藏气泡，审批立刻交还终端（不干等）；再打开就恢复
    assert.equal(summary.bubblesOff.configShowBubbles, false);
    assert.equal(summary.bubblesOff.petHidden, true);
    assert.equal(summary.bubblesOff.permissionDecision, null);
    assert.equal(summary.bubblesOff.permissionReason, 'display-only');
    assert.ok(summary.bubblesOff.permissionMs < 2000, `permission should return at once, took ${summary.bubblesOff.permissionMs}ms`);
    assert.equal(summary.bubblesOff.restored.configShowBubbles, true);
    assert.equal(summary.bubblesOff.restored.petHidden, false);
  } finally {
    occupiedState.srv.close();
    occupiedWeb.srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
