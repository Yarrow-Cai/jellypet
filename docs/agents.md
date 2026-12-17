# Agent 接入

JellyPet 通过各个 Agent 自带的钩子或扩展机制接收状态。管理面板的「Agent Hooks」页可以一键接入、卸载、修复和回滚。

![Agent Hooks 页面](images/screenshots/hooks.png)

## 支持的 Agent

| Agent | 接入方式 | 写入位置 | 事件 |
|---|---|---|---|
| Claude Code | shell 钩子 | `~/.claude/settings.json` | `UserPromptSubmit` `PreToolUse` `PostToolUse` `PermissionRequest` `Notification` `PostToolUseFailure` `StopFailure` `Stop` `SessionEnd` |
| Codex CLI | shell 钩子 | `~/.codex/hooks.json` | `UserPromptSubmit` `PreToolUse` `Stop` |
| Kimi Code | 配置块 | `~/.kimi-code/config.toml` | `UserPromptSubmit` `PreToolUse` `Stop` `PostCompact` |
| Hermes Agent | 扩展 | `~/.hermes/hooks/jellypet/`（`HOOK.yaml` + `handler.py`） | `agent:start` `agent:step` `agent:end` `session:end` |
| PI Agent | 扩展 | `~/.pi/agent/extensions/jellypet-status.ts` | `agent_start` `ui_prompt_start` `agent_settled` `agent_end` `session_shutdown` |
| Antigravity | shell 钩子 | `~/.gemini/config/hooks.json`（独立 `jellypet` 分组） | `PreInvocation` `PostInvocation` `Stop` `PreToolUse` |
| MiniMax Code | shell 钩子 | `~/.minimax/hooks.json`（权限 `0600`） | `UserPromptSubmit` `PreToolUse` `PermissionRequest` `SubagentStart` `Stop` `SessionEnd` |
| CodeBuddy Code | shell 钩子 | `~/.codebuddy/settings.json` | 与 Claude Code 相同的 9 个事件 |
| Qoder CLI | shell 钩子 | `~/.qoder/settings.json` | 与 Claude Code 相同的 9 个事件 |
| Trae CLI（`traecli`） | shell 钩子 | `~/.trae/cli/hooks.json` | `UserPromptSubmit` `PreToolUse` `Stop` |
| Trae IDE | shell 钩子 | `~/.trae/hooks.json`（`version: 1`） | `UserPromptSubmit` `PreToolUse` `PostToolUse` `Notification` `Stop` |
| Amp | TypeScript 插件 | `~/.config/amp/plugins/jellypet-status.ts` | `agent.start` `tool.call` `tool.result` `agent.end`，以及线程 `state` 流 |

接入时的共同约定：

- **严格解析**：配置文件无法解析（或结构不符）时直接拒绝修改，原文件保持不动。
- **修改前备份**：每次安装、卸载、修复前把相关文件快照到独立的备份目录，每个 Agent 保留最近 20 份，面板上的「回滚」恢复最近一份；原本不存在的文件回滚时会被删除。
- **保留你自己的配置**：只增删带有 JellyPet 标记的条目，其余钩子和设置原样保留；重复接入不会产生重复条目。
- **路径失效检测**：应用被移动或升级后，已写入的钩子路径可能指向旧位置，面板会标出「路径需更新」，点「修复」即可。
- CodeBuddy、Qoder、Trae 的安装器还会保留原文件的权限位（`settings.json` 里常有密钥），并跟随软链接写入真实文件，不会把 dotfiles 管理的链接替换成普通文件。

## 钩子脚本与状态推断

`hooks/agent-state.sh` 是所有 shell 钩子共用的入口：

```text
agent-state.sh [working|waiting|failed|idle|""] [Agent 名称]
agent-state.sh permission [Agent 名称]      # 审批模式（见下）
```

第一个参数为空字符串时，脚本从 stdin 读取钩子 JSON，按 `hook_event_name` 推断状态：

