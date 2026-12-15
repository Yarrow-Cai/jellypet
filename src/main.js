// JellyPet 主进程：透明置顶窗 + 状态 HTTP 口 + 素材诊断/导入 + 单实例与端口容错
const { app, BrowserWindow, ipcMain, screen, Menu, Tray, nativeImage, clipboard, shell, dialog } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');

const {
  DEFAULT_CONFIG,
  sanitizeConfig,
  loadConfigFromFile,
  saveConfigToFile
} = require('./core/config');
const {
  WIN_W,
  WIN_H,
  clampOffset,
  computeEnsureVisiblePosition,
  computeSnapTarget,
  computeViewportSafeArea,
  computeResetPosition
} = require('./core/geometry');
const {
  resolvePaletteForState,
  statusFor,
  createSessionStore
} = require('./core/sessions');
const petAssets = require('./pet-assets');
const hooksManager = require('./hooks-manager');

const DEFAULT_STATE_PORT = Number(process.env.JELLYPET_PORT) || 19527;
const DEFAULT_WEB_PORT = Number(process.env.JELLYPET_WEB_PORT) || 19528;
const ROOT = path.join(__dirname, '..');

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
let server = null;
let webServer = null;
let actualStatePort = DEFAULT_STATE_PORT;
let actualWebPort = DEFAULT_WEB_PORT;
let portWarning = '';

const CONFIG_PATH = path.join(app.getPath('userData'), 'jellypet-config.json');
const USER_PET_DIR = path.join(app.getPath('userData'), 'pet');
const REPO_PET_DIR = path.join(ROOT, 'pet');
const HOOKS_BACKUP_DIR = path.join(app.getPath('userData'), 'hooks-backups');

let config = { ...DEFAULT_CONFIG };
let petContext = { dir: USER_PET_DIR, sourceType: 'none', report: null };

let dockSide = null;
let bodyRect = { x: 145, y: 259, width: 73, height: 73 };
let canvasRect = { x: 58.5, y: 177, width: 243, height: 243 };
let contentOffset = { x: 0, y: 0 };
let petScale = 1;
let isDraggingWin = false;
let isHoveringPet = false;
let crawlState = { mode: 'dwell', left: 4, dir: 1, phase: 0, motionActive: false };

const sessionStore = createSessionStore();
const sessions = sessionStore.sessions;

// ---------- 单实例锁 ----------
const allowMulti = process.env.JELLYPET_ALLOW_MULTI_INSTANCE === '1' || process.argv.includes('--capture') || process.argv.includes('--smoke-test');
const gotInstanceLock = allowMulti ? true : app.requestSingleInstanceLock();

if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (!win.isVisible()) win.show();
      ensureVisible();
      win.focus();
    } else {
      createSettingsWindow(petContext.report && !petContext.report.ready ? 'assets' : null);
    }
  });
}

process.on('uncaughtException', (err) => {
  console.error('[jellypet] uncaughtException:', err && err.stack ? err.stack : err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[jellypet] unhandledRejection:', reason);
});

function refreshPetContext() {
  const envPetDir = process.env.JELLYPET_PET_DIR ? path.resolve(process.env.JELLYPET_PET_DIR) : '';
  const resolved = petAssets.resolvePetDirectory({
    userDataPetDir: USER_PET_DIR,
    repoPetDir: REPO_PET_DIR,
    envPetDir
  });
  const report = petAssets.inspectPetDirectory(resolved.dir, resolved.sourceType);
  petContext = { dir: resolved.dir, sourceType: resolved.sourceType, report };
  return petContext;
}

function loadConfig() {
  config = loadConfigFromFile(CONFIG_PATH);
  return config;
}

function saveConfig() {
  try {
    config = saveConfigToFile(CONFIG_PATH, config);
  } catch (e) {
    console.error('[jellypet] save config failed', e.message);
  }
}

function applyClampOffset() {
  contentOffset = clampOffset(contentOffset, bodyRect, canvasRect, config.edgeClip, WIN_W, WIN_H);
}

function ensureVisible() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const res = computeEnsureVisiblePosition(b, bodyRect, contentOffset, disp.bounds, 0.35);
  if (!res.needsMove) return;

  contentOffset = { x: 0, y: 0 };
  sendOffset();
  win.setPosition(res.x, res.y);
}

function sendViewportSafeArea() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const area = computeViewportSafeArea({
    bounds: b,
    workArea: disp.workArea,
    screenBottom: disp.bounds.y + disp.bounds.height,
    contentOffset,
    dockSide
  });
  win.webContents.send('jp:safe-area', area);
}

function sendOffset() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('jp:offset', contentOffset);
    sendViewportSafeArea();
  }
}

function sendFx(fx) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('jp:fx', fx);
  }
}

