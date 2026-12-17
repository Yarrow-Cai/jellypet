// 在源码版 App 里运行的开发脚本（由 scripts/capture-docs.js 通过 --dev-script 启动）：
// 截管理面板的几个页面，套上窗口外框，拼成 docs/images/settings.png。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createRasterizer } = require('./rasterize');

const FONT = "-apple-system, 'PingFang SC', 'Helvetica Neue', Arial, sans-serif";

module.exports = async (api) => {
  const outDir = process.env.JP_DOCS_OUT;
  const fakeHome = process.env.JP_FAKE_HOME;
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'jellypet-shots-'));
  fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });

  api.openSettings();
  await api.wait(2200);
  const win = api.settingsWin();
  const work = api.screen.getPrimaryDisplay().workAreaSize;
  const height = Math.min(900, work.height - 80);
  win.setContentSize(480, height);
  await api.wait(400);

  // 页面异步渲染时 Chromium 的滚动锚定会把视口「挤」到别处，截图期间关掉
  await api.execSettings("document.documentElement.style.overflowAnchor = 'none'");

  // 截图里不要出现本机路径 / 端口回退之类的临时信息；返回仍含假家目录的节点数，必须为 0
  const tidy = () => api.execSettings(`(() => {
    const home = ${JSON.stringify(fakeHome)};
    for (const el of document.querySelectorAll('.hook-path')) {
      el.textContent = el.textContent.split(home).join('~');
      el.title = '';
    }
    const box = document.getElementById('hookScriptBox');
    if (box) box.textContent = '/Applications/JellyPet.app/Contents/Resources/app.asar.unpacked/hooks/agent-state.sh working';
    const ep = document.getElementById('footEndpoint');
    if (ep) ep.textContent = '状态接口 POST http://127.0.0.1:19527/state';
    const banner = document.getElementById('globalBanner');
    if (banner) banner.classList.remove('show', 'err');
    return document.body.innerText.includes(home) || document.body.innerHTML.includes('/var/folders') ? 1 : 0;
  })()`);

  const toTop = 'document.documentElement.scrollTop = 0; document.body.scrollTop = 0; window.scrollTo(0, 0);';
  const shoot = async (name, prepare) => {
    if (prepare) await api.execSettings(prepare);
    await api.wait(900);
    await tidy();
    await api.wait(350); // 等替换后的那一帧真正画出来
    const leaked = await tidy();
    if (leaked) throw new Error(`${name}: 截图里还有临时目录路径`);
    const scrollY = await api.execSettings('Math.round(window.scrollY)');
    const file = path.join(raw, `${name}.png`);
    await api.capture(file, 'settings');
    fs.copyFileSync(file, path.join(outDir, 'screenshots', `${name}.png`));
    console.log(`shot ${name}  scrollY=${scrollY}`);
    return file;
  };

  const tab = (id) => `document.querySelector('[data-tab="${id}"]').click(); ${toTop}`;
  const general = await shoot('general', tab('general'));
  const colors = await shoot('colors', "document.getElementById('agentCard').scrollIntoView({ block: 'start' })");
  await shoot('hooks', tab('hooks'));
  // 列表后半段：新增的 CodeBuddy / Qoder / Trae / Amp 在这里
  const hooksNew = await shoot('hooks-new', `(() => {
    const row = [...document.querySelectorAll('.hook-item')].find((el) => el.textContent.includes('CodeBuddy Code'));
    window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - 12);
  })()`);

  // ---------- 拼总览图：窗口外框 + 圆角 + 阴影 ----------
  const frames = [
    { file: general, title: '外观与交互', sub: '皮肤、气泡开关、动画与音效' },
    { file: colors, title: 'Agent 配色', sub: '每个 Agent 一个专属果冻色' },
    { file: hooksNew, title: 'Agent Hooks', sub: '一键接入 12 个 Agent，可回滚' }
  ];
  const W = 480;
  const H = height;
  const BAR = 40;
  const gap = 48;
  const pad = 56;
  const totalW = pad * 2 + frames.length * W + (frames.length - 1) * gap;
  const totalH = pad + BAR + H + 110;
  let body = '';
  frames.forEach((f, i) => {
    const x = pad + i * (W + gap);
    const y = pad;
    const data = 'data:image/png;base64,' + fs.readFileSync(f.file).toString('base64');
    body += `<g filter="url(#shadow)"><rect x="${x}" y="${y}" width="${W}" height="${BAR + H}" rx="14" fill="#16171b"/></g>`;
    body += `<g clip-path="url(#clip${i})"><rect x="${x}" y="${y}" width="${W}" height="${BAR}" fill="#2a2b31"/><image href="${data}" x="${x}" y="${y + BAR}" width="${W}" height="${H}"/></g>`;
    body += `<defs><clipPath id="clip${i}"><rect x="${x}" y="${y}" width="${W}" height="${BAR + H}" rx="14"/></clipPath></defs>`;
    body += `<circle cx="${x + 22}" cy="${y + 20}" r="6.5" fill="#ff5f57"/><circle cx="${x + 42}" cy="${y + 20}" r="6.5" fill="#febc2e"/><circle cx="${x + 62}" cy="${y + 20}" r="6.5" fill="#28c840"/>`;
    body += `<text x="${x + W / 2}" y="${y + 25}" text-anchor="middle" font-family="${FONT}" font-size="14" fill="#9a9ca6">JellyPet 管理</text>`;
    body += `<text x="${x + W / 2}" y="${y + BAR + H + 44}" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="800" fill="#2b2147">${f.title}</text>`;
    body += `<text x="${x + W / 2}" y="${y + BAR + H + 76}" text-anchor="middle" font-family="${FONT}" font-size="18" fill="#7b6a84">${f.sub}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff8ee"/><stop offset="1" stop-color="#ffd9c8"/></linearGradient>
      <filter id="shadow" x="-10%" y="-6%" width="120%" height="116%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#3b2a4a" flood-opacity="0.3"/></filter>
    </defs>
    <rect width="${totalW}" height="${totalH}" fill="url(#bg)"/>${body}</svg>`;

  const r = await createRasterizer();
  try {
    // 截图本身是 2x 的 Retina 像素，总览图按 1.5x 输出：文字够清晰，文件也不至于太大
    const scale = 1.5;
    const png = await r.png(svg, Math.round(totalW * scale), Math.round(totalH * scale));
    fs.writeFileSync(path.join(outDir, 'settings.png'), png);
    console.log(`docs/images/settings.png  ${(png.length / 1024).toFixed(1)} KB  (${Math.round(totalW * scale)}×${Math.round(totalH * scale)})`);
  } finally {
    r.close();
    fs.rmSync(raw, { recursive: true, force: true });
  }
};
