// 生成 README / 文档用的插图：logo、横幅（兼作 GitHub 社交预览图）、状态示意图、Agent 配色一览、菜单栏图标一览。
//   npm run docs:images
// 全部由 design/ 里的矢量源 + src/core/config.js 的配色表生成，不依赖运行中的 App；
// 设置面板的真实截图见 scripts/capture-docs.js。
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const { createRasterizer } = require('./lib/rasterize');
const { AGENT_PALETTES } = require('../src/core/config');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'images');
const FONT = "-apple-system, 'PingFang SC', 'Helvetica Neue', Arial, sans-serif";
const INK = '#10265c';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const write = (name, buf) => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), buf);
  console.log(`  docs/images/${name}  ${(buf.length / 1024).toFixed(1)} KB`);
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
const darken = (n, k) => {
  const c = (shift) => Math.max(0, Math.round(((n >> shift) & 255) * k));
  return hex((c(16) << 16) | (c(8) << 8) | c(0));
};

// ---------- 吉祥物实例：唯一 id、可换色、可换表情 ----------
const mascotSvg = read('design', 'mascot.svg');
const mascotBase = mascotSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const MASCOT_IDS = ['body', 'rim', 'belly', 'clipBody', 'soft'];

const FACES = {
  idle: null,
  working: {
    eyes: `<path d="M184 240 L228 268 L184 296" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
           <path d="M328 240 L284 268 L328 296" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>`,
    mouth: `<ellipse cx="256" cy="312" rx="12" ry="10" fill="${INK}"/>`,
    extra: `<path d="M388 150 C388 150 366 182 366 196 A22 22 0 0 0 410 196 C410 182 388 150 388 150 Z" fill="#d9f1ff" stroke="#8fd0ff" stroke-width="5"/>`
  },
  waiting: {
    eyes: null,
    mouth: `<ellipse cx="256" cy="314" rx="9" ry="8" fill="${INK}"/>`,
    extra: `<circle cx="408" cy="128" r="44" fill="#ffd45e"/><text x="408" y="148" text-anchor="middle" font-family="${FONT}" font-size="62" font-weight="800" fill="#7a4b00">?</text>`
  },
  failed: {
    eyes: `<path d="M182 244 L226 292 M226 244 L182 292" fill="none" stroke="${INK}" stroke-width="14" stroke-linecap="round"/>
           <path d="M286 244 L330 292 M330 244 L286 292" fill="none" stroke="${INK}" stroke-width="14" stroke-linecap="round"/>`,
    mouth: `<path d="M228 322 Q242 304 256 322 T284 322" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round"/>`,
    extra: `<path d="M176 330 C176 330 162 350 162 360 A14 14 0 0 0 190 360 C190 350 176 330 176 330 Z" fill="#d9f1ff" stroke="#8fd0ff" stroke-width="4"/>`
  }
};

/** 在 (x, y) 处画一只吉祥物，scale 是相对 512 画布的倍数 */
function mascot({ id, x, y, scale, palette = null, face = 'idle' }) {
  let inner = mascotBase;
  for (const name of MASCOT_IDS) {
    inner = inner.replaceAll(`id="${name}"`, `id="${name}-${id}"`).replaceAll(`url(#${name})`, `url(#${name}-${id})`);
  }
  if (palette) {
    const stops = [hex(palette.glow), hex(palette.edge), hex(palette.center), darken(palette.center, 0.78)];
    inner = inner.replace(/(<radialGradient id="body-[^"]*"[^>]*>)[\s\S]*?(<\/radialGradient>)/, (_m, open, close) =>
      `${open}<stop offset="0" stop-color="${stops[0]}"/><stop offset="0.34" stop-color="${stops[1]}"/><stop offset="0.7" stop-color="${stops[2]}"/><stop offset="1" stop-color="${stops[3]}"/>${close}`);
    inner = inner.replaceAll('#8fd0ff', hex(palette.edge));
  }
  const f = FACES[face];
  if (f) {
    if (f.eyes) inner = inner.replace(/<g id="mascot-eyes">[\s\S]*?<\/g>/, `<g>${f.eyes}</g>`);
    if (f.mouth) inner = inner.replace(/<g id="mascot-mouth">[\s\S]*?<\/g>/, `<g>${f.mouth}</g>`);
    if (f.extra) inner = inner + f.extra;
  }
  return `<g transform="translate(${x} ${y}) scale(${scale})">${inner}</g>`;
}