function syncActivePalette() {
  const list = sessionStore.getActiveSessions();
  sendFx({ palette: resolvePaletteForState(list, config), soundEnabled: Boolean(config.sound) });
}

function updateSessionState(payload) {
  const { status, triggerFx } = sessionStore.updateSessionState(payload);
  if (win && !win.isDestroyed()) win.webContents.send('jp:status', status);
  syncActivePalette();
  if (triggerFx) sendFx(triggerFx);
  return status;
}

function guardLocalNavigation(contents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, targetUrl) => {
    const allowedOrigin = `http://127.0.0.1:${actualWebPort}`;
    if (!targetUrl.startsWith(allowedOrigin)) {
      event.preventDefault();
    }
  });
}

// ---------- 本地静态资源服务（支持端口冲突回退 + 运行时补丁） ----------
function resolveStaticRequestPath(urlPath) {
  const cleanUrl = decodeURIComponent((urlPath || '/').split('?')[0]);
  if (cleanUrl.startsWith('/workspace/')) {
    const sub = cleanUrl.slice('/workspace/'.length);
    const baseDir = path.resolve(petContext.dir || USER_PET_DIR);
    const target = path.resolve(baseDir, sub);
    if (target !== baseDir && !target.startsWith(baseDir + path.sep)) return null;
    return { target, kind: sub === 'pet.js' ? 'pet-js' : sub === 'index.html' ? 'pet-html' : 'asset' };
  }
  if (cleanUrl.startsWith('/pet/')) {
    const sub = cleanUrl.slice('/pet/'.length);
    const baseDir = path.resolve(petContext.dir || USER_PET_DIR);
    const target = path.resolve(baseDir, sub);
    if (target !== baseDir && !target.startsWith(baseDir + path.sep)) return null;
    return { target, kind: sub === 'pet.js' ? 'pet-js' : sub === 'index.html' ? 'pet-html' : 'asset' };
  }
  const rel = path.normalize(cleanUrl).replace(/^(\.\.[/\\])+/, '');
  const baseRoot = path.resolve(ROOT);
  const target = path.resolve(baseRoot, rel.replace(/^[/\\]+/, ''));
  if (target !== baseRoot && !target.startsWith(baseRoot + path.sep)) return null;
  return { target, kind: 'root' };
}

function listenWithFallback(srv, preferredPort, label) {
  return new Promise((resolve, reject) => {
    const tryListen = (port, isRetry) => {
      const onError = (err) => {
        if (err && err.code === 'EADDRINUSE' && !isRetry && port !== 0) {
          console.warn(`[jellypet] ${label} port ${port} in use, falling back to ephemeral port`);
          tryListen(0, true);
          return;
        }
        reject(err);
      };
      srv.once('error', onError);
      srv.listen(port, '127.0.0.1', () => {
        srv.removeListener('error', onError);
        const addr = srv.address();
        resolve({ port: addr && typeof addr === 'object' ? addr.port : port, fellBack: isRetry });
      });
    };
    tryListen(preferredPort, false);
  });
}

async function startWebServer() {
  webServer = http.createServer((req, res) => {
    let resolved = null;
    try {
      resolved = resolveStaticRequestPath(req.url || '/');
    } catch {
      res.writeHead(400); res.end('bad request'); return;
    }
    if (!resolved) {
      res.writeHead(403); res.end('forbidden'); return;
    }

    fs.readFile(resolved.target, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      let out = data;
      if (resolved.kind === 'pet-js') {
        const patched = petAssets.patchPetJsWithReport(data);
        out = patched.buffer;
      } else if (resolved.kind === 'pet-html') {
        const injected = petAssets.injectIndexHtml(data.toString('utf8'));
        out = Buffer.from(injected.html, 'utf8');
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(resolved.target)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(out);
    });
  });

  const res = await listenWithFallback(webServer, DEFAULT_WEB_PORT, 'web server');
  actualWebPort = res.port;
  if (res.fellBack) {
    portWarning = portWarning
      ? `${portWarning}；静态服务端口 ${DEFAULT_WEB_PORT} 被占用，已切换至 ${actualWebPort}`
      : `静态服务端口 ${DEFAULT_WEB_PORT} 被占用，已自动切换至 ${actualWebPort}`;
  }
  console.log(`[jellypet] pet page on http://127.0.0.1:${actualWebPort}/src/host.html`);
}

