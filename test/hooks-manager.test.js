const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
