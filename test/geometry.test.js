const test = require('node:test');
const assert = require('node:assert/strict');

const {
  WIN_W,
  WIN_H,
  clampOffset,
  computeVisibleBallRatio,
  computeEnsureVisiblePosition,
  computeSnapTarget,
  computeViewportSafeArea,
  computeResetPosition
} = require('../src/core/geometry');

const BODY = { x: 145, y: 259, width: 73, height: 73 };
const CANVAS = { x: 58.5, y: 177, width: 243, height: 243 };

test('clampOffset restricts offset within canvas and edgeClip bounds', () => {
  const c0 = clampOffset({ x: -500, y: -500 }, BODY, CANVAS, 0, WIN_W, WIN_H);
  assert.equal(c0.x, -58.5);
  assert.equal(c0.y, -177);

  const c45 = clampOffset({ x: -500, y: 500 }, BODY, CANVAS, 45, WIN_W, WIN_H);
  assert.equal(c45.x, -103.5);
  assert.equal(c45.y, 45);
});

test('computeEnsureVisiblePosition detects offscreen ball and pulls it back inside display', () => {
  const display = { x: 0, y: 0, width: 1440, height: 900 };
  const inside = computeEnsureVisiblePosition({ x: 100, y: 100, width: WIN_W, height: WIN_H }, BODY, { x: 0, y: 0 }, display);
  assert.equal(inside.needsMove, false);

  const off = computeEnsureVisiblePosition({ x: 1400, y: 800, width: WIN_W, height: WIN_H }, BODY, { x: 0, y: 0 }, display);
  assert.equal(off.needsMove, true);
  assert.ok(off.x + BODY.x + BODY.width <= display.width);
  assert.ok(off.y + BODY.y + BODY.height <= display.height);
  assert.ok(computeVisibleBallRatio({ x: off.x, y: off.y }, BODY, { x: 0, y: 0 }, display) >= 0.99);
});

test('computeSnapTarget snaps to nearest edge within threshold and ignores distant positions', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };
  const screenBottom = 900;

  const far = computeSnapTarget({
    bounds: { x: 400, y: 300, width: WIN_W, height: WIN_H },
    workArea,
    screenBottom,
    bodyRect: BODY,
    contentOffset: { x: 0, y: 0 }
  });
  assert.equal(far, null);

  // Near right edge
  const rightSnap = computeSnapTarget({
    bounds: { x: 1440 - 30 - BODY.x - BODY.width, y: 200, width: WIN_W, height: WIN_H },
    workArea,
    screenBottom,
    bodyRect: BODY,
    contentOffset: { x: 0, y: 0 }
  });
  assert.deepEqual(rightSnap, { dx: 30, dy: 0, side: { x: 1, y: 0 } });

  // Near top workArea
  const topSnap = computeSnapTarget({
    bounds: { x: 400, y: 25 - BODY.y + 20, width: WIN_W, height: WIN_H },
    workArea,
    screenBottom,
    bodyRect: BODY,
    contentOffset: { x: 0, y: 0 }
  });
  assert.deepEqual(topSnap, { dx: 0, dy: -20, side: { x: 0, y: -1 } });
});

test('computeViewportSafeArea and computeResetPosition return expected coordinates', () => {
  const area = computeViewportSafeArea({
    bounds: { x: -20, y: 10, width: WIN_W, height: WIN_H },
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
    screenBottom: 900,
    contentOffset: { x: -10, y: -5 },
    dockSide: { x: -1, y: 0 }
  });
  assert.deepEqual(area, {
    left: 30,
    right: 370,
    top: 20,
    bottom: 425,
    dockSide: { x: -1, y: 0 }
  });

  const reset = computeResetPosition({
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
    bodyRect: BODY,
    petScale: 1
  });
  assert.equal(reset.x + BODY.x + BODY.width, 1440 - 40);
  assert.equal(reset.y + BODY.y + BODY.height, 900 - 40);
});