async function startStateServer() {
  server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        win: Boolean(win),
        activeSessions: sessions.size,
        statePort: actualStatePort,
        webPort: actualWebPort,
        assetsReady: Boolean(petContext.report && petContext.report.ready)
      }));
      return;
    }
    if (req.method === 'GET' && req.url === '/sessions') {
      sessionStore.pruneSessions();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, sessions: [...sessions.values()] }));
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
        let parsed = {};
        try {
          parsed = JSON.parse(body || '{}');
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid json' }));
          return;
        }
        const status = updateSessionState(parsed);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, state: sessionStore.getLastState(), activeCount: status.conversations.length }));
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'not found' }));
  });

  server.on('error', (err) => {
    console.error('[jellypet] state server error:', err.message);
  });

  const res = await listenWithFallback(server, DEFAULT_STATE_PORT, 'state server');
  actualStatePort = res.port;
  if (res.fellBack) {
    portWarning = portWarning
      ? `${portWarning}；状态端口 ${DEFAULT_STATE_PORT} 被占用，已切换至 ${actualStatePort}`
      : `状态端口 ${DEFAULT_STATE_PORT} 被占用，已切换至 ${actualStatePort}（如使用外部 Hook 请设置 JELLYPET_PORT=${actualStatePort}）`;
  }
  console.log(`[jellypet] state api on http://127.0.0.1:${actualStatePort}/state`);
}

function createWindow() {
  if (win && !win.isDestroyed()) {
    win.show();
    return;
  }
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

  guardLocalNavigation(win.webContents);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  const passthrough = process.argv.includes('--passthrough') ? '?passthrough=1' : '';
  win.loadURL(`http://127.0.0.1:${actualWebPort}/src/host.html${passthrough}`);

  // 自动化冒烟测试模式：--smoke-test <jsonOutPath>
  const smokeIdx = process.argv.indexOf('--smoke-test');
  if (smokeIdx > -1) {
    const outPath = process.argv[smokeIdx + 1];
    runSmokeTest(outPath).catch((err) => {
      console.error('[jellypet] smoke test failed:', err);
      app.exit(1);
    });
  }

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
        if (process.env.JP_DIZZY) {
          await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-dizzy',durationMs:4000},'*')");
          await new Promise((r) => setTimeout(r, 450));
          const expr = await win.webContents.executeJavaScript("document.getElementById('pet').contentWindow.__daimonPetDebug?.status?.()?.expression");
          console.log('[jellypet] dizzy test expr=' + expr);
        }
        if (process.env.JP_STICK || process.env.JP_DIZZY) {
          if (process.env.JP_STICK) {
            const [ax, ay] = process.env.JP_STICK.split(',').map(Number);
            await win.webContents.executeJavaScript(`window.postMessage({type:'jellypet:test-stick',ax:${ax},ay:${ay}},'*')`);
            await new Promise((r) => setTimeout(r, 700));
            console.log(`[jellypet] stick test ax=${ax} ay=${ay}`);
          }
        } else {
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
          const trace = [];
          for (let i = 0; i < 5; i++) {
            await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:0,dy:20},'*')");
            await new Promise((r) => setTimeout(r, 40));
            const bb = win.getBounds();
            trace.push(`win=${bb.y} off=${contentOffset.y} ball=${Math.round(bb.y + bodyRect.y + contentOffset.y)}`);
          }
          console.log('[jellypet] drag-down trace ' + trace.join(' | '));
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

  win.webContents.on('did-finish-load', () => { applyConfig(); sendViewportSafeArea(); });
  win.on('moved', () => sendViewportSafeArea());
  win.on('resized', () => sendViewportSafeArea());

  win.webContents.on('context-menu', () => {
    Menu.buildFromTemplate([
      { label: '管理面板…', accelerator: 'CmdOrCtrl+,', click: () => createSettingsWindow() },
      { label: '素材与诊断…', click: () => createSettingsWindow('assets') },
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

  const visibleTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    try { ensureVisible(); } catch (e) {}
  }, 2000);

  const cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    win.webContents.send('jp:cursor', pt);
  }, 50);
  win.on('closed', () => { clearInterval(cursorTimer); clearInterval(visibleTimer); win = null; });
}

