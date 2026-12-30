// Looping "ghost hand" demonstrations of each spell, built from a small parametric 2D hand.
import { fitCanvas } from './draw.js';

// Model units, wrist at the origin, y downward. Order: thumb, index, middle, ring, pinky.
// Seen as in the mirrored view of a right hand, so the thumb is on the right.
const FINGERS = [
  { base: [9, -9], angle: 50, segments: [13, 10, 8] },
  { base: [10, -31], angle: 9, segments: [15, 11, 9] },
  { base: [1, -33], angle: 0, segments: [17, 12, 10] },
  { base: [-8, -31], angle: -8, segments: [15, 11, 9] },
  { base: [-16, -26], angle: -18, segments: [12, 9, 8] },
];
// Cumulative joint angles at curl 1. Fingers bend towards the viewer, which foreshortens them
// (length × cos); the thumb folds across the palm within the picture plane.
const FINGER_BEND = [52, 140, 190];
const THUMB_FOLD = [35, 80, 120];
// Sideways shift per joint at curl 1, so that a folded finger reads as a loop, not one line.
const FINGER_TUCK = [0, 4, 1];

const CUPPED = [0.3, 0.3, 0.35, 0.4, 0.45];
const OPEN = [0, 0, 0, 0, 0];
// The OK sign: thumb and index curve round to meet at their tips, in a ring.
const RING = [
  [[9, -9], [21, -19], [33, -27], [35, -40]],
  [[10, -31], [13, -46], [26, -51], [35, -40]],
];
const RING_COLOR = '#efeaff';

const radians = (degrees) => (degrees * Math.PI) / 180;

// Returns one chain of points per finger, starting at its base.
function fingerChains(curls) {
  return FINGERS.map(({ base, angle, segments }, finger) => {
    const chain = [base];
    let [x, y] = base;
    segments.forEach((segment, joint) => {
      let direction = angle;
      let length = segment;
      let tuck = 0;
      if (finger === 0) {
        direction -= THUMB_FOLD[joint] * curls[finger];
      } else {
        length *= Math.cos(radians(FINGER_BEND[joint] * curls[finger]));
        tuck = FINGER_TUCK[joint] * curls[finger];
      }
      x += Math.sin(radians(direction)) * length + tuck;
      y -= Math.cos(radians(direction)) * length;
      chain.push([x, y]);
    });
    return chain;
  });
}