| 事件 | 状态 |
|---|---|
| `UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`SubagentStart`、`PreInvocation` | `working` |
| `PermissionRequest`、`Elicitation`，以及类型为 `permission_prompt` / `elicitation_dialog` / `elicitation_url_dialog` / `agent_needs_input` / `ask_user_question` / `document_review` / `browser_interaction` 的 `Notification` | `waiting` |
| `PostToolUseFailure`、`StopFailure` | `failed` |
| 其它（`Stop`、`SessionEnd` 等） | `idle` |

`idle_prompt`、`auth_*` 之类不是「等你操作」的通知会被忽略；没有类型字段的 `Notification` 按 `waiting` 处理。脚本还会提取工具名与摘要（Bash / Trae 的 `RunCommand` 取命令，文件类工具取文件名，搜索类取模式，WebFetch / WebSearch 取地址或关键词，子任务取描述）、会话 ID、工作目录和所在终端（`__CFBundleIdentifier`、`TERM_PROGRAM`、`ITERM_SESSION_ID`），一并上报。

任何异常都静默退出 `0`：JellyPet 没开或端口不通时，Agent 照常运行。

### 气泡审批

只有 Claude Code 接了审批桥：`PermissionRequest` 钩子执行 `agent-state.sh permission "Claude Code"`，把请求挂在 `POST /permission` 上，拿到决定后按 Claude Code 的格式输出：

```json
{ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } }
```

没有决定（切回终端、超时、气泡被关闭、JellyPet 未运行）时脚本什么都不输出，Agent 照常弹出自己的确认。危险命令（`rm -rf`、`sudo`、`git push --force`、`curl | sh` 等）在气泡里标红，「允许」需要点两次。

CodeBuddy 与 Qoder 的 `PermissionRequest` 输出格式与 Claude Code 一致，但目前只上报「等你确认」、不接管审批：CodeBuddy 在无头模式下不会触发 `PermissionRequest`，无法在自动化环境里验证，所以没有开启。

## 各 Agent 的说明

### Claude Code

九个事件都会写入，工具类事件使用 `matcher: "*"`。`PermissionRequest` 走审批桥，钩子超时设为 340 秒（桌宠最多持有 300 秒）。升级前接入过的用户会看到「需更新 · 支持气泡审批」，点「修复」即可补上 `PostToolUse` 并换成审批桥。

### CodeBuddy Code

配置与 Claude Code 同构，钩子不写 `matcher`（匹配全部工具）。已用本机真实的 CodeBuddy CLI 验证：`UserPromptSubmit`、`PreToolUse`（含命令详情）、`PostToolUse`、`Stop` 都会按预期到达。

### Qoder CLI

同样是 Claude Code 风格的 hooks，按[官方 hooks 文档](https://docs.qoder.com/cli/hooks-reference)实现，尚未在真机上验证。

### Trae CLI

TRAE CLI 2.0 的可执行文件是 `traecli`，它读取 `~/.trae/cli/hooks.json`（`TRAECLI_HOME` 可移动该文件）。官方 CLI 文档没有写明钩子文件位置，这里按多个第三方集成的实测。**新写入的钩子需要在 `traecli` 里信任后才会执行**：首次启动时在提示里选「信任」，之后可在会话里用 `/hooks` 查看。

### Trae IDE

TRAE IDE 使用官方文档里的 `~/.trae/hooks.json`。如果没有生效，到 TRAE 设置 › Hooks 确认已启用。TRAE 的钩子可以在沙箱里执行，沙箱可能挡住对本机端口的访问，连不上桌宠时把执行模式改成「本地自动运行」。`Notification` 里的权限确认、向用户提问、方案评审和浏览器等待都会显示为「等你确认」。

### Amp

Amp 没有 shell 钩子，只有在 Bun 里运行的 TypeScript 插件，所以接入的是 `hooks/jellypet-amp-plugin.ts` 的副本（安装时把状态端口写进 `DEFAULT_PORT`）。插件的行为：

- 只跟踪在本进程里开始过一轮的线程（`agent.start`），子代理自己的线程不会冒出额外的气泡。
- `tool.call` 把 Amp 的内置工具映射成宠物认识的名字：`shell_command` / `Bash` → `Bash`，`edit_file` / `apply_patch` → `Edit`，`create_file` → `Write`，`Read`、`Grep`、`glob`、`web_search`、`read_web_page`、`Task`（含 `oracle`、`librarian`、`finder`）同理；命令和文件名通过 Amp 自带的 `helpers` 解析。
- 订阅线程的 `state` 流：`awaiting-approval` 对应「等你确认」，并带上最近一次工具调用的内容。
- 重复的状态不会再次上报，且失败后不会被随后的 `idle` 立刻清掉；否则「已完成」气泡会被直接擦除。
- `tool.call` 始终返回 `{ action: "allow" }`：只观察、不干预，Amp 自己的权限确认照常。
- 插件的所有逻辑都包在 `try/catch` 里，发送走串行队列并设有超时；JellyPet 没开时静默丢弃，不会拖慢 Amp。

新开的 Amp 会话会自动加载插件。卸载只删除带 `@jellypet-managed-amp-plugin` 标记的文件；如果插件目录里已有同名但不是 JellyPet 写入的文件，安装会拒绝覆盖。

### Kimi Code、Hermes、PI、Antigravity、MiniMax、Codex

这些是早期接入的 Agent，机制见上表。Kimi Code 的配置块用 `# JELLYPET_HOOKS_START` / `# JELLYPET_HOOKS_END` 包住，其余内容不动；MiniMax 的钩子文件按 `0600` 权限写入。

