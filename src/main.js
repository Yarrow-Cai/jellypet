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
  computeResetPosition,
  effectiveBodyRect,
  maxLiftFor,
  consumeLiftOnDrag,
  consumeOffsetOnDrag
} = require('./core/geometry');
const {
  resolvePaletteForState,
  resolveMixForState,
  summarizeAgentState,
  statusFor,
  createSessionStore
} = require('./core/sessions');
const {
  TERMINAL_ONLY_TOOLS,
  toolCategory,
  describeTool,
  isDangerous,
  shouldReleasePending
} = require('./core/agent-events');
const { getAgentPalette, AGENT_PALETTES } = require('./core/config');
const { planMove, trajectory, chooseNext } = require('./core/locomotion');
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
// 渲染层上报的球体矩形（iframe 坐标）及上报时宠物在 iframe 内被“抬起”的像素
let bodyRect = { x: 145, y: 259, width: 73, height: 73 };
let bodyLift = 0;
let canvasRect = { x: 58.5, y: 177, width: 243, height: 243 };
let contentOffset = { x: 0, y: 0 };
// macOS 不让窗口越过菜单栏：窗口顶到工作区上沿后，剩下的上移量改为把宠物在页面内抬高（原版 anchor 协议），
// 球体就能真正贴到顶边，且下方整窗高度都留给气泡
let petLift = 0;
let petScale = 1;
let isDraggingWin = false;
let isHoveringPet = false;
let crawlState = { mode: 'dwell', left: 4, dir: 1, phase: 0, motionActive: false };

const sessionStore = createSessionStore();
const sessions = sessionStore.sessions;

// ---------- 单实例锁 ----------
const allowMulti = process.env.JELLYPET_ALLOW_MULTI_INSTANCE === '1' || process.argv.includes('--capture') || process.argv.includes('--smoke-test') || process.argv.includes('--dev-script');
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

/** Ball rect in window coordinates for the current lift (the reported rect may predate a lift change). */
function ballRect() {
  return effectiveBodyRect(bodyRect, bodyLift, petLift);
}

function setLift(next) {
  const v = Math.round(Math.max(0, Math.min(maxLiftFor(bodyRect, bodyLift), Number(next) || 0)));
  if (v === petLift) return;
  petLift = v;
  if (win && !win.isDestroyed()) win.webContents.send('jp:lift', petLift);
}

function applyClampOffset() {
  contentOffset = clampOffset(contentOffset, ballRect(), canvasRect, config.edgeClip, WIN_W, WIN_H);
}

function ensureVisible() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const res = computeEnsureVisiblePosition(b, ballRect(), contentOffset, disp.bounds, 0.35);
  if (!res.needsMove) return;

  contentOffset = { x: 0, y: 0 };
  setLift(0);
  sendOffset();
  const base = effectiveBodyRect(bodyRect, bodyLift, 0);
  const again = computeEnsureVisiblePosition(b, base, contentOffset, disp.bounds, 0.35);
  win.setPosition(again.x, again.y);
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

let palettePreviewUntil = 0;

function syncActivePalette() {
  syncTrayIcon(summarizeAgentState(sessionStore.getActiveSessions()));
  if (Date.now() < palettePreviewUntil) return; // 管理面板正在预览配色
  const list = sessionStore.getActiveSessions();
  sendFx({
    palette: resolvePaletteForState(list, config),
    mix: resolveMixForState(list, config),
    soundEnabled: Boolean(config.sound),
    idleAntics: config.idleAntics !== false
  });
}

function pushStatus(status) {
  if (status && win && !win.isDestroyed()) win.webContents.send('jp:status', status);
}

// 干活时的小动作：按工具类型给一点反馈，限频避免一直抖
let lastToolFxAt = 0;
const TOOL_FX_INTERVAL_MS = 7000;

function maybeToolFx(payload) {
  if (payload.event !== 'PreToolUse' || payload.state !== 'working') return;
  const cat = toolCategory(payload.toolName);
  const now = Date.now();
  if (!cat || now - lastToolFxAt < TOOL_FX_INTERVAL_MS) return;
  lastToolFxAt = now;
  sendFx({ toolFx: cat });
}

function updateSessionState(payload = {}) {
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : '';
  // 会话已越过某个待审批请求（终端里处理了 / 回合结束），放行钩子，别让它干等
  if (sessionId && payload.event) {
    for (const entry of [...pendingPermissions.values()]) {
      if (entry.sessionId === sessionId && shouldReleasePending(payload.event, entry, payload)) {
        resolvePermission(entry.id, null, 'moved-on', { silent: true });
      }
    }
  }
  const next = { ...payload };
  if (next.state === 'working' && next.toolName && !next.progressText) {
    next.progressText = describeTool(next.toolName, next.detail, 'progress');
  }
  // 没走审批桥的「等你确认」（旧版钩子 / 其它 Agent）：同样写出具体要做什么
  if (next.state === 'waiting' && next.toolName && !next.text && !next.permission) {
    next.text = describeTool(next.toolName, next.detail, 'ask');
  }
  const { status, triggerFx } = sessionStore.updateSessionState(next);
  pushStatus(status);
  syncActivePalette();
  if (triggerFx && triggerFx.dundun && config.autoHop !== false && canMoveNow()) {
    // 长任务收工：真的蹦跳着走几步庆祝，而不是原地跳
    const { dundun, ...rest } = triggerFx;
    sendFx(rest);
    celebrateHops(dundun);
  } else if (triggerFx) {
    sendFx(triggerFx);
  } else {
    maybeToolFx(next);
  }
  return status;
}