// Draws a hand in a 100×100 space with the wrist at (x, y). `turn` is in radians, clockwise.
function drawGhost(ctx, color, { curls, x, y, scale, turn = 0, mirror = false, pinch = 0 }) {
  const chains = fingerChains(curls);
  // `pinch` 0..1 takes the thumb and index from where the curls have them to the ring.
  if (pinch) {
    RING.forEach((ring, finger) => {
      chains[finger] = chains[finger].map((point, i) => between(point, ring[i], pinch));
    });
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(mirror ? -scale : scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = '#fff';
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  chains.forEach((chain, finger) => {
    // Palm edges as in the live skeleton: no spoke to the middle and ring knuckles.
    if (finger === 2 || finger === 3) ctx.moveTo(...chain[0]);
    else ctx.moveTo(0, 0);
    // The pinching thumb and index are drawn by `drawRing`.
    if (pinch && finger < 2) ctx.lineTo(...chain[0]);
    else chain.forEach((point) => ctx.lineTo(...point));
  });
  // Across the knuckles.
  chains.slice(1).forEach((chain, i) => (i ? ctx.lineTo(...chain[0]) : ctx.moveTo(...chain[0])));
  ctx.stroke();
  if (pinch) drawRing(ctx, chains, pinch);
  for (const chain of chains) {
    ctx.beginPath();
    ctx.arc(...chain.at(-1), 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// The thumb and index of a pinching hand, rounder, bolder and closed by the web of skin between
// them the further `pinch` 0..1 has gone, so that they read as one ring.
// It is drawn in the hand's own colour, with `RING_COLOR` fading in on top, so nothing switches.
function drawRing(ctx, [thumb, index], pinch) {
  ctx.save();
  ctx.lineWidth += 0.9 * pinch;
  ctx.beginPath();
  for (const chain of [thumb, index]) {
    ctx.moveTo(...chain[0]);
    // A Catmull-Rom curve through the joints; straight segments at pinch 0.
    for (let i = 1; i < chain.length; i++) {
      const [before, from, to, after] = [i - 2, i - 1, i, i + 1].map(
        (j) => chain[Math.min(chain.length - 1, Math.max(0, j))],
      );
      const bend = pinch / 6;
      ctx.bezierCurveTo(
        from[0] + (to[0] - before[0]) * bend,
        from[1] + (to[1] - before[1]) * bend,
        to[0] - (after[0] - from[0]) * bend,
        to[1] - (after[1] - from[1]) * bend,
        ...to,
      );
    }
  }
  const web = new Path2D();
  web.moveTo(...thumb[1]);
  web.lineTo(...index[0]);
  ctx.stroke();
  ctx.globalAlpha = pinch;
  ctx.stroke(web);
  ctx.strokeStyle = RING_COLOR;
  ctx.stroke();
  ctx.stroke(web);
  ctx.restore();
}

const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (t) => Math.min(1, Math.max(0, t));

function glow(ctx, x, y, radius, [core, edge]) {
  if (radius <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, '#fffdf0');
  gradient.addColorStop(0.3, core);
  gradient.addColorStop(1, edge);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

const FIRE = ['#ffb02e', 'rgba(230, 60, 0, 0)'];
const SPARK = ['#b7a0ff', 'rgba(110, 80, 255, 0)'];
const GLINT = ['#8ff0ff', 'rgba(40, 130, 255, 0)'];

// Fireball: two cupped hands hold, stroke around the empty space until a flame appears and grows,
// then push it towards the viewer.
const BALL = { x: 50, y: 49 };
const HAND_SCALE = 0.46;
const HAND_APART = 25; // from the ball to each palm
const PALM_AT = [-2, -20]; // palm centre in the hand model
const HAND_TURN = 0.45;
const STROKE_SWING = 0.95; // radians the hands slide around the ball, each way
const SWING_MS = 1100; // there and back
const HOLD_MS = 600;
const STROKING_MS = SWING_MS * 2.5;
const IGNITE_AT = HOLD_MS + SWING_MS;
const AIM_MS = 250;
const PUSH_MS = 300;
const FLASH_HOLD_MS = 450;
const RETURN_MS = 450;

// The hand on the left of the ball (side -1) or the right (side 1), orbited by `orbit` radians.
function cupped(side, orbit, grow) {
  const mirror = side > 0;
  const turn = -side * HAND_TURN + orbit * 0.6;
  const scale = HAND_SCALE * grow;
  const px = PALM_AT[0] * (mirror ? -scale : scale);
  const py = PALM_AT[1] * scale;
  const apart = HAND_APART * (1 + (grow - 1) * 0.7);
  return {
    curls: CUPPED,
    x: BALL.x + side * apart * Math.cos(orbit) - (px * Math.cos(turn) - py * Math.sin(turn)),
    y: BALL.y + side * apart * Math.sin(orbit) - (px * Math.sin(turn) + py * Math.cos(turn)),
    scale,
    turn,
    mirror,
  };
}

function drawBall(ctx, radius, spin) {
  glow(ctx, BALL.x, BALL.y, radius, FIRE);
  ctx.strokeStyle = '#ffe9a8';
  ctx.lineWidth = 0.9;
  for (const tilt of [0, 2.1]) {
    ctx.beginPath();
    ctx.ellipse(BALL.x, BALL.y, radius * 0.7, radius * 0.28, spin + tilt, spin * 3, spin * 3 + 2.4);
    ctx.stroke();
  }
}

// The empty space the hands stroke.
function emptyRing(ctx, spin) {
  ctx.strokeStyle = 'rgba(255, 190, 110, 0.55)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.lineDashOffset = -spin;
  ctx.beginPath();
  ctx.arc(BALL.x, BALL.y, 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

// An arc with an arrow head: the way a palm is sliding. `way` is 1 clockwise, -1 the other.
function swipeArrow(ctx, color, from, way, alpha) {
  const radius = 40;
  const to = from + way * 0.9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(BALL.x, BALL.y, radius, from, to, way < 0);
  const x = BALL.x + Math.cos(to) * radius;
  const y = BALL.y + Math.sin(to) * radius;
  const back = to - (way * Math.PI) / 2;
  for (const spread of [-0.6, 0.6]) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(back + spread) * 6, y + Math.sin(back + spread) * 6);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// A small arrow towards the viewer: push.
function pushArrow(ctx, color, from = 78, x = 50) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, from);
  ctx.lineTo(x, from + 16);
  ctx.moveTo(x - 7, from + 9);
  ctx.lineTo(x, from + 16);
  ctx.lineTo(x + 7, from + 9);
  ctx.stroke();
}

function drawFireball(ctx, color, time) {
  const strokeEnd = HOLD_MS + STROKING_MS;
  const pushStart = strokeEnd + AIM_MS;
  const at = time % (pushStart + PUSH_MS + FLASH_HOLD_MS + RETURN_MS);
  const pushed = clamp((at - pushStart) / PUSH_MS);
  const back = clamp((at - pushStart - PUSH_MS - FLASH_HOLD_MS) / RETURN_MS);
  const grow = 1 + 0.35 * easeOut(pushed) * (1 - easeInOut(back));
  const phase = clamp((at - HOLD_MS) / STROKING_MS);
  const swing = (phase * STROKING_MS) / SWING_MS;
  // Settles back to level before the push.
  const stroking = at > HOLD_MS && at < strokeEnd;
  const orbit = stroking ? STROKE_SWING * Math.sin(swing * Math.PI * 2) * Math.min(1, (1 - phase) * 6) : 0;

  if (stroking) {
    const way = Math.cos(swing * Math.PI * 2) > 0 ? 1 : -1;
    const alpha = 0.35 + 0.65 * Math.abs(Math.cos(swing * Math.PI * 2));
    // One arc over the ball and one under it, turning the same way round.
    swipeArrow(ctx, color, -Math.PI / 2 - way * 0.45, way, alpha);
    swipeArrow(ctx, color, Math.PI / 2 - way * 0.45, way, alpha);
    // Where the palms have just been.
    for (let trail = 3; trail > 0; trail--) {
      const behind = STROKE_SWING * Math.sin((swing - trail * 0.055) * Math.PI * 2);
      for (const side of [-1, 1]) {
        ctx.globalAlpha = 0.5 - trail * 0.12;
        glow(ctx, BALL.x + side * HAND_APART * Math.cos(behind), BALL.y + side * HAND_APART * Math.sin(behind), 5, FIRE);
      }
    }
    ctx.globalAlpha = 1;
  }

  if (at < IGNITE_AT || back > 0.5) {
    emptyRing(ctx, time / 90);
  } else {
    const grown = clamp((at - IGNITE_AT) / (strokeEnd - IGNITE_AT));
    let radius = mix(6, 16, grown);
    if (pushed) radius = mix(16, 31, easeOut(pushed)) * (1 - back);
    drawBall(ctx, radius, time / 260);
    const spark = (at - IGNITE_AT) / 280;
    if (spark < 1) glow(ctx, BALL.x, BALL.y, 8 + 16 * spark, ['rgba(255, 240, 190, 0.6)', 'rgba(255, 150, 0, 0)']);
  }
  for (const side of [-1, 1]) drawGhost(ctx, color, cupped(side, orbit, grow));
}

function drawFireballStill(ctx, color) {
  drawBall(ctx, 14, 0.6);
  swipeArrow(ctx, color, -Math.PI / 2 - 0.45, 1, 1);
  for (const side of [-1, 1]) drawGhost(ctx, color, cupped(side, 0, 1));
  pushArrow(ctx, color);
}

// Lightning: a hand pinching thumb and index draws a Z with the pinch, then opens it at the end.
// The path of the pinch: as small as keeps the Z clear, to leave room for a large hand.
const ZIG = [[54, 33], [91, 37], [56, 56], [91, 60]];
const BOLT_TAIL = [[96, 69], [93, 77], [96, 95]];
const ZIG_HAND_SCALE = 0.85;
const STILL_HAND_SCALE = 1;
const START_MS = 500;
const STROKE_MS = 300;
const DRAWN_MS = START_MS + STROKE_MS * (ZIG.length - 1);
const OPEN_AT = DRAWN_MS + 250;
const SNAP_MS = 100;
const END_MS = OPEN_AT + 600;
const BOLT_MS = 450;
const BACK_MS = 550;
const TRAIL_MS = 420;

// The hand whose pinch is at (x, y), the other fingers straight; `open` 0..1 lets the pinch go.
function pinching([x, y], scale, open = 0) {
  const [tipX, tipY] = RING[1].at(-1);
  return { curls: OPEN, x: x - tipX * scale, y: y - tipY * scale, scale, pinch: 1 - open };
}

const between = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];

function tipAt(time) {
  if (time < START_MS) return ZIG[0];
  if (time < DRAWN_MS) {
    const done = (time - START_MS) / STROKE_MS;
    const stroke = Math.floor(done);
    return between(ZIG[stroke], ZIG[stroke + 1], easeInOut(done - stroke));
  }
  if (time < END_MS) return ZIG.at(-1);
  return between(ZIG.at(-1), ZIG[0], easeInOut((time - END_MS) / BACK_MS));
}

function zigzag(ctx, points) {
  ctx.beginPath();
  points.forEach((point, i) => (i ? ctx.lineTo(...point) : ctx.moveTo(...point)));
  ctx.stroke();
}

// The small bolt that the release lets go, along the Z, 0 ≤ t ≤ 1.
function smallBolt(ctx, color, t) {
  ctx.lineJoin = 'round';
  for (const [stroke, width] of [[color, 6], ['#ffffff', 2.2]]) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width * (1 - t / 2);
    ctx.globalAlpha = 1 - t;
    zigzag(ctx, [...ZIG, ...BOLT_TAIL]);
  }
  ctx.globalAlpha = 1;
}

function drawLightning(ctx, color, time) {
  const at = time % (END_MS + BACK_MS);
  const tip = tipAt(at);
  // Closed again on the way back.
  const open = clamp((at - OPEN_AT) / SNAP_MS) * (1 - clamp((at - END_MS) / BACK_MS));
  if (at < OPEN_AT) {
    ctx.strokeStyle = '#e4dcff';
    ctx.lineCap = 'round';
    // Oldest first, so the newer, brighter parts lie on top.
    let previous = null;
    for (let age = TRAIL_MS; age >= 0; age -= 20) {
      const point = tipAt(Math.min(DRAWN_MS, Math.max(START_MS, at - age)));
      if (previous) {
        ctx.globalAlpha = 1 - age / TRAIL_MS;
        ctx.lineWidth = 0.8 + 2.4 * (1 - age / TRAIL_MS);
        ctx.beginPath();
        ctx.moveTo(...previous);
        ctx.lineTo(...point);
        ctx.stroke();
      }
      previous = point;
    }
    ctx.globalAlpha = 1;
    glow(ctx, ...tip, at >= DRAWN_MS ? 8 + Math.sin(at / 25) : 6, SPARK);
  }
  const bolt = (at - OPEN_AT) / BOLT_MS;
  if (bolt >= 0 && bolt < 1) smallBolt(ctx, color, bolt);
  // Last, so that neither the light nor the bolt hides the ring.
  drawGhost(ctx, color, pinching(tip, ZIG_HAND_SCALE, open));
}

// Still: the OK sign, large, and beside it the Z it draws.
function drawLightningStill(ctx, color) {
  const pinchAt = [65, 43];
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  ctx.lineJoin = 'round';
  zigzag(ctx, [[70, 55], [94, 58], [71, 76], [95, 80]]);
  glow(ctx, ...pinchAt, 6, SPARK);
  drawGhost(ctx, color, pinching(pinchAt, STILL_HAND_SCALE));
}

// Frost: one open hand flutters its fingers while cold gathers in the palm, closes into a fist and
// springs open with a burst.
const ICE = { x: 50, y: 60 };
const FROST_HAND_SCALE = 0.72;
const WIGGLE_MS = 1800;
const CLOSE_MS = 220;
const FIST_MS = 450;
const SPRING_MS = 110;
const BURST_MS = 800;
const REST_MS = 250;
const CLOSED = [0.8, 1, 1, 1, 1];
const FLUTTER = 0.3; // how far a fluttering finger curls

const flutter = (time) =>
  OPEN.map((_, i) => (i ? (FLUTTER * (1 - Math.cos(time / 75 + i * 1.9))) / 2 : 0.05));

// The ghost hand with its palm centre at (x, y).
function frostHand(curls, x = ICE.x, y = ICE.y, scale = FROST_HAND_SCALE) {
  return { curls, x: x - PALM_AT[0] * scale, y: y - PALM_AT[1] * scale, scale };
}

// `ICE` is the palm of the ghost hand, where the cold gathers.
function crystalBall(ctx, radius, spin) {
  if (radius <= 0) return;
  glow(ctx, ICE.x, ICE.y, radius * 1.6, ['rgba(110, 220, 255, 0.75)', 'rgba(40, 130, 255, 0)']);
  ctx.fillStyle = 'rgba(225, 250, 255, 0.9)';
  ctx.strokeStyle = '#8ff0ff';
  ctx.lineWidth = 0.8;
  // Six long crystals and six short ones between them.
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const angle = spin + (i / 24) * Math.PI * 2;
    const reach = radius * (i % 2 ? 0.48 : i % 4 ? 0.95 : 1.35);
    ctx[i ? 'lineTo' : 'moveTo'](ICE.x + Math.cos(angle) * reach, ICE.y + Math.sin(angle) * reach);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function flake(ctx, x, y, size, alpha) {
  if (alpha <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#e8fcff';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let arm = 0; arm < 3; arm++) {
    const dx = Math.cos((arm * Math.PI) / 3) * size;
    const dy = Math.sin((arm * Math.PI) / 3) * size;
    ctx.moveTo(x - dx, y - dy);
    ctx.lineTo(x + dx, y + dy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// Splinters and a ring flying out of the ice, 0 ≤ t ≤ 1.
function frostBurst(ctx, t) {
  const out = easeOut(t);
  ctx.strokeStyle = '#8ff0ff';
  ctx.lineWidth = 3 * (1 - t);
  ctx.globalAlpha = 1 - t;
  ctx.beginPath();
  ctx.arc(ICE.x, ICE.y, 14 + 32 * out, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#eafcff';
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2 + 0.3;
    const from = 10 + 30 * out;
    const length = i % 2 ? 7 : 11;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.beginPath();
    ctx.moveTo(ICE.x + cos * (from + length), ICE.y + sin * (from + length));
    ctx.lineTo(ICE.x + cos * from - sin * 2.2, ICE.y + sin * from + cos * 2.2);
    ctx.lineTo(ICE.x + cos * from + sin * 2.2, ICE.y + sin * from - cos * 2.2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFrost(ctx, color, time) {
  const closeAt = WIGGLE_MS;
  const openAt = closeAt + CLOSE_MS + FIST_MS;
  const at = time % (openAt + SPRING_MS + BURST_MS + REST_MS);
  const closing = clamp((at - closeAt) / CLOSE_MS);
  const opening = clamp((at - openAt) / SPRING_MS);
  const gathered = clamp(at / WIGGLE_MS);
  const before = flutter(Math.min(at, closeAt));
  const curls = before.map((curl, i) => mix(mix(curl, CLOSED[i], easeInOut(closing)), 0, opening));
  drawGhost(ctx, color, frostHand(curls));
  if (at < openAt) {
    // Growing with the wiggling, then packed tight in the fist.
    const radius = mix(mix(2, 11, gathered), 4, closing);
    crystalBall(ctx, radius, time / 900);
    if (closing === 1) glow(ctx, ICE.x, ICE.y, 8 + 2 * Math.sin(time / 60), GLINT);
    // Motes drawn in to the fingers.
    for (let i = 0; i < 8 && !closing; i++) {
      const p = (time / 700 + i * 0.137) % 1;
      const angle = -Math.PI / 2 + (i / 7 - 0.5) * 2.6;
      const out = 26 + 26 * (1 - p);
      flake(ctx, ICE.x + Math.cos(angle) * out, ICE.y + Math.sin(angle) * out, 2.4, Math.sin(p * Math.PI));
    }
  }
  const burst = clamp((at - openAt - SPRING_MS / 2) / BURST_MS);
  if (burst > 0 && burst < 1) frostBurst(ctx, burst);
}

// Still: the three poses side by side, and the burst behind the last.
function drawFrostStill(ctx, color) {
  const poses = [
    [flutter(150), 18],
    [CLOSED, 50],
    [OPEN, 82],
  ];
  ctx.save();
  ctx.translate(82 - ICE.x * 0.38, 62 - ICE.y * 0.38);
  ctx.scale(0.38, 0.38);
  frostBurst(ctx, 0.45);
  ctx.restore();
  for (const [curls, x] of poses) drawGhost(ctx, color, frostHand(curls, x, 62, 0.34));
  for (const side of [-1, 1]) flake(ctx, 18 + side * 9, 30, 2.4, 1);
  glow(ctx, 50, 62, 4, GLINT);
}

const FRAME_MS = 50; // the hints are small and slow enough for 20 frames a second

const SPELLS = {
  fireball: { color: '#ffb347', draw: drawFireball, still: drawFireballStill },
  lightning: { color: '#b9a6ff', draw: drawLightning, still: drawLightningStill },
  frost: { color: '#8ff0ff', draw: drawFrost, still: drawFrostStill },
};

// `canvases` maps a spell name to its canvas. Animation pauses while none of them is visible.
export function createHints(canvases) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const visible = new Set();
  let rafId = 0;
  let drawnAt = 0;

  function render(time) {
    for (const [spell, canvas] of Object.entries(canvases)) {
      if (!visible.has(canvas)) continue;
      const ctx = canvas.getContext('2d');
      const { width, height } = fitCanvas(canvas, ctx);
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.scale(width / 100, height / 100);
      const { color, draw, still } = SPELLS[spell];
      if (reducedMotion.matches) still(ctx, color);
      else draw(ctx, color, time);
      ctx.restore();
    }
  }

  function loop(time) {
    // A little under the interval, so that a display frame arriving early still counts.
    if (time - drawnAt >= FRAME_MS - 4) {
      drawnAt = time;
      render(time);
    }
    rafId = requestAnimationFrame(loop);
  }

  function refresh() {
    cancelAnimationFrame(rafId);
    drawnAt = 0;
    if (document.hidden || !visible.size) return;
    if (reducedMotion.matches) rafId = requestAnimationFrame(render);
    else rafId = requestAnimationFrame(loop);
  }

  // A canvas inside a hidden panel counts as not intersecting.
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visible.add(target);
      else visible.delete(target);
    }
    refresh();
  });
  const resizes = new ResizeObserver(refresh);
  Object.values(canvases).forEach((canvas) => {
    observer.observe(canvas);
    resizes.observe(canvas);
  });
  document.addEventListener('visibilitychange', refresh);
  reducedMotion.addEventListener('change', refresh);
}
