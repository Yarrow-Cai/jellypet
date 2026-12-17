// Agent Hooks 管理模块：支持 Claude Code / Hermes / Kimi Code / PI / Antigravity / MiniMax Code / Codex /
// CodeBuddy Code / Qoder CLI / Trae CLI / Trae IDE / Amp
// 提供严格配置解析、修改前独立备份、操作摘要与一键回滚/修复。
const fs = require('fs');
const os = require('os');
const path = require('path');

const MARKER = 'hooks/agent-state.sh';
// Amp 插件模板（hooks/jellypet-amp-plugin.ts）的首行标记：只认带标记的文件，绝不动用户自己写的同名插件
const AMP_PLUGIN_MARKER = '@jellypet-managed-amp-plugin';
const AMP_PORT_RE = /(const DEFAULT_PORT = )\d+( \/\/ @jellypet-port)/;

// 随包资源：打包后 hooks/ 被解包到 app.asar.unpacked，优先用解包路径
function resolveBundledHookAsset(name) {
  const raw = path.join(__dirname, '..', 'hooks', name);
  const unpacked = raw.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  if (unpacked !== raw && fs.existsSync(unpacked)) {
    return unpacked;
  }
  return raw;
}

function resolveDefaultHookScriptPath() {
  return resolveBundledHookAsset('agent-state.sh');
}