// ---------- 气泡审批（Claude Code PermissionRequest） ----------
// 钩子把请求 POST 到 /permission 后一直等响应；这里持有响应直到：气泡里点了允许/拒绝、
// 用户切回了发起请求的终端、超时、或会话已经往下走。拿不到决定就回 null，终端照常弹原生确认。
const pendingPermissions = new Map();
let permissionSeq = 0;

function frontmostBundleId() {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') return resolve('');
    execFile('osascript', ['-e', 'id of application (path to frontmost application as text)'], { timeout: 1500 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || '').trim());
    });
  });
}

function permissionCardText(meta) {
  return describeTool(meta.toolName, meta.detail, 'ask');
}

function showPermissionCard(entry) {
  updateSessionState({
    ...entry.body,
    sessionId: entry.sessionId,
    state: 'waiting',
    text: permissionCardText(entry.meta),
    permission: entry.meta
  });
}

function resolvePermission(id, decision, reason, { silent = false } = {}) {
  const entry = pendingPermissions.get(id);
  if (!entry || entry.resolved) return false;
  entry.resolved = true;
  pendingPermissions.delete(id);
  clearTimeout(entry.timer);
  clearInterval(entry.poll);
  if (entry.res) {
    try {
      entry.res.writeHead(200, { 'content-type': 'application/json' });
      entry.res.end(JSON.stringify({ ok: true, decision: decision || null, reason }));
    } catch {}
  }
  if (silent) return true;

  const session = sessions.get(entry.sessionId);
  const queued = [...pendingPermissions.values()].find((e) => e.sessionId === entry.sessionId);
  if (queued) {
    // 同一会话还有排队的审批（并行子任务）：直接换下一张卡
    if (decision === 'deny') sendFx({ plead: 1.6, sfx: 'deny' });
    else if (decision === 'allow') sendFx({ sfx: 'allow' });
    showPermissionCard(queued);
    return true;
  }
  if (decision === 'allow' || decision === 'deny') {
    const label = decision === 'allow' ? '已允许' : '已拒绝';
    updateSessionState({
      state: 'working',
      sessionId: entry.sessionId,
      progressText: `${label}：${describeTool(entry.toolName, entry.detail, 'progress')}`
    });
    sendFx(decision === 'allow'
      ? { action: 'jump', sfx: 'allow' }
      : { plead: 1.6, sfx: 'deny' });
  } else if (session && session.state === 'waiting' && session.permission && session.permission.id === id) {
    // 交给终端：保留卡片但去掉按钮，文案提示去终端确认
    pushStatus(sessionStore.setPermission(entry.sessionId, {
      ...session.permission,
      interactive: false,
      handoff: reason === 'aborted' ? '' : '请在终端里确认'
    }));
  }
  return true;
}

