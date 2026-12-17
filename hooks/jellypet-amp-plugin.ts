// @jellypet-managed-amp-plugin
// 由 JellyPet 管理：把 Amp 的运行状态同步给桌面宠物（只访问本机 127.0.0.1）。
// 请勿手改——在 JellyPet 管理面板里「卸载 Hook」即可移除。
//
// 这份文件既是安装模板（JellyPet 会把端口写进 DEFAULT_PORT 后复制到 ~/.config/amp/plugins/），
// 也能被 Node 直接跑起来做单测，所以只用「可擦除」的 TypeScript 语法（类型标注 / import type）。
import type { PluginAPI } from '@ampcode/plugin'

export const description = 'Sync Amp activity to the JellyPet desktop pet (localhost only).'

const DEFAULT_PORT = 19527 // @jellypet-port
const PORT = Number(process.env.JELLYPET_PORT || DEFAULT_PORT)
const AGENT = 'Amp'
const MAX_TRACKED_THREADS = 64

type PetState = 'working' | 'waiting' | 'failed' | 'idle'
type ToolInfo = { name: string; detail: string }
type Tracked = {
  id: string
  title: string
  last: PetState | ''
  tool: ToolInfo | null
  sub: { unsubscribe(): void } | null
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function clean(value: unknown, max: number): string {
  const t = String(value ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max) + '…' : t
}

function baseName(value: unknown): string {
  const s = str(value).replace(/[\\/]+$/, '')
  return s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1)
}

function firstOf(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value
}

// 宠物点击气泡时要切回发起 Amp 的那个终端 / 编辑器
const TERMINAL: Record<string, string> = {}
for (const [envKey, field] of [
  ['__CFBundleIdentifier', 'appBundleId'],
  ['TERM_PROGRAM', 'termProgram'],
  ['ITERM_SESSION_ID', 'itermSessionId']
]) {
  const v = String(process.env[envKey] || '').trim()
  if (v) TERMINAL[field] = v.slice(0, 128)
}

// 串行发送，保证 working → idle 的先后顺序；桌宠没开 / 端口不通时静默丢弃，绝不影响 Amp
const MAX_BACKLOG = 40
let backlog = 0
let chain: Promise<void> = Promise.resolve()

function post(body: Record<string, unknown>): void {
  if (backlog >= MAX_BACKLOG) return
  backlog += 1
  chain = chain
    .then(async () => {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), 1500)
      try {
        const res = await fetch('http://127.0.0.1:' + PORT + '/state', {
          method: 'POST',
          signal: ctl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
        await res.arrayBuffer().catch(() => undefined)
      } finally {
        clearTimeout(timer)
      }
    })
    .catch(() => undefined)
    .finally(() => {
      backlog -= 1
    })
}

