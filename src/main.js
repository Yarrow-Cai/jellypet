// JellyPet 主进程：透明置顶窗 + 状态 HTTP 口
const { app, BrowserWindow, ipcMain, screen, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

const STATE_PORT = 19527;
const WEB_PORT = 19528;
const ROOT = path.join(__dirname, '..');
const WIN_W = 360;
const WIN_H = 420;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.css': 'text/css; charset=utf-8'
};

let win = null;
let settingsWin = null;
let tray = null;
let lastState = 'idle';

// ---------- 配置持久化 ----------
const CONFIG_PATH = path.join(app.getPath('userData'), 'jellypet-config.json');
const DEFAULT_CONFIG = { scale: 1, alwaysOnTop: true, snap: true, passthrough: true, autoLaunch: false, edgeClip: 45 };
let config = { ...DEFAULT_CONFIG };

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    config = { ...DEFAULT_CONFIG, ...raw };
  } catch {
    config = { ...DEFAULT_CONFIG };
  }
  return config;
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
  } catch (e) {
    console.error('[jellypet] save config failed', e.message);
  }
}
let server = null;
let webServer = null;
let dockSide = null;
let bodyRect = { x: 145, y: 259, width: 73, height: 73 };  // 渲染层上报的球体矩形
let canvasRect = { x: 58.5, y: 177, width: 243, height: 243 }; // 宠物画布矩形（动画在这块里画）
let contentOffset = { x: 0, y: 0 };
let petScale = 1;                        // 窗口被系统夹住时，用内容偏移补足

function clampOffset() {
  // 允许裁掉画布边缘多少：0=动画绝不裁切，越大球越贴边
  const m = Number(config.edgeClip) || 0;
  const maxL = Math.max(-bodyRect.x, -canvasRect.x - m);
  const maxR = Math.min(WIN_W - (bodyRect.x + bodyRect.width), WIN_W + m - (canvasRect.x + canvasRect.width));
  const maxT = Math.max(-bodyRect.y, -canvasRect.y - m);
  const maxB = Math.min(WIN_H - (bodyRect.y + bodyRect.height), WIN_H + m - (canvasRect.y + canvasRect.height));
  contentOffset.x = Math.min(maxR, Math.max(maxL, contentOffset.x));
  contentOffset.y = Math.min(maxB, Math.max(maxT, contentOffset.y));
}

// 甩出屏幕兜底：球必须至少有一部分留在屏幕内，否则拉回来
function ensureVisible() {
  if (!win) return;
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const area = disp.bounds;
  const ball = {
    x: b.x + bodyRect.x + contentOffset.x,
    y: b.y + bodyRect.y + contentOffset.y,
    w: bodyRect.width,
    h: bodyRect.height
  };
  const insideX = Math.min(ball.x + ball.w, area.x + area.width) - Math.max(ball.x, area.x);
  const insideY = Math.min(ball.y + ball.h, area.y + area.height) - Math.max(ball.y, area.y);
  const visible = Math.max(0, insideX) * Math.max(0, insideY);
  const ratio = visible / (ball.w * ball.h);
  if (ratio >= 0.35) return;

  contentOffset = { x: 0, y: 0 };
  sendOffset();
  const nx = Math.min(Math.max(b.x, area.x - bodyRect.x), area.x + area.width - bodyRect.x - bodyRect.width);
  const ny = Math.min(Math.max(b.y, area.y - bodyRect.y), area.y + area.height - bodyRect.y - bodyRect.height);
  win.setPosition(Math.round(nx), Math.round(ny));
}

function sendOffset() {
  if (win) win.webContents.send('jp:offset', contentOffset);
}   // {x,y} 四方向，贴边后告诉宠物（它会摆出贴边姿势）