function handlePermissionRequest(body, res) {
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : 'Agent:default';
  const toolName = typeof body.toolName === 'string' ? body.toolName.slice(0, 80) : '';
  const detail = typeof body.detail === 'string' ? body.detail.slice(0, 200) : '';
  const waitSec = Number(config.permissionWaitSec) || 0;
  // 气泡被关掉时没法点「允许 / 拒绝」：直接交还终端，别让钩子干等
  const interactive = waitSec > 0 && config.showBubbles !== false && !TERMINAL_ONLY_TOOLS.has(toolName);
  const id = `perm-${Date.now().toString(36)}-${++permissionSeq}`;
  const meta = {
    id,
    toolName,
    detail,
    danger: isDangerous(toolName, detail),
    interactive,
    expiresAt: interactive ? Date.now() + waitSec * 1000 : 0
  };

  const entry = {
    id,
    sessionId,
    toolName,
    detail,
    meta,
    body,
    toolKey: typeof body.toolKey === 'string' ? body.toolKey : '',
    bundleId: typeof body.appBundleId === 'string' ? body.appBundleId : '',
    res,
    resolved: false,
    timer: null,
    poll: null
  };
  const busyAhead = [...pendingPermissions.values()].some((e) => e.sessionId === sessionId);
  pendingPermissions.set(id, entry);
  if (busyAhead) {
    // 前面还有一张卡没处理：排队，等它解决后再展示
    updateSessionState({ ...body, sessionId, state: 'waiting' });
  } else {
    showPermissionCard(entry);
  }

  if (!interactive) {
    resolvePermission(id, null, 'display-only');
    return;
  }
  entry.timer = setTimeout(() => resolvePermission(id, null, 'timeout'), waitSec * 1000);
  // 钩子进程被杀（用户按 Esc、Claude Code 已在别处拿到决定）→ 连接断开，收起按钮
  if (res) res.on('close', () => resolvePermission(id, null, 'aborted'));
  if (entry.bundleId && entry.bundleId !== 'com.github.Electron') {
    const checkFront = async () => {
      if (entry.resolved) return;
      if ((await frontmostBundleId()) === entry.bundleId) resolvePermission(id, null, 'terminal-focused');
    };
    checkFront();
    entry.poll = setInterval(checkFront, 800);
  }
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
    if (req.method === 'POST' && (req.url === '/state' || req.url === '/permission')) {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 16384) req.destroy(); });
      req.on('end', () => {
        let parsed = {};
        try {
          parsed = JSON.parse(body || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid json' }));
          return;
        }
        delete parsed.permission; // 审批元数据只能由宿主生成
        if (req.url === '/permission') {
          // 响应会被持有到有结果为止（见 handlePermissionRequest）；客户端只能提交请求，决定只能来自宠物窗口的点击
          handlePermissionRequest(parsed, res);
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

  // 开发脚本模式（仅源码运行）：electron . --dev-script ./x.js → 页面就绪后把内部 API 交给脚本，跑完退出
  const devIdx = process.argv.indexOf('--dev-script');
  if (devIdx > -1 && !app.isPackaged) {
    const file = path.resolve(process.argv[devIdx + 1] || '');
    win.webContents.on('console-message', (_e, level, message) => {
      if (process.env.JP_VERBOSE) console.log(`[renderer:${level}] ${message}`);
    });
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        Promise.resolve()
          .then(() => require(file)(createDevApi()))
          .catch((err) => console.error('[jellypet] dev script failed:', err && err.stack ? err.stack : err))
          .finally(() => app.quit());
      }, 3500);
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

  win.webContents.on('did-finish-load', () => {
    applyConfig();
    sendViewportSafeArea();
    if (petLift > 0) win.webContents.send('jp:lift', petLift); // 重载后页面回到默认锚点，补发一次
  });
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
      {
        label: '显示气泡',
        type: 'checkbox',
        checked: config.showBubbles !== false,
        click: (item) => setShowBubbles(item.checked)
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

function createDevApi() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    wait,
    win: () => win,
    settingsWin: () => settingsWin,
    tray: () => tray,
    trayState: () => trayState,
    openSettings: (tab) => createSettingsWindow(tab || null),
    updateSessionState,
    handlePermissionRequest,
    sendFx,
    dockToTop,
    resetPosition,
    demoMove,
    ballOnScreen: () => ballOnScreen(),
    moveState: () => ({ dockSide, chainBusy, moving: Boolean(moveRun), crawl: crawlState.mode, restInMs: moveRestUntil - Date.now() }),
    sessions,
    pendingPermissions,
    screen,
    statePort: () => actualStatePort,
    exec: (js) => win.webContents.executeJavaScript(js),
    execSettings: (js) => settingsWin.webContents.executeJavaScript(js),
    post: (msg) => win.webContents.executeJavaScript(`window.postMessage(${JSON.stringify(msg)},'*')`),
    geometry: () => ({ bounds: win.getBounds(), workArea: screen.getDisplayMatching(win.getBounds()).workArea, petLift, contentOffset, bodyRect, bodyLift, ball: ballRect(), dockSide }),
    capture: async (out, target = 'pet') => {
      const wc = target === 'settings' ? settingsWin.webContents : win.webContents;
      const img = await wc.capturePage();
      fs.writeFileSync(out, img.toPNG());
      return out;
    }
  };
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

  // 气泡审批往返：钩子 POST /permission 挂起 → 宠物窗口里点允许/拒绝 → 钩子拿到决定
  const permissionRoundTrip = async (decision) => {
    const pending = httpJsonRequest('POST', `http://127.0.0.1:${actualStatePort}/permission`, {
      sessionId: 'smoke:perm',
      agent: 'Claude Code',
      title: 'Smoke Permission',
      toolName: 'Bash',
      detail: 'npm test'
    });
    let entry = null;
    for (let i = 0; i < 40 && !entry; i++) {
      await new Promise((r) => setTimeout(r, 50));
      entry = [...pendingPermissions.values()].find((e) => e.sessionId === 'smoke:perm') || null;
    }
    if (!entry) return { decision: 'never-pending' };
    const card = sessions.get('smoke:perm');
    await win.webContents.executeJavaScript(`window.jp.decidePermission(${JSON.stringify(entry.id)}, ${JSON.stringify(decision)})`);
    const res = await pending;
    const after = sessions.get('smoke:perm');
    return {
      decision: res.decision,
      cardText: card?.text || '',
      cardInteractive: Boolean(card?.permission?.interactive),
      stateAfter: after?.state,
      progressAfter: after?.progressText || ''
    };
  };
  const permissionAllow = await permissionRoundTrip('allow');
  const permissionDeny = await permissionRoundTrip('deny');
  updateSessionState({ sessionId: 'smoke:perm', state: 'idle', silent: true });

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
  const agentGridItems = await settingsWin.webContents.executeJavaScript("document.querySelectorAll('#agentGrid .agent-item').length");

  // 关掉「显示任务气泡」：宠物页隐藏气泡、气泡审批直接交还终端；再打开就恢复
  const petBubblesHidden = () => win.webContents.executeJavaScript(
    "document.getElementById('pet').contentDocument.documentElement.classList.contains('jp-bubbles-off')"
  );
  await settingsWin.webContents.executeJavaScript("document.getElementById('showBubbles').click()");
  await new Promise((r) => setTimeout(r, 400));
  const bubblesOff = { configShowBubbles: config.showBubbles, petHidden: await petBubblesHidden() };
  const offStartedAt = Date.now();
  const offRes = await httpJsonRequest('POST', `http://127.0.0.1:${actualStatePort}/permission`, {
    sessionId: 'smoke:perm-off',
    agent: 'Claude Code',
    title: 'Smoke Permission',
    toolName: 'Bash',
    detail: 'npm test'
  });
  bubblesOff.permissionDecision = offRes.decision ?? null;
  bubblesOff.permissionReason = offRes.reason;
  bubblesOff.permissionMs = Date.now() - offStartedAt;
  updateSessionState({ sessionId: 'smoke:perm-off', state: 'idle', silent: true });
  await settingsWin.webContents.executeJavaScript("document.getElementById('showBubbles').click()");
  await new Promise((r) => setTimeout(r, 400));
  bubblesOff.restored = { configShowBubbles: config.showBubbles, petHidden: await petBubblesHidden() };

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
    permissionAllow,
    permissionDeny,
    bubblesOff,
    agentGridItems,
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
  restAfterMove(3, 6); // 放下后先歇几秒，再自己蹦跳着走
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
    bodyRect: ballRect(),
    contentOffset,
    threshold: 60
  });
  if (!target) { dockSide = null; ensureVisible(); return null; }
  return animateDock(target.dx, target.dy, target.side);
});

