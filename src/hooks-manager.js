// Agent Hooks 管理模块：支持 Claude Code / Hermes / Kimi Code / PI / Antigravity / MiniMax Code / Codex
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HOOK_SCRIPT = path.join(ROOT, 'hooks', 'agent-state.sh');
const HOME = os.homedir();
const MARKER = 'hooks/agent-state.sh';

// ---------- 路径常量 ----------
const CLAUDE_SETTINGS = path.join(HOME, '.claude', 'settings.json');
const CLAUDE_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'Notification',
  'PostToolUseFailure',
  'StopFailure',
  'Stop',
  'SessionEnd'
];
const CLAUDE_MATCHER_EVENTS = new Set(['PreToolUse', 'PermissionRequest', 'PostToolUseFailure']);

const HERMES_DIR = path.join(HOME, '.hermes');
const HERMES_HOOK_DIR = path.join(HERMES_DIR, 'hooks', 'jellypet');
const HERMES_YAML = path.join(HERMES_HOOK_DIR, 'HOOK.yaml');
const HERMES_HANDLER = path.join(HERMES_HOOK_DIR, 'handler.py');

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

const ANTIGRAVITY_DIR = path.join(HOME, '.gemini', 'config');
const ANTIGRAVITY_HOOKS = path.join(ANTIGRAVITY_DIR, 'hooks.json');
const ANTIGRAVITY_GROUP = 'jellypet';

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

function isJellyPetCommand(cmd) {
  return typeof cmd === 'string' && (cmd.includes(HOOK_SCRIPT) || cmd.includes(MARKER));
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, obj, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.jellypet.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  if (mode) {
    try { fs.chmodSync(tmp, mode); } catch {}
  }
  fs.renameSync(tmp, filePath);
}

function writeTextAtomic(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.jellypet.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, filePath);
}

