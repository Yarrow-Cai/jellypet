# JellyPet（果冻）

给 **Kimi 的 Three.js 3D 桌宠**套一个独立宿主壳：透明置顶窗、可拖动、可随 Agent 状态变化。

> 宠物素材来自 Kimi Work 内置宠物（`pet.json` → `renderer: "three"`，场景 `kimi-jelly`），
> 版权归 Kimi / 月之暗面所有，仅本地使用，**不随仓库分发**（见 `.gitignore`）。

## 原始素材获取（必读）

本项目仅包含独立桌面宿主壳、Agent Hooks 管理与交互增强代码，**不包含** Kimi 原始宠物素材。

### 方式一：首次启动向导一键导入（推荐）

启动应用后若未检测到素材，会自动打开**管理面板 → 素材与诊断**页：
1. 确保已在 **Kimi Work** 桌面客户端启用过一次内置桌宠。
2. 点击 **自动搜索 Kimi Work 素材**（或 **手动选择目录导入…**）。
3. 点击 **导入并启用**，宿主会自动把素材复制到应用数据目录（`userData/pet/`）、补齐垫片并检查 `pet.js` 补丁兼容度。

### 方式二：手动复制到本地 `pet/`（开发模式）

完整说明见 [`pet/README.md`](pet/README.md)：
1. 安装并打开 **Kimi Work** 桌面客户端，启用一次内置桌宠，让客户端将素材释放到本地。
2. 在本机查找已释放的 `workspace/` 目录（通常位于 `daimon-share/daimon/agents/main/blueprint/widgets/<widget-id>/workspace/`）：
   ```bash
   find ~ -maxdepth 8 -name "pet.json" -path "*widgets*" 2>/dev/null
   ```
3. 将其中的 `pet.js`、`pet.json`、`index.html` 复制到本项目的 `pet/` 目录（服务端已支持动态注入 `widget-shim.js` 与 `window.__jpHandle`，也可按 `pet/README.md` 手动接入）。

> `pet.js` 文件本身无需手动修改，旋转蚊香头晕、弯月眯眯眼、动态换肤与史莱姆爬行形变均由主进程在提供静态服务时做运行时轻补丁，并在「素材与诊断」页显示命中情况与 SHA-256。

## 为什么不用现成宿主

| 宿主 | 能不能装下这只宠物 |
|---|---|
| Clawd on Desk | ❌ 主题只吃图片/SVG，装不下 WebGL 场景 |
| Petdex / Codex Pet | ❌ 只认 8×11 精灵图 |
| Live2D 宿主 | ❌ 模型格式不同 |
| **JellyPet（本项目）** | ✅ 直接跑原版 `pet.js`，骨骼/果冻着色器/情绪全保留 |

## 它复用了原版协议（`pet.js` 一行未改）

宠物页 → 宿主：
- `daimon-pet:runtime-ready`、`daimon-pet:interactive-region`、`daimon-pet:keyboard-focus`
- `daimon-pet:window-op`：`get-state` / `set-position` / `set-layout` / `set-anchor` / `set-dock-side` / `open-work`

宿主 → 宠物页：
- `daimon-pet:window-op-result`（应答，带 `id`）
- `daimon-pet:pointer`、`daimon-pet:display-scale`、`daimon-pet:anchor`、boot / shutdown

状态来源：原版通过 `window.DaimonWidget.conversations.onStatusChange` 拿对话活动，
本项目用 `src/widget-shim.js` 补上这个 API，再把本地状态口的数据喂进去。

## 目录

