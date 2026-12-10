// JellyPet 主进程：透明置顶窗 + 状态 HTTP 口
const { app, BrowserWindow, ipcMain, screen, Menu, Tray, nativeImage, clipboard, shell } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');
const hooksManager = require('./hooks-manager');

const STATE_PORT = Number(process.env.JELLYPET_PORT) || 19527;
const WEB_PORT = Number(process.env.JELLYPET_WEB_PORT) || 19528;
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
const DEFAULT_CONFIG = {
  scale: 1,
  alwaysOnTop: true,
  snap: true,
  passthrough: true,
  autoLaunch: false,
  edgeClip: 45,
  skin: 'classic',       // classic | mint | sakura | sunset | cyber
  agentColors: true,     // 不同 Agent 干活时自动切换果冻颜色
  edgeCrawl: true,       // 贴边自动爬行
  sound: true,           // Q 弹音效与提醒音
  remindMinutes: 0       // 0=关闭，>0 久坐提醒间隔（分钟）
};
let config = { ...DEFAULT_CONFIG };

// 皮肤预设（center / edge / glow，24-bit RGB）
const SKINS = {
  classic: { center: 0x1d89ff, edge: 0x53b4ff, glow: 0xbdd6f7 },
  mint:    { center: 0x14b88a, edge: 0x4de8ba, glow: 0xbff7e6 },
  sakura:  { center: 0xff6fa8, edge: 0xffa6ca, glow: 0xffdce9 },
  sunset:  { center: 0xff7b36, edge: 0xffb36b, glow: 0xffe0bf },
  cyber:   { center: 0x7c4dff, edge: 0xb088ff, glow: 0xe2d4ff }
};

// 不同 Agent 运行时的专属果冻色
const AGENT_PALETTES = {
  'Claude Code': { center: 0xe8733a, edge: 0xffa970, glow: 0xffdec7 },
  'Kimi Code':   { center: 0x3b6bff, edge: 0x7a9dff, glow: 0xd0deff },
  'PI':          { center: 0x12b5a6, edge: 0x4ee3d5, glow: 0xc2f7f1 },
  'MiniMax Code':{ center: 0xe64596, edge: 0xff80bf, glow: 0xffd1e8 },
  'Antigravity': { center: 0x6c4cff, edge: 0xa28aff, glow: 0xded4ff },
  'Hermes':      { center: 0x22a866, edge: 0x62d99b, glow: 0xc8f5dc },
  'Codex':       { center: 0x2f86eb, edge: 0x6eb5ff, glow: 0xd0e7ff }
};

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

// 贴边气泡防裁切：把窗口可视区域内“相对屏幕工作区的安全边界”发给宠物页，
// 让气泡始终被夹在屏幕可见区域内（贴左/贴右不伸出屏外、贴顶自动放下方）
function sendViewportSafeArea() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const wa = disp.workArea;
  const screenBottom = disp.bounds.y + disp.bounds.height;
  // 换算成 iframe 内部坐标系的可视安全矩形（考虑 contentOffset 平移）
  const safeLeft = Math.max(0, wa.x - b.x) - contentOffset.x;
  const safeRight = Math.min(b.width, wa.x + wa.width - b.x) - contentOffset.x;
  const safeTop = Math.max(0, wa.y - b.y) - contentOffset.y;
  const safeBottom = Math.min(b.height, screenBottom - b.y) - contentOffset.y;
  win.webContents.send('jp:safe-area', {
    left: Math.round(safeLeft),
    right: Math.round(safeRight),
    top: Math.round(safeTop),
    bottom: Math.round(safeBottom),
    dockSide
  });
}

function sendOffset() {
  if (win) {
    win.webContents.send('jp:offset', contentOffset);
    sendViewportSafeArea();
  }
}   // {x,y} 四方向，贴边后告诉宠物（它会摆出贴边姿势）