function ensureScriptExecutable() {
  try { fs.chmodSync(HOOK_SCRIPT, 0o755); } catch {}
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

// ---------- 1. Claude Code ----------
function getClaudeStatus() {
  const dirExists = fs.existsSync(path.dirname(CLAUDE_SETTINGS));
  const data = readJsonSafe(CLAUDE_SETTINGS);
  const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
  const installedEvents = [];
  for (const ev of CLAUDE_EVENTS) {
    const list = Array.isArray(hooks[ev]) ? hooks[ev] : [];
    const hit = list.some((group) =>
      Array.isArray(group?.hooks) && group.hooks.some((h) => isJellyPetCommand(h?.command))
    );
    if (hit) installedEvents.push(ev);
  }
  return {
    id: 'claude',
    name: 'Claude Code',
    detected: dirExists,
    installed: installedEvents.length > 0,
    partial: installedEvents.length > 0 && installedEvents.length < CLAUDE_EVENTS.length,
    installedEvents,
    totalEvents: CLAUDE_EVENTS.length,
    configPath: CLAUDE_SETTINGS,
    hint: '写入 ~/.claude/settings.json（保留原有 hooks）'
  };
}

function installClaude() {
  ensureScriptExecutable();
  let data = readJsonSafe(CLAUDE_SETTINGS);
  if (!data || typeof data !== 'object') data = {};
  if (!data.hooks || typeof data.hooks !== 'object') data.hooks = {};

  const cmd = `"${HOOK_SCRIPT}" "" "Claude Code"`;
  for (const ev of CLAUDE_EVENTS) {
    const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : [];
    const cleaned = stripJellyPetFromGroups(list);
    cleaned.push({
      ...(CLAUDE_MATCHER_EVENTS.has(ev) ? { matcher: '*' } : {}),
      hooks: [{ type: 'command', command: cmd, timeout: 5 }]
    });
    data.hooks[ev] = cleaned;
  }
  writeJsonAtomic(CLAUDE_SETTINGS, data);
  return getClaudeStatus();
}

function uninstallClaude() {
  const data = readJsonSafe(CLAUDE_SETTINGS);
  if (!data || typeof data !== 'object' || !data.hooks) return getClaudeStatus();
  for (const ev of Object.keys(data.hooks)) {
    const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
    if (!list) continue;
    const cleaned = stripJellyPetFromGroups(list);
    if (cleaned.length > 0) data.hooks[ev] = cleaned;
    else delete data.hooks[ev];
  }
  writeJsonAtomic(CLAUDE_SETTINGS, data);
  return getClaudeStatus();
}

// ---------- 2. Hermes Agent ----------
function getHermesStatus() {
  const detected = fs.existsSync(HERMES_DIR);
  const installed = fs.existsSync(HERMES_YAML) && fs.existsSync(HERMES_HANDLER);
  return {
    id: 'hermes',
    name: 'Hermes Agent',
    detected,
    installed,
    partial: false,
    installedEvents: installed ? ['agent:start', 'agent:step', 'agent:end', 'session:end'] : [],
    totalEvents: 4,
    configPath: HERMES_HOOK_DIR,
    hint: '写入 ~/.hermes/hooks/jellypet/（HOOK.yaml + handler.py）'
  };
}

function installHermes(port = 19527) {
  fs.mkdirSync(HERMES_HOOK_DIR, { recursive: true });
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
  writeTextAtomic(HERMES_YAML, yamlText);
  writeTextAtomic(HERMES_HANDLER, pyText);
  return getHermesStatus();
}

function uninstallHermes() {
  try { fs.rmSync(HERMES_HOOK_DIR, { recursive: true, force: true }); } catch {}
  return getHermesStatus();
}

// ---------- 3. Kimi Code ----------
function getKimiStatus() {
  const detected = fs.existsSync(KIMI_DIR);
  let text = '';
  try { text = fs.readFileSync(KIMI_CONFIG, 'utf8'); } catch {}
  const installed = text.includes(KIMI_START) && text.includes(KIMI_END);
  return {
    id: 'kimi',
    name: 'Kimi Code',
    detected,
    installed,
    partial: false,
    installedEvents: installed ? KIMI_EVENTS.map((e) => e.event) : [],
    totalEvents: KIMI_EVENTS.length,
    configPath: KIMI_CONFIG,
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
  try { text = fs.readFileSync(KIMI_CONFIG, 'utf8'); } catch {}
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
  writeTextAtomic(KIMI_CONFIG, next);
  return getKimiStatus();
}

function uninstallKimi() {
  if (!fs.existsSync(KIMI_CONFIG)) return getKimiStatus();
  const text = fs.readFileSync(KIMI_CONFIG, 'utf8');
  const cleaned = stripKimiBlock(text).trimEnd() + '\n';
  writeTextAtomic(KIMI_CONFIG, cleaned);
  return getKimiStatus();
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
    installedEvents: installed ? ['agent_start', 'ui_prompt_start', 'agent_settled', 'agent_end', 'session_shutdown'] : [],
    totalEvents: 5,
    configPath: PI_EXT_FILE,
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
  writeTextAtomic(PI_EXT_FILE, tsCode);
  return getPiStatus();
}

function uninstallPi() {
  try { fs.rmSync(PI_EXT_FILE, { force: true }); } catch {}
  return getPiStatus();
}

// ---------- 5. Antigravity ----------
function getAntigravityStatus() {
  const detected = fs.existsSync(ANTIGRAVITY_DIR) || fs.existsSync(path.join(HOME, '.gemini', 'antigravity'));
  const data = readJsonSafe(ANTIGRAVITY_HOOKS);
  const group = data && typeof data[ANTIGRAVITY_GROUP] === 'object' ? data[ANTIGRAVITY_GROUP] : null;
  const installedEvents = group ? Object.keys(group) : [];
  return {
    id: 'antigravity',
    name: 'Antigravity',
    detected,
    installed: installedEvents.length > 0,
    partial: false,
    installedEvents,
    totalEvents: 4,
    configPath: ANTIGRAVITY_HOOKS,
    hint: '写入 ~/.gemini/config/hooks.json（独立 jellypet 分组）'
  };
}

function installAntigravity() {
  ensureScriptExecutable();
  let data = readJsonSafe(ANTIGRAVITY_HOOKS);
  if (!data || typeof data !== 'object') data = {};
  data[ANTIGRAVITY_GROUP] = {
    PreInvocation: [{ type: 'command', command: `"${HOOK_SCRIPT}" working "Antigravity"`, timeout: 5 }],
    PostInvocation: [{ type: 'command', command: `"${HOOK_SCRIPT}" idle "Antigravity"`, timeout: 5 }],
    Stop: [{ type: 'command', command: `"${HOOK_SCRIPT}" idle "Antigravity"`, timeout: 5 }],
    PreToolUse: [{
      matcher: '*',
      hooks: [{ type: 'command', command: `"${HOOK_SCRIPT}" working "Antigravity"`, timeout: 5 }]
    }]
  };
  writeJsonAtomic(ANTIGRAVITY_HOOKS, data);
  return getAntigravityStatus();
}

function uninstallAntigravity() {
  const data = readJsonSafe(ANTIGRAVITY_HOOKS);
  if (!data || typeof data !== 'object') return getAntigravityStatus();
  delete data[ANTIGRAVITY_GROUP];
  writeJsonAtomic(ANTIGRAVITY_HOOKS, data);
  return getAntigravityStatus();
}

// ---------- 6. MiniMax Code ----------
function getMinimaxStatus() {
  const detected = fs.existsSync(MINIMAX_DIR);
  const data = readJsonSafe(MINIMAX_HOOKS);
  const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
  const installedEvents = [];
  for (const { event } of MINIMAX_EVENTS) {
    const list = Array.isArray(hooks[event]) ? hooks[event] : [];
    const hit = list.some((group) =>
      Array.isArray(group?.hooks) && group.hooks.some((h) => isJellyPetCommand(h?.command))
    );
    if (hit) installedEvents.push(event);
  }
  return {
    id: 'minimax',
    name: 'MiniMax Code',
    detected,
    installed: installedEvents.length > 0 && data?.enabled !== false,
    partial: installedEvents.length > 0 && installedEvents.length < MINIMAX_EVENTS.length,
    installedEvents,
    totalEvents: MINIMAX_EVENTS.length,
    configPath: MINIMAX_HOOKS,
    hint: '写入 ~/.minimax/hooks.json（全局 User Hooks，0600 权限）'
  };
}

function installMinimax() {
  ensureScriptExecutable();
  let data = readJsonSafe(MINIMAX_HOOKS);
  if (!data || typeof data !== 'object') data = {};
  data.enabled = true;
  if (!data.hooks || typeof data.hooks !== 'object') data.hooks = {};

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
  writeJsonAtomic(MINIMAX_HOOKS, data, 0o600);
  return getMinimaxStatus();
}

function uninstallMinimax() {
  const data = readJsonSafe(MINIMAX_HOOKS);
  if (!data || typeof data !== 'object' || !data.hooks) return getMinimaxStatus();
  for (const ev of Object.keys(data.hooks)) {
    const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
    if (!list) continue;
    const cleaned = stripJellyPetFromGroups(list);
    if (cleaned.length > 0) data.hooks[ev] = cleaned;
    else delete data.hooks[ev];
  }
  writeJsonAtomic(MINIMAX_HOOKS, data, 0o600);
  return getMinimaxStatus();
}

// ---------- 7. Codex CLI ----------
function getCodexStatus() {
  const detected = fs.existsSync(CODEX_DIR);
  const data = readJsonSafe(CODEX_HOOKS);
  const hooks = data && typeof data.hooks === 'object' ? data.hooks : {};
  const installedEvents = [];
  for (const ev of CODEX_EVENTS) {
    const list = Array.isArray(hooks[ev]) ? hooks[ev] : [];
    const hit = list.some((group) =>
      Array.isArray(group?.hooks) && group.hooks.some((h) => isJellyPetCommand(h?.command))
    );
    if (hit) installedEvents.push(ev);
  }
  return {
    id: 'codex',
    name: 'Codex CLI',
    detected,
    installed: installedEvents.length > 0,
    partial: installedEvents.length > 0 && installedEvents.length < CODEX_EVENTS.length,
    installedEvents,
    totalEvents: CODEX_EVENTS.length,
    configPath: CODEX_HOOKS,
    hint: '写入 ~/.codex/hooks.json（保留原有 hooks）'
  };
}

function installCodex() {
  ensureScriptExecutable();
  let data = readJsonSafe(CODEX_HOOKS);
  if (!data || typeof data !== 'object') data = {};
  if (!data.hooks || typeof data.hooks !== 'object') data.hooks = {};

  const cmd = `"${HOOK_SCRIPT}" "" "Codex"`;
  for (const ev of CODEX_EVENTS) {
    const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : [];
    const cleaned = stripJellyPetFromGroups(list);
    cleaned.push({ hooks: [{ type: 'command', command: cmd, timeout: 5 }] });
    data.hooks[ev] = cleaned;
  }
  writeJsonAtomic(CODEX_HOOKS, data);
  return getCodexStatus();
}

function uninstallCodex() {
  const data = readJsonSafe(CODEX_HOOKS);
  if (!data || typeof data !== 'object' || !data.hooks) return getCodexStatus();
  for (const ev of Object.keys(data.hooks)) {
    const list = Array.isArray(data.hooks[ev]) ? data.hooks[ev] : null;
    if (!list) continue;
    const cleaned = stripJellyPetFromGroups(list);
    if (cleaned.length > 0) data.hooks[ev] = cleaned;
    else delete data.hooks[ev];
  }
  writeJsonAtomic(CODEX_HOOKS, data);
  return getCodexStatus();
}

function listHooks(port = 19527) {
  return {
    scriptPath: HOOK_SCRIPT,
    endpoint: `http://127.0.0.1:${port}/state`,
    agents: [
      getClaudeStatus(),
      getHermesStatus(),
      getKimiStatus(),
      getPiStatus(),
      getAntigravityStatus(),
      getMinimaxStatus(),
      getCodexStatus()
    ]
  };
}

function toggleHook(agentId, enable, port = 19527) {
  switch (agentId) {
    case 'claude': return enable ? installClaude() : uninstallClaude();
    case 'hermes': return enable ? installHermes(port) : uninstallHermes();
    case 'kimi': return enable ? installKimi() : uninstallKimi();
    case 'pi': return enable ? installPi(port) : uninstallPi();
    case 'antigravity': return enable ? installAntigravity() : uninstallAntigravity();
    case 'minimax': return enable ? installMinimax() : uninstallMinimax();
    case 'codex': return enable ? installCodex() : uninstallCodex();
    default: throw new Error('unknown agent: ' + agentId);
  }
}

module.exports = { listHooks, toggleHook };
