const test = require('node:test');
const assert = require('node:assert/strict');

const { limitsFor, planMove, trajectory, chooseNext } = require('../src/core/locomotion');

const WA = { x: 0, y: 30, width: 1920, height: 1000 };
const SCREEN_BOTTOM = 1080;
const BALL = { w: 73, h: 73 };

// 可重复的伪随机：线性同余
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}
const mid = () => 0.5;

function env(x, y, dockSide = null, extra = {}) {
  return { ball: { x, y, ...BALL }, workArea: WA, screenBottom: SCREEN_BOTTOM, dockSide, snap: true, ...extra };
}

const FLOOR = { x: 0, y: 1 };
const LEFT = { x: -1, y: 0 };
const RIGHT = { x: 1, y: 0 };
const TOP = { x: 0, y: -1 };

test('limitsFor puts the floor at the screen bottom and walls at the work area edges', () => {
  assert.deepEqual(limitsFor(env(0, 0)), { left: 0, right: 1847, top: 30, floor: 1007 });
});

test('a floor hop moves sideways on the same baseline, arcs up, and stays docked', () => {
  const floorY = SCREEN_BOTTOM - BALL.h;
  const plan = planMove('hop', env(800, floorY, FLOOR), { dir: 1, rand: mid });
  assert.equal(plan.kind, 'hop');
  assert.equal(plan.to.y, floorY);
  assert.ok(plan.to.x > 800 && plan.to.x - 800 <= 74);
  assert.deepEqual(plan.landSide, FLOOR);
  assert.equal(plan.durMs, plan.crouchMs + plan.airMs + plan.landMs);

  // 蓄力时不动，落地后停在终点，空中最高点在中间
  assert.deepEqual(trajectory(plan, 0), { x: 800, y: floorY, phase: 'crouch', u: 0 });
  const end = trajectory(plan, 1);
  assert.equal(end.phase, 'land');
  assert.equal(end.x, plan.to.x);
  const apex = trajectory(plan, (plan.crouchMs + plan.airMs / 2) / plan.durMs);
  assert.equal(apex.phase, 'air');
  assert.ok(Math.abs(apex.y - (floorY - plan.peak)) < 0.01);
  // 整个过程不会跑到地板下面
  for (let i = 0; i <= 50; i++) assert.ok(trajectory(plan, i / 50).y <= floorY + 0.01);
});

test('hops turn around at the edge instead of leaving the screen', () => {
  const plan = planMove('hop', env(1840, 500, null), { dir: 1, rand: mid });
  assert.equal(plan.dir, -1);
  assert.ok(plan.to.x < 1840);
  const lim = limitsFor(env(0, 0));
  for (let i = 0; i <= 20; i++) {
    const p = trajectory(plan, i / 20);
    assert.ok(p.x >= lim.left && p.x <= lim.right);
  }
  // 悬空时没有贴边：落地后也不贴
  assert.equal(plan.landSide, null);
  assert.deepEqual(plan.landContact, FLOOR);
});

test('hops are not planned from walls or the ceiling', () => {
  assert.equal(planMove('hop', env(0, 500, LEFT)), null);
  assert.equal(planMove('hop', env(500, 30, TOP)), null);
});

test('toWall leaps onto the nearby wall and sticks there above the start', () => {
  const floorY = SCREEN_BOTTOM - BALL.h;
  const plan = planMove('toWall', env(1700, floorY, FLOOR), { dir: 1, rand: mid });
  assert.equal(plan.to.x, 1847);
  assert.ok(plan.to.y < floorY);
  assert.deepEqual(plan.landSide, RIGHT);
  assert.deepEqual(plan.landContact, RIGHT);
  assert.deepEqual(plan.departContact, FLOOR);
  // 墙太远、或关了吸附，就不跳
  assert.equal(planMove('toWall', env(900, floorY, FLOOR), { dir: 1, rand: mid }), null);
  assert.equal(planMove('toWall', env(1700, floorY, FLOOR, { snap: false }), { dir: 1, rand: mid }), null);
});