const doc = (w, h, body, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>${defs}</defs>${body}</svg>`;

const peachBg = (id = 'bg') =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff8ee"/><stop offset="1" stop-color="#ffd9c8"/></linearGradient>`;
const SHADOW = `<filter id="cardShadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#5b3a2e" flood-opacity="0.16"/></filter>`;

function sparkle(cx, cy, r, fill) {
  const k = r * 0.28;
  return `<path d="M${cx} ${cy - r} L${cx + k} ${cy - k} L${cx + r} ${cy} L${cx + k} ${cy + k} L${cx} ${cy + r} L${cx - k} ${cy + k} L${cx - r} ${cy} L${cx - k} ${cy - k} Z" fill="${fill}"/>`;
}

// ---------- 横幅（1280×640，兼作 GitHub 社交预览图） ----------
function bannerSvg() {
  // 两行 Agent 名字胶囊，每行 4 个
  const agents = ['Claude Code', 'Codex', 'CodeBuddy', 'Qoder', 'Trae', 'Amp', 'Kimi Code', 'MiniMax'];
  const chips = [];
  let cx = 640;
  agents.forEach((name, i) => {
    const w = name.length * 13 + 36;
    const row = i < 4 ? 0 : 1;
    if (i === 4) cx = 640;
    chips.push(`<rect x="${cx}" y="${452 + row * 56}" width="${w}" height="42" rx="21" fill="#ffffff" opacity="0.85"/><text x="${cx + w / 2}" y="${480 + row * 56}" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="600" fill="#6a4f5e">${esc(name)}</text>`);
    cx += w + 12;
  });
  const body = `
    <rect width="1280" height="640" fill="url(#bg)"/>
    <circle cx="300" cy="330" r="270" fill="#ffffff" opacity="0.45"/>
    <circle cx="1180" cy="90" r="150" fill="#ffffff" opacity="0.3"/>
    <circle cx="1230" cy="600" r="110" fill="#ffffff" opacity="0.25"/>
    ${sparkle(560, 90, 26, '#ffd45e')}${sparkle(90, 120, 18, '#ff9fc4')}${sparkle(1120, 300, 16, '#ff9fc4')}${sparkle(1215, 215, 22, '#ffd45e')}
    ${mascot({ id: 'banner', x: 30, y: 60, scale: 1.1 })}
    <text x="640" y="236" font-family="${FONT}" font-size="124" font-weight="800" fill="#2b2147" letter-spacing="-2">JellyPet</text>
    <text x="646" y="318" font-family="${FONT}" font-size="58" font-weight="700" fill="#2f88ff">果冻</text>
    <text x="646" y="372" font-family="${FONT}" font-size="29" fill="#6b5873">让 AI 编程 Agent 的工作状态，</text>
    <text x="646" y="410" font-family="${FONT}" font-size="29" fill="#6b5873">变成桌面上的一只果冻。</text>
    ${chips.join('')}
  `;
  return doc(1280, 640, body, peachBg());
}

// ---------- 状态示意图 ----------
function bubble({ cx, y, w, title, sub, buttons = null }) {
  const x = cx - w / 2;
  const h = buttons ? 132 : 84;
  let g = `<g filter="url(#cardShadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="26" fill="#ffffff"/></g>`;
  g += `<text x="${x + 26}" y="${y + 38}" font-family="${FONT}" font-size="22" font-weight="700" fill="#1c1c1e">${esc(title)}</text>`;
  g += `<text x="${x + 26}" y="${y + 68}" font-family="${FONT}" font-size="19" fill="#6f7381">${esc(sub)}</text>`;
  if (buttons) {
    let bx = x + 26;
    for (const b of buttons) {
      g += `<rect x="${bx}" y="${y + 84}" width="${b.w}" height="34" rx="17" fill="${b.bg}"/><text x="${bx + b.w / 2}" y="${y + 107}" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="600" fill="${b.fg}">${esc(b.text)}</text>`;
      bx += b.w + 10;
    }
  }
  return g;
}

function statesSvg() {
  const cols = [
    { face: 'idle', label: '待机', desc: '没有任务时，只留一只安静的果冻', bubble: null },
    { face: 'working', label: '干活中', desc: '气泡实时写出在做的事', bubble: { title: '修复登录页的 bug', sub: '运行 npm test' } },
    {
      face: 'waiting', label: '等你确认', desc: '在气泡里直接允许 / 拒绝',
      bubble: {
        title: '想运行：rm -rf build', sub: '危险命令，允许要点两次',
        buttons: [{ text: '允许', w: 70, bg: '#34c759', fg: '#fff' }, { text: '拒绝', w: 70, bg: '#ffe1de', fg: '#ff453a' }, { text: '去终端', w: 84, bg: '#eeeef0', fg: '#3a3a3c' }]
      }
    },
    { face: 'failed', label: '出错了', desc: '任务中断时哭唧唧', bubble: { title: '修复登录页的 bug', sub: '任务已中断' } }
  ];
  let body = `<rect width="1600" height="620" fill="url(#bg)"/>`;
  cols.forEach((c, i) => {
    const cx = 200 + i * 400;
    body += `<g filter="url(#cardShadow)"><rect x="${cx - 180}" y="30" width="360" height="560" rx="40" fill="#ffffff" opacity="0.62"/></g>`;
    if (c.bubble) body += bubble({ cx, y: 62, w: 316, ...c.bubble });
    body += mascot({ id: `s${i}`, x: cx - 128, y: 190, scale: 0.5, face: c.face });
    body += `<text x="${cx}" y="526" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="800" fill="#2b2147">${esc(c.label)}</text>`;
    body += `<text x="${cx}" y="560" text-anchor="middle" font-family="${FONT}" font-size="19" fill="#7b6a84">${esc(c.desc)}</text>`;
  });
  return doc(1600, 620, body, peachBg() + SHADOW);
}

// ---------- Agent 配色一览（直接读 AGENT_PALETTES，和应用保持一致） ----------
function agentsSvg() {
  const names = Object.keys(AGENT_PALETTES);
  const perRow = 6;
  const cellW = 250;
  const cellH = 230;
  const rows = Math.ceil(names.length / perRow);
  const W = perRow * cellW + 40;
  const H = rows * cellH + 40;
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  names.forEach((name, i) => {
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    const cx = 20 + col * cellW + cellW / 2;
    const top = 20 + row * cellH;
    body += `<g filter="url(#cardShadow)"><rect x="${cx - 112}" y="${top + 8}" width="224" height="${cellH - 24}" rx="30" fill="#ffffff" opacity="0.66"/></g>`;
    body += mascot({ id: `a${i}`, x: cx - 72, y: top + 14, scale: 0.28, palette: AGENT_PALETTES[name] });
    body += `<text x="${cx}" y="${top + 184}" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="700" fill="#2b2147">${esc(name)}</text>`;
  });
  return doc(W, H, body, peachBg() + SHADOW);
}

// ---------- 架构图 ----------
function architectureSvg() {
  const card = (x, y, w, h, fill = '#ffffff', op = 0.7) => `<g filter="url(#cardShadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="${fill}" opacity="${op}"/></g>`;
  const label = (x, y, text, size = 22, weight = 700, fill = '#2b2147', anchor = 'start') =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(text)}</text>`;
  const arrow = (d, color = '#ff8fb5', dash = '') =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" ${dash ? `stroke-dasharray="${dash}"` : ''} marker-end="url(#head)"/>`;
  const box = (x, y, w, h, title, lines) => {
    let g = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" fill="#ffffff"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" fill="none" stroke="#ffd2c0" stroke-width="2"/>`;
    g += label(x + 22, y + 36, title, 21, 800);
    lines.forEach((t, i) => { g += label(x + 22, y + 66 + i * 26, t, 17, 500, '#7b6a84'); });
    return g;
  };

  const agents = [
    ['Claude Code', 'hooks'], ['Codex CLI', 'hooks'], ['CodeBuddy Code', 'hooks'], ['Qoder CLI', 'hooks'], ['Trae CLI / IDE', 'hooks'],
    ['Kimi Code', 'hooks'], ['MiniMax Code', 'hooks'], ['Antigravity', 'hooks'], ['Hermes Agent', '扩展'], ['PI Agent', '扩展'], ['Amp', '插件']
  ];
  const dot = { 'Claude Code': 'Claude Code', 'Codex CLI': 'Codex', 'CodeBuddy Code': 'CodeBuddy Code', 'Qoder CLI': 'Qoder', 'Trae CLI / IDE': 'Trae', 'Kimi Code': 'Kimi Code', 'MiniMax Code': 'MiniMax Code', 'Hermes Agent': 'Hermes', 'PI Agent': 'PI', 'Antigravity': 'Antigravity', 'Amp': 'Amp' };

  let b = `<rect width="1600" height="720" fill="url(#bg)"/>`;
  // 列标题
  b += label(210, 58, 'AI 编程 Agent', 22, 800, '#a2788a', 'middle') + label(590, 58, '接入层', 22, 800, '#a2788a', 'middle');
  b += label(1020, 58, 'JellyPet 主进程（Electron）', 22, 800, '#a2788a', 'middle') + label(1425, 58, '界面', 22, 800, '#a2788a', 'middle');

  // 第 1 列：Agent 列表
  b += card(40, 80, 340, 600);
  agents.forEach(([name, kind], i) => {
    const y = 112 + i * 52;
    const pal = AGENT_PALETTES[dot[name]];
    b += `<circle cx="78" cy="${y + 14}" r="12" fill="${pal ? hex(pal.center) : '#bbb'}"/>`;
    b += label(102, y + 21, name, 21, 700);
    b += `<rect x="288" y="${y}" width="72" height="30" rx="15" fill="#fff0e8"/>` + label(324, y + 21, kind, 15, 700, '#b0745c', 'middle');
  });

  // 第 2 列：接入层
  b += box(440, 130, 320, 170, 'hooks/agent-state.sh', ['读取 hook 的 stdin JSON', '推断状态、提取工具与命令', '审批模式：挂起等待气泡决定']);
  b += box(440, 330, 320, 130, 'Hermes / PI 扩展', ['Python 处理器 / TypeScript 扩展', '直接 POST 到本机状态端口']);
  b += box(440, 490, 320, 150, 'Amp 插件', ['jellypet-status.ts', '监听 agent / tool 事件，', '用线程状态流识别「等待审批」']);

  // 第 3 列：主进程
  b += card(820, 80, 400, 600);
  b += box(846, 122, 348, 110, '状态服务', ['127.0.0.1:19527', 'POST /state · POST /permission']);
  b += box(846, 262, 348, 110, '会话状态机', ['多会话 · 优先级 · 混色 · 审批挂起', '失败 / 等确认 / 长任务收工的判定']);
  b += box(846, 402, 348, 110, '窗口 · 托盘 · 配置', ['点击穿透 · 贴边 · 蹦跳 · 菜单栏图标', '管理面板的 IPC']);
  b += box(846, 542, 348, 110, 'Hooks 管理器', ['严格解析配置 · 修改前备份 · 一键回滚', '12 个 Agent 的接入 / 卸载 / 修复']);

  // 第 4 列：界面
  b += card(1270, 80, 310, 330);
  b += label(1296, 122, '宠物窗口', 22, 800);
  [['host.html', '透明置顶窗 · 命中测试'], ['widget-shim', '气泡 · 审批按钮 · 小动作'], ['pet.js（Three.js）', 'Kimi 原版宠物页，本地导入']].forEach(([t, sub], i) => {
    const y = 146 + i * 84;
    b += `<rect x="1296" y="${y}" width="258" height="70" rx="16" fill="#ffffff"/><rect x="1296" y="${y}" width="258" height="70" rx="16" fill="none" stroke="#ffd2c0" stroke-width="2"/>`;
    b += label(1312, y + 30, t, 18, 800) + label(1312, y + 54, sub, 15, 500, '#7b6a84');
  });
  b += card(1270, 440, 310, 240);
  b += label(1296, 482, '管理面板 · 菜单栏', 22, 800);
  ['外观 · 气泡开关 · 配色', 'Agent Hooks 一键接入', '素材导入与诊断', '菜单栏图标随状态换脸'].forEach((t, i) => { b += label(1296, 522 + i * 34, '· ' + t, 17, 500, '#7b6a84'); });

  // 箭头
  b += arrow('M380 205 H440');                         // Agent → hooks 脚本
  b += arrow('M380 395 H440');                         // Agent → 其它扩展
  b += arrow('M380 565 H440');                         // Amp → 插件
  b += arrow('M760 190 H846');                         // 脚本 → 状态服务
  b += arrow('M760 395 H800 V200 H846');               // 扩展 → 状态服务
  b += arrow('M760 565 H810 V215 H846');               // 插件 → 状态服务
  b += arrow('M1020 232 V262');                        // 状态服务 → 状态机
  b += arrow('M1020 372 V402');                        // 状态机 → 窗口
  b += arrow('M1194 457 H1232 V290 H1270');            // 窗口 → 宠物窗口
  b += arrow('M1194 475 H1246 V560 H1270');            // 窗口 → 管理面板
  b += label(803, 176, 'HTTP', 15, 700, '#ff6f9f', 'middle');
  b += label(800, 700, '审批：钩子挂起 POST /permission，在宠物气泡里点「允许 / 拒绝」后原路返回', 18, 600, '#8c6b78', 'middle');
  const defs = peachBg() + SHADOW + `<marker id="head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M1 1 L9 5 L1 9 Z" fill="#ff8fb5" stroke="#ff8fb5" stroke-linejoin="round"/></marker>`;
  return doc(1600, 720, b, defs);
}