/** Slide the ball by (dx, dy) onto `side`, turning blocked upward motion into lift frame by frame. */
async function animateDock(dx, dy, side) {
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  // 纵向用“虚拟窗口 y”（不受菜单栏限制的位置）做插值：窗口到顶后，剩余位移逐帧转成 lift，球不会在最后一帧跳一下
  const fromX = b.x;
  const fromVY = b.y - petLift;
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    if (!win) return null;
    const t = i / steps;
    const e = 1 - Math.pow(1 - t, 3);
    const vy = Math.round(fromVY + dy * e);
    const wy = Math.max(vy, wa.y);
    win.setPosition(Math.round(fromX + dx * e), wy);
    setLift(wy - vy);
    await new Promise((res) => setTimeout(res, 14));
  }
  if (!win) return null;

  const nb = win.getBounds();
  const residualX = (fromX + dx) - nb.x;
  const residualY = (fromVY + dy) - (nb.y - petLift);
  if (Math.abs(residualX) > 0.5 || residualY > 0.5) {
    contentOffset.x += residualX;
    if (residualY > 0.5) contentOffset.y += residualY;
    applyClampOffset();
    sendOffset();
  }
  if (residualY < -0.5) setLift(petLift - residualY);

  dockSide = side;
  sendViewportSafeArea();
  return side;
}

/** Used by the settings test: hang the pet from the top edge right where it is. */
async function dockToTop() {
  if (!win || win.isDestroyed()) return null;
  cancelMove();
  restAfterMove(8, 12);
  isDraggingWin = false;
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const ballT = b.y + ballRect().y + contentOffset.y;
  const side = await animateDock(0, wa.y - ballT, { x: 0, y: -1 });
  if (side && win && !win.isDestroyed()) win.webContents.send('jp:snap-done', side);
  return side;
}

function clearCrawlMotion() {
  if (crawlState.motionActive) {
    crawlState.motionActive = false;
    sendFx({ crawlMotion: { rock: 0, spread: 0, squash: 0, wobble: 0 } });
  }
}

ipcMain.on('jp:drag-start', () => {
  cancelMove();
  dockSide = null;
  isDraggingWin = true;
  crawlState = { mode: 'dwell', left: 4, dir: crawlState.dir, phase: 0, motionActive: crawlState.motionActive };
  clearCrawlMotion();
});

ipcMain.on('jp:hover', (_e, hovering) => {
  isHoveringPet = Boolean(hovering);
});

function releasePendingFor(sessionId) {
  for (const entry of [...pendingPermissions.values()]) {
    if (!sessionId || entry.sessionId === sessionId) resolvePermission(entry.id, null, 'dismissed', { silent: true });
  }
}

ipcMain.on('jp:dismiss-conv', (_e, id) => {
  if (typeof id !== 'string') return;
  releasePendingFor(id); // 关掉卡片 = 不在气泡里审批了，交回终端
  if (sessions.delete(id)) {
    const status = sessionStore.buildStatusPayload();
    if (win) win.webContents.send('jp:status', status);
    syncActivePalette();
  }
});

ipcMain.on('jp:dismiss-all-conv', () => {
  releasePendingFor(null);
  sessions.clear();
  const status = sessionStore.buildStatusPayload();
  if (win) win.webContents.send('jp:status', status);
  syncActivePalette();
});

// 编辑器类宿主：带上项目目录打开会直接聚焦到打开了该目录的那个窗口；终端类只激活，避免多开新窗口
const EDITOR_BUNDLE_RE = /^(com\.microsoft\.VSCode(Insiders)?|com\.vscodium|com\.todesktop\.230313mzl4w4u92|com\.exafunction\.windsurf|com\.jetbrains\.[\w.-]+|com\.google\.android\.studio)$/;
const BUNDLE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{1,127}$/;

function focusSessionApp(s) {
  if (!s) return;
  const bundle = typeof s.appBundleId === 'string' ? s.appBundleId : '';
  if (process.platform === 'darwin' && BUNDLE_ID_RE.test(bundle)) {
    const iterm = /^[\w-]+:([0-9A-Fa-f-]{36})$/.exec(s.itermSessionId || '');
    if (bundle === 'com.googlecode.iterm2' && iterm) {
      // iTerm2 能精确选中发起会话的那个 tab/session（首次会弹自动化授权，失败就退回普通激活）
      const script = [
        'tell application id "com.googlecode.iterm2"',
        '  activate',
        '  repeat with w in windows',
        '    repeat with t in tabs of w',
        '      repeat with s in sessions of t',
        `        if unique id of s is "${iterm[1]}" then`,
        '          tell w to select',
        '          tell t to select',
        '          tell s to select',
        '          return',
        '        end if',
        '      end repeat',
        '    end repeat',
        '  end repeat',
        'end tell'
      ].join('\n');
      execFile('osascript', ['-e', script], (err) => {
        if (err) execFile('open', ['-b', bundle], () => {});
      });
      return;
    }
    const args = ['-b', bundle];
    if (EDITOR_BUNDLE_RE.test(bundle) && s.cwd && fs.existsSync(s.cwd)) args.push(s.cwd);
    execFile('open', args, () => {});
    return;
  }
  if (process.platform === 'darwin' && s.appName) {
    execFile('osascript', ['-e', `tell application "${s.appName.replace(/"/g, '')}" to activate`], () => {});
  } else if (s.cwd && fs.existsSync(s.cwd)) {
    shell.openPath(s.cwd).catch(() => {});
  }
}