async function runSmokeTest(outPath) {
  await new Promise((resolve) => {
    if (win && !win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', resolve);
  });
  await new Promise((r) => setTimeout(r, 800));

  const statesSeen = [];
  for (const st of ['working', 'waiting', 'failed', 'idle']) {
    const res = await httpJsonRequest('POST', `http://127.0.0.1:${actualStatePort}/state`, {
      state: st,
      sessionId: 'smoke:1',
      agent: 'Codex',
      title: 'Smoke Test'
    });
    statesSeen.push({ state: st, ok: res.ok, reportedState: res.state });
    await new Promise((r) => setTimeout(r, 150));
  }

  const beforeDrag = win.getBounds();
  await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag',dx:-30,dy:-20},'*')");
  await new Promise((r) => setTimeout(r, 250));
  const afterDrag = win.getBounds();

  await win.webContents.executeJavaScript("window.postMessage({type:'jellypet:drag-end',rect:null},'*')");
  await new Promise((r) => setTimeout(r, 250));

  createSettingsWindow();
  await new Promise((resolve) => {
    if (settingsWin && !settingsWin.webContents.isLoading()) return resolve();
    settingsWin.webContents.once('did-finish-load', resolve);
  });
  await new Promise((r) => setTimeout(r, 300));
  await settingsWin.webContents.executeJavaScript("document.querySelector('[data-scale=\"1.25\"]').click()");
  await new Promise((r) => setTimeout(r, 300));
  const scaledBounds = win.getBounds();

  await settingsWin.webContents.executeJavaScript("document.querySelector('[data-pomo=\"25\"]').click()");
  await new Promise((r) => setTimeout(r, 300));
  const pomoActiveSessions = sessions.size;
  const pomoBubbleText = await win.webContents.executeJavaScript(
    "document.getElementById('pet').contentDocument?.getElementById('conversation-bubble')?.textContent || ''"
  );
  await settingsWin.webContents.executeJavaScript("document.getElementById('pomoStop').click()");
  await new Promise((r) => setTimeout(r, 200));
  const pomoAfterStopSessions = sessions.size;

  const summary = {
    ok: true,
    webPort: actualWebPort,
    statePort: actualStatePort,
    assetsStatus: petContext.report?.status,
    statesSeen,
    dragDelta: { dx: afterDrag.x - beforeDrag.x, dy: afterDrag.y - beforeDrag.y },
    scaledBounds,
    pomoActiveSessions,
    pomoAfterStopSessions,
    pomoBubbleText,
    settingsLoaded: Boolean(settingsWin && !settingsWin.isDestroyed())
  };

  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  }
  console.log('[jellypet] smoke test result:', JSON.stringify(summary));
  app.quit();
}

function httpJsonRequest(method, urlStr, bodyObj) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = bodyObj ? JSON.stringify(bodyObj) : '';
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname,
      method,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload)
      }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data || '{}')); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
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
  isDraggingWin = false;
  if (!win) return null;
  if (!config.snap) { ensureVisible(); return null; }

  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const wa = disp.workArea;
  const screenBottom = disp.bounds.y + disp.bounds.height;
  const target = computeSnapTarget({
    bounds: b,
    workArea: wa,
    screenBottom,
    bodyRect,
    contentOffset,
    threshold: 60
  });
  if (!target) { dockSide = null; ensureVisible(); return null; }

  const { dx, dy, side } = target;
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

  const nb = win.getBounds();
  const residualX = (from.x + dx) - nb.x;
  const residualY = (from.y + dy) - nb.y;
  if (Math.abs(residualX) > 0.5 || Math.abs(residualY) > 0.5) {
    contentOffset.x += residualX;
    contentOffset.y += residualY;
    applyClampOffset();
    sendOffset();
  }

  dockSide = side;
  sendViewportSafeArea();
  return side;
});

function clearCrawlMotion() {
  if (crawlState.motionActive) {
    crawlState.motionActive = false;
    sendFx({ crawlMotion: { rock: 0, spread: 0, squash: 0, wobble: 0 } });
  }
}

ipcMain.on('jp:drag-start', () => {
  dockSide = null;
  isDraggingWin = true;
  crawlState = { mode: 'dwell', left: 4, dir: crawlState.dir, phase: 0, motionActive: crawlState.motionActive };
  clearCrawlMotion();
});

ipcMain.on('jp:hover', (_e, hovering) => {
  isHoveringPet = Boolean(hovering);
});

ipcMain.on('jp:dismiss-conv', (_e, id) => {
  if (typeof id === 'string' && sessions.delete(id)) {
    const status = sessionStore.buildStatusPayload();
    if (win) win.webContents.send('jp:status', status);
    syncActivePalette();
  }
});

ipcMain.on('jp:dismiss-all-conv', () => {
  sessions.clear();
  const status = sessionStore.buildStatusPayload();
  if (win) win.webContents.send('jp:status', status);
  syncActivePalette();
});

ipcMain.on('jp:open-conv', (_e, id) => {
  const s = sessions.get(id);
  if (!s) return;
  if (process.platform === 'darwin' && s.appName) {
    execFile('osascript', ['-e', `tell application "${s.appName.replace(/"/g, '')}" to activate`], () => {});
  } else if (s.cwd && fs.existsSync(s.cwd)) {
    shell.openPath(s.cwd).catch(() => {});
  }
});