test('wallHop travels along the wall, pops out from it and sticks back', () => {
  const plan = planMove('wallHop', env(0, 600, LEFT), { dir: -1, rand: mid });
  assert.equal(plan.to.x, 0);
  assert.ok(plan.to.y < 600);
  assert.deepEqual(plan.landSide, LEFT);
  const midAir = trajectory(plan, (plan.crouchMs + plan.airMs / 2) / plan.durMs);
  assert.ok(Math.abs(midAir.x - plan.push) < 0.01, 'pushes away from the left wall');
  assert.equal(trajectory(plan, 1).x, 0);

  const right = planMove('wallHop', env(1847, 600, RIGHT), { dir: 1, rand: mid });
  const out = trajectory(right, (right.crouchMs + right.airMs / 2) / right.durMs);
  assert.ok(out.x < 1847, 'pushes away from the right wall');
  assert.ok(right.to.y > 600);

  // 撞到顶就往反方向
  const nearTop = planMove('wallHop', env(0, 40, LEFT), { dir: -1, rand: mid });
  assert.ok(nearTop.to.y > 40);
  assert.equal(planMove('wallHop', env(500, 500, FLOOR)), null);
});

test('offWall and drop fall to the floor and land docked at the bottom', () => {
  const floorY = SCREEN_BOTTOM - BALL.h;
  const off = planMove('offWall', env(0, 300, LEFT), { rand: mid });
  assert.ok(off.to.x > 0, 'jumps away from the left wall');
  assert.equal(off.to.y, floorY);
  assert.deepEqual(off.landSide, FLOOR);
  assert.equal(off.big, true);
  // 越往后掉得越快（重力）
  const y = (q) => trajectory(off, (off.crouchMs + off.airMs * q) / off.durMs).y;
  assert.ok(y(0.9) - y(0.8) > y(0.3) - y(0.2));

  const drop = planMove('drop', env(900, 30, TOP), { rand: mid });
  assert.equal(drop.to.y, floorY);
  assert.ok(Math.abs(drop.to.x - 900) <= 24);
  assert.ok(drop.airMs > 500, 'a long fall takes a while');
  assert.equal(planMove('drop', env(900, 500, FLOOR)), null);

  // 没开吸附：落地不贴边
  assert.equal(planMove('offWall', env(0, 300, LEFT, { snap: false }), { rand: mid }).landSide, null);
});

test('chooseNext only offers moves that fit where the pet is', () => {
  const rand = seeded(7);
  const floorY = SCREEN_BOTTOM - BALL.h;
  const seen = { floor: new Set(), wall: new Set(), ceiling: new Set(), free: new Set() };
  for (let i = 0; i < 300; i++) {
    seen.floor.add(chooseNext(env(1750, floorY, FLOOR), { autoHop: true, crawl: true, rand }).kind);
    seen.wall.add(chooseNext(env(0, 400, LEFT), { autoHop: true, crawl: true, rand }).kind);
    seen.ceiling.add(chooseNext(env(500, 30, TOP), { autoHop: true, crawl: true, rand }).kind);
    seen.free.add(chooseNext(env(900, 400, null), { autoHop: true, crawl: true, rand }).kind);
  }
  assert.deepEqual([...seen.floor].sort(), ['crawl', 'hop', 'toWall']);
  assert.deepEqual([...seen.wall].sort(), ['crawl', 'offWall', 'wallHop']);
  assert.deepEqual([...seen.ceiling].sort(), ['drop', 'pendulum']);
  // 悬空时不爬（没有边可爬），离墙远也不跳上墙
  assert.deepEqual([...seen.free].sort(), ['hop']);
});

test('chooseNext respects the switches', () => {
  const rand = seeded(3);
  for (let i = 0; i < 100; i++) {
    const c = chooseNext(env(0, 400, LEFT), { autoHop: false, crawl: true, rand });
    assert.equal(c.kind, 'crawl');
    const f = chooseNext(env(900, 400, null), { autoHop: false, crawl: true, rand });
    assert.equal(f, null);
    const t = chooseNext(env(500, 30, TOP), { autoHop: false, crawl: false, rand });
    assert.equal(t.kind, 'pendulum');
  }
  // 跳上墙的方向朝着更近的那面墙
  const floorY = SCREEN_BOTTOM - BALL.h;
  let toWall = null;
  for (let i = 0; i < 200 && !toWall; i++) {
    const c = chooseNext(env(60, floorY, FLOOR), { autoHop: true, rand });
    if (c.kind === 'toWall') toWall = c;
  }
  assert.equal(toWall.dir, -1);
});