function createHooksManager(options = {}) {
  const HOME = options.homeDir || os.homedir();
  const HOOK_SCRIPT = options.hookScriptPath || resolveDefaultHookScriptPath();
  const BACKUP_DIR = options.backupDir || path.join(HOME, '.jellypet', 'hooks-backups');

  // ---------- 路径常量 ----------
  const CLAUDE_SETTINGS = path.join(HOME, '.claude', 'settings.json');
  const CLAUDE_EVENTS = [
    'UserPromptSubmit',
    'PreToolUse',
    'PostToolUse',
    'PermissionRequest',
    'Notification',
    'PostToolUseFailure',
    'StopFailure',
    'Stop',
    'SessionEnd'
  ];
  const CLAUDE_MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PermissionRequest', 'PostToolUseFailure']);
  // PermissionRequest 走阻塞式气泡审批：桌宠最多持有 300s，钩子本身留足余量
  const CLAUDE_PERMISSION_TIMEOUT = 340;
  const CLAUDE_PERMISSION_STATUS = 'JellyPet：可在桌宠气泡里允许/拒绝（切回终端即可在这里处理）';

  function claudeHookEntry(ev) {
    if (ev === 'PermissionRequest') {
      return {
        type: 'command',
        command: `"${HOOK_SCRIPT}" permission "Claude Code"`,
        timeout: CLAUDE_PERMISSION_TIMEOUT,
        statusMessage: CLAUDE_PERMISSION_STATUS
      };
    }
    return { type: 'command', command: `"${HOOK_SCRIPT}" "" "Claude Code"`, timeout: 5 };
  }

  function isPermissionBridgeCommand(cmd) {
    return typeof cmd === 'string' && /"\s+permission\s+"/.test(cmd);
  }

  const HERMES_DIR = path.join(HOME, '.hermes');
  const HERMES_HOOK_DIR = path.join(HERMES_DIR, 'hooks', 'jellypet');
  const HERMES_YAML = path.join(HERMES_HOOK_DIR, 'HOOK.yaml');
  const HERMES_HANDLER = path.join(HERMES_HOOK_DIR, 'handler.py');
  const HERMES_EVENTS = ['agent:start', 'agent:step', 'agent:end', 'session:end'];

  const KIMI_DIR = path.join(HOME, '.kimi-code');
  const KIMI_CONFIG = path.join(KIMI_DIR, 'config.toml');
  const KIMI_START = '# JELLYPET_HOOKS_START';
  const KIMI_END = '# JELLYPET_HOOKS_END';
  const KIMI_EVENTS = [
    { event: 'UserPromptSubmit', state: 'working' },
    { event: 'PreToolUse', state: 'working' },
    { event: 'Stop', state: 'idle' },
    { event: 'PostCompact', state: 'idle' }
  ];

  const PI_DIR = path.join(HOME, '.pi', 'agent');
  const PI_EXT_FILE = path.join(PI_DIR, 'extensions', 'jellypet-status.ts');
  const PI_EVENTS = ['agent_start', 'ui_prompt_start', 'agent_settled', 'agent_end', 'session_shutdown'];

  const ANTIGRAVITY_DIR = path.join(HOME, '.gemini', 'config');
  const ANTIGRAVITY_HOOKS = path.join(ANTIGRAVITY_DIR, 'hooks.json');
  const ANTIGRAVITY_GROUP = 'jellypet';
  const ANTIGRAVITY_EVENTS = ['PreInvocation', 'PostInvocation', 'Stop', 'PreToolUse'];

  const MINIMAX_DIR = path.join(HOME, '.minimax');
  const MINIMAX_HOOKS = path.join(MINIMAX_DIR, 'hooks.json');
  const MINIMAX_EVENTS = [
    { event: 'UserPromptSubmit', state: 'working', name: 'JellyPet working' },
    { event: 'PreToolUse', state: 'working', name: 'JellyPet tool working' },
    { event: 'PermissionRequest', state: 'waiting', name: 'JellyPet waiting' },
    { event: 'SubagentStart', state: 'working', name: 'JellyPet subagent' },
    { event: 'Stop', state: 'idle', name: 'JellyPet idle' },
    { event: 'SessionEnd', state: 'idle', name: 'JellyPet session end' }
  ];

  const CODEX_DIR = path.join(HOME, '.codex');
  const CODEX_HOOKS = path.join(CODEX_DIR, 'hooks.json');
  const CODEX_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'Stop'];

  const CODEBUDDY_DIR = path.join(HOME, '.codebuddy');
  const CODEBUDDY_SETTINGS = path.join(CODEBUDDY_DIR, 'settings.json');

  const QODER_DIR = path.join(HOME, '.qoder');
  const QODER_SETTINGS = path.join(QODER_DIR, 'settings.json');

  // Trae CLI 2.0（traecli）读 ~/.trae/cli/hooks.json；Trae IDE 读 ~/.trae/hooks.json（官方文档），两个是不同的文件
  const TRAE_DIR = path.join(HOME, '.trae');
  const TRAE_CLI_DIR = path.join(TRAE_DIR, 'cli');
  const TRAE_CLI_HOOKS = path.join(TRAE_CLI_DIR, 'hooks.json');
  const TRAE_IDE_HOOKS = path.join(TRAE_DIR, 'hooks.json');

  const AMP_DIR = path.join(HOME, '.config', 'amp');
  const AMP_PLUGIN_FILE = path.join(AMP_DIR, 'plugins', 'jellypet-status.ts');
  const AMP_PLUGIN_TEMPLATE = options.ampPluginTemplatePath || resolveBundledHookAsset('jellypet-amp-plugin.ts');
  const AMP_EVENTS = ['agent.start', 'tool.call', 'tool.result', 'agent.end'];

  function isJellyPetCommand(cmd) {
    return typeof cmd === 'string' && (cmd.includes(HOOK_SCRIPT) || cmd.includes(MARKER));
  }

  function isCurrentScriptCommand(cmd) {
    return typeof cmd === 'string' && cmd.includes(HOOK_SCRIPT);
  }

  function readJsonStrict(filePath) {
    if (!fs.existsSync(filePath)) {
      return { exists: false, data: null, error: null };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) {
      return { exists: true, data: {}, error: null };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return {
        exists: true,
        data: null,
        error: `${path.basename(filePath)} JSON 解析失败（${err.message}），已停止修改以保护原有配置`
      };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        exists: true,
        data: null,
        error: `${path.basename(filePath)} 根节点不是 JSON 对象，已停止修改`
      };
    }
    return { exists: true, data: parsed, error: null };
  }

  function writeJsonAtomic(filePath, obj, mode) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.jellypet.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    if (mode) {
      try { fs.chmodSync(tmp, mode); } catch {}
    }
    fs.renameSync(tmp, filePath);
  }

  function writeTextAtomic(filePath, text) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.jellypet.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function ensureScriptExecutable() {
    if (fs.existsSync(HOOK_SCRIPT)) {
      try { fs.chmodSync(HOOK_SCRIPT, 0o755); } catch {}
    }
  }

  function stripJellyPetFromGroups(list) {
    const cleaned = [];
    for (const group of list) {
      if (!Array.isArray(group?.hooks)) { cleaned.push(group); continue; }
      const keep = group.hooks.filter((h) => !isJellyPetCommand(h?.command));
      if (keep.length > 0) cleaned.push({ ...group, hooks: keep });
    }
    return cleaned;
  }

  // ---------- 独立备份与回滚 ----------
  let backupSeq = 0;
  function agentBackupDir(agentId) {
    return path.join(BACKUP_DIR, agentId);
  }

  function createBackup(agentId, filePaths, action) {
    const dir = agentBackupDir(agentId);
    fs.mkdirSync(dir, { recursive: true });
    backupSeq += 1;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const seq = String(backupSeq).padStart(6, '0');
    const id = `${ts}-${seq}`;
    const snapshot = {
      id,
      agentId,
      action,
      createdAt: new Date().toISOString(),
      files: filePaths.map((filePath) => {
        if (!fs.existsSync(filePath)) {
          return { path: filePath, existed: false, contentBase64: null, mode: null };
        }
        const stat = fs.statSync(filePath);
        const buf = fs.readFileSync(filePath);
        return {
          path: filePath,
          existed: true,
          contentBase64: buf.toString('base64'),
          mode: stat.mode & 0o777
        };
      })
    };
    const backupFile = path.join(dir, `${id}.json`);
    writeJsonAtomic(backupFile, snapshot);

    // 保留最近 20 份备份
    try {
      const files = fs.readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort();
      if (files.length > 20) {
        for (const old of files.slice(0, files.length - 20)) {
          fs.rmSync(path.join(dir, old), { force: true });
        }
      }
    } catch {}

    return backupFile;
  }

  function listBackups(agentId) {
    const dir = agentBackupDir(agentId);
    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse();
    const out = [];
    for (const file of entries) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        out.push({
          id: parsed.id || file.replace(/\.json$/, ''),
          agentId: parsed.agentId || agentId,
          action: parsed.action || 'unknown',
          createdAt: parsed.createdAt || '',
          backupPath: path.join(dir, file),
          fileCount: Array.isArray(parsed.files) ? parsed.files.length : 0
        });
      } catch {}
    }
    return out;
  }

  function restoreSnapshotData(snapshot) {
    for (const entry of snapshot.files || []) {
      if (!entry.existed) {
        try { fs.rmSync(entry.path, { force: true }); } catch {}
      } else {
        fs.mkdirSync(path.dirname(entry.path), { recursive: true });
        const buf = Buffer.from(entry.contentBase64 || '', 'base64');
        const tmp = `${entry.path}.jellypet.restore.tmp`;
        fs.writeFileSync(tmp, buf);
        if (typeof entry.mode === 'number') {
          try { fs.chmodSync(tmp, entry.mode); } catch {}
        }
        fs.renameSync(tmp, entry.path);
      }
    }
  }

  function restoreFromBackupFile(backupFile) {
    const snapshot = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    restoreSnapshotData(snapshot);
    return snapshot;
  }

  function withBackupAndRollback(agentId, filePaths, action, fn) {
    const backupPath = createBackup(agentId, filePaths, action);
    try {
      const result = fn();
      return { result, backupPath };
    } catch (err) {
      try {
        restoreFromBackupFile(backupPath);
      } catch {}
      throw err;
    }
  }

  function getLatestBackupInfo(agentId) {
    const list = listBackups(agentId);
    return list.length > 0 ? list[0] : null;
  }

  // ---------- 1. Claude Code ----------
  function getClaudeStatus() {
    const dirExists = fs.existsSync(path.dirname(CLAUDE_SETTINGS));
    const parsed = readJsonStrict(CLAUDE_SETTINGS);
    const data = parsed.data;
    const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
    const installedEvents = [];
    let stalePath = false;
    let outdated = false;

    for (const ev of CLAUDE_EVENTS) {
      const list = Array.isArray(hooks[ev]) ? hooks[ev] : [];
      for (const group of list) {
        if (!Array.isArray(group?.hooks)) continue;
        const matched = group.hooks.filter((h) => isJellyPetCommand(h?.command));
        if (matched.length > 0) {
          installedEvents.push(ev);
          if (matched.some((h) => !isCurrentScriptCommand(h?.command))) stalePath = true;
          // 旧版只把 PermissionRequest 当状态上报，升级后才能在气泡里审批
          if (ev === 'PermissionRequest' && !matched.some((h) => isPermissionBridgeCommand(h?.command))) outdated = true;
          break;
        }
      }
    }
    const installed = installedEvents.length > 0;
    const partial = installed && installedEvents.length < CLAUDE_EVENTS.length;
    const latestBackup = getLatestBackupInfo('claude');

    return {
      id: 'claude',
      name: 'Claude Code',
      detected: dirExists,
      installed,
      partial,
      stalePath: installed && stalePath,
      outdated: installed && outdated,
      needsRepair: installed && (partial || stalePath || outdated),
      configError: parsed.error,
      installedEvents,
      totalEvents: CLAUDE_EVENTS.length,
      configPath: CLAUDE_SETTINGS,
      latestBackup,
      supportsApproval: true,
      hint: '写入 ~/.claude/settings.json（保留原有 hooks；支持在气泡里允许/拒绝）'
    };
  }

  function installClaude() {
    ensureScriptExecutable();
    const parsed = readJsonStrict(CLAUDE_SETTINGS);
    if (parsed.error) throw new Error(parsed.error);
    const data = parsed.data ? structuredClone(parsed.data) : {};
    if (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks)) {
      if (data.hooks !== undefined) {
        throw new Error('settings.json 中 hooks 字段不是对象，已中止修改');
      }
      data.hooks = {};
    }

    const beforeStatus = getClaudeStatus();
    for (const ev of CLAUDE_EVENTS) {
      const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : [];
      const cleaned = stripJellyPetFromGroups(list);
      cleaned.push({
        ...(CLAUDE_MATCHER_EVENTS.has(ev) ? { matcher: '*' } : {}),
        hooks: [claudeHookEntry(ev)]
      });
      data.hooks[ev] = cleaned;
    }

    const { backupPath } = withBackupAndRollback('claude', [CLAUDE_SETTINGS], 'install', () => {
      writeJsonAtomic(CLAUDE_SETTINGS, data);
    });
    const status = getClaudeStatus();
    return {
      status,
      summary: {
        action: 'install',
        agentId: 'claude',
        backupPath,
        addedEvents: CLAUDE_EVENTS.filter((e) => !beforeStatus.installedEvents.includes(e)),
        removedEvents: [],
        configPath: CLAUDE_SETTINGS
      }
    };
  }

  function uninstallClaude() {
    const parsed = readJsonStrict(CLAUDE_SETTINGS);
    if (parsed.error) throw new Error(parsed.error);
    const statusBefore = getClaudeStatus();
    if (!parsed.exists || !parsed.data || !parsed.data.hooks) {
      return {
        status: statusBefore,
        summary: { action: 'uninstall', agentId: 'claude', backupPath: null, addedEvents: [], removedEvents: [], configPath: CLAUDE_SETTINGS }
      };
    }

    const data = structuredClone(parsed.data);
    for (const ev of Object.keys(data.hooks)) {
      const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
      if (!list) continue;
      const cleaned = stripJellyPetFromGroups(list);
      if (cleaned.length > 0) data.hooks[ev] = cleaned;
      else delete data.hooks[ev];
    }

    const { backupPath } = withBackupAndRollback('claude', [CLAUDE_SETTINGS], 'uninstall', () => {
      writeJsonAtomic(CLAUDE_SETTINGS, data);
    });
    return {
      status: getClaudeStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'claude',
        backupPath,
        addedEvents: [],
        removedEvents: statusBefore.installedEvents,
        configPath: CLAUDE_SETTINGS
      }
    };
  }

  // ---------- 2. Hermes Agent ----------
  function getHermesStatus() {
    const detected = fs.existsSync(HERMES_DIR);
    const hasYaml = fs.existsSync(HERMES_YAML);
    const hasHandler = fs.existsSync(HERMES_HANDLER);
    const installed = hasYaml && hasHandler;
    const partial = (hasYaml || hasHandler) && !installed;
    return {
      id: 'hermes',
      name: 'Hermes Agent',
      detected,
      installed: hasYaml || hasHandler,
      partial,
      stalePath: false,
      needsRepair: partial,
      configError: null,
      installedEvents: installed ? HERMES_EVENTS : [],
      totalEvents: HERMES_EVENTS.length,
      configPath: HERMES_HOOK_DIR,
      latestBackup: getLatestBackupInfo('hermes'),
      hint: '写入 ~/.hermes/hooks/jellypet/（HOOK.yaml + handler.py）'
    };
  }

  function installHermes(port = 19527) {
    const yamlText = [
      'name: jellypet',
      'description: Sync Hermes Agent activity state to JellyPet desktop pet',
      'events:',
      '  - agent:start',
      '  - agent:step',
      '  - agent:end',
      '  - session:end',
      ''
    ].join('\n');
    const pyText = [
      'import json',
      'import os',
      'import urllib.request',
      '',
      `PORT = int(os.environ.get("JELLYPET_PORT", "${port}"))`,
      '',
      'EVENT_MAP = {',
      '    "agent:start": "working",',
      '    "agent:step": "working",',
      '    "agent:end": "idle",',
      '    "session:end": "idle",',
      '}',
      '',
      'def handle(event_type, context=None):',
      '    ctx = context if isinstance(context, dict) else {}',
      '    state = EVENT_MAP.get(event_type, "idle")',
      '    if event_type == "agent:end" and ctx.get("error"):',
      '        state = "failed"',
      '    sid = str(ctx.get("session_id") or ctx.get("chat_id") or "default")',
      '    msg = " ".join(str(ctx.get("message") or "").split()).strip()',
      '    real_title = (msg[:32] + "…") if len(msg) > 32 else msg',
      '    payload = {',
      '        "state": state,',
      '        "sessionId": f"Hermes:{sid}",',
      '        "agent": "Hermes",',
      '        "title": real_title or "Hermes",',
      '        "fallbackTitle": not bool(real_title),',
      '    }',
      '    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")',
      '    req = urllib.request.Request(',
      '        f"http://127.0.0.1:{PORT}/state",',
      '        data=data,',
      '        headers={"Content-Type": "application/json"},',
      '        method="POST",',
      '    )',
      '    try:',
      '        with urllib.request.urlopen(req, timeout=1.5):',
      '            pass',
      '    except Exception:',
      '        pass',
      ''
    ].join('\n');

    const { backupPath } = withBackupAndRollback('hermes', [HERMES_YAML, HERMES_HANDLER], 'install', () => {
      fs.mkdirSync(HERMES_HOOK_DIR, { recursive: true });
      writeTextAtomic(HERMES_YAML, yamlText);
      writeTextAtomic(HERMES_HANDLER, pyText);
    });
    return {
      status: getHermesStatus(),
      summary: {
        action: 'install',
        agentId: 'hermes',
        backupPath,
        addedEvents: HERMES_EVENTS,
        removedEvents: [],
        configPath: HERMES_HOOK_DIR
      }
    };
  }

  function uninstallHermes() {
    const { backupPath } = withBackupAndRollback('hermes', [HERMES_YAML, HERMES_HANDLER], 'uninstall', () => {
      try { fs.rmSync(HERMES_HOOK_DIR, { recursive: true, force: true }); } catch {}
    });
    return {
      status: getHermesStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'hermes',
        backupPath,
        addedEvents: [],
        removedEvents: HERMES_EVENTS,
        configPath: HERMES_HOOK_DIR
      }
    };
  }

  // ---------- 3. Kimi Code ----------
  function getKimiStatus() {
    const detected = fs.existsSync(KIMI_DIR);
    let text = '';
    try { text = fs.readFileSync(KIMI_CONFIG, 'utf8'); } catch {}
    const hasStart = text.includes(KIMI_START);
    const hasEnd = text.includes(KIMI_END);
    const installed = hasStart && hasEnd;
    const partial = (hasStart || hasEnd) && !installed;
    let stalePath = false;
    if (installed) {
      const m = text.match(new RegExp(`${KIMI_START}([\\s\\S]*?)${KIMI_END}`));
      if (m && !m[1].includes(HOOK_SCRIPT)) stalePath = true;
    }
    return {
      id: 'kimi',
      name: 'Kimi Code',
      detected,
      installed: installed || partial,
      partial,
      stalePath: installed && stalePath,
      needsRepair: partial || (installed && stalePath),
      configError: null,
      installedEvents: installed ? KIMI_EVENTS.map((e) => e.event) : [],
      totalEvents: KIMI_EVENTS.length,
      configPath: KIMI_CONFIG,
      latestBackup: getLatestBackupInfo('kimi'),
      hint: '写入 ~/.kimi-code/config.toml（独立区块，保留原有配置）'
    };
  }

  function stripKimiBlock(text) {
    const re = new RegExp(`\\n?${KIMI_START}[\\s\\S]*?${KIMI_END}\\n?`, 'g');
    return text.replace(re, '\n').replace(/\n{3,}/g, '\n\n');
  }

  function installKimi() {
    ensureScriptExecutable();
    let text = '';
    if (fs.existsSync(KIMI_CONFIG)) {
      text = fs.readFileSync(KIMI_CONFIG, 'utf8');
    }
    const hasStart = text.includes(KIMI_START);
    const hasEnd = text.includes(KIMI_END);
    if (hasStart !== hasEnd) {
      throw new Error('config.toml 中的 JellyPet 标记块不完整，请先恢复备份或手动检查');
    }

    text = stripKimiBlock(text).trimEnd();
    const escaped = HOOK_SCRIPT.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const lines = [KIMI_START];
    for (const { event, state } of KIMI_EVENTS) {
      lines.push('[[hooks]]');
      lines.push(`event = "${event}"`);
      lines.push(`command = "\\"${escaped}\\" ${state} \\"Kimi Code\\""`);
      lines.push('timeout = 5');
      lines.push('');
    }
    lines.push(KIMI_END);
    const next = (text ? text + '\n\n' : '') + lines.join('\n') + '\n';

    const { backupPath } = withBackupAndRollback('kimi', [KIMI_CONFIG], 'install', () => {
      writeTextAtomic(KIMI_CONFIG, next);
    });
    return {
      status: getKimiStatus(),
      summary: {
        action: 'install',
        agentId: 'kimi',
        backupPath,
        addedEvents: KIMI_EVENTS.map((e) => e.event),
        removedEvents: [],
        configPath: KIMI_CONFIG
      }
    };
  }

  function uninstallKimi() {
    if (!fs.existsSync(KIMI_CONFIG)) {
      return {
        status: getKimiStatus(),
        summary: { action: 'uninstall', agentId: 'kimi', backupPath: null, addedEvents: [], removedEvents: [], configPath: KIMI_CONFIG }
      };
    }
    const text = fs.readFileSync(KIMI_CONFIG, 'utf8');
    const cleaned = stripKimiBlock(text).trimEnd();
    const next = cleaned ? cleaned + '\n' : '';
    const { backupPath } = withBackupAndRollback('kimi', [KIMI_CONFIG], 'uninstall', () => {
      writeTextAtomic(KIMI_CONFIG, next);
    });
    return {
      status: getKimiStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'kimi',
        backupPath,
        addedEvents: [],
        removedEvents: KIMI_EVENTS.map((e) => e.event),
        configPath: KIMI_CONFIG
      }
    };
  }

  // ---------- 4. PI Agent ----------
  function getPiStatus() {
    const detected = fs.existsSync(PI_DIR);
    const installed = fs.existsSync(PI_EXT_FILE);
    return {
      id: 'pi',
      name: 'PI Agent',
      detected,
      installed,
      partial: false,
      stalePath: false,
      needsRepair: false,
      configError: null,
      installedEvents: installed ? PI_EVENTS : [],
      totalEvents: PI_EVENTS.length,
      configPath: PI_EXT_FILE,
      latestBackup: getLatestBackupInfo('pi'),
      hint: '写入 ~/.pi/agent/extensions/jellypet-status.ts'
    };
  }

  function installPi(port = 19527) {
    const tsCode = `// @jellypet-managed-pi-extension
import http from 'node:http'
import path from 'node:path'

const PORT = Number(process.env.JELLYPET_PORT || ${port})
const INSTANCE_ID = 'pi:' + process.pid + ':' + Math.random().toString(36).slice(2, 7)

function cleanTitle(s: unknown): string {
  const t = String(s || '').replace(/\\s+/g, ' ').trim()
  if (!t) return ''
  return t.length > 32 ? t.slice(0, 32) + '…' : t
}

function postState(state: 'working' | 'waiting' | 'failed' | 'idle', title: string, fallbackTitle: boolean) {
  try {
    const payload = {
      state,
      sessionId: INSTANCE_ID,
      agent: 'PI',
      title,
      fallbackTitle,
      cwd: process.cwd() || ''
    }
    const body = JSON.stringify(payload)
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: '/state',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: 1000
      },
      (res) => { res.resume() }
    )
    req.on('error', () => {})
    req.on('timeout', () => req.destroy())
    req.end(body)
  } catch {}
}

export default function (pi: any) {
  let promptDepth = 0
  let active = false
  let lastPromptTitle = ''

  function resolveTitle(): { title: string; fallback: boolean } {
    try {
      const name = typeof pi?.getSessionName === 'function' ? cleanTitle(pi.getSessionName()) : ''
      if (name) return { title: name, fallback: false }
    } catch {}
    if (lastPromptTitle) return { title: lastPromptTitle, fallback: false }
    const dir = path.basename(process.cwd() || '') || '未命名会话'
    return { title: dir, fallback: true }
  }

  function emit(state: 'working' | 'waiting' | 'failed' | 'idle') {
    const { title, fallback } = resolveTitle()
    postState(state, title, fallback)
  }

  pi.on('before_agent_start', (event: any) => {
    const pt = cleanTitle(event?.prompt)
    if (pt) lastPromptTitle = pt
    active = true
    emit('working')
  })
  pi.on('agent_start', () => { active = true; emit('working') })
  pi.on('turn_start', () => { active = true; emit('working') })
  pi.on('tool_execution_start', () => { active = true; emit('working') })

  pi.on('ui_prompt_start', () => {
    promptDepth++
    emit('waiting')
  })
  pi.on('ui_prompt_end', () => {
    promptDepth = Math.max(0, promptDepth - 1)
    if (promptDepth === 0) emit(active ? 'working' : 'idle')
  })

  pi.on('agent_settled', () => {
    active = false
    if (promptDepth === 0) emit('idle')
  })
  pi.on('agent_end', (event: any) => {
    if (event?.willContinue === true) return
    active = false
    if (promptDepth === 0) emit('idle')
  })
  pi.on('session_start', () => { active = false; promptDepth = 0; lastPromptTitle = ''; emit('idle') })
  pi.on('session_shutdown', () => { active = false; promptDepth = 0; emit('idle') })
}
`;
    const { backupPath } = withBackupAndRollback('pi', [PI_EXT_FILE], 'install', () => {
      writeTextAtomic(PI_EXT_FILE, tsCode);
    });
    return {
      status: getPiStatus(),
      summary: {
        action: 'install',
        agentId: 'pi',
        backupPath,
        addedEvents: PI_EVENTS,
        removedEvents: [],
        configPath: PI_EXT_FILE
      }
    };
  }

  function uninstallPi() {
    const { backupPath } = withBackupAndRollback('pi', [PI_EXT_FILE], 'uninstall', () => {
      try { fs.rmSync(PI_EXT_FILE, { force: true }); } catch {}
    });
    return {
      status: getPiStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'pi',
        backupPath,
        addedEvents: [],
        removedEvents: PI_EVENTS,
        configPath: PI_EXT_FILE
      }
    };
  }

  // ---------- 5. Antigravity ----------
  function getAntigravityStatus() {
    const detected = fs.existsSync(ANTIGRAVITY_DIR) || fs.existsSync(path.join(HOME, '.gemini', 'antigravity'));
    const parsed = readJsonStrict(ANTIGRAVITY_HOOKS);
    const data = parsed.data;
    const group = data && typeof data[ANTIGRAVITY_GROUP] === 'object' ? data[ANTIGRAVITY_GROUP] : null;
    const installedEvents = group ? Object.keys(group) : [];
    const installed = installedEvents.length > 0;
    const partial = installed && installedEvents.length < ANTIGRAVITY_EVENTS.length;

    let stalePath = false;
    if (group) {
      const serialized = JSON.stringify(group);
      if (serialized.includes(MARKER) && !serialized.includes(HOOK_SCRIPT)) stalePath = true;
    }

    return {
      id: 'antigravity',
      name: 'Antigravity',
      detected,
      installed,
      partial,
      stalePath: installed && stalePath,
      needsRepair: installed && (partial || stalePath),
      configError: parsed.error,
      installedEvents,
      totalEvents: ANTIGRAVITY_EVENTS.length,
      configPath: ANTIGRAVITY_HOOKS,
      latestBackup: getLatestBackupInfo('antigravity'),
      hint: '写入 ~/.gemini/config/hooks.json（独立 jellypet 分组）'
    };
  }

  function installAntigravity() {
    ensureScriptExecutable();
    const parsed = readJsonStrict(ANTIGRAVITY_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const data = parsed.data ? structuredClone(parsed.data) : {};
    data[ANTIGRAVITY_GROUP] = {
      PreInvocation: [{ type: 'command', command: `"${HOOK_SCRIPT}" working "Antigravity"`, timeout: 5 }],
      PostInvocation: [{ type: 'command', command: `"${HOOK_SCRIPT}" idle "Antigravity"`, timeout: 5 }],
      Stop: [{ type: 'command', command: `"${HOOK_SCRIPT}" idle "Antigravity"`, timeout: 5 }],
      PreToolUse: [{
        matcher: '*',
        hooks: [{ type: 'command', command: `"${HOOK_SCRIPT}" working "Antigravity"`, timeout: 5 }]
      }]
    };
    const { backupPath } = withBackupAndRollback('antigravity', [ANTIGRAVITY_HOOKS], 'install', () => {
      writeJsonAtomic(ANTIGRAVITY_HOOKS, data);
    });
    return {
      status: getAntigravityStatus(),
      summary: {
        action: 'install',
        agentId: 'antigravity',
        backupPath,
        addedEvents: ANTIGRAVITY_EVENTS,
        removedEvents: [],
        configPath: ANTIGRAVITY_HOOKS
      }
    };
  }

  function uninstallAntigravity() {
    const parsed = readJsonStrict(ANTIGRAVITY_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const before = getAntigravityStatus();
    if (!parsed.exists || !parsed.data) {
      return {
        status: before,
        summary: { action: 'uninstall', agentId: 'antigravity', backupPath: null, addedEvents: [], removedEvents: [], configPath: ANTIGRAVITY_HOOKS }
      };
    }
    const data = structuredClone(parsed.data);
    delete data[ANTIGRAVITY_GROUP];
    const { backupPath } = withBackupAndRollback('antigravity', [ANTIGRAVITY_HOOKS], 'uninstall', () => {
      writeJsonAtomic(ANTIGRAVITY_HOOKS, data);
    });
    return {
      status: getAntigravityStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'antigravity',
        backupPath,
        addedEvents: [],
        removedEvents: before.installedEvents,
        configPath: ANTIGRAVITY_HOOKS
      }
    };
  }

  // ---------- 6. MiniMax Code ----------
  function getMinimaxStatus() {
    const detected = fs.existsSync(MINIMAX_DIR);
    const parsed = readJsonStrict(MINIMAX_HOOKS);
    const data = parsed.data;
    const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
    const installedEvents = [];
    let stalePath = false;

    for (const { event } of MINIMAX_EVENTS) {
      const list = Array.isArray(hooks[event]) ? hooks[event] : [];
      for (const group of list) {
        if (!Array.isArray(group?.hooks)) continue;
        const matched = group.hooks.filter((h) => isJellyPetCommand(h?.command));
        if (matched.length > 0) {
          installedEvents.push(event);
          if (matched.some((h) => !isCurrentScriptCommand(h?.command))) stalePath = true;
          break;
        }
      }
    }
    const installed = installedEvents.length > 0 && data?.enabled !== false;
    const partial = installedEvents.length > 0 && installedEvents.length < MINIMAX_EVENTS.length;
    return {
      id: 'minimax',
      name: 'MiniMax Code',
      detected,
      installed,
      partial,
      stalePath: installed && stalePath,
      needsRepair: installed && (partial || stalePath),
      configError: parsed.error,
      installedEvents,
      totalEvents: MINIMAX_EVENTS.length,
      configPath: MINIMAX_HOOKS,
      latestBackup: getLatestBackupInfo('minimax'),
      hint: '写入 ~/.minimax/hooks.json（全局 User Hooks，0600 权限）'
    };
  }

  function installMinimax() {
    ensureScriptExecutable();
    const parsed = readJsonStrict(MINIMAX_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const before = getMinimaxStatus();
    const data = parsed.data ? structuredClone(parsed.data) : {};
    data.enabled = true;
    if (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks)) {
      if (data.hooks !== undefined) throw new Error('hooks.json 中 hooks 字段不是对象，已中止修改');
      data.hooks = {};
    }

    for (const { event, state, name } of MINIMAX_EVENTS) {
      const list = Array.isArray(data.hooks[event]) ? data.hooks[event] : [];
      const cleaned = stripJellyPetFromGroups(list);
      cleaned.push({
        hooks: [{
          type: 'command',
          name,
          command: `"${HOOK_SCRIPT}" ${state} "MiniMax Code"`,
          timeout: 5
        }]
      });
      data.hooks[event] = cleaned;
    }

    const { backupPath } = withBackupAndRollback('minimax', [MINIMAX_HOOKS], 'install', () => {
      writeJsonAtomic(MINIMAX_HOOKS, data, 0o600);
    });
    return {
      status: getMinimaxStatus(),
      summary: {
        action: 'install',
        agentId: 'minimax',
        backupPath,
        addedEvents: MINIMAX_EVENTS.map((e) => e.event).filter((e) => !before.installedEvents.includes(e)),
        removedEvents: [],
        configPath: MINIMAX_HOOKS
      }
    };
  }

  function uninstallMinimax() {
    const parsed = readJsonStrict(MINIMAX_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const before = getMinimaxStatus();
    if (!parsed.exists || !parsed.data || !parsed.data.hooks) {
      return {
        status: before,
        summary: { action: 'uninstall', agentId: 'minimax', backupPath: null, addedEvents: [], removedEvents: [], configPath: MINIMAX_HOOKS }
      };
    }
    const data = structuredClone(parsed.data);
    for (const ev of Object.keys(data.hooks)) {
      const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
      if (!list) continue;
      const cleaned = stripJellyPetFromGroups(list);
      if (cleaned.length > 0) data.hooks[ev] = cleaned;
      else delete data.hooks[ev];
    }
    const { backupPath } = withBackupAndRollback('minimax', [MINIMAX_HOOKS], 'uninstall', () => {
      writeJsonAtomic(MINIMAX_HOOKS, data, 0o600);
    });
    return {
      status: getMinimaxStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'minimax',
        backupPath,
        addedEvents: [],
        removedEvents: before.installedEvents,
        configPath: MINIMAX_HOOKS
      }
    };
  }

  // ---------- 7. Codex CLI ----------
  function getCodexStatus() {
    const detected = fs.existsSync(CODEX_DIR);
    const parsed = readJsonStrict(CODEX_HOOKS);
    const data = parsed.data;
    const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
    const installedEvents = [];
    let stalePath = false;

    for (const ev of CODEX_EVENTS) {
      const list = Array.isArray(hooks[ev]) ? hooks[ev] : [];
      for (const group of list) {
        if (!Array.isArray(group?.hooks)) continue;
        const matched = group.hooks.filter((h) => isJellyPetCommand(h?.command));
        if (matched.length > 0) {
          installedEvents.push(ev);
          if (matched.some((h) => !isCurrentScriptCommand(h?.command))) stalePath = true;
          break;
        }
      }
    }
    const installed = installedEvents.length > 0;
    const partial = installed && installedEvents.length < CODEX_EVENTS.length;
    return {
      id: 'codex',
      name: 'Codex CLI',
      detected,
      installed,
      partial,
      stalePath: installed && stalePath,
      needsRepair: installed && (partial || stalePath),
      configError: parsed.error,
      installedEvents,
      totalEvents: CODEX_EVENTS.length,
      configPath: CODEX_HOOKS,
      latestBackup: getLatestBackupInfo('codex'),
      hint: '写入 ~/.codex/hooks.json（保留原有 hooks）'
    };
  }

  function installCodex() {
    ensureScriptExecutable();
    const parsed = readJsonStrict(CODEX_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const before = getCodexStatus();
    const data = parsed.data ? structuredClone(parsed.data) : {};
    if (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks)) {
      if (data.hooks !== undefined) throw new Error('hooks.json 中 hooks 字段不是对象，已中止修改');
      data.hooks = {};
    }

    const cmd = `"${HOOK_SCRIPT}" "" "Codex"`;
    for (const ev of CODEX_EVENTS) {
      const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : [];
      const cleaned = stripJellyPetFromGroups(list);
      cleaned.push({ hooks: [{ type: 'command', command: cmd, timeout: 5 }] });
      data.hooks[ev] = cleaned;
    }

    const { backupPath } = withBackupAndRollback('codex', [CODEX_HOOKS], 'install', () => {
      writeJsonAtomic(CODEX_HOOKS, data);
    });
    return {
      status: getCodexStatus(),
      summary: {
        action: 'install',
        agentId: 'codex',
        backupPath,
        addedEvents: CODEX_EVENTS.filter((e) => !before.installedEvents.includes(e)),
        removedEvents: [],
        configPath: CODEX_HOOKS
      }
    };
  }

  function uninstallCodex() {
    const parsed = readJsonStrict(CODEX_HOOKS);
    if (parsed.error) throw new Error(parsed.error);
    const before = getCodexStatus();
    if (!parsed.exists || !parsed.data || !parsed.data.hooks) {
      return {
        status: before,
        summary: { action: 'uninstall', agentId: 'codex', backupPath: null, addedEvents: [], removedEvents: [], configPath: CODEX_HOOKS }
      };
    }
    const data = structuredClone(parsed.data);
    for (const ev of Object.keys(data.hooks)) {
      const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
      if (!list) continue;
      const cleaned = stripJellyPetFromGroups(list);
      if (cleaned.length > 0) data.hooks[ev] = cleaned;
      else delete data.hooks[ev];
    }
    const { backupPath } = withBackupAndRollback('codex', [CODEX_HOOKS], 'uninstall', () => {
      writeJsonAtomic(CODEX_HOOKS, data);
    });
    return {
      status: getCodexStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'codex',
        backupPath,
        addedEvents: [],
        removedEvents: before.installedEvents,
        configPath: CODEX_HOOKS
      }
    };
  }

  // ---------- 通用：Claude 风格的 JSON 钩子配置 ----------
  // CodeBuddy Code / Qoder CLI / Trae CLI / Trae IDE 的配置都是
  //   { hooks: { <Event>: [{ matcher?, hooks: [{ type: 'command', command, timeout }] }] } }
  // 只是文件、事件集合和根字段不同，所以共用一份 status / install / uninstall。
  // 不写 matcher（= 匹配全部工具）：各家对 "*" 的语义不一，省略是文档里一致的「全部」。
  function createJsonHooksAgent({ id, name, agentLabel, file, detect, events, rootDefaults = {}, hint }) {

    // 配置文件可能是软链接（dotfiles 管理）：写到真实文件，别把链接替换成普通文件
    function writeTarget() {
      try { return fs.realpathSync(file); } catch { return file; }
    }

    // 保留原文件权限（settings.json 里常有密钥，原本可能是 0600）
    function currentMode(target) {
      try { return fs.statSync(target).mode & 0o777; } catch { return undefined; }
    }

    function stripAll(hooks) {
      for (const ev of Object.keys(hooks)) {
        if (!Array.isArray(hooks[ev])) continue;
        const cleaned = stripJellyPetFromGroups(hooks[ev]);
        if (cleaned.length > 0) hooks[ev] = cleaned;
        else delete hooks[ev];
      }
    }

    function getStatus() {
      const parsed = readJsonStrict(file);
      const hooks = parsed.data && parsed.data.hooks && typeof parsed.data.hooks === 'object' ? parsed.data.hooks : {};
      const installedEvents = [];
      let stalePath = false;
      for (const ev of events) {
        const list = Array.isArray(hooks[ev]) ? hooks[ev] : [];
        for (const group of list) {
          if (!Array.isArray(group?.hooks)) continue;
          const matched = group.hooks.filter((h) => isJellyPetCommand(h?.command));
          if (matched.length > 0) {
            installedEvents.push(ev);
            if (matched.some((h) => !isCurrentScriptCommand(h?.command))) stalePath = true;
            break;
          }
        }
      }
      const installed = installedEvents.length > 0;
      const partial = installed && installedEvents.length < events.length;
      return {
        id,
        name,
        detected: detect(),
        installed,
        partial,
        stalePath: installed && stalePath,
        needsRepair: installed && (partial || stalePath),
        configError: parsed.error,
        installedEvents,
        totalEvents: events.length,
        configPath: file,
        latestBackup: getLatestBackupInfo(id),
        hint
      };
    }

    function install() {
      ensureScriptExecutable();
      const parsed = readJsonStrict(file);
      if (parsed.error) throw new Error(parsed.error);
      const before = getStatus();
      const existing = parsed.data ? structuredClone(parsed.data) : {};
      if (existing.hooks !== undefined && (!existing.hooks || typeof existing.hooks !== 'object' || Array.isArray(existing.hooks))) {
        throw new Error(`${path.basename(file)} 中 hooks 字段不是对象，已中止修改`);
      }
      // 缺的根字段（如 Trae 的 version）放在最前面，和官方示例的字段顺序一致
      const missingDefaults = Object.fromEntries(Object.entries(rootDefaults).filter(([key]) => existing[key] === undefined));
      const data = { ...missingDefaults, ...existing };
      data.hooks = data.hooks || {};

      // 先清掉本应用写过的全部条目（含旧版本多写的事件），再按当前事件集写回；用户自己的钩子原样保留
      stripAll(data.hooks);
      const command = `"${HOOK_SCRIPT}" "" "${agentLabel}"`;
      for (const event of events) {
        const list = Array.isArray(data.hooks[event]) ? data.hooks[event] : [];
        list.push({ hooks: [{ type: 'command', command, timeout: 5 }] });
        data.hooks[event] = list;
      }

      const target = writeTarget();
      const mode = currentMode(target);
      const { backupPath } = withBackupAndRollback(id, [target], 'install', () => {
        writeJsonAtomic(target, data, mode);
      });
      return {
        status: getStatus(),
        summary: {
          action: 'install',
          agentId: id,
          backupPath,
          addedEvents: events.filter((e) => !before.installedEvents.includes(e)),
          removedEvents: [],
          configPath: file
        }
      };
    }

    function uninstall() {
      const parsed = readJsonStrict(file);
      if (parsed.error) throw new Error(parsed.error);
      const before = getStatus();
      const hooksIsObject = parsed.data && parsed.data.hooks && typeof parsed.data.hooks === 'object' && !Array.isArray(parsed.data.hooks);
      if (!parsed.exists || !hooksIsObject) {
        return {
          status: before,
          summary: { action: 'uninstall', agentId: id, backupPath: null, addedEvents: [], removedEvents: [], configPath: file }
        };
      }
      const data = structuredClone(parsed.data);
      stripAll(data.hooks);
      const target = writeTarget();
      const mode = currentMode(target);
      const { backupPath } = withBackupAndRollback(id, [target], 'uninstall', () => {
        writeJsonAtomic(target, data, mode);
      });
      return {
        status: getStatus(),
        summary: {
          action: 'uninstall',
          agentId: id,
          backupPath,
          addedEvents: [],
          removedEvents: before.installedEvents,
          configPath: file
        }
      };
    }

    return { id, getStatus, install, uninstall };
  }

  // 8. CodeBuddy Code（腾讯）：Claude Code 兼容的 hooks，配置在 ~/.codebuddy/settings.json
  //    PermissionRequest 只上报「等你确认」，不接管审批：无头模式下它不触发，气泡审批没法验证，先不做。
  const CLAUDE_COMPATIBLE_EVENTS = [
    'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Notification',
    'PostToolUseFailure', 'StopFailure', 'Stop', 'SessionEnd'
  ];

  // 新增一个同类 Agent：在这里加一条 createJsonHooksAgent({...}) 即可，状态 / 开关 / 列表自动带上
  const jsonHookAgents = [
    createJsonHooksAgent({
      id: 'codebuddy',
      name: 'CodeBuddy Code',
      agentLabel: 'CodeBuddy Code',
      file: CODEBUDDY_SETTINGS,
      detect: () => fs.existsSync(CODEBUDDY_DIR),
      events: CLAUDE_COMPATIBLE_EVENTS,
      hint: '写入 ~/.codebuddy/settings.json（保留原有 hooks）'
    }),

    // 9. Qoder CLI（阿里）：同样是 Claude Code 风格的 hooks，配置在 ~/.qoder/settings.json
    createJsonHooksAgent({
      id: 'qoder',
      name: 'Qoder CLI',
      agentLabel: 'Qoder',
      file: QODER_SETTINGS,
      detect: () => fs.existsSync(QODER_DIR),
      events: CLAUDE_COMPATIBLE_EVENTS,
      hint: '写入 ~/.qoder/settings.json（保留原有 hooks）'
    }),

    // 10. Trae CLI 2.0（traecli）：Codex 系的 hooks.json，事件与 Codex 一致；启动时需要用户信任钩子才会执行
    createJsonHooksAgent({
      id: 'trae',
      name: 'Trae CLI',
      agentLabel: 'Trae',
      file: TRAE_CLI_HOOKS,
      detect: () => fs.existsSync(TRAE_CLI_DIR) || fs.existsSync(path.join(TRAE_DIR, 'traecli.toml')),
      events: ['UserPromptSubmit', 'PreToolUse', 'Stop'],
      hint: '写入 ~/.trae/cli/hooks.json；接入后首次启动 traecli 需在提示里信任钩子（/hooks 可查看）'
    }),

    // 11. Trae IDE：官方 hooks.json（version: 1），Notification 里带「等你确认」的通知
    createJsonHooksAgent({
      id: 'trae-ide',
      name: 'Trae IDE',
      agentLabel: 'Trae',
      file: TRAE_IDE_HOOKS,
      detect: () => fs.existsSync(TRAE_DIR),
      events: ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop'],
      rootDefaults: { version: 1 },
      hint: '写入 ~/.trae/hooks.json；没生效时到 TRAE 设置 › Hooks 确认已启用（沙箱模式可能连不上桌宠，可改“本地自动运行”）'
    })
  ];
  const jsonHookAgentById = new Map(jsonHookAgents.map((agent) => [agent.id, agent]));

  // ---------- 12. Amp ----------
  // Amp 没有 shell 钩子，只有 TypeScript 插件（Bun 执行）：把 hooks/jellypet-amp-plugin.ts 装到 ~/.config/amp/plugins/。
  function isManagedAmpPlugin() {
    try {
      return fs.readFileSync(AMP_PLUGIN_FILE, 'utf8').includes(AMP_PLUGIN_MARKER);
    } catch {
      return false;
    }
  }

  function renderAmpPlugin(port) {
    const tpl = fs.readFileSync(AMP_PLUGIN_TEMPLATE, 'utf8');
    if (!tpl.includes(AMP_PLUGIN_MARKER) || !AMP_PORT_RE.test(tpl)) {
      throw new Error('Amp 插件模板已损坏（缺少标记或端口占位），已中止');
    }
    const p = Number.isInteger(port) && port > 0 && port < 65536 ? port : 19527;
    return tpl.replace(AMP_PORT_RE, `$1${p}$2`);
  }

  function getAmpStatus() {
    const installed = isManagedAmpPlugin();
    return {
      id: 'amp',
      name: 'Amp',
      detected: fs.existsSync(AMP_DIR),
      installed,
      partial: false,
      stalePath: false,
      needsRepair: false,
      configError: null,
      installedEvents: installed ? AMP_EVENTS : [],
      totalEvents: AMP_EVENTS.length,
      configPath: AMP_PLUGIN_FILE,
      latestBackup: getLatestBackupInfo('amp'),
      hint: '写入 ~/.config/amp/plugins/jellypet-status.ts（Amp 插件，新开的 Amp 会话自动加载）'
    };
  }

  function installAmp(port = 19527) {
    if (fs.existsSync(AMP_PLUGIN_FILE) && !isManagedAmpPlugin()) {
      throw new Error('插件目录里已有同名的 jellypet-status.ts，但不是 JellyPet 写入的，已停止以保护它');
    }
    const text = renderAmpPlugin(port);
    const { backupPath } = withBackupAndRollback('amp', [AMP_PLUGIN_FILE], 'install', () => {
      writeTextAtomic(AMP_PLUGIN_FILE, text);
    });
    return {
      status: getAmpStatus(),
      summary: {
        action: 'install',
        agentId: 'amp',
        backupPath,
        addedEvents: AMP_EVENTS,
        removedEvents: [],
        configPath: AMP_PLUGIN_FILE
      }
    };
  }

  function uninstallAmp() {
    const before = getAmpStatus();
    // 只删自己写的；用户自己的同名文件原样留着
    if (!before.installed) {
      return {
        status: before,
        summary: { action: 'uninstall', agentId: 'amp', backupPath: null, addedEvents: [], removedEvents: [], configPath: AMP_PLUGIN_FILE }
      };
    }
    const { backupPath } = withBackupAndRollback('amp', [AMP_PLUGIN_FILE], 'uninstall', () => {
      fs.rmSync(AMP_PLUGIN_FILE, { force: true });
    });
    return {
      status: getAmpStatus(),
      summary: {
        action: 'uninstall',
        agentId: 'amp',
        backupPath,
        addedEvents: [],
        removedEvents: AMP_EVENTS,
        configPath: AMP_PLUGIN_FILE
      }
    };
  }

  function getAgentStatus(agentId) {
    switch (agentId) {
      case 'claude': return getClaudeStatus();
      case 'hermes': return getHermesStatus();
      case 'kimi': return getKimiStatus();
      case 'pi': return getPiStatus();
      case 'antigravity': return getAntigravityStatus();
      case 'minimax': return getMinimaxStatus();
      case 'codex': return getCodexStatus();
      case 'amp': return getAmpStatus();
      default: {
        const generic = jsonHookAgentById.get(agentId);
        if (generic) return generic.getStatus();
        throw new Error('unknown agent: ' + agentId);
      }
    }
  }

  function listHooks(port = 19527) {
    return {
      scriptPath: HOOK_SCRIPT,
      backupDir: BACKUP_DIR,
      endpoint: `http://127.0.0.1:${port}/state`,
      agents: [
        getClaudeStatus(),
        getHermesStatus(),
        getKimiStatus(),
        getPiStatus(),
        getAntigravityStatus(),
        getMinimaxStatus(),
        getCodexStatus(),
        ...jsonHookAgents.map((agent) => agent.getStatus()),
        getAmpStatus()
      ]
    };
  }

  function toggleHookWithSummary(agentId, enable, port = 19527) {
    switch (agentId) {
      case 'claude': return enable ? installClaude() : uninstallClaude();
      case 'hermes': return enable ? installHermes(port) : uninstallHermes();
      case 'kimi': return enable ? installKimi() : uninstallKimi();
      case 'pi': return enable ? installPi(port) : uninstallPi();
      case 'antigravity': return enable ? installAntigravity() : uninstallAntigravity();
      case 'minimax': return enable ? installMinimax() : uninstallMinimax();
      case 'codex': return enable ? installCodex() : uninstallCodex();
      case 'amp': return enable ? installAmp(port) : uninstallAmp();
      default: {
        const generic = jsonHookAgentById.get(agentId);
        if (!generic) throw new Error('unknown agent: ' + agentId);
        return enable ? generic.install() : generic.uninstall();
      }
    }
  }

  function toggleHook(agentId, enable, port = 19527) {
    return toggleHookWithSummary(agentId, enable, port).status;
  }

  function repairHook(agentId, port = 19527) {
    return toggleHookWithSummary(agentId, true, port);
  }

  function restoreHookBackup(agentId, backupId = null) {
    getAgentStatus(agentId); // validate agentId
    const backups = listBackups(agentId);
    if (backups.length === 0) {
      throw new Error('没有可用的备份记录');
    }
    const target = backupId
      ? backups.find((b) => b.id === backupId)
      : backups[0];
    if (!target) {
      throw new Error('未找到指定备份: ' + backupId);
    }
    restoreFromBackupFile(target.backupPath);
    return {
      status: getAgentStatus(agentId),
      restored: target
    };
  }

  return {
    hookScriptPath: HOOK_SCRIPT,
    backupDir: BACKUP_DIR,
    listHooks,
    toggleHook,
    toggleHookWithSummary,
    repairHook,
    listBackups,
    restoreHookBackup,
    getAgentStatus
  };
}

let defaultManager = createHooksManager();

function configureHooksManager(options) {
  defaultManager = createHooksManager(options);
  return defaultManager;
}

module.exports = {
  createHooksManager,
  configureHooksManager,
  resolveDefaultHookScriptPath,
  listHooks: (...args) => defaultManager.listHooks(...args),
  toggleHook: (...args) => defaultManager.toggleHook(...args),
  toggleHookWithSummary: (...args) => defaultManager.toggleHookWithSummary(...args),
  repairHook: (...args) => defaultManager.repairHook(...args),
  listBackups: (...args) => defaultManager.listBackups(...args),
  restoreHookBackup: (...args) => defaultManager.restoreHookBackup(...args),
  getAgentStatus: (...args) => defaultManager.getAgentStatus(...args)
};
