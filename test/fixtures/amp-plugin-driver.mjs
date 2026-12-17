// 用一个假的 Amp 插件 API 驱动 hooks/jellypet-amp-plugin.ts（Node 类型擦除直接跑 .ts）。
// 用法：node --experimental-strip-types --no-warnings amp-plugin-driver.mjs <plugin.ts>，剧本（JSON 数组）从 stdin 读。
// 剧本步骤：
//   { "on": "agent.start", "event": {...} }      调用插件注册的处理器（ctx.thread 按 event.thread.id 生成），结果打印到 stdout
//   { "state": "T-1", "value": "awaiting-approval" }   推一条线程 state 流的值
//   { "dispose": true }                           触发 onDispose
// 每步之后留一小段时间让插件的串行发送队列把包发完。
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const pluginPath = process.argv[2];
const script = JSON.parse(await new Promise((resolve) => {
  let buf = '';
  process.stdin.on('data', (c) => { buf += c; });
  process.stdin.on('end', () => resolve(buf || '[]'));
}));

const handlers = new Map();
const disposers = [];
const threads = new Map();

function threadFor(id) {
  if (!threads.has(id)) {
    const t = {
      id,
      subs: new Set(),
      state: {
        subscribe(fn) {
          t.subs.add(fn);
          return { unsubscribe() { t.subs.delete(fn); } };
        }
      }
    };
    threads.set(id, t);
  }
  return threads.get(id);
}

const amp = {
  helpers: {
    shellCommandFromToolCall: (e) =>
      (e.tool === 'shell_command' || e.tool === 'Bash') ? { command: e.input.cmd || e.input.command, dir: e.input.cwd } : null,
    filesModifiedByToolCall: (e) =>
      ['edit_file', 'create_file', 'apply_patch'].includes(e.tool) && e.input.path ? ['file://' + e.input.path] : null,
    filePathFromURI: (uri) => String(uri).replace(/^file:\/\//, '')
  },
  system: { workspaceRoot: process.env.FAKE_WORKSPACE === 'none' ? null : 'file:///work/demo-project' },
  on(event, handler) {
    handlers.set(event, handler);
    return { unsubscribe() {} };
  },
  onDispose(fn) {
    disposers.push(fn);
    return { unsubscribe() {} };
  }
};

const mod = await import(pathToFileURL(pluginPath).href);
mod.default(amp);
console.log(JSON.stringify({ loaded: true, events: [...handlers.keys()], description: mod.description }));

for (const [i, step] of script.entries()) {
  if (step.on) {
    const handler = handlers.get(step.on);
    const threadId = step.event?.thread?.id;
    const result = handler ? await handler(step.event, { thread: threadId ? threadFor(threadId) : undefined }) : '(no handler)';
    console.log(JSON.stringify({ step: i, on: step.on, result: result ?? null }));
  } else if (step.state) {
    for (const fn of [...threadFor(step.state).subs]) fn(step.value);
    console.log(JSON.stringify({ step: i, state: step.state, value: step.value, subscribers: threadFor(step.state).subs.size }));
  } else if (step.dispose) {
    for (const fn of disposers) await fn();
    console.log(JSON.stringify({ step: i, disposed: true, subscribers: [...threads.values()].reduce((n, t) => n + t.subs.size, 0) }));
  }
  await sleep(step.wait ?? 40);
}
await sleep(60);