// pet.js 运行时轻补丁：
// 1) 补全 happy（弯月眯眯眼）+ dizzy（左右反向旋转蚊香眼）
// 2) 开放 setPalette({center, edge, glow}) 动态换肤/Agent 专属色
// 3) 抚摸害羞触发时长从 3s 调顺手为 1.2s
function patchPetJs(buf) {
  let code = buf.toString('utf8');
  // 1) 在 qa() 中补上 happy 弯月眯眯眼（原版 2D 渲染器漏写了 happy，会回退成圆眼）
  const qaAnchor = 'return l.map(([u,f])=>[u*h,f*d])}return Zc(10,8.5,10,10*n/s)}';
  if (code.includes(qaAnchor)) {
    const happyShape = 'if(i==="happy"){let r=[];for(let o=0;o<=24;o++){let a=Math.PI*.15+Math.PI*.7*(o/24);r.push([Math.cos(a)*14,-Math.sin(a)*10+3])}for(let o=24;o>=0;o--){let a=Math.PI*.15+Math.PI*.7*(o/24);r.push([Math.cos(a)*9.5,-Math.sin(a)*5.5+3])}return Ya(r,[0,-3],.2)}';
    code = code.replace(qaAnchor, 'return l.map(([u,f])=>[u*h,f*d])}' + happyShape + 'return Zc(10,8.5,10,10*n/s)}');
  }
  // 2) 在 Q() 中为 dizzy 绘制左右反向旋转的白色蚊香眼
  const drawAnchor = 'v.globalAlpha=1,v.fillStyle="#fff";for(let de of Pe)Jc(v,de.map(([he,ve])=>[he*te+me*Z,ve*te+ye*Z])),v.fill();';
  if (code.includes(drawAnchor)) {
    const spiralDraw =
      'v.globalAlpha=1;' +
      'if(_==="dizzy"){' +
        'const ph=performance.now()*.011;' +
        'v.strokeStyle="#fff";v.lineWidth=3.6;v.lineCap="round";v.lineJoin="round";' +
        'for(let idx=0;idx<Pe.length;idx++){' +
          'const pts=Pe[idx];' +
          'let cx0=0,cy0=0;for(let q of pts){cx0+=q[0];cy0+=q[1];}' +
          'cx0=cx0/pts.length*te+me*Z;cy0=cy0/pts.length*te+ye*Z;' +
          'const dir=idx===0?1:-1;' +
          'v.beginPath();' +
          'for(let s=0;s<=64;s++){' +
            'const t=s/64,ang=dir*(t*Math.PI*5.2-ph),rad=1.2+t*14.5*te;' +
            'const sx=cx0+Math.cos(ang)*rad,sy=cy0+Math.sin(ang)*rad;' +
            's===0?v.moveTo(sx,sy):v.lineTo(sx,sy);' +
          '}' +
          'v.stroke();' +
        '}' +
      '}else{' +
        'v.fillStyle="#fff";for(let de of Pe)Jc(v,de.map(([he,ve])=>[he*te+me*Z,ve*te+ye*Z])),v.fill();' +
      '}';
    code = code.replace(drawAnchor, spiralDraw);
  }
  // 3) 缓存键在 dizzy 期间按帧刷新，让蚊香眼流畅转动
  const cacheAnchor = 'let b=`${ke}:${w}:${W.toFixed(3)}:${J.toFixed(2)}:${O.toFixed(2)}:${V.toFixed(3)}:${_e.toFixed(3)}:${z.toFixed(3)}:${Xe.toFixed(3)}:${K.toFixed(3)}:${oe.map(L=>`${L.phase.toFixed(3)},${L.opacity.toFixed(3)}`).join(";")}`;';
  if (code.includes(cacheAnchor)) {
    const cachePatched = 'let b=`${ke}:${ke==="dizzy"?Math.floor(performance.now()/24):0}:${w}:${W.toFixed(3)}:${J.toFixed(2)}:${O.toFixed(2)}:${V.toFixed(3)}:${_e.toFixed(3)}:${z.toFixed(3)}:${Xe.toFixed(3)}:${K.toFixed(3)}:${oe.map(L=>`${L.phase.toFixed(3)},${L.opacity.toFixed(3)}`).join(";")}`;';
    code = code.replace(cacheAnchor, cachePatched);
  }
  // 4) 开放 setPalette 动态换色（平滑 lerp 到目标色）+ setCrawlMotion 驱动史莱姆蠕动变形（dockRock / slimeSpread / slimeWobble）
  const kdReturn = 'return{expr:d,angry:u,pleading:f,boot:g,shutdown:v,wobble:m,setState:De,getState:()=>me,setEdgeStick:Je,playBounce:ve,update:I,getMorphEyeOpacity:()=>P,getMorphBlink:()=>F,getHeadTiltZ:()=>he,getWobbleZ:()=>p,dispose:Xe}';
  if (code.includes(kdReturn)) {
    const withPalette = 'return{expr:d,angry:u,pleading:f,boot:g,shutdown:v,wobble:m,setState:De,getState:()=>me,setPalette(pal){const p=pal||{center:In,edge:Dn,glow:xn};for(const k of Object.keys(zd)){zd[k].centerColor=p.center;zd[k].edgeColor=p.edge;zd[k].glowColor=p.glow}Ue.set(p.center);ne.set(p.edge);te.set(p.glow)},setCrawlMotion(cm){const v=cm||{rock:0,spread:0,squash:0,wobble:0};c.uniforms._jpRock=v.rock||0;c.uniforms.slimeSpread.value=Pt.morph.spreadFactor+(v.spread||0);c.uniforms.slimeSquash.value=Pt.morph.squashFactor+(v.squash||0);c.uniforms.slimeWobbleAmp.value=Pt.morph.wobbleAmp+(v.wobble||0)},setEdgeStick:Je,playBounce:ve,update:I,getMorphEyeOpacity:()=>P,getMorphBlink:()=>F,getHeadTiltZ:()=>he,getWobbleZ:()=>p,dispose:Xe}';
    code = code.replace(kdReturn, withPalette);
  }
  const rockAnchor = 'c.uniforms.dockRock.value=0,';
  if (code.includes(rockAnchor)) {
    code = code.replace(rockAnchor, 'c.uniforms.dockRock.value=c.uniforms._jpRock||0,');
  }
  // 4b) 眼睛平面同步跟随 dockRock 剪切，避免史莱姆蠕动时身体前倾而眼睛停在原地
  const eyeUniAnchor = 'for(let me of["slimeBlend","slimeAxis","slimeSquash","slimeBodyShift","slimeAnchorR","slimeBand"])ee.uniforms[me]=o[me];';
  if (code.includes(eyeUniAnchor)) {
    code = code.replace(eyeUniAnchor, 'for(let me of["slimeBlend","slimeAxis","slimeSquash","slimeBodyShift","slimeAnchorR","slimeBand","dockRock"])ee.uniforms[me]=o[me];');
  }
  const eyeDeclAnchor = 'uniform vec2 slimeBand;\n    `)';
  if (code.includes(eyeDeclAnchor)) {
    code = code.replace(eyeDeclAnchor, 'uniform vec2 slimeBand;\n      uniform float dockRock;\n    `)');
  }
  const eyeShiftAnchor = 'faceWorld.xy += slimeAxis * (slimeAnchorR * centerWeight * slimeSquash + slimeBodyShift * slimeBlend);';
  if (code.includes(eyeShiftAnchor)) {
    code = code.replace(
      eyeShiftAnchor,
      eyeShiftAnchor + '\n        float faceD = dot(faceWorld.xy - modelMatrix[3].xy, slimeAxis);\n        faceWorld.xy += vec2(-slimeAxis.y, slimeAxis.x) * dockRock * max(0.0, slimeAnchorR - faceD) * slimeBlend;'
    );
  }
  const handleAnchor = 'debugSlimeOverride(B){Y||(_e=B,n.noteActivity())}';
  if (code.includes(handleAnchor)) {
    code = code.replace(handleAnchor, handleAnchor + ',setPalette(B){Y||t||(r.setPalette(B),n.noteActivity())},setCrawlMotion(B){Y||t||(r.setCrawlMotion(B),n.noteActivity())}');
  }
  // 5) 摸头害羞脸红从 3 秒缩短到 1.2 秒，更顺手
  code = code.replace('this.pettingMs>=3e3&&!this.shyFired', 'this.pettingMs>=1200&&!this.shyFired');
  return Buffer.from(code, 'utf8');
}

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
      const out = urlPath === '/workspace/pet.js' ? patchPetJs(data) : data;
      res.writeHead(200, {
        'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(out);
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

  win.webContents.on('did-finish-load', () => { applyConfig(); sendViewportSafeArea(); });
  win.on('moved', () => sendViewportSafeArea());
  win.on('resized', () => sendViewportSafeArea());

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
  isDraggingWin = false;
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
  sendViewportSafeArea();
  return side;
});