```
jellypet/
├── src/
│   ├── main.js              主进程：窗口 / 拖动 / 吸附 / 托盘 / 管理面板 / 状态口
│   ├── preload.js           宠物窗 bridge（bounds / dragBy / snap / 光标 / 偏移）
│   ├── host.html            容器页：iframe + 宿主协议应答 + 命中测试
│   ├── widget-shim.js       注入宠物页：DaimonWidget 仿真 + 拖动 + 贴边形变 + 审批按钮 + 墩墩/钟摆/小动作
│   ├── pet-assets.js        素材诊断 + 对原版 pet.js 的运行时补丁（混色着色器 / 身体形变 / 哭唧唧接口）
│   ├── core/                纯逻辑（配置 / 几何 / 会话状态机 / hook 事件文案与审批规则 / 蹦跳轨迹），全部有单测
│   ├── settings.html/js     管理面板（外观 / 交互 / 状态测试 / 窗口）
│   └── settings-preload.js  管理面板 bridge
├── assets/trayTemplate*.png 菜单栏果冻图标（单色模板图，18px + @2x）
├── hooks/agent-state.sh     状态钩子（Claude / Codex JSON 或裸参）
├── pet/                     Kimi 原始素材（本地放，不入库，见 pet/README.md）
└── package.json
```

## 管理面板

三种入口，都进同一个面板：

- 菜单栏 JellyPet 图标（点击 / 右键）→「管理面板…」
- 宠物窗口右键 →「管理面板…」，或 `⌘,`
- 应用菜单 JellyPet →「管理面板…」

面板里能改：**大小 75/100/125/150%**、**窗口置顶**、**贴边吸附开关**、**点击穿透开关**、**开机自启**，
还能直接切 **idle / working / waiting / failed** 看效果，以及重置位置、隐藏显示、退出。

配置落在 Electron 的 `userData` 目录（macOS：`~/Library/Application Support/JellyPet/jellypet-config.json`），重启保留。
窗口被甩出屏幕时另有看门狗：每 2 秒检查球体可见比例，低于 35% 自动拉回；也可 `POST http://127.0.0.1:19527/reset`。

## Agent 联动

钩子把每个事件（`UserPromptSubmit` / `PreToolUse` / `PostToolUse` / `PermissionRequest` / `Notification` / `Stop`…）连同工具名、命令摘要、
所在终端（`__CFBundleIdentifier` / `TERM_PROGRAM` / `ITERM_SESSION_ID`）一起报给桌宠：

- **气泡写具体的事**：干活时显示「运行 npm test」「编辑 src/main.js」，要确认时显示「想运行：rm -rf build」或 Agent 想问的问题。
- **点气泡回到那个终端**：按上报的 bundle id 激活对应 App；iTerm2 精确选中发起的那个 session，VS Code / Cursor 等编辑器打开对应项目窗口。
- **在气泡里允许 / 拒绝**（Claude Code）：`PermissionRequest` 钩子把请求挂到 `POST /permission`，气泡里出现「允许 / 拒绝 / 终端」和倒计时。
  - 危险命令（`rm -rf`、`sudo`、`git push --force`、`curl | sh`…）标红，「允许」要点两次。
  - 你切回发起请求的终端、点了「终端」、等待超时（管理面板可选 30 秒～5 分钟，或关闭只显示），或会话已经往下走，都会把决定交还终端原生确认。
  - JellyPet 没开时钩子什么都不输出，Claude Code 照常弹自己的确认。
  - 只能在终端回答的（`AskUserQuestion`、`ExitPlanMode`）只显示内容、不给按钮。
- **干活小动作**（限频 7 秒一次）：敲命令时细碎抖动、改代码时三角眼、读文件时眼睛左右扫、联网时星星眼、派子任务时墩一下。
- **哭唧唧**：等你确认超过 45 秒（最多 3 次）、任务失败、在气泡里点了拒绝。
- **收工**：超过 1 分钟的长任务结束时墩墩三连 + 星星眼；短任务眨眼跳一下。
- **多 Agent 混色**：2–4 个不同 Agent 同时在跑时，它们的颜色在身体里沿涡旋带流动混合（生气时让位给红色）。每个 Agent 的主色可在管理面板里改，边缘色和光晕自动推算。

