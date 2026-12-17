// 生成应用图标、菜单栏图标和 DMG 背景。源文件在 design/，产物提交进仓库（build/、assets/）。
//   npm run icons          （需要 macOS：.icns 用系统自带的 iconutil 生成）
// 用 Electron 自带的 Chromium 把 SVG 栅格化，不需要额外依赖。
const { app } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createRasterizer } = require('./lib/rasterize');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const write = (rel, buf) => {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  console.log(`  ${rel}  ${(buf.length / 1024).toFixed(1)} KB`);
};

/** 把 design/mascot.svg 的内容填进底板的 mascot-slot，得到完整的 1024 图标 SVG */
function composeIconSvg() {
  const mascot = read('design', 'mascot.svg');
  const inner = mascot.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const plate = read('design', 'icon-plate.svg');
  const slot = /(<g id="mascot-slot"[^>]*>)(<\/g>)/;
  if (!slot.test(plate)) throw new Error('icon-plate.svg 里没有 mascot-slot');
  return plate.replace(slot, (_m, open, close) => `${open}${inner}${close}`);
}

/** DMG 安装窗口的背景：把 App 拖进「应用程序」的提示（660×400 逻辑像素） */
function dmgBackgroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 660 400" width="660" height="400">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff8ee"/>
      <stop offset="1" stop-color="#ffdccd"/>
    </linearGradient>
  </defs>
  <rect width="660" height="400" fill="url(#bg)"/>
  <circle cx="610" cy="360" r="120" fill="#ffffff" opacity="0.35"/>
  <circle cx="40" cy="30" r="90" fill="#ffffff" opacity="0.3"/>
  <text x="330" y="64" text-anchor="middle" font-family="-apple-system, 'PingFang SC', 'Helvetica Neue', sans-serif" font-size="28" font-weight="700" fill="#3b2c4a">JellyPet 果冻</text>
  <text x="330" y="94" text-anchor="middle" font-family="-apple-system, 'PingFang SC', 'Helvetica Neue', sans-serif" font-size="14" fill="#8c6b78">把它拖进「应用程序」文件夹，就装好啦</text>
  <path d="M258 210 C296 160 364 160 402 206" fill="none" stroke="#ff9fc4" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 11"/>
  <path d="M390 188 L406 210 L382 214 Z" fill="#ff9fc4" stroke="#ff9fc4" stroke-width="3" stroke-linejoin="round"/>
  <path d="M60 330 L65 345 L80 350 L65 355 L60 370 L55 355 L40 350 L55 345 Z" fill="#ffd45e"/>
  <path d="M598 150 L602 161 L613 165 L602 169 L598 180 L594 169 L583 165 L594 161 Z" fill="#ff9fc4"/>
</svg>`;
}

async function main() {
  const r = await createRasterizer();
  try {
    // ---------- 应用图标 ----------
    console.log('应用图标');
    const iconSvg = composeIconSvg();
    write('build/icon.png', await r.png(iconSvg, 1024));

    const iconset = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jellypet-iconset-')), 'icon.iconset');
    fs.mkdirSync(iconset);
    const sizes = [
      ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024]
    ];
    for (const [name, px] of sizes) fs.writeFileSync(path.join(iconset, name), await r.png(iconSvg, px));
    const icnsOut = path.join(ROOT, 'build', 'icon.icns');
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icnsOut]);
    fs.rmSync(path.dirname(iconset), { recursive: true, force: true });
    console.log(`  build/icon.icns  ${(fs.statSync(icnsOut).size / 1024).toFixed(1)} KB`);

    // ---------- 菜单栏图标（模板图：18pt，@1x / @2x） ----------
    console.log('菜单栏图标');
    const trays = { idle: 'trayTemplate', working: 'trayWorkingTemplate', waiting: 'trayWaitingTemplate', failed: 'trayFailedTemplate' };
    for (const [state, base] of Object.entries(trays)) {
      const svg = read('design', `tray-${state}.svg`);
      write(`assets/${base}.png`, await r.png(svg, 18));
      write(`assets/${base}@2x.png`, await r.png(svg, 36));
    }

    // ---------- DMG 背景（@1x + @2x，electron-builder 会合成 Retina TIFF） ----------
    console.log('DMG 背景');
    const bg = dmgBackgroundSvg();
    write('build/background.png', await r.png(bg, 660, 400));
    write('build/background@2x.png', await r.png(bg, 1320, 800));
  } finally {
    r.close();
  }
}

app.whenReady()
  .then(main)
  .then(() => app.quit())
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