let isDraggingWin = false;
let isHoveringPet = false;
let crawlState = { mode: 'dwell', left: 4, dir: 1, phase: 0, motionActive: false };

function sendFx(fx) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('jp:fx', fx);
  }
}

function resolvePaletteForState(activeList) {
  if (config.agentColors && Array.isArray(activeList) && activeList.length > 0) {
    const running = activeList.find((s) => s.state === 'working' || s.state === 'waiting') || activeList[0];
    if (running && running.agent && AGENT_PALETTES[running.agent]) {
      return AGENT_PALETTES[running.agent];
    }
  }
  return SKINS[config.skin] || SKINS.classic;
}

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
    const status = buildStatusPayload();
    if (win) win.webContents.send('jp:status', status);
    syncActivePalette();
  }
});

ipcMain.on('jp:dismiss-all-conv', () => {
  sessions.clear();
  const status = buildStatusPayload();
  if (win) win.webContents.send('jp:status', status);
  syncActivePalette();
});

ipcMain.on('jp:open-conv', (_e, id) => {
  const s = sessions.get(id);
  if (!s) return;
  // 若记录了项目路径或终端应用名，尝试激活对应窗口或打开目录
  if (process.platform === 'darwin' && s.appName) {
    execFile('osascript', ['-e', `tell application "${s.appName.replace(/"/g, '')}" to activate`], () => {});
  } else if (s.cwd && fs.existsSync(s.cwd)) {
    shell.openPath(s.cwd).catch(() => {});
  }
});