已经接过 Claude Code 钩子的，升级后在「Agent Hooks」页会看到「需更新 · 支持气泡审批」，点「修复」即可（补上 `PostToolUse`，并把 `PermissionRequest` 换成审批桥）。

## 跑起来

```bash
npm start                       # 正常起窗口（无素材时自动进入导入向导）
npm run check                   # JS 语法检查
npm test                        # 核心单测（配置 / 几何吸附 / 会话状态机 / 素材诊断 / Hooks 备份回滚 / 审批与混色 / 蹦跳轨迹）
npm run test:smoke              # Electron 冒烟测试（测试替身 + 端口冲突回退 + 气泡审批往返）
./node_modules/.bin/electron . --capture /tmp/a.png --state working   # 自检截图（7 秒后退出）
./node_modules/.bin/electron . --dev-script ./x.js   # 源码模式：页面就绪后把内部 API 交给脚本（截图 / 触发动作），跑完退出
```

### macOS 打包（不含 Kimi 原始素材）

```bash
npm run pack:mac                # 构建未签名 .app 目录包（arm64 + x64，输出到 dist/）
npm run dist:mac:unsigned       # 构建未签名 DMG + ZIP（arm64 + x64）
```

如需构建**签名 + Apple 公证**版本，请先配置 Apple Developer ID 证书与公证凭据环境变量后执行 `npm run dist:mac`：
- 签名：`CSC_LINK`、`CSC_KEY_PASSWORD`（或本机钥匙串已安装 `Developer ID Application` 证书）
- 公证：`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（或 `APPLE_API_KEY`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`）

- **透明区点击穿透**：只有宠物本体（运行时上报的真实 bounds）和任务气泡接管鼠标，其余区域不挡桌面
- **只在球上拖动**：球外按下不会移动窗口；右键弹管理菜单（重置位置 / 重载 / 置顶 / 退出）
- **按住 ⌥ 拖动**移动窗口
- 状态口在 `127.0.0.1:19527`，宠物页由内置静态服务在 `127.0.0.1:19528` 提供
  （原版页面用绝对路径 `/workspace/pet.json`、`/workspace/pet.js`，服务端已映射到 `pet/`）

```bash
curl -X POST http://127.0.0.1:19527/state -d '{"state":"working"}'
curl -X POST http://127.0.0.1:19527/state -d '{"state":"waiting"}'
curl -X POST http://127.0.0.1:19527/state -d '{"state":"failed"}'
curl -X POST http://127.0.0.1:19527/state -d '{"state":"idle"}'
```

状态映射：`working` → 气泡「正在思考…」；`waiting` → 需确认；`failed` → 「任务已中断」；`idle` → 只留宠物。
钩子脚本：`hooks/agent-state.sh working|waiting|failed|idle`（也支持从 Claude/Codex hook 的 stdin JSON 自动推断）；
`hooks/agent-state.sh permission "Claude Code"` 是审批桥：POST `/permission` 后一直等，拿到决定就按 Claude Code `PermissionRequest` 的格式输出 `allow` / `deny`。

## 贴边吸附怎么做的

0. **macOS 会把窗口夹在屏幕内**（y 最小 = 工作区顶，横向最多探出 ~86px），所以光挪窗口，球永远够不到上边。
   横向撞到系统限制后，剩余位移转成**内容偏移**（iframe translate），宠物继续跟着手走；偏移量在回到可移动区域时又「还」给窗口，视觉上无跳变。
   纵向往上则用原版的 `daimon-pet:anchor` 协议把宠物**在页面里抬高**（lift），窗口停在工作区顶，球顶刚好贴住菜单栏下沿；往下拖时先把抬高量还回去再动窗口。
   倒挂在顶边时不爬行，改成**钟摆**：落定、被点一下、或空闲时荡一荡（贴边剪切 `dockRock` 做衰减摆动，挂点不动）。
