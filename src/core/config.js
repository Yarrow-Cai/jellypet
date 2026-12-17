const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = Object.freeze({
  scale: 1,
  alwaysOnTop: true,
  snap: true,
  passthrough: true,
  autoLaunch: false,
  edgeClip: 45,
  skin: 'classic',       // classic | mint | sakura | sunset | cyber
  agentColors: true,     // 不同 Agent 干活时自动切换果冻颜色
  agentMix: true,        // 多个 Agent 同时干活时身体混色流动
  agentPalettes: {},     // 用户自定义 Agent 主色 { 'Claude Code': '#e8733a' }
  showBubbles: true,     // 显示任务气泡（Agent 进度 / 等确认 / 完成、番茄钟、久坐提醒）；关掉后宠物仍有表情、颜色和声音反馈
  permissionWaitSec: 60, // 气泡审批等待秒数（0=只展示不拦截）
  idleAntics: true,      // 空闲时偶尔东张西望 / 倒挂时晃一晃
  autoHop: true,         // 自动蹦跳移动：平地蹲跳、跳上墙、贴墙跳、跳下来
  edgeCrawl: true,       // 贴边自动爬行
  sound: true,           // Q 弹音效与提醒音
  remindMinutes: 0       // 0=关闭，>0 久坐提醒间隔（分钟）
});

const ALLOWED_SCALES = new Set([0.75, 1, 1.25, 1.5]);
const ALLOWED_EDGE_CLIPS = new Set([0, 45, 90]);
const ALLOWED_REMIND_MINUTES = new Set([0, 30, 45, 60]);
const ALLOWED_PERMISSION_WAITS = new Set([0, 30, 60, 120, 300]);

// 皮肤预设（center / edge / glow，24-bit RGB）
const SKINS = Object.freeze({
  classic: { center: 0x1d89ff, edge: 0x53b4ff, glow: 0xbdd6f7 },
  mint:    { center: 0x14b88a, edge: 0x4de8ba, glow: 0xbff7e6 },
  sakura:  { center: 0xff6fa8, edge: 0xffa6ca, glow: 0xffdce9 },
  sunset:  { center: 0xff7b36, edge: 0xffb36b, glow: 0xffe0bf },
  cyber:   { center: 0x7c4dff, edge: 0xb088ff, glow: 0xe2d4ff }
});

// 不同 Agent 运行时的专属果冻色
const AGENT_PALETTES = Object.freeze({
  'Claude Code':  { center: 0xe8733a, edge: 0xffa970, glow: 0xffdec7 },
  'Kimi Code':    { center: 0x3b6bff, edge: 0x7a9dff, glow: 0xd0deff },
  'PI':           { center: 0x12b5a6, edge: 0x4ee3d5, glow: 0xc2f7f1 },
  'MiniMax Code': { center: 0xe64596, edge: 0xff80bf, glow: 0xffd1e8 },
  'Antigravity':  { center: 0x6c4cff, edge: 0xa28aff, glow: 0xded4ff },
  'Hermes':       { center: 0x22a866, edge: 0x62d99b, glow: 0xc8f5dc },
  'Codex':        { center: 0x2f86eb, edge: 0x6eb5ff, glow: 0xd0e7ff },
  'CodeBuddy Code': { center: 0xb04df0, edge: 0xd091f8, glow: 0xeedbfa },
  'Qoder':        { center: 0xb2d12a, edge: 0xcce364, glow: 0xe9f1c6 },
  'Trae':         { center: 0x38d640, edge: 0x75e67a, glow: 0xc6f0c8 },
  'Amp':          { center: 0xf5b01c, edge: 0xfccb62, glow: 0xf9e6be }
});

const BOOLEAN_KEYS = new Set([
  'alwaysOnTop',
  'snap',
  'passthrough',
  'autoLaunch',
  'agentColors',
  'agentMix',
  'showBubbles',
  'idleAntics',
  'autoHop',
  'edgeCrawl',
  'sound'
]);

const HEX_RE = /^#?([0-9a-f]{6})$/i;

function parseHexColor(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value;
  if (typeof value !== 'string') return null;
  const m = value.trim().match(HEX_RE);
  return m ? parseInt(m[1], 16) : null;
}

function toHexString(n) {
  return '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
}