// 贴边史莱姆蠕动爬行循环（每 33ms 步进）：
// 不再匀速硬平移，而是按「蓄力弓起 → 前倾扑出 → 拖尾回弹」的蠕动周期推进，
// 并实时驱动 shader 的 dockRock（剪切倾倒）/ slimeSpread（拉长）/ slimeSquash（压扁）/ slimeWobbleAmp（果冻抖动）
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
      // 每次爬 2~4 个完整蠕动周期（每个周期约 0.85s）
      const cycles = 2 + Math.floor(Math.random() * 3);
      crawlState.left = cycles * 0.85;
      crawlState.phase = 0;
      if (Math.random() < 0.5) crawlState.dir = -crawlState.dir;
    }
    return;
  }

  // 蠕动周期 phase ∈ [0, 2π)，每个周期 ~0.85s
  const cycleFreq = (Math.PI * 2) / 0.85;
  crawlState.phase += dt * cycleFreq;
  const p = crawlState.phase;
  const wave = Math.sin(p);              // -1..1
  const lunge = Math.pow(Math.max(0, wave), 1.6); // 扑出阶段速度爆发，回缩阶段几乎停住
  const stretch = Math.sin(p - 0.55);    // 蓄力压扁 ↔ 扑出拉长
  const speed = 10 + 78 * lunge;         // px/s：慢蓄力、快扑出，形成真实寸动感

  // 计算 shader 剪切方向：dockRock 沿 vec2(-slimeAxis.y, slimeAxis.x) 剪切
  // 注意 dockSide 是屏幕坐标（Y 向下：贴底 y=+1，贴顶 y=-1），pet.js 里 slimeAxis.y = -dockSide.y
  // 贴底(dockSide.y>0 => slimeAxis.y=-1) 切向 (+1,0)，右移 dir=+1 需正号；贴顶(dockSide.y<0) 切向 (-1,0)，需反号
  // 贴右(dockSide.x>0) 切向 (0,+1) 向上，屏幕 Y 向下故 dir=+1(下移) 需反号；贴左(dockSide.x<0) 切向 (0,-1) 向下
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