// pet.js 会用 fetch 读 pet.json，file:// 下会被 CORS 拦，必须走 http
function startWebServer() {
  webServer = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    // Kimi 原页面用绝对路径 /workspace/... 取 pet.json 与 pet.js，映射到 pet/
    const rel = urlPath.startsWith('/workspace/') ? '/pet/' + urlPath.slice('/workspace/'.length) : urlPath;
    const filePath = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, {
        'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(data);
    });
  });
  webServer.listen(WEB_PORT, '127.0.0.1', () => {
    console.log(`[jellypet] pet page on http://127.0.0.1:${WEB_PORT}/src/host.html`);
  });
}

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x: Math.round(wa.x + wa.width - WIN_W - 40),
    y: Math.round(wa.y + wa.height - WIN_H - 20),
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    fullscreenable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  const passthrough = process.argv.includes('--passthrough') ? '?passthrough=1' : '';
  win.loadURL(`http://127.0.0.1:${WEB_PORT}/src/host.html${passthrough}`);

  // 自检模式：electron . --capture /tmp/jp.png  → 截图后退出
  const capIdx = process.argv.indexOf('--capture');
  if (capIdx > -1) {
    const out = process.argv[capIdx + 1] || '/tmp/jellypet-capture.png';
    win.webContents.on('console-message', (_e, level, message) => {
      console.log(`[renderer:${level}] ${message}`);
    });
    win.webContents.on('did-finish-load', () => {
      const stIdx = process.argv.indexOf('--state');
      const forced = stIdx > -1 ? process.argv[stIdx + 1] : null;
      if (forced) {
        setTimeout(() => {
          win.webContents.send('jp:status', statusFor(forced));
          console.log(`[jellypet] forced state: ${forced}`);
        }, 3500);
      }
      setTimeout(async () => {
        const b1 = win.getBounds();
        await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:-40,dy:-30},'*')");
        await new Promise((r) => setTimeout(r, 300));
        const b2 = win.getBounds();
        console.log(`[jellypet] drag test (${b1.x},${b1.y}) -> (${b2.x},${b2.y}) delta=${b2.x - b1.x},${b2.y - b1.y}`);
        if (process.env.JP_PROBE) {
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:probe-canvas'},'*')");
          await new Promise((r) => setTimeout(r, 4500));
        }
        if (process.argv.includes('--settings')) {
          createSettingsWindow();
          await new Promise((r) => setTimeout(r, 2600));
          await settingsWin.webContents.executeJavaScript("document.querySelector('[data-scale=\"1.25\"]').click()");
          await new Promise((r) => setTimeout(r, 600));
          console.log('[jellypet] scale test bounds=' + JSON.stringify(win.getBounds()) + ' cfg=' + JSON.stringify(config));
          await settingsWin.webContents.executeJavaScript("document.querySelector('[data-scale=\"1\"]').click()");
          await new Promise((r) => setTimeout(r, 600));
          console.log('[jellypet] scale back=' + JSON.stringify(win.getBounds()) + ' cfg=' + JSON.stringify(config));
          const shot = await settingsWin.webContents.capturePage();
          fs.writeFileSync('/tmp/settings.png', shot.toPNG());
          console.log('[jellypet] settings capture saved');
          app.quit();
          return;
        }
        if (process.env.JP_TOPCAP) {
          for (let i = 0; i < 34; i++) {
            await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:0,dy:-40},'*')");
            await new Promise((r) => setTimeout(r, 20));
          }
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag-end',rect:null},'*')");
          await new Promise((r) => setTimeout(r, 900));
          const tb = win.getBounds();
          console.log('[jellypet] topcap win=' + JSON.stringify(tb) + ' off=' + JSON.stringify(contentOffset) + ' ballTop=' + Math.round(tb.y + bodyRect.y + contentOffset.y));
        }
        if (process.env.JP_FLING) {
          for (let i = 0; i < 10; i++) {
            await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:300,dy:260},'*')");
            await new Promise((r) => setTimeout(r, 30));
          }
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag-end',rect:null},'*')");
          await new Promise((r) => setTimeout(r, 500));
          const fb = win.getBounds();
          const ball = { x: fb.x + bodyRect.x + contentOffset.x, y: fb.y + bodyRect.y + contentOffset.y };
          const disp = screen.getDisplayMatching(fb);
          const vis = ball.x < disp.bounds.x + disp.bounds.width && ball.x + bodyRect.width > disp.bounds.x &&
                      ball.y < disp.bounds.y + disp.bounds.height && ball.y + bodyRect.height > disp.bounds.y;
          console.log(`[jellypet] fling test win=(${fb.x},${fb.y}) ball=(${Math.round(ball.x)},${Math.round(ball.y)}) 在屏内=${vis}`);
        }
        if (process.env.JP_RESET) {
          win.setBounds({ x: -300, y: 1400, width: WIN_W, height: WIN_H });
          contentOffset = { x: 120, y: 200 }; sendOffset();
          await new Promise((r) => setTimeout(r, 200));
          resetPosition();
          await new Promise((r) => setTimeout(r, 300));
          const rb = win.getBounds();
          const ballR = { x: rb.x + bodyRect.x, y: rb.y + bodyRect.y };
          console.log(`[jellypet] reset test win=(${rb.x},${rb.y},${rb.width}x${rb.height}) offset=${JSON.stringify(contentOffset)} 球左上=(${Math.round(ballR.x)},${Math.round(ballR.y)})`);
        }
        if (process.env.JP_JUMP) {
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-jump'},'*')");
          await new Promise((r) => setTimeout(r, Number(process.env.JP_JUMP)));
        }
        if (process.env.JP_STICK) {
          const [ax, ay] = process.env.JP_STICK.split(',').map(Number);
          await win.webContents.executeJavaScript(`window.postMessage({type:'jellypet:test-stick',ax:${ax},ay:${ay}},'*')`);
          await new Promise((r) => setTimeout(r, 700));
          console.log(`[jellypet] stick test ax=${ax} ay=${ay}`);
        } else {
          // 向上拖：先撞系统上限，再看内容偏移能否把球送到顶
        for (let i = 0; i < 34; i++) {
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:0,dy:-40},'*')");
          await new Promise((r) => setTimeout(r, 25));
        }
        await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag-end', rect:null},'*')");
        await new Promise((r) => setTimeout(r, 500));
        const wb = win.getBounds();
        const wa3 = screen.getDisplayMatching(wb).workArea;
        const ballTop = wb.y + bodyRect.y + contentOffset.y;
        console.log(`[jellypet] top test win=(${wb.x},${wb.y}) offset=${JSON.stringify(contentOffset)} 球顶=${Math.round(ballTop)} 顶边=${wa3.y} 差=${Math.round(ballTop - wa3.y)}`);
        // 贴顶后再向下拖 5 步，球顶应当是连续下移，不能跳
        const trace = [];
        for (let i = 0; i < 5; i++) {
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:0,dy:20},'*')");
          await new Promise((r) => setTimeout(r, 40));
          const bb = win.getBounds();
          trace.push(`win=${bb.y} off=${contentOffset.y} ball=${Math.round(bb.y + bodyRect.y + contentOffset.y)}`);
        }
        console.log('[jellypet] drag-down trace ' + trace.join(' | '));
        // 一直往下拖，直到球底接近屏幕底（模拟真实手感：指针到边就停）
        const dispB = screen.getDisplayMatching(win.getBounds());
        const waB = { y: dispB.bounds.y, height: dispB.bounds.height, bottom: dispB.bounds.y + dispB.bounds.height };
        let guard = 0;
        while (guard++ < 80) {
          const cb = win.getBounds();
          const ballBottom = cb.y + bodyRect.y + contentOffset.y + bodyRect.height;
          if (ballBottom >= waB.bottom - 20) break;
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:0,dy:40},'*')");
          await new Promise((r) => setTimeout(r, 20));
        }
        await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag-end',rect:null},'*')");
        await new Promise((r) => setTimeout(r, 500));
        const wb2 = win.getBounds();
        const ballB2 = wb2.y + bodyRect.y + contentOffset.y + bodyRect.height;
        console.log(`[jellypet] bottom test win=(${wb2.x},${wb2.y}) off=${JSON.stringify(contentOffset)} 球底=${Math.round(ballB2)} 屏幕底=${waB.bottom} 差=${Math.round(ballB2 - waB.bottom)}`);
        }
        const img = await win.webContents.capturePage();
        fs.writeFileSync(out, img.toPNG());
        console.log(`[jellypet] capture saved: ${out}`);
        app.quit();
      }, Number((process.argv[process.argv.indexOf('--delay') + 1]) || 7000));
    });
  }

  win.webContents.on('did-finish-load', () => applyConfig());

  win.webContents.on('context-menu', () => {
    Menu.buildFromTemplate([
      { label: '管理面板…', accelerator: 'CmdOrCtrl+,', click: () => createSettingsWindow() },
      { type: 'separator' },
      { label: '重置窗口位置', accelerator: 'CmdOrCtrl+Shift+R', click: () => resetPosition() },
      { label: '重新载入宠物', accelerator: 'CmdOrCtrl+R', click: () => win && win.reload() },
      {
        label: '大小',
        submenu: [
          { label: '75%', type: 'radio', checked: petScale === 0.75, click: () => applyScale(0.75) },
          { label: '100%', type: 'radio', checked: petScale === 1, click: () => applyScale(1) },
          { label: '125%', type: 'radio', checked: petScale === 1.25, click: () => applyScale(1.25) },
          { label: '150%', type: 'radio', checked: petScale === 1.5, click: () => applyScale(1.5) }
        ]
      },
      {
        label: '窗口置顶',
        type: 'checkbox',
        checked: win.isAlwaysOnTop(),
        click: (item) => win && win.setAlwaysOnTop(item.checked, 'screen-saver')
      },
      { type: 'separator' },
      { label: '退出 JellyPet', role: 'quit' }
    ]).popup({ window: win });
  });

  // 全局光标：每 50ms 读一次屏幕坐标，转发给宠物做眼球追踪
  // 看门狗：球离开屏幕超过 2 秒就拉回来，杜绝「甩一下就没了」
  const visibleTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    try { ensureVisible(); } catch (e) {}
  }, 2000);

  const cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    win.webContents.send('jp:cursor', pt);
  }, 50);
  win.on('closed', () => { clearInterval(cursorTimer); clearInterval(visibleTimer); win = null; });
}