function rgbToHsl(n) {
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb({ h, s, l }) {
  const hue = (p, q, t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  let r;
  let g;
  let b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue(p, q, h + 1 / 3);
    g = hue(p, q, h);
    b = hue(p, q, h - 1 / 3);
  }
  const to = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (to(r) << 16) | (to(g) << 8) | to(b);
}

/**
 * From one main color, derive the jelly's center / edge / glow triple
 * (edge a bit lighter, glow a pale tint), matching how the built-in palettes are tuned.
 */
function derivePalette(mainColor) {
  const center = parseHexColor(mainColor);
  if (center === null) return null;
  const { h, s, l } = rgbToHsl(center);
  return {
    center,
    edge: hslToRgb({ h, s: Math.min(1, s * 1.05), l: Math.min(0.8, l + 0.15) }),
    glow: hslToRgb({ h, s: Math.min(1, s * 0.9), l: Math.max(0.86, Math.min(0.92, l + 0.32)) })
  };
}

/** Palette for an agent: user-picked main color wins, then the built-in palette, else null. */
function getAgentPalette(agent, cfg) {
  if (!agent) return null;
  const custom = cfg && cfg.agentPalettes && cfg.agentPalettes[agent];
  if (custom) {
    const derived = derivePalette(custom);
    if (derived) return derived;
  }
  return AGENT_PALETTES[agent] || null;
}

function sanitizeAgentPalettes(value, base) {
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [agent, color] of Object.entries(value)) {
    if (!Object.prototype.hasOwnProperty.call(AGENT_PALETTES, agent)) continue;
    if (color === null || color === '') {
      delete out[agent];
      continue;
    }
    const n = parseHexColor(color);
    if (n !== null) out[agent] = toHexString(n);
  }
  return out;
}

/**
 * Validate and sanitize a partial or full config object against the allowed schema.
 * Unknown keys are dropped; out-of-range values fall back to `base`.
 */
function sanitizeConfig(patch, base = DEFAULT_CONFIG) {
  const next = { ...DEFAULT_CONFIG, ...(base && typeof base === 'object' ? base : {}) };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return next;
  }

  for (const key of BOOLEAN_KEYS) {
    if (key in patch && typeof patch[key] === 'boolean') {
      next[key] = patch[key];
    }
  }

  if ('scale' in patch) {
    const s = Number(patch.scale);
    if (ALLOWED_SCALES.has(s)) next.scale = s;
  }

  if ('edgeClip' in patch) {
    const c = Number(patch.edgeClip);
    if (ALLOWED_EDGE_CLIPS.has(c)) {
      next.edgeClip = c;
    } else if (Number.isFinite(c) && c >= 0 && c <= 120) {
      next.edgeClip = Math.round(c);
    }
  }

  if ('skin' in patch && typeof patch.skin === 'string' && Object.prototype.hasOwnProperty.call(SKINS, patch.skin)) {
    next.skin = patch.skin;
  }

  if ('remindMinutes' in patch) {
    const m = Number(patch.remindMinutes);
    if (ALLOWED_REMIND_MINUTES.has(m)) {
      next.remindMinutes = m;
    } else if (Number.isFinite(m) && m >= 0 && m <= 240) {
      next.remindMinutes = Math.round(m);
    }
  }

  if ('permissionWaitSec' in patch) {
    const w = Number(patch.permissionWaitSec);
    if (ALLOWED_PERMISSION_WAITS.has(w)) next.permissionWaitSec = w;
  }

  // 嵌套对象不能复用 base 的引用，否则后续 patch 会改到旧配置
  next.agentPalettes = sanitizeAgentPalettes(
    'agentPalettes' in patch ? patch.agentPalettes : null,
    next.agentPalettes
  );

  return next;
}

function loadConfigFromFile(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return sanitizeConfig(raw, DEFAULT_CONFIG);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfigToFile(filePath, cfg) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const sanitized = sanitizeConfig(cfg, DEFAULT_CONFIG);
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(sanitized, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
  return sanitized;
}

module.exports = {
  DEFAULT_CONFIG,
  SKINS,
  AGENT_PALETTES,
  ALLOWED_SCALES,
  ALLOWED_EDGE_CLIPS,
  ALLOWED_REMIND_MINUTES,
  ALLOWED_PERMISSION_WAITS,
  parseHexColor,
  toHexString,
  derivePalette,
  getAgentPalette,
  sanitizeConfig,
  loadConfigFromFile,
  saveConfigToFile
};