// ---- 多会话状态管理：支持多个 Agent / 子会话并发展示、完成停留与耗时提示 ----
const sessions = new Map(); // id -> { id, agent, title, hasRealTitle, state, progressText, text, cwd, appName, startedAt, updatedAt, completedAt, turnId }
const COMPLETED_KEEP_MS = 18000;          // 任务完成后在气泡里保留 18 秒显示「已完成」
const REMINDER_KEEP_MS = 35000;           // 久坐/番茄钟提醒卡片保留 35 秒
const SESSION_ACTIVE_TTL_MS = 10 * 60 * 1000;

function formatElapsedText(ms) {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `已完成（用时 ${sec} 秒）`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `已完成（用时 ${min} 分 ${rem} 秒）` : `已完成（用时 ${min} 分钟）`;
}

function toConversation(s) {
  const base = {
    id: s.id,
    title: s.title,
    turnId: s.turnId,
    ...(s.progressText ? { progressText: s.progressText } : {}),
    ...(s.text ? { text: s.text } : {})
  };
  switch (s.state) {
    case 'working':
      return { ...base, runState: 'running', latestPart: { kind: 'text' } };
    case 'waiting':
      return { ...base, runState: 'running', latestPart: { kind: 'interaction', interactionKind: 'question' } };
    case 'failed':
      return { ...base, runState: 'failed', latestPart: { kind: 'text' } };
    case 'completed':
      return { ...base, runState: 'idle', latestPart: { kind: 'text' } };
    case 'idle':
    default:
      return { ...base, runState: 'idle', latestPart: { kind: 'text' } };
  }
}

function pruneSessions() {
  const now = Date.now();
  for (const [id, s] of sessions.entries()) {
    if (s.isReminder) {
      if (now - s.updatedAt > REMINDER_KEEP_MS) sessions.delete(id);
      continue;
    }
    if (s.state === 'completed') {
      if (now - (s.completedAt || s.updatedAt) > COMPLETED_KEEP_MS) sessions.delete(id);
      continue;
    }
    const ttl = s.state === 'working' || s.state === 'waiting' ? SESSION_ACTIVE_TTL_MS : COMPLETED_KEEP_MS;
    if (now - s.updatedAt > ttl) sessions.delete(id);
  }
}

function syncActivePalette() {
  const list = [...sessions.values()].filter((s) => s.state !== 'idle');
  sendFx({ palette: resolvePaletteForState(list), soundEnabled: Boolean(config.sound) });
}

function buildStatusPayload() {
  pruneSessions();
  const active = [...sessions.values()].filter((s) => s.state !== 'idle');
  if (active.length === 0) {
    lastState = 'idle';
    return { conversations: [], activeConversationId: null };
  }
  // 优先级：waiting > failed > working > completed
  const pri = (st) => (st === 'waiting' ? 4 : st === 'failed' ? 3 : st === 'working' ? 2 : 1);
  active.sort((a, b) => pri(b.state) - pri(a.state) || b.updatedAt - a.updatedAt);
  lastState = active[0].state === 'completed' ? 'idle' : active[0].state;
  return {
    conversations: active.map(toConversation),
    activeConversationId: active[0].id
  };
}