// ---- 渲染层 ↔ 主进程 ----
ipcMain.handle('jp:get-bounds', () => {
  if (!win) return null;
  const bounds = win.getBounds();
  const workArea = screen.getDisplayMatching(bounds).workArea;
  return { bounds, workArea, dockSide };
});

ipcMain.on('jp:move', (_e, { x, y } = {}) => {
  if (!win || !Number.isFinite(x) || !Number.isFinite(y)) return;
  win.setPosition(Math.round(x), Math.round(y));
});

ipcMain.handle('jp:snap', async () => {
  if (!win) return null;
  if (!config.snap) { ensureVisible(); return null; }

  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const wa = disp.workArea;          // 顶边用工作区（避开菜单栏）
  const screenBottom = disp.bounds.y + disp.bounds.height;  // 底边用真实屏幕底
  const r = bodyRect;

  const ballL = b.x + r.x + contentOffset.x;
  const ballR = ballL + r.width;
  const ballT = b.y + r.y + contentOffset.y;
  const ballB = ballT + r.height;

  const T = 60;
  const nearL = Math.abs(ballL - wa.x);
  const nearR = Math.abs(ballR - (wa.x + wa.width));
  const nearT = Math.abs(ballT - wa.y);
  const nearB = Math.abs(ballB - screenBottom);
  const min = Math.min(nearL, nearR, nearT, nearB);
  if (min > T) { dockSide = null; ensureVisible(); return null; }

  let dx = 0;
  let dy = 0;
  let side = null;
  if (min === nearR) { dx = (wa.x + wa.width) - ballR; side = { x: 1, y: 0 }; }
  else if (min === nearL) { dx = wa.x - ballL; side = { x: -1, y: 0 }; }
  else if (min === nearB) { dy = screenBottom - ballB; side = { x: 0, y: 1 }; }
  else { dy = wa.y - ballT; side = { x: 0, y: -1 }; }

  const from = { x: b.x, y: b.y };
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    if (!win) return null;
    const t = i / steps;
    const e = 1 - Math.pow(1 - t, 3);
    win.setPosition(Math.round(from.x + dx * e), Math.round(from.y + dy * e));
    await new Promise((res) => setTimeout(res, 14));
  }
  if (!win) return null;

  // 窗口被系统夹住的部分，用内容偏移补足，让球真正贴边
  const nb = win.getBounds();
  const residualX = (from.x + dx) - nb.x;
  const residualY = (from.y + dy) - nb.y;
  if (Math.abs(residualX) > 0.5 || Math.abs(residualY) > 0.5) {
    contentOffset.x += residualX;
    contentOffset.y += residualY;
    clampOffset();
    sendOffset();
  }

  dockSide = side;
  return side;
});