ipcMain.on('jp:open-conv', (_e, id) => {
  const s = sessions.get(id);
  if (!s) return;
  // 点卡片 = 去终端处理：如果它正挂着气泡审批，先放行让终端弹出原生确认
  if (s.permission && pendingPermissions.has(s.permission.id)) {
    resolvePermission(s.permission.id, null, 'terminal');
  }
  focusSessionApp(s);
});

ipcMain.on('jp:permission-decide', (e, { id, decision } = {}) => {
  // 决定只接受来自宠物窗口的点击
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  if (typeof id !== 'string' || !pendingPermissions.has(id)) return;
  const entry = pendingPermissions.get(id);
  if (decision === 'allow' || decision === 'deny') {
    resolvePermission(id, decision, 'bubble');
  } else if (decision === 'terminal') {
    resolvePermission(id, null, 'terminal');
    focusSessionApp(sessions.get(entry.sessionId));
  }
});

// ---------- 自动移动：蹦跳（平地 / 跳上墙 / 贴墙跳 / 跳下来）与沿边爬行共用一个调度 ----------
// 歇够了就按所在位置挑下一个动作；悬停、拖动、有 Agent 等你确认时原地不动。
let moveRestUntil = Date.now() + 6000;
let moveDir = Math.random() < 0.5 ? -1 : 1; // 平地上的前进方向
let wallDir = -1; // 墙上：-1 往上，+1 往下
let moveToken = 0;
let moveRun = null; // 正在播放的一次移动
let chainBusy = false; // 一串连续移动（连跳）进行中

function restAfterMove(minSec = 3, maxSec = 8) {
  moveRestUntil = Date.now() + (minSec + Math.random() * (maxSec - minSec)) * 1000;
}

function hasWaitingSession() {
  for (const s of sessions.values()) {
    if (s.state === 'waiting' && !s.isReminder) return true;
  }
  return false;
}

function canMoveNow() {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !isDraggingWin && !isHoveringPet && !hasWaitingSession());
}

function ballOnScreen() {
  const b = win.getBounds();
  const br = ballRect();
  return { x: b.x + br.x + contentOffset.x, y: b.y + br.y + contentOffset.y, w: br.width, h: br.height };
}

function moveEnv() {
  const disp = screen.getDisplayMatching(win.getBounds());
  return {
    ball: ballOnScreen(),
    workArea: disp.workArea,
    screenBottom: disp.bounds.y + disp.bounds.height,
    dockSide,
    snap: Boolean(config.snap)
  };
}

function cancelMove() {
  moveToken++;
  if (moveRun) {
    moveRun = null;
    sendFx({ hopCancel: true });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Play one planned move: the window follows the trajectory frame by frame, the renderer squashes in sync. */
async function performMove(plan) {
  if (!plan || !win || win.isDestroyed()) return false;
  const token = ++moveToken;
  moveRun = { token, plan };
  crawlState.mode = 'dwell';
  clearCrawlMotion();
  const b0 = win.getBounds();
  const wa = screen.getDisplayMatching(b0).workArea;
  // 以出发时、lift=0 下的球位置为基准，整个动作里不受呼吸/形变造成的 bounds 抖动影响
  const br0 = effectiveBodyRect(bodyRect, bodyLift, 0);
  const rel = { x: br0.x + contentOffset.x, y: br0.y + contentOffset.y };
  sendFx({
    hop: {
      kind: plan.kind,
      crouchMs: plan.crouchMs,
      airMs: plan.airMs,
      landMs: plan.landMs,
      departContact: plan.departContact,
      landContact: plan.landContact,
      landSide: plan.landSide,
      travel: { x: plan.to.x - plan.from.x, y: plan.to.y - plan.from.y },
      sfx: plan.sfx,
      big: Boolean(plan.big)
    }
  });
  const start = Date.now();
  let frame = 0;
  for (;;) {
    if (token !== moveToken || !win || win.isDestroyed()) return false;
    const p = Math.min(1, (Date.now() - start) / plan.durMs);
    const pos = trajectory(plan, p);
    const vx = Math.round(pos.x - rel.x);
    const vy = Math.round(pos.y - rel.y);
    const wy = Math.max(vy, wa.y); // 窗口顶不过菜单栏：剩下的用 lift 在页面里抬
    const cur = win.getBounds();
    if (cur.x !== vx || cur.y !== wy) win.setPosition(vx, wy);
    setLift(wy - vy);
    if (pos.phase === 'air' && dockSide) dockSide = null; // 离开贴着的那条边
    if (++frame % 4 === 0) sendViewportSafeArea();
    if (p >= 1) break;
    await sleep(16);
  }
  dockSide = plan.landSide ? { ...plan.landSide } : null;
  moveRun = null;
  sendViewportSafeArea();
  return true;
}

/** Run `count` moves of one kind in a row (each planned from where the last one landed). */
async function runChain(kind, count = 1, dir) {
  if (chainBusy) return false;
  chainBusy = true;
  const token = moveToken;
  try {
    let d = dir;
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        await sleep(70 + Math.random() * 140);
        // 每跳一下 moveToken +1；对不上说明中途被拖走 / 取消了
        if (moveToken !== token + i || isDraggingWin) return false;
      }
      const plan = planMove(kind, moveEnv(), { dir: d });
      if (!plan) return i > 0;
      const ok = await performMove(plan);
      if (!ok) return false;
      d = plan.dir;
      if (kind === 'hop' || kind === 'toWall') moveDir = plan.dir;
      if (kind === 'wallHop') wallDir = plan.dir;
    }
    return true;
  } finally {
    chainBusy = false;
  }
}