function statusFor(state) {
  const now = Date.now();
  const base = { id: 'jellypet', title: '测试任务', turnId: String(now) };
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

function updateSessionState(payload) {
  const state = typeof payload.state === 'string' ? payload.state : 'idle';
  const id = (typeof payload.sessionId === 'string' && payload.sessionId.trim())
    ? payload.sessionId.trim()
    : (typeof payload.id === 'string' && payload.id.trim())
      ? payload.id.trim()
      : (typeof payload.agent === 'string' && payload.agent.trim())
        ? payload.agent.trim()
        : 'default';

  const prev = sessions.get(id);
  const now = Date.now();
  let triggerFx = null;

  if (state === 'idle') {
    // 若之前正在运行，转为 completed 保留 18 秒并显示耗时（非静默直接删除）
    if (prev && (prev.state === 'working' || prev.state === 'waiting') && !payload.silent) {
      const elapsed = now - (prev.startedAt || prev.updatedAt || now);
      sessions.set(id, {
        ...prev,
        state: 'completed',
        progressText: '',
        text: formatElapsedText(elapsed),
        completedAt: now,
        updatedAt: now
      });
      if (elapsed >= 3000) {
        triggerFx = { action: 'wink_jump_tilt', sfx: 'done' };
      }
    } else {
      sessions.delete(id);
    }
  } else {
    const incomingTitle = typeof payload.title === 'string' ? payload.title.trim().slice(0, 64) : '';
    const isFallbackTitle = payload.fallbackTitle === true;
    let title;
    let hasRealTitle;
    if (incomingTitle && !isFallbackTitle) {
      title = incomingTitle;
      hasRealTitle = true;
    } else if (prev?.hasRealTitle && prev.title) {
      title = prev.title;
      hasRealTitle = true;
    } else {
      title = incomingTitle || (typeof payload.agent === 'string' && payload.agent.trim()) || prev?.title || '未命名会话';
      hasRealTitle = false;
    }
    const progressText = typeof payload.progressText === 'string' && payload.progressText.trim()
      ? payload.progressText.trim().slice(0, 80)
      : '';
    const text = typeof payload.text === 'string' && payload.text.trim()
      ? payload.text.trim().slice(0, 80)
      : '';
    const agent = (typeof payload.agent === 'string' && payload.agent.trim()) || prev?.agent || '';
    const cwd = (typeof payload.cwd === 'string' && payload.cwd.trim()) || prev?.cwd || '';
    const appName = (typeof payload.appName === 'string' && payload.appName.trim()) || prev?.appName || '';
    const wasWaiting = prev && prev.state === 'waiting';
    const wasFailed = prev && prev.state === 'failed';
    const startedAt = (prev && (prev.state === 'working' || prev.state === 'waiting')) ? prev.startedAt : now;

    sessions.set(id, {
      id,
      agent,
      title,
      hasRealTitle,
      state,
      progressText,
      text,
      cwd,
      appName,
      startedAt,
      updatedAt: now,
      completedAt: null,
      turnId: prev?.turnId || String(now)
    });

    if (state === 'waiting' && !wasWaiting) {
      triggerFx = { action: 'wink_jump_tilt', sfx: 'waiting' };
    } else if (state === 'failed' && !wasFailed) {
      triggerFx = { action: 'wobble', sfx: 'waiting' };
    }
  }

  const status = buildStatusPayload();
  if (win) win.webContents.send('jp:status', status);
  syncActivePalette();
  if (triggerFx) sendFx(triggerFx);
  return status;
}

// ---------- 番茄钟 / 久坐提醒 ----------
let pomodoro = {
  running: false,
  mode: 'focus', // focus | break
  durationMs: 25 * 60 * 1000,
  endAt: 0,
  timer: null
};
let remindTimer = null;

function pushReminderBubble(title, text) {
  const id = 'reminder:' + Date.now();
  sessions.set(id, {
    id,
    agent: '',
    title,
    hasRealTitle: true,
    state: 'waiting',
    progressText: '',
    text,
    isReminder: true,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    turnId: String(Date.now())
  });
  const status = buildStatusPayload();
  if (win) win.webContents.send('jp:status', status);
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

function stopPomodoro() {
  if (pomodoro.timer) { clearTimeout(pomodoro.timer); pomodoro.timer = null; }
  pomodoro.running = false;
  pomodoro.endAt = 0;
  return getPomodoroSnapshot();
}

function startPomodoro(minutes = 25, mode = 'focus') {
  stopPomodoro();
  const mins = Math.max(1, Math.min(180, Number(minutes) || 25));
  pomodoro.mode = mode === 'break' ? 'break' : 'focus';
  pomodoro.durationMs = mins * 60 * 1000;
  pomodoro.endAt = Date.now() + pomodoro.durationMs;
  pomodoro.running = true;
  pomodoro.timer = setTimeout(() => {
    pomodoro.running = false;
    pomodoro.timer = null;
    pomodoro.endAt = 0;
    if (pomodoro.mode === 'focus') {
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
  pruneSessions();
  if (sessions.size !== before && win) {
    win.webContents.send('jp:status', buildStatusPayload());
    syncActivePalette();
  }
}, 4000);

function startStateServer() {
  server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, win: Boolean(win), activeSessions: sessions.size }));
      return;
    }
    if (req.method === 'GET' && req.url === '/sessions') {
      pruneSessions();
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
        res.end(JSON.stringify({ ok: true, state: lastState, activeCount: status.conversations.length }));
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
  syncActivePalette();
  resetSedentaryTimer();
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
    width: 440,
    height: 700,
    resizable: true,
    minWidth: 400,
    minHeight: 540,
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
  settingsWin.loadURL(`http://127.0.0.1:${WEB_PORT}/src/settings.html`);
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

function createTray() {
  // 单色模板图：系统按菜单栏明暗自动着色；@2x 文件会被自动用于 Retina 屏
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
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
  state: lastState,
  pomodoro: getPomodoroSnapshot(),
  activeSessions: sessions.size
}));

