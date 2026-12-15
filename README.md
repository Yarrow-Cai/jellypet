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
│   ├── widget-shim.js       注入宠物页：DaimonWidget 仿真 + 拖动 + 贴边形变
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

## 跑起来

```bash
npm start                       # 正常起窗口（无素材时自动进入导入向导）
npm run check                   # JS 语法检查
npm test                        # 核心单测（配置 / 几何吸附 / 会话状态机 / 素材诊断 / Hooks 备份回滚）
npm run test:smoke              # Electron 冒烟测试（使用自制测试替身 + 端口冲突回退）
./node_modules/.bin/electron . --capture /tmp/a.png --state working   # 自检截图（7 秒后退出）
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
钩子脚本：`hooks/agent-state.sh working|waiting|failed|idle`（也支持从 Claude/Codex hook 的 stdin JSON 自动推断）。

## 贴边吸附怎么做的

0. **macOS 会把窗口夹在屏幕内**（y 最小 = 工作区顶，横向最多探出 ~86px），所以光挪窗口，球永远够不到上边。
   现在窗口撞到系统限制后，剩余位移转成**内容偏移**（iframe translate），宠物继续跟着手走；偏移量在回到可移动区域时又「还」给窗口，视觉上无跳变。
1. 松手时按**球体真实 bounds**（渲染层 `getBodyBounds()` 上报，不是硬编码估算）到屏幕四边的距离判边，阈值 60px，所以窗口可以探出屏幕、球正好抵住边。
2. 窗口缓动滑过去（每 14ms 一步、三次方缓出），不是瞬移。
3. 形变走宠物自带的 `debugSlimeOverride({ax, ay, blend})`（注意纵向符号要取反：贴顶传 `ay: +1` 才是平顶） —— 这正是它内部 tick 里 `setEdgeStick` 的入口，
   把圆形压成贴边的梯形；拖动开始时传 `null` 复位。
4. 落定 260ms 后播一次原生 `jump` 动画。

> 注：宠物自己的 dock 状态机（`pollFree → beginGlide → docked`）还没喂通，所以贴边状态由宿主驱动，
> 不是它自己走进去的。真机若要更细腻的下滑/爬边，仍需把悬停轮询补上。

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
- [ ] 正式签名与 Apple 公证（需本机 Developer ID 证书与公证凭据）