function startCrawl() {
  crawlState.mode = 'crawl';
  crawlState.left = (2 + Math.floor(Math.random() * 3)) * 0.85;
  crawlState.phase = 0;
  if (Math.random() < 0.5) crawlState.dir = -crawlState.dir;
}

function startNextMove() {
  const env = moveEnv();
  const choice = chooseNext(env, {
    autoHop: config.autoHop !== false,
    crawl: Boolean(config.edgeCrawl),
    dir: env.dockSide && env.dockSide.x ? wallDir : moveDir
  });
  if (!choice) {
    restAfterMove(8, 15);
    return;
  }
  if (choice.kind === 'crawl') {
    startCrawl();
    return;
  }
  if (choice.kind === 'pendulum') {
    sendFx({ pendulum: 0.24 });
    restAfterMove(6, 14);
    return;
  }
  runChain(choice.kind, choice.count, choice.dir).finally(() => restAfterMove(3, 9));
}

/** Long task done: hop a few steps toward the middle of the screen (or along the wall). */
function celebrateHops(n = 3) {
  if (chainBusy || moveRun) return;
  const env = moveEnv();
  const where = env.dockSide ? (env.dockSide.y > 0 ? 'floor' : env.dockSide.y < 0 ? 'ceiling' : 'wall') : 'free';
  if (where === 'ceiling') {
    sendFx({ dundun: n });
    return;
  }
  const kind = where === 'wall' ? 'wallHop' : 'hop';
  const center = env.workArea.x + env.workArea.width / 2;
  const dir = kind === 'hop' ? (env.ball.x < center ? 1 : -1) : wallDir;
  runChain(kind, n, dir).finally(() => restAfterMove(4, 9));
}

/** Settings demos: get into the right spot first, then play the move. */
async function demoMove(name) {
  cancelMove();
  crawlState.mode = 'dwell';
  clearCrawlMotion();
  await sleep(60);
  const where = () => {
    const ds = dockSide;
    return ds ? (ds.y > 0 ? 'floor' : ds.y < 0 ? 'ceiling' : 'wall') : 'free';
  };
  const getDown = async () => {
    if (where() === 'wall') return runChain('offWall', 1);
    if (where() === 'ceiling') return runChain('drop', 1);
    return true;
  };
  const getOnWall = async () => {
    if (where() === 'wall') return true;
    await getDown();
    const env = moveEnv();
    const center = env.workArea.x + env.workArea.width / 2;
    const dir = env.ball.x < center ? -1 : 1;
    // 先蹦到墙边，再跳上去
    for (let i = 0; i < 40; i++) {
      if (planMove('toWall', moveEnv(), { dir })) break;
      const plan = planMove('hop', moveEnv(), { dir });
      if (!plan || plan.dir !== dir || !(await performMove(plan))) return false;
    }
    return runChain('toWall', 1, dir);
  };
  try {
    switch (name) {
      case 'hop':
        await getDown();
        return await runChain('hop', 4, moveDir);
      case 'toWall':
        return await getOnWall();
      case 'wallHop':
        if (!(await getOnWall())) return false;
        await sleep(400);
        return await runChain('wallHop', 2, -1);
      case 'jumpDown':
        if (where() !== 'wall' && where() !== 'ceiling' && !(await getOnWall())) return false;
        await sleep(400);
        return await getDown();
      default:
        return false;
    }
  } finally {
    restAfterMove(5, 9);
  }
}

setInterval(() => {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (moveRun || chainBusy) return;
  if (crawlState.mode !== 'crawl') {
    clearCrawlMotion();
    if (canMoveNow() && Date.now() >= moveRestUntil) startNextMove();
    return;
  }
  // 倒挂在顶边时不爬（那里荡钟摆）；悬停 / 拖动时停下
  if (!config.edgeCrawl || !dockSide || dockSide.y < 0 || isDraggingWin || isHoveringPet) {
    crawlState.mode = 'dwell';
    clearCrawlMotion();
    restAfterMove(2, 5);
    return;
  }
  const dt = 0.033;
  crawlState.left -= dt;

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
    crawlState.phase = 0;
    clearCrawlMotion();
    restAfterMove(4, 9);
  };

  const stepPx = crawlState.dir * speed * dt;
  const br = ballRect();
  if (isHorizEdge) {
    const ballL = b.x + br.x + contentOffset.x;
    const minBallL = wa.x + pad;
    const maxBallL = wa.x + wa.width - br.width - pad;
    const nextBallL = ballL + stepPx;
    if (nextBallL <= minBallL) {
      win.setPosition(Math.round(minBallL - br.x - contentOffset.x), b.y);
      crawlState.dir = 1;
      resetDwell();
    } else if (nextBallL >= maxBallL) {
      win.setPosition(Math.round(maxBallL - br.x - contentOffset.x), b.y);
      crawlState.dir = -1;
      resetDwell();
    } else {
      win.setPosition(Math.round(b.x + stepPx), b.y);
      if (crawlState.left <= 0) resetDwell();
    }
  } else {
    // 沿侧边爬到上方时，窗口顶不过菜单栏，靠 lift 继续往上
    const ballT = b.y + br.y + contentOffset.y;
    const minBallT = wa.y + pad;
    const maxBallT = screenBottom - br.height - pad;
    const nextBallT = Math.min(maxBallT, Math.max(minBallT, ballT + stepPx));
    const vy = Math.round(nextBallT - (br.y + petLift) - contentOffset.y);
    const wy = Math.max(vy, wa.y);
    win.setPosition(b.x, wy);
    setLift(wy - vy);
    if (nextBallT <= minBallT) {
      crawlState.dir = 1;
      resetDwell();
    } else if (nextBallT >= maxBallT) {
      crawlState.dir = -1;
      resetDwell();
    } else if (crawlState.left <= 0) {
      resetDwell();
    }
  }
}, 33);