setInterval(() => {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (!config.edgeCrawl || !dockSide || isDraggingWin || isHoveringPet) {
    clearCrawlMotion();
    return;
  }
  const dt = 0.033;
  crawlState.left -= dt;
  if (crawlState.mode === 'dwell') {
    clearCrawlMotion();
    if (crawlState.left <= 0) {
      crawlState.mode = 'crawl';
      const cycles = 2 + Math.floor(Math.random() * 3);
      crawlState.left = cycles * 0.85;
      crawlState.phase = 0;
      if (Math.random() < 0.5) crawlState.dir = -crawlState.dir;
    }
    return;
  }

  const cycleFreq = (Math.PI * 2) / 0.85;
  crawlState.phase += dt * cycleFreq;
  const p = crawlState.phase;
  const wave = Math.sin(p);
  const lunge = Math.pow(Math.max(0, wave), 1.6);
  const stretch = Math.sin(p - 0.55);
  const speed = 10 + 78 * lunge;

  const isHorizEdge = dockSide.y !== 0;
  let rockSign = 1;
  if (dockSide.y > 0) rockSign = crawlState.dir;
  else if (dockSide.y < 0) rockSign = -crawlState.dir;
  else if (dockSide.x > 0) rockSign = -crawlState.dir;
  else if (dockSide.x < 0) rockSign = crawlState.dir;

  crawlState.motionActive = true;
  sendFx({
    crawlMotion: {
      rock: rockSign * (0.24 * lunge + 0.10 * Math.sin(p)),
      spread: 0.16 * stretch,
      squash: -0.14 * stretch,
      wobble: 0.015 * (0.4 + 0.6 * lunge),
      lookX: isHorizEdge ? crawlState.dir : 0,
      lookY: isHorizEdge ? 0 : crawlState.dir
    }
  });

  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const wa = disp.workArea;
  const screenBottom = disp.bounds.y + disp.bounds.height;
  const hasBubble = sessions.size > 0;
  const pad = hasBubble ? 120 : 36;

  const resetDwell = () => {
    crawlState.mode = 'dwell';
    crawlState.left = 4.0 + Math.random() * 5.0;
    crawlState.phase = 0;
    clearCrawlMotion();
  };

  const stepPx = crawlState.dir * speed * dt;
  if (isHorizEdge) {
    const ballL = b.x + bodyRect.x + contentOffset.x;
    const minBallL = wa.x + pad;
    const maxBallL = wa.x + wa.width - bodyRect.width - pad;
    const nextBallL = ballL + stepPx;
    if (nextBallL <= minBallL) {
      win.setPosition(Math.round(minBallL - bodyRect.x - contentOffset.x), b.y);
      crawlState.dir = 1;
      resetDwell();
    } else if (nextBallL >= maxBallL) {
      win.setPosition(Math.round(maxBallL - bodyRect.x - contentOffset.x), b.y);
      crawlState.dir = -1;
      resetDwell();
    } else {
      win.setPosition(Math.round(b.x + stepPx), b.y);
      if (crawlState.left <= 0) resetDwell();
    }
  } else {
    const ballT = b.y + bodyRect.y + contentOffset.y;
    const minBallT = wa.y + pad;
    const maxBallT = screenBottom - bodyRect.height - pad;
    const nextBallT = ballT + stepPx;
    if (nextBallT <= minBallT) {
      win.setPosition(b.x, Math.round(minBallT - bodyRect.y - contentOffset.y));
      crawlState.dir = 1;
      resetDwell();
    } else if (nextBallT >= maxBallT) {
      win.setPosition(b.x, Math.round(maxBallT - bodyRect.y - contentOffset.y));
      crawlState.dir = -1;
      resetDwell();
    } else {
      win.setPosition(b.x, Math.round(b.y + stepPx));
      if (crawlState.left <= 0) resetDwell();
    }
  }
}, 33);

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
  setTimeout(() => {
    if (!win) return;
    const a = win.getBounds();
    const rx = tx - a.x;
    const ry = ty - a.y;
    if (Math.abs(rx) > 1 || Math.abs(ry) > 1) {
      contentOffset.x += rx;
      contentOffset.y += ry;
      applyClampOffset();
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

// ---------- 番茄钟 / 久坐提醒 ----------
let pomodoro = {
  running: false,
  mode: 'focus',
  durationMs: 25 * 60 * 1000,
  endAt: 0,
  timer: null,
  tickTimer: null,
  halfwayNotified: false,
  ticksElapsed: 0
};
let remindTimer = null;

function pushReminderBubble(title, text) {
  const status = sessionStore.pushReminder(title, text);
  if (win && !win.isDestroyed()) win.webContents.send('jp:status', status);
  syncActivePalette();
  sendFx({ action: 'wink_jump_tilt', expression: 'happy', durationMs: 3200, sfx: 'remind' });
}

function getPomodoroSnapshot() {
  const remainingSec = pomodoro.running ? Math.max(0, Math.ceil((pomodoro.endAt - Date.now()) / 1000)) : 0;
  return {
    running: pomodoro.running,
    mode: pomodoro.mode,
    durationMin: Math.round(pomodoro.durationMs / 60000),
    remainingSec
  };
}

function stopPomodoro({ silent = false } = {}) {
  const wasRunning = pomodoro.running;
  if (pomodoro.timer) { clearTimeout(pomodoro.timer); pomodoro.timer = null; }
  if (pomodoro.tickTimer) { clearInterval(pomodoro.tickTimer); pomodoro.tickTimer = null; }
  pomodoro.running = false;
  pomodoro.endAt = 0;
  pomodoro.halfwayNotified = false;
  pomodoro.ticksElapsed = 0;

  const nextStatus = sessionStore.stopPomodoroSession();
  if (nextStatus && win && !win.isDestroyed()) {
    win.webContents.send('jp:status', nextStatus);
  }
  syncActivePalette();
  if (wasRunning && !silent) {
    sendFx({ action: 'wobble', expression: 'normal', sfx: 'pop' });
  }
  return getPomodoroSnapshot();
}

function startPomodoro(minutes = 25, mode = 'focus') {
  stopPomodoro({ silent: true });
  const mins = Math.max(1, Math.min(180, Number(minutes) || 25));
  const resolvedMode = mode === 'break' ? 'break' : 'focus';
  pomodoro.mode = resolvedMode;
  pomodoro.durationMs = mins * 60 * 1000;
  pomodoro.endAt = Date.now() + pomodoro.durationMs;
  pomodoro.running = true;
  pomodoro.halfwayNotified = false;
  pomodoro.ticksElapsed = 0;

  const initialSec = Math.ceil(pomodoro.durationMs / 1000);
  const status = sessionStore.startPomodoroSession({
    mode: resolvedMode,
    durationMin: mins,
    remainingSec: initialSec
  });
  if (win && !win.isDestroyed()) {
    win.webContents.send('jp:status', status);
  }
  syncActivePalette();
  sendFx({
    action: resolvedMode === 'break' ? 'jump' : 'wink_jump_tilt',
    expression: resolvedMode === 'break' ? 'happy' : 'cute',
    durationMs: 2600,
    sfx: resolvedMode === 'break' ? 'pomo_break' : 'pomo_start'
  });

  pomodoro.tickTimer = setInterval(() => {
    if (!pomodoro.running) return;
    pomodoro.ticksElapsed += 1;
    const remMs = Math.max(0, pomodoro.endAt - Date.now());
    const remSec = Math.ceil(remMs / 1000);
    const tick = sessionStore.updatePomodoroCountdown(remSec, pomodoro.mode);
    if (tick && win && !win.isDestroyed()) {
      win.webContents.send('jp:pomodoro-tick', tick);
    }

    // 半程鼓励动作（总时长 >= 4 分钟时在 50% 处跳一下眨眼）
    if (!pomodoro.halfwayNotified && mins >= 4 && remMs <= pomodoro.durationMs / 2) {
      pomodoro.halfwayNotified = true;
      sendFx({
        action: 'wink_jump_tilt',
        expression: pomodoro.mode === 'break' ? 'happy' : 'cute',
        durationMs: 2200,
        sfx: 'pop'
      });
    } else if (pomodoro.ticksElapsed % 45 === 0) {
      // 进行中每 45 秒伴随一次轻柔小动作，让桌宠保持陪伴感
      if (pomodoro.mode === 'break') {
        sendFx({ action: 'jump', expression: 'happy', durationMs: 2000 });
      } else {
        sendFx({ action: 'wobble' });
      }
    }
  }, 1000);

  pomodoro.timer = setTimeout(() => {
    const finishedMode = pomodoro.mode;
    stopPomodoro({ silent: true });
    if (finishedMode === 'focus') {
      pushReminderBubble('🍅 番茄钟完成！', `已专注 ${mins} 分钟，起身喝口水休息一下吧~`);
    } else {
      pushReminderBubble('🍅 休息结束', `${mins} 分钟休息完啦，准备开启下一轮专注！`);
    }
  }, pomodoro.durationMs);
  return getPomodoroSnapshot();
}

function resetSedentaryTimer() {
  if (remindTimer) { clearInterval(remindTimer); remindTimer = null; }
  const mins = Number(config.remindMinutes) || 0;
  if (mins > 0) {
    remindTimer = setInterval(() => {
      pushReminderBubble('💧 久坐提醒', `已经连续工作 ${mins} 分钟啦，活动一下肩膀、喝口水吧~`);
    }, mins * 60 * 1000);
  }
}

setInterval(() => {
  if (!sessions.size) return;
  const before = sessions.size;
  sessionStore.pruneSessions();
  if (sessions.size !== before && win && !win.isDestroyed()) {
    win.webContents.send('jp:status', sessionStore.buildStatusPayload());
    syncActivePalette();
  }
}, 4000);

function applyConfig() {
  if (!win || win.isDestroyed()) return;
  const w = Math.round(WIN_W * config.scale);
  const h = Math.round(WIN_H * config.scale);
  const b = win.getBounds();
  if (b.width !== w || b.height !== h) {
    win.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
  }
  petScale = config.scale;
  applyClampOffset();
  sendOffset();
  win.setAlwaysOnTop(Boolean(config.alwaysOnTop), 'screen-saver');
  win.webContents.send('jp:scale', config.scale);
  win.webContents.send('jp:passthrough', Boolean(config.passthrough));
  syncActivePalette();
  resetSedentaryTimer();
  try { app.setLoginItemSettings({ openAtLogin: Boolean(config.autoLaunch) }); } catch (e) {}
}

function applyScale(next) {
  const sanitized = sanitizeConfig({ scale: next }, config);
  if (!win || win.isDestroyed()) return;
  petScale = sanitized.scale;
  const b = win.getBounds();
  const w = Math.round(WIN_W * petScale);
  const h = Math.round(WIN_H * petScale);
  win.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
  win.webContents.send('jp:scale', petScale);
  config.scale = petScale;
  saveConfig();
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'JellyPet',
      submenu: [
        { label: '管理面板…', accelerator: 'CmdOrCtrl+,', click: () => createSettingsWindow() },
        { label: '素材与诊断…', click: () => createSettingsWindow('assets') },
        { type: 'separator' },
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
  if (!win || win.isDestroyed()) return;
  const pt = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(pt);
  contentOffset = { x: 0, y: 0 };
  sendOffset();
  dockSide = null;
  win.setBounds(computeResetPosition({ workArea: d.workArea, bodyRect, petScale, winW: WIN_W, winH: WIN_H }));
}

function createSettingsWindow(initialTab = null) {
  const query = initialTab ? `?tab=${encodeURIComponent(initialTab)}` : '';
  const url = `http://127.0.0.1:${actualWebPort}/src/settings.html${query}`;
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (initialTab) settingsWin.loadURL(url);
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 480,
    height: 740,
    resizable: true,
    minWidth: 420,
    minHeight: 560,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'JellyPet 管理',
    backgroundColor: '#16171b',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  guardLocalNavigation(settingsWin.webContents);
  settingsWin.loadURL(url);
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('JellyPet 果冻');
  const build = () => Menu.buildFromTemplate([
    { label: '管理面板…', click: () => createSettingsWindow() },
    { label: '素材与诊断…', click: () => createSettingsWindow('assets') },
    { type: 'separator' },
    { label: '重置位置', click: () => resetPosition() },
    { label: '显示 / 隐藏', click: () => { if (win) win.isVisible() ? win.hide() : win.show(); } },
    { type: 'separator' },
    { label: '退出 JellyPet', click: () => { app.isQuitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(build());
  tray.on('click', () => createSettingsWindow());
}

function ensurePetWindowAfterImport() {
  refreshPetContext();
  if (petContext.report && petContext.report.ready) {
    if (!win || win.isDestroyed()) {
      createWindow();
    } else {
      win.reload();
      win.show();
    }
  }
}

// ---------- 管理面板 IPC ----------
ipcMain.handle('settings:get', () => ({
  config,
  bounds: win && !win.isDestroyed() ? win.getBounds() : { x: 0, y: 0, width: 0, height: 0 },
  state: sessionStore.getLastState(),
  pomodoro: getPomodoroSnapshot(),
  activeSessions: sessions.size,
  statePort: actualStatePort,
  webPort: actualWebPort,
  portWarning,
  petReport: petContext.report
}));

ipcMain.handle('settings:pomodoro-start', (_e, { minutes, mode } = {}) => startPomodoro(minutes, mode));
ipcMain.handle('settings:pomodoro-stop', () => stopPomodoro());
ipcMain.handle('settings:test-remind', () => {
  pushReminderBubble('💧 久坐提醒', '已经连续工作一段时间啦，活动一下肩膀、喝口水吧~');
  return true;
});

ipcMain.handle('settings:apply', (_e, patch = {}) => {
  config = sanitizeConfig(patch, config);
  saveConfig();
  if (win && !win.isDestroyed()) applyConfig();
  return config;
});

ipcMain.handle('settings:test-state', (_e, state) => {
  const allowed = new Set(['idle', 'working', 'waiting', 'failed']);
  const nextState = allowed.has(state) ? state : 'idle';
  sessionStore.setLastState(nextState);
  if (nextState === 'idle') {
    sessions.clear();
  }
  if (win && !win.isDestroyed()) win.webContents.send('jp:status', statusFor(nextState));
  return true;
});

ipcMain.handle('settings:test-multi', () => {
  updateSessionState({ sessionId: 'demo:1', title: '调研桌宠表情渲染方案', state: 'working' });
  updateSessionState({ sessionId: 'demo:2', title: '排查多会话气泡裁切问题', state: 'waiting' });
  updateSessionState({ sessionId: 'demo:3', title: '重构 hooks 自动接入脚本', state: 'working' });
  return true;
});

ipcMain.handle('settings:test-dizzy', () => {
  if (win && !win.isDestroyed()) {
    win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-dizzy'},'*')").catch(() => {});
  }
  return true;
});

ipcMain.handle('settings:test-expr', (_e, expr) => {
  const allowedExpr = new Set(['starry', 'shy', 'happy', 'dizzy', 'pleading', 'angry', 'sleepy', 'cute', 'wink', 'normal']);
  if (win && !win.isDestroyed() && typeof expr === 'string' && allowedExpr.has(expr)) {
    if (expr === 'dizzy') {
      win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-dizzy'},'*')").catch(() => {});
    } else {
      win.webContents.executeJavaScript(`window.postMessage({type:'jellypet:test-expr',expr:${JSON.stringify(expr)}},'*')`).catch(() => {});
    }
  }
  return true;
});

ipcMain.handle('settings:hooks-list', () => hooksManager.listHooks(actualStatePort));

ipcMain.handle('settings:hooks-toggle', (_e, { agentId, enable } = {}) => {
  try {
    const res = hooksManager.toggleHookWithSummary(agentId, Boolean(enable), actualStatePort);
    return { ok: true, status: res.status, summary: res.summary, all: hooksManager.listHooks(actualStatePort) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:hooks-repair', (_e, { agentId } = {}) => {
  try {
    const res = hooksManager.repairHook(agentId, actualStatePort);
    return { ok: true, status: res.status, summary: res.summary, all: hooksManager.listHooks(actualStatePort) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:hooks-restore', (_e, { agentId } = {}) => {
  try {
    const res = hooksManager.restoreHookBackup(agentId);
    return { ok: true, status: res.status, restored: res.restored, all: hooksManager.listHooks(actualStatePort) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:assets-doctor', () => refreshPetContext().report);

ipcMain.handle('settings:assets-discover', () => petAssets.discoverKimiWorkAssets());

ipcMain.handle('settings:assets-import-dir', (_e, { sourceDir } = {}) => {
  try {
    const report = petAssets.importPetAssets(sourceDir, USER_PET_DIR);
    ensurePetWindowAfterImport();
    return { ok: true, report };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:assets-pick-dir', async () => {
  const res = await dialog.showOpenDialog(settingsWin || win || undefined, {
    title: '选择包含 pet.json / pet.js / index.html 的素材目录',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return { canceled: true };
  }
  try {
    const report = petAssets.importPetAssets(res.filePaths[0], USER_PET_DIR);
    ensurePetWindowAfterImport();
    return { ok: true, report };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:assets-repair-html', () => {
  try {
    const ctx = refreshPetContext();
    if (!ctx.dir || !fs.existsSync(path.join(ctx.dir, 'index.html'))) {
      throw new Error('找不到 index.html');
    }
    const htmlPath = path.join(ctx.dir, 'index.html');
    const injected = petAssets.injectIndexHtml(fs.readFileSync(htmlPath, 'utf8'));
    const tmp = htmlPath + '.jellypet.tmp';
    fs.writeFileSync(tmp, injected.html, 'utf8');
    fs.renameSync(tmp, htmlPath);
    ensurePetWindowAfterImport();
    return { ok: true, report: refreshPetContext().report };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('settings:copy-text', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('settings:reveal-path', (_e, targetPath) => {
  if (targetPath && fs.existsSync(targetPath)) shell.showItemInFolder(targetPath);
  return true;
});

ipcMain.handle('settings:reset', () => { resetPosition(); return true; });
ipcMain.handle('settings:hide', () => { if (win) { win.isVisible() ? win.hide() : win.show(); } return true; });
ipcMain.handle('settings:quit', () => { app.isQuitting = true; app.quit(); return true; });

if (gotInstanceLock) {
  app.whenReady().then(async () => {
    hooksManager.configureHooksManager({ backupDir: HOOKS_BACKUP_DIR });
    loadConfig();
    refreshPetContext();
    buildMenu();
    await startWebServer();
    await startStateServer();
    createTray();

    if (petContext.report.ready || process.argv.includes('--capture') || process.argv.includes('--smoke-test')) {
      createWindow();
    } else {
      createSettingsWindow('assets');
    }

    app.on('activate', () => {
      if (petContext.report && petContext.report.ready) {
        if (!win) createWindow();
      } else {
        createSettingsWindow('assets');
      }
    });
  });

  app.on('before-quit', () => {
    if (pomodoro.timer) { clearTimeout(pomodoro.timer); pomodoro.timer = null; }
    if (pomodoro.tickTimer) { clearInterval(pomodoro.tickTimer); pomodoro.tickTimer = null; }
    if (remindTimer) { clearInterval(remindTimer); remindTimer = null; }
    if (server) { try { server.close(); } catch {} }
    if (webServer) { try { webServer.close(); } catch {} }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || app.isQuitting || process.argv.includes('--capture') || process.argv.includes('--smoke-test')) {
      app.quit();
    }
  });
}
