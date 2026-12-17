# 架构与协议

本文说明 JellyPet 的进程结构、数据流、本机 HTTP 接口以及与原版宠物页之间的宿主协议。面向希望自行接入新 Agent、排查问题或参与开发的读者。

![架构图](images/architecture.png)

## 设计背景

JellyPet 使用的宠物素材是一个由 Three.js 渲染的 WebGL 场景（`pet.json` 中 `renderer: "three"`，场景 `kimi-jelly`）。只接受图片 / SVG 主题、精灵图或 Live2D 模型的现有桌宠宿主无法承载这类素材，因此 JellyPet 提供一个独立的宿主壳：直接运行原版 `pet.js`，保留其骨骼、果冻着色器与全部表情，并在宿主侧补上窗口管理、Agent 状态联动和管理界面。

## 进程与页面

| 组成 | 位置 | 职责 |
|---|---|---|
| 主进程 | `src/main.js` | 透明置顶窗口、托盘、配置读写、状态 HTTP 服务、静态资源服务、素材诊断与导入、Hooks 管理、管理面板的 IPC |
| 宿主页 | `src/host.html` | 宠物窗口里的容器页：承载宠物页 iframe、转发光标与缩放、鼠标命中测试（透明区点击穿透）、应答宠物页的窗口协议 |
| 宠物页 | `pet/index.html` + `pet.js` | Kimi 原版宠物页（本地导入，不随仓库分发）。运行时由主进程注入 `widget-shim.js` 并对 `pet.js` 做轻量补丁 |
| 垫片 | `src/widget-shim.js` | 补齐原版依赖的 `window.DaimonWidget`，并实现拖动、贴边形变、气泡审批按钮、干活小动作、隐藏气泡等宿主侧行为 |
| 管理面板 | `src/settings.html` / `settings.js` | 外观、交互、Agent 配色、Agent Hooks、番茄钟、素材诊断 |
| 纯逻辑 | `src/core/*.js` | 配置、几何与吸附、会话状态机、Hook 事件文案与审批规则、蹦跳轨迹；全部有单元测试 |

宠物页由主进程内置的静态服务（默认 `127.0.0.1:19528`）提供。原版页面使用绝对路径 `/workspace/pet.json`、`/workspace/pet.js`，服务端把它们映射到素材目录。

## 数据流

1. **Agent 产生事件**：Claude Code、Codex、CodeBuddy 等在生命周期节点（提交提示词、调用工具、等待确认、结束……）调用已接入的钩子；Amp 则由插件监听事件。
2. **接入层上报**：`hooks/agent-state.sh` 读取钩子的 stdin JSON，推断状态并提取工具名与命令摘要，POST 到本机状态服务；Hermes、PI、Amp 的扩展直接 POST 同一个接口。
3. **主进程归并**：状态服务把事件交给会话状态机，按会话维护 `working / waiting / failed / idle`，计算整体状态、配色与混色，并通过 IPC 推送给宠物窗口、菜单栏图标与管理面板。
4. **宠物页呈现**：宿主页把状态以 `postMessage` 转给宠物页；原版页面据此切换表情和动画，垫片补上具体命令文案与审批按钮。
5. **审批原路返回**：需要确认的工具调用会让钩子挂起在 `POST /permission` 上；用户在气泡里点击后，决定沿同一条连接返回钩子，再由钩子输出给 Agent。

接口只监听 `127.0.0.1`，请求体上限 16 KB。

## 状态 HTTP 接口

默认端口 `19527`，被占用时自动回退到系统分配的空闲端口（管理面板会提示实际端口，外部钩子可用环境变量 `JELLYPET_PORT` 指向它）。

| 方法与路径 | 作用 |
|---|---|
| `POST /state` | 上报一个会话的状态 |
| `POST /permission` | 提交一次待审批的工具调用，连接会被持有直到有结果 |
| `POST /reset` | 把宠物窗口拉回默认位置 |
| `GET /health` | 健康检查：窗口是否存在、活跃会话数、实际端口、素材是否就绪 |
| `GET /sessions` | 当前所有会话的快照（调试用） |

```bash
curl -X POST http://127.0.0.1:19527/state \
  -d '{"state":"working","sessionId":"demo:1","agent":"Codex","title":"重构钩子","toolName":"Bash","detail":"npm test"}'
```

### `POST /state` 字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `state` | `working` \| `waiting` \| `failed` \| `idle` | 会话状态；缺省按 `idle` 处理 |
| `sessionId` | string | 会话标识；缺省时依次回退到 `id`、`agent`、`default` |
| `agent` | string | Agent 名称。与内置配色表同名（如 `Claude Code`、`Codex`、`CodeBuddy Code`、`Qoder`、`Trae`、`Amp`）时使用专属配色 |
| `title` | string | 会话标题（最多 64 字）；`fallbackTitle: true` 表示这只是个占位标题，不会覆盖已有的真实标题 |
| `toolName` / `detail` | string | 正在使用的工具与摘要（命令、文件名等），用于生成「运行 npm test」之类的气泡文案和对应的小动作 |
| `event` | string | 触发本次上报的钩子事件名（如 `PreToolUse`），用于判断审批是否已在别处处理 |
| `toolKey` | string | 同一次工具调用在 Pre/Post 事件里保持一致的键 |
| `text` / `progressText` | string | 直接指定气泡文案（最多 120 / 80 字） |
| `cwd` | string | 工作目录，用于生成回退标题 |
| `appBundleId` / `termProgram` / `itermSessionId` | string | 发起会话的终端或编辑器，点击气泡时据此切回 |
| `silent` | boolean | 与 `state: "idle"` 连用：静默结束，不触发收工动画 |

