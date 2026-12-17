// 史莱姆蹦跳移动（纯函数，便于单测）
// 主进程按帧调用 trajectory() 挪窗口；渲染层按 crouch / air / land 三段时长做压扁、拉长和贴墙变形。
// 坐标全是屏幕坐标，ball = 球的外接矩形左上角 + 宽高；side 与主进程 dockSide 同义：
//   { x: 0, y: 1 } 底边   { x: 0, y: -1 } 顶边   { x: -1, y: 0 } 左边   { x: 1, y: 0 } 右边

const GRAVITY = 2800; // px/s²，掉落用
const FLOOR_SIDE = Object.freeze({ x: 0, y: 1 });

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function between(rand, lo, hi) {
  return lo + (hi - lo) * rand();
}

/** Ball positions where it touches each edge, plus the floor (screen bottom, as bottom-docking uses). */
function limitsFor(env) {
  const { ball, workArea: wa, screenBottom } = env;
  return {
    left: wa.x,
    right: wa.x + wa.width - ball.w,
    top: wa.y,
    floor: screenBottom - ball.h
  };
}

function sideKind(side) {
  if (!side) return 'free';
  if (side.y > 0) return 'floor';
  if (side.y < 0) return 'ceiling';
  return 'wall';
}

/** Where the body presses during a phase: the dock side, or an imaginary floor when floating free. */
function contactFor(side) {
  return side ? { x: side.x, y: side.y } : { ...FLOOR_SIDE };
}

function finish(plan) {
  const total = plan.crouchMs + plan.airMs + plan.landMs;
  return { ...plan, durMs: total };
}

/**
 * Plan one move from the current state. Returns null when it cannot be done from here.
 * env: { ball: {x,y,w,h}, workArea, screenBottom, dockSide, snap, pad }
 * opts: { dir: ±1 (sideways for floor moves, up/down for wall hops), rand }
 */
function planMove(kind, env, opts = {}) {
  const rand = opts.rand || Math.random;
  const lim = limitsFor(env);
  const { ball } = env;
  const from = { x: ball.x, y: ball.y };
  const where = sideKind(env.dockSide);
  const pad = Math.max(0, Number(env.pad) || 0);

  switch (kind) {
    case 'hop': {
      if (where === 'wall' || where === 'ceiling') return null;
      let dir = opts.dir === -1 ? -1 : 1;
      const lo = lim.left + 12 + pad;
      const hi = lim.right - 12 - pad;
      if (hi - lo < 24) return null;
      let dist = between(rand, 38, 74);
      let tx = clamp(from.x + dir * dist, lo, hi);
      if (Math.abs(tx - from.x) < 12) {
        // 前面没地方了：掉头
        dir = -dir;
        tx = clamp(from.x + dir * dist, lo, hi);
      }
      dist = Math.abs(tx - from.x);
      const airMs = Math.round(300 + dist * 1.4);
      return finish({
        kind,
        dir,
        from,
        to: { x: tx, y: from.y },
        peak: between(rand, 26, 44),
        crouchMs: 170,
        airMs,
        landMs: 210,
        departSide: env.dockSide || null,
        landSide: env.dockSide || null,
        departContact: contactFor(env.dockSide),
        landContact: contactFor(env.dockSide),
        sfx: 'hop'
      });
    }

    case 'toWall': {
      if (!env.snap || where === 'wall' || where === 'ceiling') return null;
      const dir = opts.dir === -1 ? -1 : 1;
      const wallX = dir < 0 ? lim.left : lim.right;
      const gap = Math.abs(wallX - from.x);
      if (gap > 260) return null;
      const rise = between(rand, 70, 170);
      const ty = clamp(from.y - rise, lim.top + 24, lim.floor - 24);
      const climb = Math.max(0, from.y - ty);
      const airMs = Math.round(clamp(380 + gap * 0.9 + climb * 0.8, 420, 760));
      const side = { x: dir, y: 0 };
      return finish({
        kind,
        dir,
        from,
        to: { x: wallX, y: ty },
        peak: 34 + climb * 0.25,
        crouchMs: 210,
        airMs,
        landMs: 240,
        departSide: env.dockSide || null,
        landSide: side,
        departContact: contactFor(env.dockSide),
        landContact: side,
        sfx: 'hop'
      });
    }

    case 'wallHop': {
      if (where !== 'wall') return null;
      let dir = opts.dir === -1 ? -1 : 1; // -1 往上，+1 往下
      const lo = lim.top + 8;
      const hi = lim.floor - 8;
      let dist = between(rand, 44, 96);
      let ty = clamp(from.y + dir * dist, lo, hi);
      if (Math.abs(ty - from.y) < 14) {
        dir = -dir;
        ty = clamp(from.y + dir * dist, lo, hi);
      }
      dist = Math.abs(ty - from.y);
      if (dist < 14) return null;
      const side = { x: env.dockSide.x, y: 0 };
      const airMs = Math.round(320 + dist * (dir < 0 ? 1.7 : 1.2));
      return finish({
        kind,
        dir,
        from,
        to: { x: from.x, y: ty },
        push: between(rand, 18, 30),
        crouchMs: 180,
        airMs,
        landMs: 220,
        departSide: side,
        landSide: side,
        departContact: side,
        landContact: side,
        sfx: 'hop'
      });
    }

    case 'offWall':
    case 'drop': {
      if (kind === 'offWall' && where !== 'wall') return null;
      if (kind === 'drop' && where !== 'ceiling') return null;
      const away = kind === 'offWall' ? -env.dockSide.x : (rand() < 0.5 ? -1 : 1);
      const reach = kind === 'offWall' ? between(rand, 70, 150) : between(rand, 0, 24);
      const tx = clamp(from.x + away * reach, lim.left + 8, lim.right - 8);
      const ty = lim.floor;
      const fall = Math.max(0, ty - from.y);
      const pop = kind === 'offWall' ? between(rand, 14, 28) : 0;
      const airMs = Math.round(clamp(Math.sqrt((2 * (fall + pop * 2)) / GRAVITY) * 1000 + 60, 320, 1200));
      const landSide = env.snap ? { ...FLOOR_SIDE } : null;
      return finish({
        kind,
        dir: away,
        from,
        to: { x: tx, y: ty },
        pop,
        crouchMs: kind === 'drop' ? 260 : 200,
        airMs,
        landMs: 300,
        departSide: env.dockSide,
        landSide,
        departContact: { ...env.dockSide },
        landContact: { ...FLOOR_SIDE },
        sfx: 'dun',
        big: true
      });
    }

    default:
      return null;
  }
}