ipcMain.handle('settings:pomodoro-start', (_e, { minutes, mode } = {}) => startPomodoro(minutes, mode));
ipcMain.handle('settings:pomodoro-stop', () => stopPomodoro());
ipcMain.handle('settings:test-remind', () => {
  pushReminderBubble('💧 久坐提醒', '已经连续工作一段时间啦，活动一下肩膀、喝口水吧~');
  return true;
});

ipcMain.handle('settings:apply', (_e, patch = {}) => {
  config = { ...config, ...patch };
  saveConfig();
  if (win) applyConfig();
  return config;
});

ipcMain.handle('settings:test-state', (_e, state) => {
  lastState = state;
  if (state === 'idle') {
    sessions.clear();
  }
  if (win) win.webContents.send('jp:status', statusFor(state));
  return true;
});

ipcMain.handle('settings:test-multi', () => {
  updateSessionState({ sessionId: 'demo:1', title: '调研桌宠表情渲染方案', state: 'working' });
  updateSessionState({ sessionId: 'demo:2', title: '排查多会话气泡裁切问题', state: 'waiting' });
  updateSessionState({ sessionId: 'demo:3', title: '重构 hooks 自动接入脚本', state: 'working' });
  return true;
});

ipcMain.handle('settings:test-dizzy', () => {
  if (win) {
    win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-dizzy'},'*')").catch(() => {});
  }
  return true;
});

ipcMain.handle('settings:test-expr', (_e, expr) => {
  if (win && typeof expr === 'string') {
    if (expr === 'dizzy') {
      win.webContents.executeJavaScript("window.postMessage({type:'jellypet:test-dizzy'},'*')").catch(() => {});
    } else {
      win.webContents.executeJavaScript(`window.postMessage({type:'jellypet:test-expr',expr:${JSON.stringify(expr)}},'*')`).catch(() => {});
    }
  }
  return true;
});

ipcMain.handle('settings:hooks-list', () => hooksManager.listHooks(STATE_PORT));

ipcMain.handle('settings:hooks-toggle', (_e, { agentId, enable } = {}) => {
  try {
    const status = hooksManager.toggleHook(agentId, Boolean(enable), STATE_PORT);
    return { ok: true, status, all: hooksManager.listHooks(STATE_PORT) };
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