`idle` 的语义：会话此前处于忙碌状态时转为「已完成」并保留一段时间（用时会写在气泡里）；会话已经是「已完成」或不存在时则直接清除。因此同一次结束不要重复上报 `idle`。

### `POST /permission`

请求体与 `/state` 相同（至少带 `sessionId`、`toolName`、`detail`）。响应：

```json
{ "ok": true, "decision": "allow", "reason": "..." }
```

`decision` 为 `allow`、`deny` 或 `null`。返回 `null` 表示「交还给 Agent 自己的确认流程」，出现在：

- 用户在气泡里点了「去终端」，或切回了发起请求的终端；
- 等待超时（管理面板可选 30 秒～5 分钟）；
- 会话已经往下走（同一工具已完成、提交了新的提示词、回合结束）；
- 审批被配置为只展示（等待时间设为 0）、气泡被关闭，或该工具只能在终端里回答（`AskUserQuestion`、`ExitPlanMode`）。

JellyPet 没有运行时，钩子拿不到响应，什么都不输出，Agent 照常弹出自己的确认。

## 会话状态机

`src/core/sessions.js` 维护所有会话：

- 优先级：`waiting` > `failed` > `working`（Agent）> 番茄钟 > `completed`，决定气泡排序与整体状态。
- 活跃会话 10 分钟没有更新会被清除；「已完成」「失败」状态的气泡保留约 18 秒。
- 运行超过 1 分钟的任务结束时触发「收工」动画（蹦跳庆祝 + 星星眼）；3 秒以上的较短任务做一次眨眼跳跃；更短的不触发动画。
- 2–4 个不同 Agent 同时忙碌时，返回各自的配色用于身体混色；同一个 Agent 的多个会话只算一种颜色。
- `summarizeAgentState` 汇总所有 Agent 会话的整体状态（不含番茄钟与久坐提醒），用来切换菜单栏图标。

## 宿主协议

宠物页 → 宿主：

- `daimon-pet:runtime-ready`、`daimon-pet:interactive-region`、`daimon-pet:keyboard-focus`
- `daimon-pet:window-op`：`get-state`、`set-position`、`set-layout`、`set-anchor`、`set-dock-side`、`open-work`

宿主 → 宠物页：

- `daimon-pet:window-op-result`（应答，带 `id`）
- `daimon-pet:pointer`、`daimon-pet:display-scale`、`daimon-pet:anchor`、启动与关闭通知

状态来源：原版页面通过 `window.DaimonWidget.conversations.onStatusChange` 获取对话活动；`widget-shim.js` 补上这个 API，再把状态服务的数据喂进去。宿主扩展消息使用 `jellypet:` 前缀（`jellypet:status`、`jellypet:fx`、`jellypet:extra-regions` 等）。

「显示任务气泡」开关通过 `jellypet:fx` 的 `showBubbles` 字段下发：关闭时垫片给 `<html>` 加上 `jp-bubbles-off`，隐藏气泡、折叠按钮和清除条。原版页面的可点区域取自这些元素的 `getBoundingClientRect()`，隐藏后宽高为零，不再上报，气泡原来的位置也就不会挡住桌面点击。

## 素材的运行时补丁

`src/pet-assets.js` 在提供静态文件时对原版 `pet.js` 做基于锚点字符串的运行时补丁（旋转蚊香眼、弯月眯眼、动态换肤、混色着色器、贴边形变、哭唧唧接口等），并对 `index.html` 幂等地注入垫片与 `window.__jpHandle`。管理面板的「素材与诊断」会显示每个补丁的命中情况和素材文件的 SHA-256：原版素材升级导致锚点失配时，对应补丁会被跳过并给出提示，宠物页本身仍可运行。

## 数据与配置位置

| 内容 | 位置（macOS） |
|---|---|
| 配置 | `~/Library/Application Support/JellyPet/jellypet-config.json` |
| 导入的素材 | `~/Library/Application Support/JellyPet/pet/` |
| Hooks 备份（每个 Agent 保留最近 20 份） | `~/Library/Application Support/JellyPet/hooks-backups/` |

## 环境变量

| 变量 | 作用 |
|---|---|
| `JELLYPET_PORT` | 状态服务端口，默认 `19527`；钩子脚本与 Amp 插件也读取它 |
| `JELLYPET_WEB_PORT` | 静态服务端口，默认 `19528` |
| `JELLYPET_PET_DIR` | 指定素材目录（测试与开发用） |
| `JELLYPET_ALLOW_MULTI_INSTANCE` | 设为 `1` 允许多实例（默认单实例锁） |
| `JELLYPET_AGENT` | 钩子脚本在命令行没有给出 Agent 名时使用的默认名称 |

## 命令行参数（源码运行）

```bash
./node_modules/.bin/electron . --capture /tmp/a.png --state working   # 自检截图，7 秒后退出
./node_modules/.bin/electron . --dev-script ./x.js                    # 页面就绪后把内部 API 交给脚本，跑完退出
```

`--dev-script` 供截图和手动验证使用，仅在未打包时生效；`npm run docs:screenshots` 就是基于它截取管理面板。
