<p align="center">
  <img src="docs/images/banner.png" alt="JellyPet 果冻：让 AI 编程 Agent 的工作状态，变成桌面上的一只果冻" width="860">
</p>

<p align="center">
  <a href="https://github.com/Yarrow-Cai/jellypet/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Yarrow-Cai/jellypet/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="平台：macOS 13+" src="https://img.shields.io/badge/platform-macOS%2013%2B-lightgrey">
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45-47848f">
</p>

# JellyPet（果冻）

JellyPet 是一个 macOS 桌面宠物：在透明置顶的窗口里放一只 3D 果冻，实时反映你正在使用的 AI 编程 Agent 的状态——思考、执行命令、等待确认、出错——并且可以直接在气泡里处理权限确认。

它支持 Claude Code、Codex、CodeBuddy Code、Qoder CLI、Trae、Amp 等 12 个 Agent，一键接入、可回滚。所有通信都在本机（`127.0.0.1`）完成。

> 宠物素材来自 Kimi Work 内置的 3D 桌宠，版权归 Kimi / 月之暗面所有，**不随本仓库分发**。首次启动时从本机已安装的 Kimi Work 导入，详见[素材与版权](#素材与版权)。

## 特性

- **状态一目了然**：待机、干活中、等你确认、出错了四种状态对应不同的表情与动作。气泡里写出具体在做什么，例如「运行 npm test」「想运行：rm -rf build」。
- **12 个 Agent 一键接入**：在管理面板里接入、卸载、修复、回滚。接入前自动备份，配置无法解析时拒绝修改，并保留你自己的钩子。
- **在气泡里处理权限确认**（Claude Code）：允许 / 拒绝 / 去终端，危险命令标红并需要二次确认；切回终端或超时会自动交还给终端。
- **专属配色与多 Agent 混色**：每个 Agent 一个果冻颜色，多个 Agent 同时工作时颜色在身体里流动混合。
- **点击气泡回到对应终端**：激活发起会话的终端或编辑器，iTerm2 可以精确到具体的会话。
- **菜单栏图标随状态变化**：窗口被隐藏时，也能在菜单栏看到 Agent 是否在工作、是否在等你。
- **可以关闭气泡**：「显示任务气泡」开关，关闭后宠物仍用表情、颜色和声音反馈。
- **桌面宠物该有的**：贴边吸附、倒挂钟摆、蹦跳移动、番茄钟与久坐提醒、轻量音效。

## 效果

![四种状态的示意图](docs/images/states.png)

*示意图：用 JellyPet 原创的吉祥物绘制，用来说明各个状态与气泡的样子；实际显示的宠物形象取决于你导入的素材。*

![管理面板](docs/images/settings.png)

![菜单栏图标的四种状态](docs/images/menubar.png)

![每个 Agent 的专属配色](docs/images/agents.png)

## 安装

**系统要求**：macOS 13 及以上，Apple 芯片与 Intel 均可。

1. 在 [Releases](https://github.com/Yarrow-Cai/jellypet/releases) 下载与你的芯片对应的安装包：Apple 芯片选 `JellyPet-<版本>-arm64.dmg`，Intel 选 `JellyPet-<版本>-x64.dmg`。
2. 打开 DMG，把 JellyPet 拖进「应用程序」。
3. 首次打开：当前安装包尚未签名和公证，macOS 会提示无法验证开发者。在「系统设置 → 隐私与安全性」中点击「仍要打开」，或在终端执行：

   ```bash
   xattr -dr com.apple.quarantine /Applications/JellyPet.app
   ```

4. 如果没有检测到宠物素材，首次启动会自动打开「素材与诊断」页。请确认已在 Kimi Work 桌面客户端里启用过一次内置桌宠，然后点击「自动搜索 Kimi Work 素材」，再点「导入并启用」。素材会复制到应用数据目录。

也可以[从源码构建](#开发与打包)。

## 快速开始

1. 点击菜单栏的 JellyPet 图标，选择「管理面板…」（也可以在宠物上右键，或按 `⌘,`）。
2. 在「Agent Hooks」页，对你在用的 Agent 点击「一键接入」。接入前会自动备份原配置，之后随时可以「回滚」。
3. 新开一个 Agent 会话，向它提个问题，桌宠就会开始反应。部分 Agent 有额外步骤：Trae CLI 首次启动要信任钩子，Trae IDE 要确认已启用 Hooks，详见 [Agent 接入](docs/agents.md)。

不想看到气泡：在管理面板「外观与交互」里关闭「显示任务气泡」，或使用菜单栏菜单里的「显示气泡」。

## 支持的 Agent

| Agent | 写入位置 |
|---|---|
| Claude Code（支持气泡审批） | `~/.claude/settings.json` |
| Codex CLI | `~/.codex/hooks.json` |
| CodeBuddy Code | `~/.codebuddy/settings.json` |
| Qoder CLI | `~/.qoder/settings.json` |
| Trae CLI（`traecli`） | `~/.trae/cli/hooks.json` |
| Trae IDE | `~/.trae/hooks.json` |
| Amp | `~/.config/amp/plugins/jellypet-status.ts`（TypeScript 插件） |
| Kimi Code | `~/.kimi-code/config.toml`（独立区块） |
| MiniMax Code | `~/.minimax/hooks.json` |
| Hermes Agent | `~/.hermes/hooks/jellypet/` |
| PI Agent | `~/.pi/agent/extensions/jellypet-status.ts` |
| Antigravity | `~/.gemini/config/hooks.json` |

各个 Agent 监听的事件、状态映射、注意事项，以及如何接入新的 Agent，见 [docs/agents.md](docs/agents.md)。任何能执行命令或发 HTTP 请求的工具也可以[手动接入](#本机接口)。

## 配置

在管理面板里修改，配置保存在 `~/Library/Application Support/JellyPet/jellypet-config.json`。

| 选项 | 默认 | 说明 |
|---|---|---|
| 大小 | 100% | 75% / 100% / 125% / 150%，窗口与宠物同步缩放 |
| 待机皮肤 | 经典蓝 | 经典蓝、薄荷绿、樱花粉、落日橙、流光紫 |
| 窗口置顶 | 开 | 始终浮在其他窗口之上 |
| 显示任务气泡 | 开 | 关闭后不再弹出气泡（含番茄钟与久坐提醒）；气泡审批直接交还终端 |
| Agent 专属配色 / 多 Agent 混色 | 开 | 每个 Agent 的主色可以单独修改 |
| 气泡审批等待 | 60 秒 | 0（只显示不拦截）、30、60、120、300 秒 |
| 贴边吸附 | 开 | 松手时自动贴到最近的屏幕边 |
| 自动蹦跳移动 | 开 | 平地蹦跳、跳上墙、贴墙跳、跳下来 |
| 沿边自动爬行 | 开 | 贴边时沿屏幕边缘慢爬 |
| 空闲小动作 | 开 | 偶尔东张西望，倒挂时荡一荡 |
| Q 弹音效 | 开 | 点击、任务完成、等待时的轻音效 |
| 点击穿透 | 开 | 透明区域不挡桌面 |
| 贴边留白 | 45px | 0 / 45 / 90px，越大越不裁动画 |
| 开机自启 | 关 | |
| 久坐提醒 | 关 | 30 / 45 / 60 分钟 |

窗口被拖出屏幕时有位置看门狗，自动拉回；也可以用菜单栏菜单里的「重置位置」。各行为的细节见 [docs/behaviors.md](docs/behaviors.md)。

## 本机接口

JellyPet 在 `127.0.0.1:19527` 提供一个本机 HTTP 接口，任何程序都可以用它驱动宠物：

```bash
curl -X POST http://127.0.0.1:19527/state -d '{"state":"working","agent":"My Agent","title":"重构钩子"}'
curl -X POST http://127.0.0.1:19527/state -d '{"state":"waiting","agent":"My Agent","text":"需要你确认"}'
curl -X POST http://127.0.0.1:19527/state -d '{"state":"idle","agent":"My Agent"}'
```

`state` 取 `working`（正在思考）、`waiting`（等你确认）、`failed`（任务中断）、`idle`（只留宠物）。端口被占用时会自动回退，实际端口显示在管理面板里，也可以用环境变量 `JELLYPET_PORT` 指定。完整的字段与审批协议见 [docs/architecture.md](docs/architecture.md)。

## 工作原理

![架构图](docs/images/architecture.png)

Agent 的钩子（或 Amp 插件）把事件上报给本机的状态服务，主进程里的会话状态机归并出整体状态，再推送给宠物窗口、菜单栏图标和管理面板；需要确认的工具调用则让钩子挂起，等你在气泡里点击后原路返回决定。宠物页本身是 Kimi 的原版 Three.js 页面，由宿主壳加载并补齐它依赖的接口。详见 [docs/architecture.md](docs/architecture.md)。

## 开发与打包

需要 macOS 与 Node.js 22 及以上。

```bash
npm install
npm start               # 启动（没有素材时自动进入导入向导）
npm run check           # JS 语法检查
npm test                # 单元测试
npm run test:smoke      # Electron 冒烟测试
```

`npm test` 包含 Amp 插件的测试，它让 Node 直接运行 `.ts` 文件（Node 22.18+ 默认支持），更老的版本会自动跳过那一组。

开发模式下，宠物素材放在 `pet/` 目录，见 [pet/README.md](pet/README.md)。

### 打包

```bash
npm run pack:mac            # 未签名的 .app 目录包（arm64 + x64），输出到 dist/
npm run dist:mac:unsigned   # 未签名的 DMG + ZIP（arm64 + x64）
npm run dist:mac            # 签名 + 公证
```

签名与公证需要本机的 Developer ID 证书和凭据：

- 签名：`CSC_LINK`、`CSC_KEY_PASSWORD`（或钥匙串里已安装 `Developer ID Application` 证书）
- 公证：`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（或 `APPLE_API_KEY`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`）

安装包不包含 Kimi 的原始素材，Hook 脚本会被解包到 `app.asar.unpacked/`。CI 会检查这两点。

### 品牌资源与文档插图

图标、菜单栏图标和文档插图都由 `design/` 里的矢量源生成，不需要设计软件：

```bash
npm run icons               # App 图标（.icns）、菜单栏图标、DMG 背景
npm run docs:images         # 横幅、状态示意图、配色一览、架构图
npm run docs:screenshots    # 管理面板的真实截图（需要本地有宠物素材）
```

### 项目结构

```text
jellypet/
├── src/
│   ├── main.js              主进程：窗口、托盘、配置、状态服务、素材导入、管理面板 IPC
│   ├── host.html            宠物窗口的宿主页：iframe、命中测试、协议应答
│   ├── widget-shim.js       注入宠物页：DaimonWidget 垫片、拖动、贴边形变、气泡审批、小动作
│   ├── pet-assets.js        素材诊断与导入，对原版 pet.js 的运行时补丁
│   ├── hooks-manager.js     12 个 Agent 的接入 / 卸载 / 修复 / 备份 / 回滚
│   ├── settings.html / .js  管理面板
│   └── core/                纯逻辑：配置、几何、会话状态机、Hook 事件规则、蹦跳轨迹
├── hooks/
│   ├── agent-state.sh       所有 shell 钩子共用的入口
│   └── jellypet-amp-plugin.ts   Amp 插件模板
├── assets/                  菜单栏图标（模板图，4 种状态 × @1x / @2x）
├── build/                   打包资源：App 图标、DMG 背景、entitlements
├── design/                  品牌与图标的矢量源文件
├── docs/                    文档与插图
├── scripts/                 构建脚本：语法检查、图标、文档插图与截图
├── test/                    单元测试与 Electron 冒烟测试
└── pet/                     Kimi 原始素材（本地放置，不入库）
```

## 常见问题

**桌宠没有反应。** 先确认 JellyPet 在运行（菜单栏有图标），`curl http://127.0.0.1:19527/health` 能返回 `"ok": true`。再确认对应 Agent 在「Agent Hooks」页显示「已接入」，并且是在接入之后新开的会话。

**Trae CLI 的钩子没有触发。** 新写入的钩子需要在 `traecli` 里信任：首次启动时在提示里选「信任」，或在会话里用 `/hooks` 查看和启用。

**提示端口被占用。** JellyPet 会自动回退到空闲端口。shell 钩子在运行时读取环境变量 `JELLYPET_PORT`，让它指向面板上显示的端口即可；Hermes、PI 和 Amp 的扩展在接入时把端口写进了文件，端口变化后在「Agent Hooks」页重新接入一次。

**看不到宠物了。** 用菜单栏菜单里的「重置位置」，或 `curl -X POST http://127.0.0.1:19527/reset`。

**如何完全卸载。** 在「Agent Hooks」页卸载各个已接入的 Agent（只移除 JellyPet 写入的条目，其余配置不动），退出并删除 App，再删除 `~/Library/Application Support/JellyPet`。

## 素材与版权

JellyPet 只包含宿主壳、Agent 联动与管理工具，**不包含也不分发** Kimi Work 内置桌宠的原始素材（`pet.js`、`pet.json`、`index.html`），其版权归 Kimi / 月之暗面所有，仅供个人在本机使用，请勿重新分发或提交到公开仓库。`.gitignore` 已排除 `pet/` 下的这些文件，安装包也不包含它们。

本项目与 Kimi、月之暗面，以及文中提到的各 Agent 的厂商没有隶属或背书关系，相关名称和商标归各自所有者。

应用图标、菜单栏图标、吉祥物和本文档的插图是本项目原创的矢量图（源文件在 `design/`），与上述素材无关。

## 状态与路线图

已完成：

- [x] 宿主壳：透明置顶窗、点击穿透、拖动、贴边吸附与倒挂钟摆、蹦跳移动
- [x] Agent 联动：12 个 Agent 的一键接入、气泡里的具体命令、点击回到终端、Claude Code 气泡审批、干活小动作、哭唧唧与收工动画、多 Agent 混色
- [x] 管理面板：外观、配色、番茄钟与久坐提醒、素材导入向导与兼容诊断、显示任务气泡开关
- [x] 菜单栏图标随状态变化，原创的 App 图标与 DMG
- [x] 单元测试、Electron 冒烟测试、GitHub Actions CI、macOS 打包（DMG / ZIP）

计划中：

- [ ] 正式签名与 Apple 公证（需要 Developer ID 证书与公证凭据）

## 许可

尚未指定开源许可证（`package.json` 中为 `UNLICENSED`），保留所有权利。如需复用代码，请先通过 Issue 联系。
