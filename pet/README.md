# pet/ 目录（不入库）

这里放 Kimi Work 内置桌宠的原始素材，**版权归 Kimi / 月之暗面**，仅供本地个人使用，
不随仓库分发，因此 `.gitignore` 已排除 `pet/*.js|*.json|*.html`。

本地需要三个文件：

| 文件 | 说明 |
|---|---|
| `pet.js` | Three.js 运行时（约 640 KB，自包含，无外链贴图/模型） |
| `pet.json` | 清单：`{"id":"kimi","renderer":"three","three":{"file":"pet.js","scene":"kimi-jelly"}}` |
| `index.html` | 宠物页。需在 `</head>` 前注入 `<script src="../src/widget-shim.js"></script>`，并在挂载处暴露 `window.__jpHandle = threePetHandle` |

素材来源：Kimi Work 应用的 daimon widget 工作区
（`daimon-share/daimon/agents/main/blueprint/widgets/<widget-id>/workspace/`），
请自行从已安装的客户端中取用，不要重新分发。