ipcMain.on('jp:set-ignore', (_e, ignore) => {
  if (!win) return;
  win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

ipcMain.on('jp:drag-by', (_e, { dx, dy } = {}) => {
  if (!win || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  // 先把临时位移（内容偏移 / 顶部 lift）还回去，再挪窗口：它们只在窗口被系统夹住时存在
  const ox = consumeOffsetOnDrag(contentOffset.x, dx);
  const oy = consumeOffsetOnDrag(contentOffset.y, dy);
  const lf = consumeLiftOnDrag(petLift, oy.delta);
  if (ox.offset !== contentOffset.x || oy.offset !== contentOffset.y) {
    contentOffset = { x: ox.offset, y: oy.offset };
    sendOffset();
  }
  if (lf.lift !== petLift) setLift(lf.lift);
  const b = win.getBounds();
  const tx = Math.round(b.x + ox.delta);
  const ty = Math.round(b.y + lf.dy);
  if (tx !== b.x || ty !== b.y) win.setPosition(tx, ty);
  setTimeout(() => {
    if (!win) return;
    const a = win.getBounds();
    const rx = tx - a.x;
    const ry = ty - a.y;
    let changed = false;
    if (Math.abs(rx) > 1) { contentOffset.x += rx; changed = true; }
    if (ry < -1) setLift(petLift - ry); // 被菜单栏挡住：宠物在页面内继续上移
    else if (ry > 1) { contentOffset.y += ry; changed = true; }
    if (changed) { applyClampOffset(); sendOffset(); }
  }, 0);
});

ipcMain.on('jp:canvas-rect', (_e, rect) => {
  if (rect && rect.width > 0) canvasRect = rect;
});

ipcMain.on('jp:body-rect', (_e, rect) => {
  if (rect && rect.width > 0) {
    bodyRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    bodyLift = Number(rect.lift) || 0;
  }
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

// Agent 等你确认太久没人理：哭唧唧（同一次等待最多 3 回，间隔 60 秒）
const PLEAD_AFTER_MS = 45 * 1000;
const PLEAD_REPEAT_MS = 60 * 1000;
const pleadLog = new Map(); // sessionId -> { since, count, lastAt }
setInterval(() => {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  for (const id of pleadLog.keys()) {
    if (sessions.get(id)?.state !== 'waiting') pleadLog.delete(id);
  }
  const now = Date.now();
  for (const s of sessionStore.listStaleWaiting(PLEAD_AFTER_MS)) {
    let rec = pleadLog.get(s.id);
    if (!rec || rec.since !== s.waitingSince) {
      rec = { since: s.waitingSince, count: 0, lastAt: 0 };
      pleadLog.set(s.id, rec);
    }
    if (rec.count >= 3 || now - rec.lastAt < PLEAD_REPEAT_MS) continue;
    rec.count += 1;
    rec.lastAt = now;
    sendFx({ plead: 4, sfx: 'sad' });
    break;
  }
}, 5000);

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
  const showBubbles = config.showBubbles !== false;
  sendFx({ showBubbles });
  // 刚把气泡关掉：已经挂在气泡里的审批点不了了，交还给终端
  if (!showBubbles) releasePendingFor(null);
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
  cancelMove();
  restAfterMove(5, 9);
  const pt = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(pt);
  contentOffset = { x: 0, y: 0 };
  setLift(0);
  sendOffset();
  dockSide = null;
  const base = effectiveBodyRect(bodyRect, bodyLift, 0);
  win.setBounds(computeResetPosition({ workArea: d.workArea, bodyRect: base, petScale, winW: WIN_W, winH: WIN_H }));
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

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: '管理面板…', click: () => createSettingsWindow() },
    { label: '素材与诊断…', click: () => createSettingsWindow('assets') },
    { type: 'separator' },
    { label: '显示气泡', type: 'checkbox', checked: config.showBubbles !== false, click: (item) => setShowBubbles(item.checked) },
    { label: '重置位置', click: () => resetPosition() },
    { label: '显示 / 隐藏', click: () => { if (win) win.isVisible() ? win.hide() : win.show(); } },
    { type: 'separator' },
    { label: '退出 JellyPet', click: () => { app.isQuitting = true; app.quit(); } }
  ]);
}

// 配置从别处改了（管理面板 / 右键菜单）之后，菜单里的勾选状态要跟着变
function refreshTrayMenu() {
  if (tray && !tray.isDestroyed()) tray.setContextMenu(buildTrayMenu());
}

function setShowBubbles(on) {
  config = sanitizeConfig({ showBubbles: Boolean(on) }, config);
  saveConfig();
  if (win && !win.isDestroyed()) applyConfig();
  refreshTrayMenu();
}

// 菜单栏图标跟着 Agent 的整体状态换脸：窗口被隐藏或拖到别处时，也能在菜单栏看到有没有 Agent 在干活 / 等你
const TRAY_STATES = {
  idle: { file: 'trayTemplate.png', tip: 'JellyPet 果冻' },
  working: { file: 'trayWorkingTemplate.png', tip: 'JellyPet · Agent 干活中' },
  waiting: { file: 'trayWaitingTemplate.png', tip: 'JellyPet · 有 Agent 在等你确认' },
  failed: { file: 'trayFailedTemplate.png', tip: 'JellyPet · 有 Agent 任务出错了' }
};
const trayIcons = new Map();
let trayState = 'idle';

function trayIcon(state) {
  if (!trayIcons.has(state)) {
    const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', TRAY_STATES[state].file));
    icon.setTemplateImage(true);
    trayIcons.set(state, icon);
  }
  return trayIcons.get(state);
}

function syncTrayIcon(state) {
  const next = TRAY_STATES[state] ? state : 'idle';
  if (next === trayState) return;
  trayState = next;
  if (!tray || tray.isDestroyed()) return;
  tray.setImage(trayIcon(next));
  tray.setToolTip(TRAY_STATES[next].tip);
}

function createTray() {
  tray = new Tray(trayIcon(trayState));
  tray.setToolTip(TRAY_STATES[trayState].tip);
  refreshTrayMenu();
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
  agentPalettes: Object.fromEntries(Object.keys(AGENT_PALETTES).map((a) => [a, getAgentPalette(a, config)])),
  defaultAgentPalettes: AGENT_PALETTES,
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
  refreshTrayMenu();
  return config;
});