ipcMain.on('jp:drag-start', () => { dockSide = null; });

ipcMain.on('jp:set-ignore', (_e, ignore) => {
  if (!win) return;
  win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

ipcMain.on('jp:drag-by', (_e, { dx, dy } = {}) => {
  if (!win || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const b = win.getBounds();
  const tx = Math.round(b.x + dx);
  const ty = Math.round(b.y + dy);
  win.setPosition(tx, ty);
  // setPosition 异步生效：下一拍再核对，被系统夹住的部分转成内容偏移
  setTimeout(() => {
    if (!win) return;
    const a = win.getBounds();
    const rx = tx - a.x;
    const ry = ty - a.y;
    if (Math.abs(rx) > 1 || Math.abs(ry) > 1) {
      contentOffset.x += rx;
      contentOffset.y += ry;
      clampOffset();
      sendOffset();
    }
  }, 0);
});

ipcMain.on('jp:canvas-rect', (_e, rect) => {
  if (rect && rect.width > 0) canvasRect = rect;
});

ipcMain.on('jp:body-rect', (_e, rect) => {
  if (rect && rect.width > 0) bodyRect = rect;
});

// ---- 状态口：POST /state {"state":"working"} ----
function statusFor(state) {
  const now = Date.now();
  const base = { id: 'jellypet', title: 'JellyPet', turnId: String(now) };
  switch (state) {
    case 'working':
      return { conversations: [{ ...base, runState: 'running', latestPart: { kind: 'text' } }], activeConversationId: 'jellypet' };
    case 'waiting':
      return { conversations: [{ ...base, runState: 'running', latestPart: { kind: 'interaction', interactionKind: 'question' } }], activeConversationId: 'jellypet' };
    case 'failed':
      return { conversations: [{ ...base, runState: 'failed', latestPart: { kind: 'text' } }], activeConversationId: 'jellypet' };
    case 'idle':
    default:
      return { conversations: [], activeConversationId: null };
  }
}

function startStateServer() {
  server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, win: Boolean(win) }));
      return;
    }
    if (req.method === 'POST' && req.url === '/reset') {
      resetPosition();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bounds: win ? win.getBounds() : null }));
      return;
    }
    if (req.method === 'POST' && req.url === '/state') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        let state = 'idle';
        try {
          const parsed = JSON.parse(body || '{}');
          if (typeof parsed.state === 'string') state = parsed.state;
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid json' }));
          return;
        }
        lastState = state;
        if (win) win.webContents.send('jp:status', statusFor(state));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, state }));
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'not found' }));
  });
  server.on('error', (err) => {
    console.error('[jellypet] state server error:', err.message);
  });
  server.listen(STATE_PORT, '127.0.0.1', () => {
    console.log(`[jellypet] state api on http://127.0.0.1:${STATE_PORT}/state`);
  });
}

