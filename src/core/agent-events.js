// Agent hook 事件 → 气泡文案 / 小动作分类 / 审批释放规则（纯函数，便于单测）

// 只能在终端里回答的工具：气泡只展示，不提供允许/拒绝
const TERMINAL_ONLY_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

// 这些事件说明会话已经越过了当前审批（在终端里处理了 / 回合结束 / 被打断）
const RELEASE_ON_SAME_TOOL = new Set(['PostToolUse', 'PostToolUseFailure']);
const RELEASE_ALWAYS = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd']);

// 终端命令工具：Claude Code 系叫 Bash，Trae 叫 RunCommand
const SHELL_TOOLS = new Set(['Bash', 'RunCommand']);

const TOOL_VERBS = {
  Bash: '运行',
  RunCommand: '运行',
  Edit: '编辑',
  MultiEdit: '编辑',
  Write: '写入',
  NotebookEdit: '编辑',
  Read: '读取',
  NotebookRead: '读取',
  Glob: '查找',
  Grep: '搜索',
  LS: '查看',
  WebFetch: '访问',
  WebSearch: '搜索',
  Task: '派出子任务',
  Agent: '派出子任务'
};

function cleanText(value, max = 80) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function isMcpTool(name) {
  return typeof name === 'string' && name.startsWith('mcp__');
}

function mcpLabel(name) {
  const [, server = '', tool = ''] = name.split('__');
  return [server, tool].filter(Boolean).join(' · ');
}

/** Coarse bucket used to pick a working micro-animation. */
function toolCategory(toolName) {
  switch (toolName) {
    case 'Bash':
    case 'RunCommand':
      return 'shell';
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'edit';
    case 'Read':
    case 'NotebookRead':
    case 'Glob':
    case 'Grep':
    case 'LS':
      return 'read';
    case 'WebFetch':
    case 'WebSearch':
      return 'web';
    case 'Task':
    case 'Agent':
      return 'agent';
    default:
      return isMcpTool(toolName) ? 'web' : null;
  }
}

/**
 * Human text for a tool call.
 * mode 'progress' → 「运行 npm test」 (working bubble)
 * mode 'ask'      → 「想运行：npm test」 (approval bubble)
 */
function describeTool(toolName, detail, mode = 'progress') {
  const name = typeof toolName === 'string' ? toolName.trim() : '';
  const d = cleanText(detail, mode === 'ask' ? 90 : 60);
  if (!name) return d;
  if (name === 'AskUserQuestion') return d ? `有问题想问你：${d}` : '有问题想问你';
  if (name === 'ExitPlanMode') return '计划写好了，等你确认';
  if (isMcpTool(name)) {
    const label = mcpLabel(name);
    return mode === 'ask' ? `想调用 ${label}${d && d !== name ? '：' + d : ''}` : `调用 ${label}`;
  }
  const verb = TOOL_VERBS[name];
  const target = d && d !== name ? d : '';
  if (mode === 'ask') {
    if (verb) return target ? `想${verb}：${target}` : `想${verb}`;
    return target ? `想使用 ${name}：${target}` : `想使用 ${name}`;
  }
  if (verb) return target ? `${verb} ${target}` : verb;
  return target ? `${name} ${target}` : name;
}

const DANGER_PATTERNS = [
  /\brm\s+(-[a-zA-Z]*[rRfF][a-zA-Z]*\s+)+/,
  /\bsudo\b/,
  /\bgit\s+push\b[^\n]*(--force|-f\b)/,
  /\bgit\s+(reset\s+--hard|clean\s+-[a-zA-Z]*f)/,
  /\bmkfs\b|\bdd\s+if=/,
  /\bchmod\s+(-R\s+)?777\b/,
  /\bcurl\b[^|]*\|\s*(ba|z)?sh\b/,
  />\s*\/dev\/(sd|disk)/
];

/** Commands where a stray click on the pet would hurt: the bubble asks twice. */
function isDangerous(toolName, detail) {
  if (!SHELL_TOOLS.has(toolName) || typeof detail !== 'string') return false;
  return DANGER_PATTERNS.some((re) => re.test(detail));
}

/**
 * Should a hook event release a pending approval for the same session?
 * Same-tool completion means it was answered in the terminal; turn boundaries mean it is moot.
 */
function shouldReleasePending(event, pending, payload = {}) {
  if (!event || !pending) return false;
  if (RELEASE_ALWAYS.has(event)) return true;
  if (RELEASE_ON_SAME_TOOL.has(event)) {
    if (pending.toolKey && payload.toolKey) return pending.toolKey === payload.toolKey;
    return Boolean(pending.toolName) && pending.toolName === payload.toolName;
  }
  return false;
}

module.exports = {
  TERMINAL_ONLY_TOOLS,
  cleanText,
  toolCategory,
  describeTool,
  isDangerous,
  shouldReleasePending
};