ipcMain.handle('settings:test-state', (_e, state) => {
  const allowed = new Set(['idle', 'working', 'waiting', 'failed']);
  const nextState = allowed.has(state) ? state : 'idle';
  sessionStore.setLastState(nextState);
  if (nextState === 'idle') {
    releasePendingFor(null);
    sessions.clear();
    syncActivePalette();
  }
  syncTrayIcon(nextState); // 状态测试没有真实会话，菜单栏图标也跟着演示一下
  if (win && !win.isDestroyed()) win.webContents.send('jp:status', statusFor(nextState));
  return true;
});

ipcMain.handle('settings:test-multi', () => {
  // 三个不同 Agent 同时干活：顺便演示身体混色流动
  updateSessionState({ sessionId: 'demo:1', agent: 'Claude Code', title: '调研桌宠表情渲染方案', state: 'working', toolName: 'Grep', detail: 'setExpression' });
  updateSessionState({ sessionId: 'demo:2', agent: 'Codex', title: '排查多会话气泡裁切问题', state: 'waiting', text: '需要你确认是否继续' });
  updateSessionState({ sessionId: 'demo:3', agent: 'Kimi Code', title: '重构 hooks 自动接入脚本', state: 'working', toolName: 'Edit', detail: 'hooks-manager.js' });
  return true;
});

ipcMain.handle('settings:test-action', async (_e, name) => {
  switch (name) {
    case 'dundun':
      sendFx({ dundun: 3 });
      return true;
    case 'hop':
    case 'toWall':
    case 'wallHop':
    case 'jumpDown':
      return demoMove(name);
    case 'pendulum':
      return Boolean(await dockToTop());
    case 'plead':
      sendFx({ plead: 4, sfx: 'sad' });
      return true;
    case 'permission':
      // 模拟一次 Claude Code 权限请求（没有真实钩子在等，点按钮只会更新气泡）
      handlePermissionRequest({
        sessionId: 'demo:perm',
        agent: 'Claude Code',
        title: '演示：在气泡里审批',
        cwd: ROOT,
        toolName: 'Bash',
        detail: 'npm run build && npm test'
      }, null);
      return true;
    default:
      return false;
  }
});

function previewPalettes(palettes, ms = 4000) {
  if (!palettes.length) return false;
  palettePreviewUntil = Date.now() + ms;
  sendFx({ palette: palettes[0], mix: palettes.length >= 2 ? palettes : null, action: 'wink_jump_tilt', sfx: 'pop' });
  setTimeout(() => {
    if (Date.now() >= palettePreviewUntil) { palettePreviewUntil = 0; syncActivePalette(); }
  }, ms + 50);
  return true;
}

ipcMain.handle('settings:preview-palette', (_e, { agents } = {}) => {
  const list = (Array.isArray(agents) ? agents : [])
    .filter((a) => typeof a === 'string' && Object.prototype.hasOwnProperty.call(AGENT_PALETTES, a))
    .slice(0, 4)
    .map((a) => getAgentPalette(a, config))
    .filter(Boolean);
  return previewPalettes(list, list.length >= 2 ? 6000 : 3500);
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
    // 源码运行时 Dock 里默认是 Electron 的图标；打包后用的是 build/icon.icns
    if (process.platform === 'darwin' && !app.isPackaged && app.dock) {
      try { app.dock.setIcon(nativeImage.createFromPath(path.join(ROOT, 'build', 'icon.png'))); } catch {}
    }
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
