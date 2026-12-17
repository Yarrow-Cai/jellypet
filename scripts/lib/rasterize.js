// 在 Electron 主进程里把 SVG 栅格化成带透明通道的 PNG：借 Chromium 的 canvas，不需要额外依赖。
// 只给 scripts/ 里的构建脚本用（图标 / 菜单栏图标 / 文档插图），不进安装包。
const { BrowserWindow } = require('electron');

// 在页面里执行：把 SVG 画到 w×h 的画布上（SVG 是矢量，按目标尺寸重新渲染，小尺寸也清晰）
function renderInPage(svg, w, h) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('SVG 解码失败'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

async function createRasterizer() {
  const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { sandbox: true } });
  await win.loadURL('data:text/html;charset=utf-8,<meta charset="utf-8"><body></body>');
  return {
    /** SVG 字符串 → PNG Buffer（width × height 像素，高度缺省与宽度相同） */
    async png(svg, width, height = width) {
      const dataUrl = await win.webContents.executeJavaScript(
        `(${renderInPage.toString()})(${JSON.stringify(svg)}, ${width}, ${height})`
      );
      return Buffer.from(dataUrl.split(',')[1], 'base64');
    },
    close() {
      if (!win.isDestroyed()) win.destroy();
    }
  };
}

module.exports = { createRasterizer };