## 新增接入的验证情况

| Agent | 验证方式 |
|---|---|
| CodeBuddy Code | 真实 CLI：用安装器生成的配置，在免费模型上跑一次会话，核对钩子事件与载荷 |
| Amp | 真实运行时：`amp plugins list` 确认加载并注册四个事件；一次真实的 `amp -x` 会话核对事件、线程状态流和上报内容；其余逻辑由单元测试加假 API 覆盖 |
| Qoder CLI、Trae CLI、Trae IDE | 本机没有安装，按各自的官方文档（Trae CLI 为第三方实测）实现，并有单元测试覆盖安装、卸载、保留用户配置、软链接与权限 |

## 手动接入与自定义 Agent

任何能在生命周期节点执行命令或发 HTTP 请求的工具都可以接入：

```bash
# 直接用脚本（面板里的「复制脚本路径」可以得到它的位置）
/path/to/agent-state.sh working "My Agent"
/path/to/agent-state.sh idle    "My Agent"

# 或者直接 POST
curl -X POST http://127.0.0.1:19527/state -d '{"state":"working","agent":"My Agent","title":"重构"}'
```

如果这个 Agent 的钩子配置是 Claude 风格的 JSON（`hooks.<事件>[].hooks[]`），可以直接写：

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "\"/path/to/agent-state.sh\" \"\" \"My Agent\"", "timeout": 5 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "\"/path/to/agent-state.sh\" \"\" \"My Agent\"", "timeout": 5 }] }]
  }
}
```

接口字段见[架构与协议](architecture.md#状态-http-接口)。

## 为 JellyPet 增加一个新 Agent

配置是 Claude 风格 JSON 的 Agent，不需要新写安装逻辑：

1. 在 `src/hooks-manager.js` 的 `jsonHookAgents` 里加一条 `createJsonHooksAgent({ id, name, agentLabel, file, detect, events, rootDefaults?, hint })`，状态、开关、列表和回滚自动带上。
2. 在 `src/core/config.js` 的 `AGENT_PALETTES` 里给 `agentLabel` 配一组颜色（可以用 `derivePalette` 从一个主色推算边缘色和光晕色）。
3. 在 `test/hooks-manager.test.js` 的 `ALL_AGENT_IDS` 里加上 id，并按需补充针对它的用例；调整 `test/smoke.test.js` 里的配色格数量。
4. 更新本文的表格。

工具名与 Claude Code 不同的 Agent，还需要在 `src/core/agent-events.js` 的 `TOOL_VERBS`、`toolCategory` 里补上它的工具名，并在 `hooks/agent-state.sh` 的 `tool_detail` 里说明从哪个字段取摘要。配置格式特殊的 Agent（TOML、Python 或 TypeScript 扩展等）可以参考 Kimi Code、Hermes、PI 和 Amp 的实现。