/**
 * Ball position at progress p ∈ [0,1] of a planned move.
 * Before take-off and after landing the ball sits still; the body squash happens in the renderer.
 */
function trajectory(plan, p) {
  const t = clamp(p, 0, 1) * plan.durMs;
  if (t <= plan.crouchMs) return { x: plan.from.x, y: plan.from.y, phase: 'crouch', u: t / plan.crouchMs };
  if (t >= plan.crouchMs + plan.airMs) {
    return { x: plan.to.x, y: plan.to.y, phase: 'land', u: (t - plan.crouchMs - plan.airMs) / plan.landMs };
  }
  const u = (t - plan.crouchMs) / plan.airMs;
  const { from, to } = plan;
  let x;
  let y;
  switch (plan.kind) {
    case 'hop':
    case 'toWall':
      x = lerp(from.x, to.x, u);
      y = lerp(from.y, to.y, u) - 4 * plan.peak * u * (1 - u);
      break;
    case 'wallHop': {
      // 往上跳先快后慢，往下跳先慢后快；同时从墙面弹开一点再贴回去
      const e = to.y < from.y ? 1 - (1 - u) * (1 - u) : u * u;
      y = lerp(from.y, to.y, e);
      x = from.x - plan.departSide.x * plan.push * Math.sin(Math.PI * u);
      break;
    }
    case 'offWall':
    case 'drop':
      x = lerp(from.x, to.x, 1 - (1 - u) * (1 - u));
      y = from.y - 4 * (plan.pop || 0) * u * (1 - u) + (to.y - from.y) * u * u;
      break;
    default:
      x = lerp(from.x, to.x, u);
      y = lerp(from.y, to.y, u);
  }
  return { x, y, phase: 'air', u };
}

/**
 * What to do next after a rest. Returns { kind, count, dir } or null (stay put).
 * kinds: hop / toWall / wallHop / offWall / drop (moves), crawl (edge crawl), pendulum (swing while hanging).
 */
function chooseNext(env, opts = {}) {
  const rand = opts.rand || Math.random;
  const hop = opts.autoHop !== false;
  const crawl = Boolean(opts.crawl);
  const where = sideKind(env.dockSide);
  const lim = limitsFor(env);
  let dir = opts.dir === -1 ? -1 : 1;
  if (rand() < 0.25) dir = -dir;

  const options = [];
  if (where === 'ceiling') {
    if (hop) options.push({ kind: 'drop', w: 0.3 });
    options.push({ kind: 'pendulum', w: 0.7 });
  } else if (where === 'wall') {
    if (hop) {
      options.push({ kind: 'wallHop', w: 0.45, count: 1 + Math.floor(rand() * 3) });
      options.push({ kind: 'offWall', w: 0.25 });
    }
    if (crawl) options.push({ kind: 'crawl', w: 0.3 });
  } else {
    if (hop) {
      const nearLeft = env.ball.x - lim.left;
      const nearRight = lim.right - env.ball.x;
      if (env.snap && Math.min(nearLeft, nearRight) < 220) {
        options.push({ kind: 'toWall', w: 0.35, dir: nearLeft < nearRight ? -1 : 1 });
      }
      options.push({ kind: 'hop', w: 0.65, count: 2 + Math.floor(rand() * 4) });
    }
    if (crawl && where === 'floor') options.push({ kind: 'crawl', w: 0.35 });
  }
  if (!options.length) return null;
  const total = options.reduce((s, o) => s + o.w, 0);
  let r = rand() * total;
  for (const o of options) {
    r -= o.w;
    if (r <= 0) return { kind: o.kind, count: o.count || 1, dir: o.dir || dir };
  }
  const last = options[options.length - 1];
  return { kind: last.kind, count: last.count || 1, dir: last.dir || dir };
}

module.exports = {
  GRAVITY,
  limitsFor,
  sideKind,
  planMove,
  trajectory,
  chooseNext
};