async function main() {
  const r = await createRasterizer();
  try {
    console.log('文档插图');
    write('logo.svg', Buffer.from(mascotSvg));
    write('logo.png', await r.png(mascotSvg, 512));
    write('banner.png', await r.png(bannerSvg(), 1280, 640));
    write('states.png', await r.png(statesSvg(), 1600, 620));
    write('architecture.png', await r.png(architectureSvg(), 1600, 720));
    const agents = agentsSvg();
    const m = agents.match(/viewBox="0 0 (\d+) (\d+)"/);
    write('agents.png', await r.png(agents, Number(m[1]), Number(m[2])));

    // 菜单栏图标一览：深浅两种菜单栏（模板图在浅色下是黑的、深色下是白的）
    const states = [['idle', '待机'], ['working', '干活中'], ['waiting', '等你确认'], ['failed', '出错了']];
    const glyph = async (state, color) =>
      'data:image/png;base64,' + (await r.png(read('design', `tray-${state}.svg`).replaceAll('fill="#000" mask=', `fill="${color}" mask=`), 144)).toString('base64');
    let body = '';
    const bars = [{ y: 20, bg: '#f2f2f5', fg: '#000', text: '#3a3a3c' }, { y: 190, bg: '#2a2a30', fg: '#fff', text: '#e4e4ea' }];
    for (const bar of bars) {
      body += `<rect x="20" y="${bar.y}" width="880" height="150" rx="24" fill="${bar.bg}"/>`;
      let i = 0;
      for (const [state, label] of states) {
        const cx = 20 + 110 + i * 220;
        body += `<image href="${await glyph(state, bar.fg)}" x="${cx - 36}" y="${bar.y + 22}" width="72" height="72"/>`;
        body += `<text x="${cx}" y="${bar.y + 124}" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="600" fill="${bar.text}">${label}</text>`;
        i += 1;
      }
    }
    write('menubar.png', await r.png(doc(920, 360, body), 920, 360));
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
