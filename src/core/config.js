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
  edgeCrawl: true,       // 贴边自动爬行
  sound: true,           // Q 弹音效与提醒音
  remindMinutes: 0       // 0=关闭，>0 久坐提醒间隔（分钟）
});

const ALLOWED_SCALES = new Set([0.75, 1, 1.25, 1.5]);
const ALLOWED_EDGE_CLIPS = new Set([0, 45, 90]);
const ALLOWED_REMIND_MINUTES = new Set([0, 30, 45, 60]);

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
  'Codex':        { center: 0x2f86eb, edge: 0x6eb5ff, glow: 0xd0e7ff }
});

const BOOLEAN_KEYS = new Set([
  'alwaysOnTop',
  'snap',
  'passthrough',
  'autoLaunch',
  'agentColors',
  'edgeCrawl',
  'sound'
]);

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
  sanitizeConfig,
  loadConfigFromFile,
  saveConfigToFile
};