function applyConfig() {
  if (!win) return;
  const w = Math.round(WIN_W * config.scale);
  const h = Math.round(WIN_H * config.scale);
  const b = win.getBounds();
  if (b.width !== w || b.height !== h) {
    win.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
  }
  petScale = config.scale;
  clampOffset(); sendOffset();
  win.setAlwaysOnTop(Boolean(config.alwaysOnTop), 'screen-saver');
  win.webContents.send('jp:scale', config.scale);
  win.webContents.send('jp:passthrough', Boolean(config.passthrough));
  try { app.setLoginItemSettings({ openAtLogin: Boolean(config.autoLaunch) }); } catch (e) {}
}

function applyScale(next) {
  if (!win) return;
  petScale = next;
  const b = win.getBounds();
  const w = Math.round(WIN_W * next);
  const h = Math.round(WIN_H * next);
  // 以窗口右下角为锚点缩放，宠物不会乱跳
  win.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
  win.webContents.send('jp:scale', next);
  config.scale = next;
  saveConfig();
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'JellyPet',
      submenu: [
        { label: '重置窗口位置', accelerator: 'CmdOrCtrl+Shift+R', click: () => resetPosition() },
        { label: '重新载入', accelerator: 'CmdOrCtrl+R', click: () => win && win.reload() },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'quit', label: '退出 JellyPet' }
      ]
    }
  ]));
}

