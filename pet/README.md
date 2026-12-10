# pet/ 目录（不入库）

这里放 Kimi Work 内置桌宠的原始素材，**版权归 Kimi / 月之暗面**，仅供本地个人使用，
不随仓库分发，因此 `.gitignore` 已排除 `pet/*.js|*.json|*.html`。

## 1. 需要准备的三个文件

| 文件 | 说明 |
|---|---|
| `pet.js` | Three.js 运行时（约 640 KB，自包含，无外链贴图/模型） |
| `pet.json` | 清单：`{"id":"kimi","renderer":"three","three":{"file":"pet.js","scene":"kimi-jelly"}}` |
| `index.html` | 宠物页，需做两处轻量接入（见下文第 3 步） |

## 2. 如何从本机 Kimi Work 获取原始素材

1. 安装并登录 **Kimi Work** 桌面客户端，在客户端内启用一次内置桌宠（确保素材已释放到本地）。
2. 在本机用户数据目录中找到对应的 widget 工作区（以 macOS 为例，通常位于 `~/.kimi-work/` 或 Kimi Work 应用数据目录下的 `daimon-share/daimon/agents/main/blueprint/widgets/<widget-id>/workspace/`）：
   ```bash
   # 快速定位本机已释放的 pet.js / pet.json / index.html
   find ~ -maxdepth 8 -name "pet.json" -path "*widgets*" 2>/dev/null
   ```
3. 将找到目录里的 `pet.js`、`pet.json`、`index.html` 复制到本项目的 `pet/` 目录下。

## 3. 对 `pet/index.html` 的两处本地接入

将 `index.html` 复制到 `pet/index.html` 后，做以下两处小改动即可与宿主壳对接（`pet.js` 无需修改）：

1. 在 `</head>` 之前注入宿主垫片脚本：
   ```html
   <script src="../src/widget-shim.js"></script>
   ```
2. 在 `pet/index.html` 挂载 `threePetHandle` 之后，将其挂到全局以便宿主转发光标、换肤与动画控制：
   ```js
   window.__jpHandle = threePetHandle;
   ```

完成后执行 `npm install && npm start` 即可启动。请仅在个人设备本地使用，切勿将原始素材重新分发或提交至公开仓库。