1. 松手时按**球体真实 bounds**（渲染层 `getBodyBounds()` 上报，不是硬编码估算）到屏幕四边的距离判边，阈值 60px，所以窗口可以探出屏幕、球正好抵住边。
2. 窗口缓动滑过去（每 14ms 一步、三次方缓出），不是瞬移。
3. 形变走宠物自带的 `debugSlimeOverride({ax, ay, blend})`（注意纵向符号要取反：贴顶传 `ay: +1` 才是平顶） —— 这正是它内部 tick 里 `setEdgeStick` 的入口，
   把圆形压成贴边的梯形；拖动开始时传 `null` 复位。
4. 落定 260ms 后播一次原生 `jump` 动画。

> 注：宠物自己的 dock 状态机（`pollFree → beginGlide → docked`）还没喂通，所以贴边状态由宿主驱动，
> 不是它自己走进去的。真机若要更细腻的下滑/爬边，仍需把悬停轮询补上。

## 史莱姆蹦跳移动

放下后歇几秒，它会自己蹲跳着走（管理面板「自动蹦跳移动」，默认开）：

- **平地蹦跳**：蓄力压扁 → 起跳拉长、往前倾 → 落地压扁回弹，连跳 2–5 下再歇一会；走到屏幕边就掉头。
- **跳上墙**：靠近左右边时斜跳上去贴住。
- **贴墙跳**：在墙上先松开变圆，弹离墙面一点，沿墙往上或往下跳一段再贴回去。
- **跳下来**：从墙上蹬开、或从顶上松手，按重力落到底边，重重「墩」一下再贴住。
- 沿边爬行（另一个开关）和蹦跳轮流出现；倒挂在顶上时多半荡钟摆，偶尔松手掉下来。
- 鼠标悬停、拖动、有 Agent 等你确认时原地不动；超过 1 分钟的长任务结束时蹦几步庆祝。

实现：轨迹与「下一步做什么」是 `src/core/locomotion.js` 里的纯函数（有单测）；主进程按帧沿轨迹挪窗口（顶边照样用 lift），
渲染层按同一组蓄力 / 腾空 / 落地时长做形变，贴着的那一面在压扁时保持不动。

## 里程碑

- [x] 宿主骨架：窗口、iframe、window-op 应答、状态口、⌥ 拖动
- [x] 实机跑通 3D 渲染 + 四种状态切换 + 多会话并发气泡与完成耗时停留
- [x] 透明区点击穿透 + 指针事件回灌（`daimon-pet:pointer`）
- [x] 贴边吸附 + 史莱姆蠕动爬行（含眼睛跟随与气泡安全区防裁切）
- [x] 托盘菜单 / 开机自启 / 5 套待机皮肤 / Agent 专属配色 / Q 弹音效 / 番茄钟与久坐提醒
- [x] 10 种表情完整支持（含旋转蚊香眼头晕、弯月眯眯眼等）
- [x] 一键 Agent Hooks 管理面板（Claude Code / Hermes / Kimi Code / PI / Antigravity / MiniMax Code / Codex，含严格 JSON 校验、独立备份与回滚）
- [x] 素材自动搜索、导入向导、兼容诊断（Doctor）、单实例锁与端口冲突回退
- [x] 单元测试 + Electron 冒烟测试 + GitHub Actions CI + macOS 打包配置（DMG / ZIP，排除版权素材并解包 Hook 脚本）
- [x] Agent 联动：气泡显示具体命令/问题、点气泡回到对应终端、Claude Code 气泡审批（允许 / 拒绝 / 交还终端）、工具小动作
- [x] 哭唧唧（久等 / 失败 / 被拒）、史莱姆墩墩、顶边吸附 + 倒挂钟摆、空闲小动作
- [x] 多 Agent 混色流动着色器 + 管理面板 Agent 取色与混色预览
- [x] 史莱姆蹦跳移动：平地蹦跳、跳上墙、贴墙跳、从墙上 / 顶上跳下来，与沿边爬行统一调度
- [ ] 正式签名与 Apple 公证（需本机 Developer ID 证书与公证凭据）