// Amp 的内置工具名 → JellyPet 认识的名字（决定气泡里的动词和干活小动作）
function describeTool(amp: PluginAPI, event: { tool: string; input?: Record<string, unknown> }): ToolInfo {
  const tool = String(event.tool || '')
  const input = (event.input && typeof event.input === 'object' ? event.input : {}) as Record<string, unknown>

  try {
    const sh = amp.helpers.shellCommandFromToolCall(event as never)
    if (sh && sh.command) return { name: 'Bash', detail: clean(sh.command, 120) }
  } catch {}

  switch (tool) {
    case 'Read':
      return { name: 'Read', detail: baseName(input.path ?? input.file_path) }
    case 'edit_file':
    case 'apply_patch':
    case 'undo_edit':
    case 'create_file': {
      let file = ''
      try {
        const uris = amp.helpers.filesModifiedByToolCall(event as never)
        if (uris && uris.length > 0) file = baseName(amp.helpers.filePathFromURI(uris[0]))
      } catch {}
      return { name: tool === 'create_file' ? 'Write' : 'Edit', detail: file || baseName(input.path ?? input.file_path) }
    }
    case 'Grep':
      return { name: 'Grep', detail: clean(input.pattern, 60) }
    case 'glob':
    case 'Glob':
      return { name: 'Glob', detail: clean(input.filePattern ?? input.pattern, 60) }
    case 'web_search':
      return { name: 'WebSearch', detail: clean(input.objective ?? input.query ?? firstOf(input.search_queries), 60) }
    case 'read_web_page':
      return { name: 'WebFetch', detail: clean(str(input.url).replace(/^[a-z]+:\/\//i, ''), 60) }
    case 'Task':
    case 'oracle':
    case 'librarian':
    case 'finder':
      return { name: 'Task', detail: clean(input.description ?? input.task ?? input.query ?? input.prompt, 60) }
    default:
      return { name: tool, detail: '' }
  }
}

export default function (amp: PluginAPI) {
  const threads = new Map<string, Tracked>()
  let cwd = ''

  function workspace(): string {
    if (cwd) return cwd
    try {
      const root = amp.system.workspaceRoot
      if (root) cwd = amp.helpers.filePathFromURI(root)
    } catch {}
    if (!cwd) cwd = process.env.PWD || process.cwd()
    return cwd
  }

  function emit(t: Tracked, state: PetState, extra: Record<string, unknown> = {}): void {
    // 同一个状态别重复发：会话已「已完成」时再收到 idle，桌宠会把完成气泡直接清掉
    if (state !== 'working' && state === t.last) return
    if (state === 'idle' && (t.last === '' || t.last === 'failed')) return
    t.last = state
    const dir = workspace()
    const proj = baseName(dir)
    post({
      state,
      sessionId: AGENT + ':' + t.id,
      agent: AGENT,
      title: t.title || (proj ? AGENT + ' · ' + proj : AGENT),
      fallbackTitle: !t.title,
      cwd: dir,
      ...TERMINAL,
      ...extra
    })
  }

  // 线程状态流给的是 Amp 自己的判断：awaiting-approval 就是「等你确认工具调用」
  function onThreadState(t: Tracked, s: string): void {
    if (s === 'awaiting-approval') {
      emit(t, 'waiting', t.tool ? { toolName: t.tool.name, detail: t.tool.detail } : {})
    } else if (s === 'running') {
      if (t.last === 'waiting') emit(t, 'working')
    } else if (s === 'error') {
      emit(t, 'failed')
    } else if (s === 'idle') {
      emit(t, 'idle')
    }
  }

  function track(id: string, thread: unknown): Tracked {
    let t = threads.get(id)
    if (!t) {
      if (threads.size >= MAX_TRACKED_THREADS) {
        const oldest = threads.keys().next().value
        if (oldest !== undefined) {
          try {
            threads.get(oldest)?.sub?.unsubscribe()
          } catch {}
          threads.delete(oldest)
        }
      }
      t = { id, title: '', last: '', tool: null, sub: null }
      threads.set(id, t)
    }
    const stream = (thread as { state?: { subscribe?: (fn: (s: string) => void) => { unsubscribe(): void } } } | undefined)?.state
    if (!t.sub && stream && typeof stream.subscribe === 'function') {
      const tracked = t
      try {
        tracked.sub = stream.subscribe((s: string) => {
          try {
            onThreadState(tracked, s)
          } catch {}
        })
      } catch {}
    }
    return t
  }

  // 只跟踪「本进程里开始过一轮」的线程：子代理自己的线程不会冒出额外的气泡
  amp.on('agent.start', (event, ctx) => {
    try {
      const t = track(event.thread.id, ctx.thread)
      t.title = clean(event.message, 32) || t.title
      t.tool = null
      emit(t, 'working', { event: 'UserPromptSubmit' })
    } catch {}
  })

  amp.on('tool.call', (event) => {
    try {
      const t = threads.get(event.thread.id)
      if (t) {
        t.tool = describeTool(amp, event)
        emit(t, 'working', { event: 'PreToolUse', toolName: t.tool.name, detail: t.tool.detail })
      }
    } catch {}
    // 只观察，不干预：放行，Amp 自己的权限确认照常
    return { action: 'allow' }
  })

  amp.on('tool.result', (event) => {
    try {
      const t = threads.get(event.thread.id)
      if (t) {
        const info = describeTool(amp, event)
        emit(t, 'working', { event: 'PostToolUse', toolName: info.name, detail: info.detail })
      }
    } catch {}
  })

  amp.on('agent.end', (event) => {
    try {
      const t = threads.get(event.thread.id)
      if (!t) return
      t.tool = null
      const failed = event.status === 'error'
      emit(t, failed ? 'failed' : 'idle', { event: failed ? 'StopFailure' : 'Stop' })
    } catch {}
  })

  amp.onDispose(() => {
    for (const t of threads.values()) {
      try {
        t.sub?.unsubscribe()
      } catch {}
    }
    threads.clear()
  })
}