function resetPosition() {
  if (!win) return;
  const pt = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(pt);
  const wa = d.workArea;
  const w = Math.round(WIN_W * petScale);
  const h = Math.round(WIN_H * petScale);

  // 归零内容偏移，否则球会画在窗口外面
  contentOffset = { x: 0, y: 0 };
  sendOffset();

  // 按“球”的真实矩形摆位：球右下角离屏幕边 40px
  const bw = bodyRect.width * petScale;
  const bh = bodyRect.height * petScale;
  const bx = bodyRect.x * petScale;
  const by = bodyRect.y * petScale;
  const x = Math.round(wa.x + wa.width - 40 - (bx + bw));
  const y = Math.round(wa.y + wa.height - 40 - (by + bh));

  dockSide = null;
  win.setBounds({ x, y, width: w, height: h });
}

function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 420,
    height: 640,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'JellyPet 管理',
    background: '#16171b',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWin.loadURL(`http://127.0.0.1:${WEB_PORT}/src/settings.html`);
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

function createTray() {
  const iconPath = path.join(ROOT, 'assets', 'tray.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (!icon.isEmpty()) icon = icon.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('JellyPet 果冻');
  const build = () => Menu.buildFromTemplate([
    { label: '管理面板…', click: () => createSettingsWindow() },
    { type: 'separator' },
    { label: '重置位置', click: () => resetPosition() },
    { label: '显示 / 隐藏', click: () => { if (win) win.isVisible() ? win.hide() : win.show(); } },
    { type: 'separator' },
    { label: '退出 JellyPet', click: () => { app.isQuitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(build());
  tray.on('click', () => createSettingsWindow());
}

ipcMain.handle('settings:get', () => ({
  config,
  bounds: win ? win.getBounds() : { x: 0, y: 0, width: 0, height: 0 },
  state: lastState
}));

ipcMain.handle('settings:apply', (_e, patch = {}) => {
  config = { ...config, ...patch };
  saveConfig();
  if (win) applyConfig();
  return config;
});

ipcMain.handle('settings:test-state', (_e, state) => {
  lastState = state;
  if (win) win.webContents.send('jp:status', statusFor(state));
  return true;
});

ipcMain.handle('settings:reset', () => { resetPosition(); return true; });
ipcMain.handle('settings:hide', () => { if (win) { win.isVisible() ? win.hide() : win.show(); } return true; });
ipcMain.handle('settings:quit', () => { app.isQuitting = true; app.quit(); return true; });

app.whenReady().then(() => {
  loadConfig();
  buildMenu();
  startWebServer();
  startStateServer();
  createWindow();
  createTray();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('window-all-closed', () => {
  if (server) server.close();
  if (webServer) webServer.close();
  app.quit();
});
