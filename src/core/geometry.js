const WIN_W = 360;
const WIN_H = 420;

/**
 * Clamp contentOffset so the pet ball remains inside the window and canvas edges stay within `edgeClip`.
 */
function clampOffset(offset, bodyRect, canvasRect, edgeClip = 45, winW = WIN_W, winH = WIN_H) {
  const m = Number(edgeClip) || 0;
  const maxL = Math.max(-bodyRect.x, -canvasRect.x - m);
  const maxR = Math.min(winW - (bodyRect.x + bodyRect.width), winW + m - (canvasRect.x + canvasRect.width));
  const maxT = Math.max(-bodyRect.y, -canvasRect.y - m);
  const maxB = Math.min(winH - (bodyRect.y + bodyRect.height), winH + m - (canvasRect.y + canvasRect.height));
  return {
    x: Math.min(maxR, Math.max(maxL, offset.x || 0)),
    y: Math.min(maxB, Math.max(maxT, offset.y || 0))
  };
}

function computeVisibleBallRatio(bounds, bodyRect, contentOffset, displayBounds) {
  const ball = {
    x: bounds.x + bodyRect.x + contentOffset.x,
    y: bounds.y + bodyRect.y + contentOffset.y,
    w: bodyRect.width,
    h: bodyRect.height
  };
  if (ball.w <= 0 || ball.h <= 0) return 1;
  const insideX = Math.min(ball.x + ball.w, displayBounds.x + displayBounds.width) - Math.max(ball.x, displayBounds.x);
  const insideY = Math.min(ball.y + ball.h, displayBounds.y + displayBounds.height) - Math.max(ball.y, displayBounds.y);
  const visible = Math.max(0, insideX) * Math.max(0, insideY);
  return visible / (ball.w * ball.h);
}

function computeEnsureVisiblePosition(bounds, bodyRect, contentOffset, displayBounds, minRatio = 0.35) {
  const ratio = computeVisibleBallRatio(bounds, bodyRect, contentOffset, displayBounds);
  if (ratio >= minRatio) {
    return { needsMove: false, ratio, x: bounds.x, y: bounds.y };
  }
  const nx = Math.min(
    Math.max(bounds.x, displayBounds.x - bodyRect.x),
    displayBounds.x + displayBounds.width - bodyRect.x - bodyRect.width
  );
  const ny = Math.min(
    Math.max(bounds.y, displayBounds.y - bodyRect.y),
    displayBounds.y + displayBounds.height - bodyRect.y - bodyRect.height
  );
  return { needsMove: true, ratio, x: Math.round(nx), y: Math.round(ny) };
}

function computeSnapTarget({ bounds, workArea, screenBottom, bodyRect, contentOffset, threshold = 60 }) {
  const ballL = bounds.x + bodyRect.x + contentOffset.x;
  const ballR = ballL + bodyRect.width;
  const ballT = bounds.y + bodyRect.y + contentOffset.y;
  const ballB = ballT + bodyRect.height;

  const nearL = Math.abs(ballL - workArea.x);
  const nearR = Math.abs(ballR - (workArea.x + workArea.width));
  const nearT = Math.abs(ballT - workArea.y);
  const nearB = Math.abs(ballB - screenBottom);
  const min = Math.min(nearL, nearR, nearT, nearB);

  if (min > threshold) return null;

  if (min === nearR) return { dx: (workArea.x + workArea.width) - ballR, dy: 0, side: { x: 1, y: 0 } };
  if (min === nearL) return { dx: workArea.x - ballL, dy: 0, side: { x: -1, y: 0 } };
  if (min === nearB) return { dx: 0, dy: screenBottom - ballB, side: { x: 0, y: 1 } };
  return { dx: 0, dy: workArea.y - ballT, side: { x: 0, y: -1 } };
}

function computeViewportSafeArea({ bounds, workArea, screenBottom, contentOffset, dockSide }) {
  const safeLeft = Math.max(0, workArea.x - bounds.x) - contentOffset.x;
  const safeRight = Math.min(bounds.width, workArea.x + workArea.width - bounds.x) - contentOffset.x;
  const safeTop = Math.max(0, workArea.y - bounds.y) - contentOffset.y;
  const safeBottom = Math.min(bounds.height, screenBottom - bounds.y) - contentOffset.y;
  return {
    left: Math.round(safeLeft),
    right: Math.round(safeRight),
    top: Math.round(safeTop),
    bottom: Math.round(safeBottom),
    dockSide
  };
}

/**
 * The renderer reports the ball rect together with the lift that was applied when it measured.
 * Re-express it for another lift: lifting the pet by N px moves the ball up by N px inside the page.
 */
function effectiveBodyRect(rect, measuredLift = 0, lift = 0) {
  return { ...rect, y: rect.y + (Number(measuredLift) || 0) - (Number(lift) || 0) };
}

/** Largest lift that still keeps the ball inside the page: its top edge reaches the window top. */
function maxLiftFor(rect, measuredLift = 0) {
  return Math.max(0, Math.floor(rect.y + (Number(measuredLift) || 0)));
}

/**
 * Split a vertical drag step between the pet lift and the window.
 * Moving down first gives back any lift, so the lift only exists while the window is pinned to the top.
 */
function consumeLiftOnDrag(lift, dy) {
  if (!(dy > 0) || !(lift > 0)) return { lift, dy };
  const take = Math.min(dy, lift);
  return { lift: lift - take, dy: dy - take };
}

/** Same for the horizontal/vertical content offset: shrink it toward 0 before moving the window. */
function consumeOffsetOnDrag(offset, delta) {
  if (!offset || !delta || Math.sign(offset) === Math.sign(delta)) return { offset, delta };
  const take = Math.min(Math.abs(offset), Math.abs(delta)) * Math.sign(delta);
  return { offset: offset + take, delta: delta - take };
}

function computeResetPosition({ workArea, bodyRect, petScale = 1, winW = WIN_W, winH = WIN_H }) {
  const w = Math.round(winW * petScale);
  const h = Math.round(winH * petScale);
  const bw = bodyRect.width * petScale;
  const bh = bodyRect.height * petScale;
  const bx = bodyRect.x * petScale;
  const by = bodyRect.y * petScale;
  const x = Math.round(workArea.x + workArea.width - 40 - (bx + bw));
  const y = Math.round(workArea.y + workArea.height - 40 - (by + bh));
  return { x, y, width: w, height: h };
}

module.exports = {
  WIN_W,
  WIN_H,
  clampOffset,
  computeVisibleBallRatio,
  computeEnsureVisiblePosition,
  computeSnapTarget,
  computeViewportSafeArea,
  computeResetPosition,
  effectiveBodyRect,
  maxLiftFor,
  consumeLiftOnDrag,
  consumeOffsetOnDrag
};
