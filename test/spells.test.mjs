// Behaviour is checked against literal times and distances, so that changing a constant by
// accident fails here instead of moving the test along with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isFist,
  isOpen,
  isPointing,
  isFistLike,
  FIST_LIKE_MEAN_BEND_DEG,
  EXTENDED_MAX_BEND_DEG,
  CURLED_MIN_BEND_DEG,
} from '../js/pose.js';
import { createSpellEngine } from '../js/spells.js';

const WIDE = 16 / 9;
const FINGER_NAMES = ['index', 'middle', 'ring', 'pinky'];
// Bend angle of each finger, in degrees: index, middle, ring, pinky.
const SHAPES = {
  fist: [170, 170, 170, 170],
  open: [0, 0, 0, 0],
  point: [0, 170, 170, 170],
  relaxed: [65, 65, 65, 65], // none of the three
};
// Thumb and index tips together, the other fingers curled, as recorded. Kept out of SHAPES: as a pose
// it is pointing.
const PINCH = [40, 120, 115, 110];
const OK = [45, 0, 0, 0]; // the other pinch, with the other fingers straight
const WORLD_PALM = Math.hypot(0.008, 0.09); // wrist to middle knuckle of the synthetic hand, metres

// A right-way-up hand. worldLandmarks are in metres. The image landmarks are a different shape
// (the middle joints are pushed sideways), so that reading a pose from them gives wrong answers.
// `x`, `y`: the wrist in the image; `size`: palm length as a fraction of the frame height;
// `shift`, `drop`: shift of the hand to the right (in the image) and downward, in palms.
function makeHand(shape, options = {}) {
  const {
    x = 0.5,
    y = 0.6,
    size = 0.2,
    aspect = WIDE,
    shift = 0,
    drop = 0,
    squash = 1,
    thumbBeside = false,
    handedness = 'Right',
    // The gap between the thumb and index tips, in palms; the thumb is put there.
    pinch = shape === 'pinch' ? 0.1 : undefined,
  } = options;
  const angles = shape === 'pinch' ? PINCH : typeof shape === 'string' ? SHAPES[shape] : shape;

  const world = [{ x: 0, y: 0, z: 0 }];
  world.push({ x: 0.02, y: -0.015, z: 0 }, { x: 0.035, y: -0.035, z: 0 });
  if (thumbBeside) world.push({ x: 0.03, y: -0.06, z: -0.01 }, { x: 0.025, y: -0.08, z: -0.01 });
  else world.push({ x: 0.055, y: -0.055, z: 0 }, { x: 0.07, y: -0.075, z: 0 });
  FINGER_NAMES.forEach((name, finger) => {
    const fingerX = 0.025 - finger * 0.017;
    let point = { x: fingerX, y: -0.09, z: 0 };
    world.push(point);
    const bend = (angles[finger] * Math.PI) / 180;
    for (const angle of [0, bend, bend]) {
      point = {
        x: fingerX,
        y: point.y - 0.03 * Math.cos(angle),
        z: point.z - 0.03 * Math.sin(angle),
      };
      world.push(point);
    }
  });

  if (pinch !== undefined) world[4] = { ...world[8], x: world[8].x + pinch * WORLD_PALM };

  const scale = size / WORLD_PALM;
  const landmarks = world.map((point, i) => {
    const kink = [6, 10, 14, 18].includes(i) ? 0.35 * size : 0;
    const shrink = i === 9 ? squash : 1;
    const px = (point.x * scale + kink) * shrink;
    const py = point.y * scale * shrink;
    return {
      x: x + (px + shift * size) / aspect,
      y: y + py + drop * size,
      z: 0,
    };
  });
  return { handedness, landmarks, worldLandmarks: world };
}

// Drives an engine at a frame rate and records what it emits.
function rig({ fps = 30, aspect = WIDE } = {}) {
  const engine = createSpellEngine();
  const progress = [];
  const casts = [];
  engine.onProgress((event) => progress.push(event));
  engine.onCast((event) => casts.push(event));
  const fizzles = [];
  engine.onFizzle((event) => fizzles.push(event));
  const dt = 1000 / fps;
  let time = 1000;
  let readied = false; // whether any Z has been complete
  let last = { shift: 0, drop: 0 }; // where draw() left the hand
  const at = (timestamp, ...hands) => {
    time = timestamp;
    engine.update({ timestamp, aspect, hands: hands.flat() });
    readied ||= engine.active().some((entry) => entry.ready);
  };
  const frame = (...hands) => at(time + dt, ...hands);
  const lose = (count) => {
    for (let i = 0; i < count; i++) frame();
  };
  // `hands` is a function of progress 0..1 (by time) returning the hands of that frame.
  const run = (ms, hands) => {
    const count = Math.ceil(ms / dt - 1e-6);
    for (let i = 1; i <= count; i++) frame(...[hands(Math.min(1, (i * dt) / ms))].flat());
  };
  const show = (ms, shape, options) => run(ms, () => makeHand(shape, { aspect, ...options }));
  // Moves the pinch through `points` ([right, down] in palms), `ms` for each leg.
  const draw = (points, { ms = 200, shape = 'pinch', ...options } = {}) => {
    for (let i = 1; i < points.length; i++) {
      const [fromX, fromY] = points[i - 1];
      const [toX, toY] = points[i];
      run(ms, (t) =>
        makeHand(shape, {
          aspect,
          ...options,
          shift: fromX + (toX - fromX) * t,
          drop: fromY + (toY - fromY) * t,
        }),
      );
      last = { ...options, shift: toX, drop: toY };
    }
  };
  // Opens the pinch in one frame, where draw() left it unless told otherwise.
  const release = (options = {}) =>
    frame(makeHand('pinch', { aspect, ...last, ...options, pinch: 1.1 }));
  // A drawing that is let go at its end.
  const strike = (points, options) => {
    draw(points, options);
    release();
  };
  // Two hands; `options` is a function of progress 0..1 giving the arguments of duo().
  const pair = (ms, options = () => ({})) => run(ms, (t) => duo({ aspect, ...options(t) }));
  const now = () => time;
  const incomplete = (message) => {
    assert.equal(readied, false, message);
    release();
    assert.equal(casts.length, 0, message);
  };
  const played = { at, now, frame, lose, run, show, draw, release, strike, pair, incomplete };
  return { engine, progress, casts, fizzles, ...played };
}

const PALM = [0, 5, 9, 13, 17];
// The tilt-proof palm length, in image heights.
const makeSize = ({ landmarks }) => {
  const far = (a, b) => Math.hypot((landmarks[a].x - landmarks[b].x) * WIDE, landmarks[a].y - landmarks[b].y);
  return Math.max(far(0, 9), 1.33 * far(5, 17));
};
function palmOf({ landmarks }) {
  const mean = (axis) => PALM.reduce((sum, i) => sum + landmarks[i][axis], 0) / PALM.length;
  return { x: mean('x'), y: mean('y') };
}

// A hand with its palm centre at (cx, cy), so that growing it does not move it.
function handAt(cx, cy, { shape = 'relaxed', ...options }) {
  const centre = palmOf(makeHand(shape, { ...options, x: 0, y: 0 }));
  return makeHand(shape, { ...options, x: cx - centre.x, y: cy - centre.y });
}

// The same hand with its knuckles moved, so that its palm has the given length (wrist to middle
// knuckle) and width (index to pinky knuckle), in parts of `size`. A tilt changes the two unequally.
function reshape(hand, { size, aspect, len, width }) {
  const points = hand.landmarks.map(({ x, y }) => ({ x: x * aspect, y }));
  const wrist = points[0];
  const from = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const stretch = len === undefined ? 1 : (len * size) / from(wrist, points[9]);
  const moved = (point) => ({
    x: wrist.x + (point.x - wrist.x) * stretch,
    y: wrist.y + (point.y - wrist.y) * stretch,
  });
  const middle = moved({ x: (points[5].x + points[17].x) / 2, y: (points[5].y + points[17].y) / 2 });
  const half = (width * size) / 2 / from(points[5], points[17]);
  const x = (points[5].x - points[17].x) * half;
  const y = (points[5].y - points[17].y) * half;
  points[5] = { x: middle.x + x, y: middle.y + y };
  points[17] = { x: middle.x - x, y: middle.y - y };
  points[9] = moved(points[9]);
  const landmarks = points.map((point) => ({ x: point.x / aspect, y: point.y, z: 0 }));
  return { ...hand, landmarks };
}

// Two hands around a ball at (x, y). `gap` between the palm centres and `down` are in palms,
// `angle` turns the line joining them, `grow` and `shapes` are per hand.
function duo({
  x = 0.5,
  y = 0.5,
  gap = 2,
  angle = 0,
  down = 0,
  size = 0.2,
  aspect = WIDE,
  grow = [1, 1],
  shapes = ['relaxed', 'relaxed'],
  labels = ['Left', 'Right'],
  push = 1,
  palms, // {len, width}, see reshape
} = {}) {
  return [-1, 1].map((side, i) => {
    const own = size * grow[i] * push;
    const hand = handAt(
      x + (side * (gap / 2) * size * Math.cos(angle)) / aspect,
      y + side * (gap / 2) * size * Math.sin(angle) + down * size,
      { shape: shapes[i], size: own, aspect, handedness: labels[i] },
    );
    return palms ? reshape(hand, { size: own, aspect, ...palms }) : hand;
  });
}

const names = (casts) => casts.map((cast) => cast.spell);
const stepsOf = (progress, spell) =>
  progress.filter((event) => event.spell === spell).map((event) => event.step);
const lastStep = (progress, spell) => stepsOf(progress, spell).at(-1);
const activeOf = (r, spell) => r.engine.active().find((entry) => entry.spell === spell);
const close = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);

// Frames at the given times, all of the same hands.
const feed = (r, shape, times, options) =>
  times.forEach((time) => r.at(time, makeHand(shape, options)));
const feedPair = (r, times, options) => times.forEach((time) => r.at(time, duo(options)));
const range = (from, to, step) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

// Where a synthetic hand's pinch is.
const pinchOf = ({ landmarks }) => ({
  x: (landmarks[4].x + landmarks[8].x) / 2,
  y: (landmarks[4].y + landmarks[8].y) / 2,
});

// Zig-zags, as pinch positions [right, down] in palms.
const Z = [[0, 0], [1.3, 0], [0, 0.9], [1.3, 0.9]];
const mirrored = (points) => points.map(([x, y]) => [-x, y]);

// ---- poses ----

for (const [shape, check] of Object.entries({ fist: isFist, open: isOpen, point: isPointing })) {
  test(`pose: ${shape} is detected from the world landmarks, and only for its own shape`, () => {
    for (const other of Object.keys(SHAPES)) {
      assert.equal(check(makeHand(other)), other === shape, `${shape} check on a ${other}`);
    }
  });
}

test('pose: each limit separates the angles just inside it from those just outside', () => {
  const all = (angle) => makeHand([angle, angle, angle, angle]);
  assert.equal(isOpen(all(EXTENDED_MAX_BEND_DEG - 1)), true);
  assert.equal(isOpen(all(EXTENDED_MAX_BEND_DEG + 1)), false);
  assert.equal(isFist(all(CURLED_MIN_BEND_DEG + 1)), true);
  assert.equal(isFist(all(CURLED_MIN_BEND_DEG - 1)), false);
  const inside = EXTENDED_MAX_BEND_DEG - 1;
  const curled = CURLED_MIN_BEND_DEG + 1;
  assert.equal(isPointing(makeHand([inside, curled, curled, curled])), true);
  assert.equal(isPointing(makeHand([inside + 2, curled, curled, curled])), false);
  assert.equal(isPointing(makeHand([inside, curled - 2, curled, curled])), false);
});

test('pose: slightly bent fingers are extended, well bent ones are curled', () => {
  assert.equal(isOpen(makeHand([35, 35, 35, 35])), true);
  assert.equal(isFist(makeHand([100, 100, 100, 100])), true);
  assert.equal(isPointing(makeHand([35, 100, 100, 100])), true);
});

test('pose: an open hand with the thumb beside the palm is open', () => {
  assert.equal(isOpen(makeHand('open', { thumbBeside: true })), true);
});

// ---- the zig-zag ----

for (const fps of [10, 12, 15, 30]) {
  const ms = fps === 12 ? 250 : 200;

  test(`${fps} fps: a Z and a mirrored Z cast lightning, with either hand`, () => {
    for (const points of [Z, mirrored(Z)]) {
      for (const handedness of ['Left', 'Right']) {
        const r = rig({ fps });
        r.show(300, 'pinch', { handedness });
        r.strike(points, { ms, handedness });
        assert.deepEqual(names(r.casts), ['lightning']);
        assert.equal(r.casts[0].handedness, handedness);
      }
    }
  });

  test(`${fps} fps: a lost frame in the middle of a stroke still casts`, () => {
    for (let leg = 0; leg < 3; leg++) {
      const r = rig({ fps });
      r.show(300, 'pinch');
      r.draw(Z.slice(0, leg + 1), { ms });
      const [fromX, fromY] = Z[leg];
      const [toX, toY] = Z[leg + 1];
      r.lose(1);
      r.show(ms / 2, 'pinch', { shift: (fromX + toX) / 2, drop: (fromY + toY) / 2 });
      r.strike([[(fromX + toX) / 2, (fromY + toY) / 2], ...Z.slice(leg + 1)], { ms });
      assert.deepEqual(names(r.casts), ['lightning'], `leg ${leg}`);
    }
  });
}

for (const size of [0.2, 0.35, 0.5, 0.7]) {
  test(`palm ${size * 100}% of the frame: a Z casts lightning`, () => {
    for (const fps of [10, 30]) {
      const r = rig({ fps });
      r.show(300, 'pinch', { size });
      r.strike(Z, { size });
      assert.deepEqual(names(r.casts), ['lightning']);
    }
  });

  test(`palm ${size * 100}% of the frame: curling a pinch into a fist does not cast`, () => {
    for (const fps of [10, 30]) {
      for (const ms of [1, 150]) {
        const r = rig({ fps });
        r.show(300, 'pinch', { size });
        r.run(ms, (t) => makeHand([40 + 130 * t, 170, 170, 170], { size, pinch: 0.1 }));
        r.show(300, 'fist', { size });
        r.show(100, 'open', { size });
        assert.equal(r.casts.length, 0, `${fps} fps, curl over ${ms} ms`);
      }
    }
  });
}

for (const aspect of [WIDE, 1 / WIDE]) {
  test(`aspect ${aspect.toFixed(2)}: strokes are measured in the corrected image`, () => {
    for (const [width, expected] of [[0.72, []], [1, ['lightning']]]) {
      const r = rig({ aspect, fps: 10 });
      r.show(300, 'pinch');
      r.strike([[0, 0], [width, 0.3], [0, 0.6], [width, 0.9]]);
      assert.deepEqual(names(r.casts), expected, `strokes of ${width} palms`);
    }
  });
}

test('lightning still casts when the pose breaks for a moment during a stroke', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 2));
  r.draw(Z.slice(1, 3), { ms: 66, shape: 'relaxed' });
  r.strike(Z.slice(2));
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a pinch broken for 300 ms is forgotten', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 3));
  r.show(300, 'relaxed', { drop: 0.9 });
  assert.equal(lastStep(r.progress, 'lightning'), 0);
  r.draw(Z.slice(2), { shape: 'fist' });
  r.incomplete();
});

test('wagging a pinch from side to side does not cast, even drifting down a little', () => {
  for (const drift of [0, 0.3]) {
    const r = rig();
    r.show(300, 'pinch');
    r.draw([0, 1.3, 0, 1.3, 0, 1.3, 0].map((x, i) => [x, (drift * i) / 6]));
    assert.equal(lastStep(r.progress, 'lightning'), 3);
    r.incomplete(`drift ${drift}`);
  }
});

test('the net travel has to be at least half a palm downward', () => {
  for (const [down, expected] of [[0.4, []], [0.65, ['lightning']]]) {
    const r = rig({ fps: 10 });
    r.show(300, 'pinch');
    r.strike([[0, 0], [1.3, 0], [0, down], [1.3, down]]);
    assert.deepEqual(names(r.casts), expected, `down ${down}`);
  }
});

test('a zig-zag going up does not cast', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.map(([x, y]) => [x, -y]));
  r.incomplete();
});

test('two strokes do not cast', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 3));
  r.show(500, 'pinch', { drop: 0.9 });
  r.draw([[0, 0.9], [0, 2]]);
  r.incomplete();
});

test('a zig-zag of an open hand does not cast', () => {
  const r = rig();
  r.show(300, 'open');
  r.draw(Z, { shape: 'open' });
  assert.equal(r.casts.length, 0);
});

test('opening the whole hand before the last stroke cancels', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 3));
  r.draw(Z.slice(2), { shape: 'open' });
  r.incomplete();
});

test('the old gesture, a straight downward flick, does not cast', () => {
  for (const fps of [10, 30]) {
    const r = rig({ fps });
    r.show(300, 'pinch');
    r.draw([[0, 0], [0, 1.8]], { ms: 130 });
    r.show(300, 'pinch', { drop: 1.8 });
    r.incomplete();
  }
});

test('a trembling hand holding a pinch draws no strokes', () => {
  const r = rig();
  let odd = false;
  r.run(1500, () => makeHand('pinch', { shift: (odd = !odd) ? 0.1 : -0.1 }));
  assert.deepEqual(stepsOf(r.progress, 'lightning'), [1]);
});

test('a trembling hand can still draw a zig-zag', () => {
  const r = rig();
  r.show(300, 'pinch');
  let odd = false;
  for (let leg = 0; leg < 3; leg++) {
    const [fromX, fromY] = Z[leg];
    const [toX, toY] = Z[leg + 1];
    r.run(400, (t) =>
      makeHand('pinch', {
        shift: fromX + (toX - fromX) * t + ((odd = !odd) ? 0.1 : -0.1),
        drop: fromY + (toY - fromY) * t,
      }),
    );
  }
  r.release({ shift: 1.3, drop: 0.9 });
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('strokes have to alternate between left and right', () => {
  const r = rig();
  r.show(300, 'pinch');
  // Three long strokes to the right, with steps back too short to be a middle stroke.
  r.draw([[0, 0], [1.3, 0], [0.9, 0.2], [2.2, 0.4], [1.8, 0.6], [3.1, 0.9]], { ms: 150 });
  r.incomplete();
});

test('the whole zig-zag has to fit in 1.8 s', () => {
  for (const [pause, expected] of [[250, ['lightning']], [650, []]]) {
    const r = rig();
    r.show(300, 'pinch');
    for (let leg = 0; leg < 3; leg++) {
      r.draw(Z.slice(leg, leg + 2), { ms: 300 });
      const [shift, drop] = Z[leg + 1];
      if (leg < 2) r.show(pause, 'pinch', { shift, drop });
    }
    r.release();
    assert.deepEqual(names(r.casts), expected, `pauses of ${pause} ms`);
  }
});

test('a slow stroke does not count, and the strokes after it still make a zig-zag', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw([[0, 0], [1.5, 0.3]], { ms: 2500 });
  assert.deepEqual(stepsOf(r.progress, 'lightning'), [1]);
  r.strike([[1.5, 0.3], [0.2, 0.3], [1.5, 1.2], [0.2, 1.2]]);
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a hand that drifted while pinching can still draw a zig-zag', () => {
  const r = rig();
  r.show(300, 'pinch', { shift: -0.5 });
  r.draw([[-0.5, 0], [-0.2, 0]]);
  r.draw([[-0.2, 0], [0, 0]], { ms: 2000 });
  r.strike(Z);
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a hesitant start is dropped from the window instead of resetting it', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw([[1.3, 0], [0, 0]]);
  r.show(1700, 'pinch');
  r.strike(Z);
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a pinch has to be held for 150 ms before the zig-zag is recorded', () => {
  for (const [held, expected] of [[[0, 50, 100], 0], [[0, 50, 100, 150], 1]]) {
    const r = rig();
    feed(r, 'pinch', held);
    assert.equal(r.progress.length, expected);
  }
  const r = rig();
  r.show(100, 'pinch');
  r.draw(Z, { ms: 40 });
  r.incomplete();
});

test('the palm length is the median of the held pose, not that of one distorted frame', () => {
  const r = rig({ fps: 10 });
  r.show(500, 'pinch');
  r.draw([[0, 0], [0.7, 0.3], [0, 0.6], [0.7, 0.9]]);
  r.show(100, 'pinch', { shift: 0.7, drop: 0.9, squash: 0.5 });
  r.incomplete();
});

test('lightning reports steps 1, 2, 3, then casts on the release, then 0', () => {
  const r = rig();
  const log = [];
  r.engine.onProgress((event) => log.push([event.step, event.steps]));
  r.engine.onCast(() => log.push('cast'));
  r.show(300, 'pinch');
  r.draw(Z);
  assert.deepEqual(log, [[1, 4], [2, 4], [3, 4]]);
  r.release();
  assert.deepEqual(log, [[1, 4], [2, 4], [3, 4], 'cast', [0, 4]]);
});

test('lightning casts from the pinch with the corners of the drawn path', () => {
  const r = rig({ fps: 10 });
  const where = { x: 0.3, y: 0.5 };
  r.show(300, 'pinch', where);
  r.strike(Z, where);
  const tip = ([shift, drop]) => pinchOf(makeHand('pinch', { ...where, shift, drop }));
  const [cast] = r.casts;
  assert.deepEqual(cast.origin, tip(Z[3]));
  assert.equal(cast.path.length, 4);
  cast.path.forEach((corner, i) => {
    close(corner.x, tip(Z[i]).x, `corner ${i} x`);
    close(corner.y, tip(Z[i]).y, `corner ${i} y`);
  });
  assert.equal(cast.hand, r.progress[0].hand);
});

test('active() follows a pinching hand in the middle of a zig-zag', () => {
  const r = rig({ fps: 10 });
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 3));
  const [entry, ...others] = r.engine.active();
  assert.equal(others.length, 0);
  assert.equal(entry.spell, 'lightning');
  assert.equal(entry.hand, r.progress[0].hand);
  assert.equal(entry.step, 3);
  const { x, y } = pinchOf(makeHand('pinch', { shift: Z[2][0], drop: Z[2][1] }));
  assert.equal(entry.ready, false);
  assert.deepEqual(entry.point, { x, y });
  assert.deepEqual(entry.path.at(-1), { x, y });
  assert.ok(entry.path.length >= 5);
});

test('the trail in active() covers at most the last 1.8 s', () => {
  const r = rig({ fps: 10 });
  r.show(4000, 'pinch');
  assert.equal(activeOf(r, 'lightning').path.length, 19);
});

test('active() is empty after a cast, a reset and a lost hand', () => {
  const cast = rig();
  cast.show(300, 'pinch');
  cast.strike(Z);
  assert.equal(cast.casts.length, 1);
  assert.deepEqual(cast.engine.active(), []);

  const reset = rig();
  reset.show(300, 'pinch');
  reset.engine.reset();
  assert.deepEqual(reset.engine.active(), []);
  assert.equal(reset.progress.at(-1).step, 0);

  const lost = rig();
  lost.show(300, 'pinch');
  lost.lose(12);
  assert.deepEqual(lost.engine.active(), []);
});

test('the cooldown of a hand lasts 900 ms', () => {
  for (const [wait, total] of [[100, 1], [950, 2]]) {
    const r = rig();
    r.show(300, 'pinch');
    r.strike(Z);
    r.show(wait, 'pinch', { shift: 1.3, drop: 0.9 });
    r.show(200, 'pinch');
    r.strike(Z, { ms: 100 });
    assert.equal(r.casts.length, total, `again after ${wait} ms`);
  }
});

// ---- time limits ----

test('nothing armed survives a 5 s gap without frames', () => {
  const r = rig();
  feed(r, 'pinch', [0, 100, 200]);
  feed(r, 'pinch', [5200, 5233]);
  assert.equal(lastStep(r.progress, 'lightning'), 0);
  assert.deepEqual(r.engine.active(), []);
});

test('a hand is remembered through a 290 ms gap and forgotten after 310 ms', () => {
  for (const [gap, ids] of [[290, 1], [310, 2]]) {
    const r = rig();
    feed(r, 'pinch', [0, 100, 200]);
    feed(r, 'pinch', [200 + gap, 200 + gap + 200]);
    assert.equal(new Set(r.progress.map((event) => event.hand)).size, ids, `gap ${gap} ms`);
  }
});

// ---- contradicting frames ----

test('10 fps: one wrong frame does not break a held pinch, two do', () => {
  const one = rig();
  feed(one, 'pinch', [0]);
  feed(one, 'relaxed', [100]);
  feed(one, 'pinch', [200]);
  assert.equal(lastStep(one.progress, 'lightning'), 1);

  const two = rig();
  feed(two, 'pinch', [0]);
  feed(two, 'relaxed', [100, 200]);
  feed(two, 'pinch', [300]);
  assert.equal(two.progress.length, 0);
});

test('30 fps: wrong frames within 80 ms do not break a held pinch, longer ones do', () => {
  const short = rig();
  feed(short, 'pinch', [0]);
  feed(short, 'relaxed', [33, 66]);
  feed(short, 'pinch', [99, 160]);
  assert.equal(lastStep(short.progress, 'lightning'), 1);

  const long = rig();
  feed(long, 'pinch', [0]);
  feed(long, 'relaxed', [33, 66, 99]);
  feed(long, 'pinch', [132, 165]);
  assert.equal(long.progress.length, 0);
});

// ---- following hands ----

test('a handedness label flip mid-gesture does not break lightning', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 2));
  r.lose(1);
  r.draw(Z.slice(1, 3), { handedness: 'Left' });
  r.strike(Z.slice(2));
  assert.deepEqual(names(r.casts), ['lightning']);
  assert.equal(new Set([...r.progress, ...r.casts].map((event) => event.hand)).size, 1);
});

test('a big jump in one low-rate frame stays the same hand', () => {
  const { show, progress } = rig({ fps: 10 });
  show(300, 'pinch');
  show(100, 'pinch', { drop: 2.5, handedness: 'Left' });
  assert.equal(new Set(progress.map((event) => event.hand)).size, 1);
});

test('a hand appearing far away does not inherit the pose of another', () => {
  const r = rig();
  r.show(300, 'pinch', { x: 0.15 });
  r.show(33, 'pinch', { x: 0.85 });
  assert.equal(new Set(r.engine.active().map((entry) => entry.hand)).size, 1);
  assert.equal(r.engine.active()[0].hand, r.progress[0].hand);
});

test('two still hands with the same label swapping order do not cast', () => {
  const { run, casts, progress } = rig();
  const high = makeHand('pinch', { x: 0.3, y: 0.5 });
  const low = makeHand('pinch', { x: 0.7, y: 0.9 });
  let odd = false;
  run(600, () => ((odd = !odd) ? [high, low] : [low, high]));
  assert.equal(casts.length, 0);
  assert.equal(new Set(progress.map((event) => event.hand)).size, 2);
});

test('one hand casting does not disturb the other', () => {
  const r = rig();
  const other = () => makeHand('pinch', { x: 0.85 });
  r.run(300, () => [makeHand('pinch', { x: 0.2 }), other()]);
  for (let leg = 0; leg < 3; leg++) {
    const [fromX, fromY] = Z[leg];
    const [toX, toY] = Z[leg + 1];
    r.run(200, (t) => [
      makeHand('pinch', { x: 0.2, shift: fromX + (toX - fromX) * t, drop: fromY + (toY - fromY) * t }),
      other(),
    ]);
  }
  r.frame(makeHand('pinch', { x: 0.2, shift: 1.3, drop: 0.9, pinch: 1.1 }), other());
  assert.deepEqual(names(r.casts), ['lightning']);
  const [still] = r.engine.active();
  assert.notEqual(still.hand, r.casts[0].hand);
  assert.equal(still.step, 1);
});

test('a hand that disappears reports progress 0', () => {
  const { show, lose, progress } = rig();
  show(300, 'pinch');
  const { hand } = progress.at(-1);
  lose(12);
  assert.deepEqual(progress.at(-1), {
    spell: 'lightning',
    hand,
    handedness: 'Right',
    step: 0,
    steps: 4,
  });
});

// ---- fireball: two hands ----

// Hands circling the ball, as when stroking it.
const stroking = (size) => (t) => ({ size, angle: 0.8 * Math.sin(t * Math.PI * 4) });

// Strokes the ball until it burns, then holds the hands still for `ms`.
function burn(r, ms, options = {}) {
  const angle = options.angle ?? 0;
  r.pair(1200, (t) => ({ ...options, angle: angle + 0.8 * Math.sin(t * Math.PI * 4) }));
  r.pair(ms, () => options);
  assert.equal(lastStep(r.progress, 'fireball'), 2, 'burning');
}

// The same with exact times: held from -200 ms, stroked once each way, burning from 400 ms on.
function ignite(r, options = {}) {
  const angle = options.angle ?? 0;
  feedPair(r, range(-200, 200, 100), options);
  feedPair(r, [300], { ...options, angle: angle + 0.6 });
  feedPair(r, [400], { ...options, angle: angle - 0.6 });
  assert.equal(lastStep(r.progress, 'fireball'), 2, 'burning');
}

// Exact times up to `to`, with a stroke out and back every two seconds to keep the ball alight.
function tend(r, from, to, step, options = {}) {
  for (const at of [...range(from + step, to - 1, step), to]) {
    const out = at % 2000 < 700 && at % 2000 >= 700 - step;
    r.at(at, duo(out ? { ...options, angle: (options.angle ?? 0) + 0.5 } : options));
  }
}

function gatherAndPush(r, options = {}) {
  burn(r, 1800, options);
  r.pair(150, (t) => ({ ...options, push: 1 + 0.4 * t }));
}

function gatherAndSpread(r, options = {}) {
  burn(r, 1800, options);
  r.pair(150, (t) => ({ ...options, gap: 2 + 2.6 * t }));
}

for (const fps of [10, 12, 15, 30]) {
  for (const size of [0.15, 0.25, 0.35]) {
    test(`${fps} fps, palm ${size * 100}%: gather, stroke and push casts fireball`, () => {
      const r = rig({ fps });
      r.pair(2400, stroking(size));
      r.pair(150, (t) => ({ size, push: 1 + 0.4 * t }));
      assert.deepEqual(names(r.casts), ['fireball']);
      assert.equal(r.casts[0].throw, 'push');
    });

    test(`${fps} fps, palm ${size * 100}%: gather and fling apart casts fireball`, () => {
      const r = rig({ fps });
      gatherAndSpread(r, { size });
      assert.deepEqual(names(r.casts), ['fireball']);
      assert.equal(r.casts[0].throw, 'spread');
    });
  }

  test(`${fps} fps: one hand missing for one frame does not lose the sphere`, () => {
    const r = rig({ fps });
    burn(r, 1200);
    r.frame(duo()[0]);
    r.pair(600);
    r.pair(150, (t) => ({ push: 1 + 0.4 * t }));
    assert.deepEqual(names(r.casts), ['fireball']);
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
  });

  test(`${fps} fps: handedness labels flipping do not disturb the sphere`, () => {
    const r = rig({ fps });
    burn(r, 900);
    r.pair(500, () => ({ labels: ['Right', 'Right'] }));
    r.pair(400, () => ({ labels: ['Right', 'Left'] }));
    r.pair(150, (t) => ({ push: 1 + 0.4 * t }));
    assert.deepEqual(names(r.casts), ['fireball']);
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
  });
}

test('the two hands need not be level, and need not be open', () => {
  for (const options of [
    { angle: Math.PI / 2 },
    { angle: -1 },
    { shapes: ['open', 'relaxed'] },
    { shapes: ['open', 'open'] },
  ]) {
    const r = rig();
    gatherAndPush(r, options);
    assert.deepEqual(names(r.casts), ['fireball'], JSON.stringify(options));
  }
});

test('the sphere arms after the hands have been together for 400 ms', () => {
  const r = rig();
  feedPair(r, range(0, 390, 30));
  assert.equal(r.progress.length, 0);
  feedPair(r, [400]);
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1]);
});

test('the hands have to be between 0.8 and 3.5 palms apart', () => {
  for (const [gap, armed] of [[0.7, false], [0.9, true], [3.4, true], [3.6, false]]) {
    for (const aspect of [WIDE, 1 / WIDE]) {
      const r = rig({ aspect });
      r.pair(1000, () => ({ gap }));
      assert.equal(r.progress.length > 0, armed, `gap ${gap}, aspect ${aspect}`);
    }
  }
});

test('no sphere while one of the hands is pointing', () => {
  for (const shapes of [['point', 'relaxed'], ['relaxed', 'point']]) {
    const r = rig();
    r.pair(1800, (t) => ({ ...stroking(0.2)(t), shapes }));
    r.pair(150, (t) => ({ shapes, push: 1 + 0.4 * t }));
    assert.deepEqual(stepsOf(r.progress, 'fireball'), []);
    assert.equal(r.casts.length, 0);
  }
});

test('no throw before the charge has reached 0.12', () => {
  // Burning from 400, so the charge is 0.12 at 760.
  for (const [at, expected] of [[750, []], [770, ['fireball']]]) {
    for (const thrown of [{ push: 1.4 }, { gap: 4.3 }]) {
      const r = rig();
      ignite(r);
      feedPair(r, [500, 600, at - 100]);
      feedPair(r, [at], thrown);
      assert.deepEqual(names(r.casts), expected, `${at} ms, ${JSON.stringify(thrown)}`);
      // Only the push drops a ball that cannot be thrown yet.
      const dropped = thrown.push && !expected.length ? ['fireball'] : [];
      assert.deepEqual(names(r.fizzles), dropped, `${at} ms, ${JSON.stringify(thrown)}`);
    }
  }
});

test('a push needs the palms to look a quarter bigger', () => {
  for (const [push, expected] of [[1.2, []], [1.3, ['fireball']]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(150, () => ({ push }));
    assert.deepEqual(names(r.casts), expected, `push ${push}`);
  }
});

test('coming closer to the camera slowly is not a push', () => {
  const r = rig();
  burn(r, 1800);
  r.pair(2500, (t) => ({ push: 1 + 0.6 * t }));
  assert.equal(r.casts.length, 0);
});

test('hands growing over most of a second are not a push', () => {
  const r = rig();
  burn(r, 1800);
  r.pair(900, (t) => ({ push: 1 + 0.4 * t }));
  r.pair(500, () => ({ push: 1.4 }));
  assert.equal(r.casts.length, 0);
});

test('a push made before the charge was ready drops the ball, and does not go off later', () => {
  const r = rig();
  ignite(r);
  feedPair(r, [500, 600]);
  feedPair(r, range(700, 2700, 100), { push: 1.4 });
  assert.equal(r.casts.length, 0);
  assert.deepEqual(names(r.fizzles), ['fireball']);
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
});

test('one frame where the hands looked small does not make the next ones a push', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1700, 100));
  feedPair(r, [1800], { push: 0.7 });
  feedPair(r, range(1900, 2400, 100));
  assert.equal(r.casts.length, 0);
});

test('a push with one hand does not cast', () => {
  for (const grow of [[1.5, 1], [1, 1.5]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(150, () => ({ grow }));
    assert.equal(r.casts.length, 0);
  }
});

test('a spread needs the hands to get 2 palms further apart', () => {
  for (const [gap, expected] of [[3.4, []], [3.6, ['fireball']]]) {
    const r = rig();
    burn(r, 1800, { gap: 1.5 });
    r.pair(100, () => ({ gap }));
    assert.deepEqual(names(r.casts), expected, `to ${gap}`);
  }
});

test('hands drifting apart slowly do not cast', () => {
  for (const ms of [800, 2000]) {
    const r = rig();
    burn(r, 1800, { gap: 1 });
    r.pair(ms, (t) => ({ gap: 1 + 2.4 * t }));
    r.pair(500, () => ({ gap: 3.4 }));
    assert.equal(r.casts.length, 0, `over ${ms} ms`);
  }
});

test('one hand flying off sideways does not cast', () => {
  const r = rig();
  burn(r, 1800);
  r.run(150, (t) => {
    const [left] = duo();
    const [, right] = duo({ gap: 2 + 8 * t });
    return [left, right];
  });
  r.run(500, () => duo()[0]);
  assert.equal(r.casts.length, 0);
});

test('dropping the hands does not cast', () => {
  for (const [name, end] of [
    ['together', () => ({ down: 3 })],
    ['apart and down', () => ({ down: 2, gap: 4 })],
    ['one hand', () => ({ gap: Math.hypot(2, 4), angle: Math.atan2(4, 2), down: 2, x: 0.5 })],
  ]) {
    const r = rig();
    burn(r, 1800);
    r.pair(100, end);
    assert.equal(r.casts.length, 0, name);
  }
});

test('a spread tolerates a little vertical movement but not much', () => {
  for (const [down, expected] of [[0.4, ['fireball']], [0.65, []]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(100, () => ({ gap: 4.4, down }));
    assert.deepEqual(names(r.casts), expected, `down ${down}`);
  }
});

test('the sphere survives a 680 ms interruption but not a 730 ms one', () => {
  for (const [gap, expected, steps] of [
    [680, ['fireball'], [1, 2, 0]],
    [730, [], [1, 2, 0, 1, 0]], // the push meets a ball only just held anew, which fizzles
  ]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    feedPair(r, range(1850, 1800 + gap - 30, 50), { shapes: ['point', 'relaxed'] });
    feedPair(r, range(1800 + gap, 1800 + gap + 500, 50));
    feedPair(r, [1800 + gap + 600], { push: 1.4 });
    assert.deepEqual(names(r.casts), expected, `${gap} ms`);
    assert.deepEqual(stepsOf(r.progress, 'fireball'), steps, `${gap} ms`);
  }
});

test('after the grace the charge is lost, and pushing does nothing', () => {
  const r = rig();
  burn(r, 1800);
  r.pair(800, () => ({ shapes: ['point', 'relaxed'] }));
  assert.equal(lastStep(r.progress, 'fireball'), 0);
  r.pair(150, (t) => ({ push: 1 + 0.4 * t }));
  assert.equal(r.casts.length, 0);
});

test('the charge is the time since the ball caught fire, at any frame rate, moving or not', () => {
  for (const step of [100, 33, 25]) {
    for (const moving of [false, true]) {
      const r = rig();
      ignite(r);
      close(activeOf(r, 'fireball').charge, 0, 'on catching fire');
      let previous = 400;
      for (const [time, charge] of [[1000, 0.2], [1900, 0.5], [3100, 0.9], [3400, 1], [5000, 1]]) {
        if (moving) {
          for (const at of [...range(previous + step, time - 1, step), time]) {
            r.at(at, duo({ angle: Math.sin(at / 90) }));
          }
        } else {
          tend(r, previous, time, step);
        }
        previous = time;
        close(activeOf(r, 'fireball').charge, charge, `step ${step}, moving ${moving}, ${time} ms`);
      }
    }
  }
});

test('moving the hands stirs the flame', () => {
  const still = rig();
  still.pair(1500);
  assert.equal(activeOf(still, 'fireball').stir, 0);

  const moving = rig();
  moving.pair(1500, stroking(0.2));
  const { stir } = activeOf(moving, 'fireball');
  assert.ok(stir > 0.3 && stir <= 1, `stir ${stir}`);

  // Both hands travelling together is not stroking.
  const carried = rig();
  carried.pair(1500, (t) => ({ x: 0.3 + 0.4 * t }));
  assert.ok(activeOf(carried, 'fireball').stir < 1e-6);
});

test('active() gives the midpoint, half the distance and the charge of a sphere', () => {
  for (const aspect of [WIDE, 1 / WIDE]) {
    const r = rig({ aspect });
    const options = { aspect, x: 0.4, y: 0.6, gap: 2.4, angle: 0.5 };
    ignite(r, options);
    feedPair(r, range(500, 1900, 100), options);
    const [a, b] = duo(options).map(palmOf);
    const [entry, ...others] = r.engine.active();
    assert.equal(others.length, 0);
    assert.equal(entry.spell, 'fireball');
    assert.equal(entry.hand, '1+2');
    assert.equal(entry.step, 2);
    close(entry.point.x, (a.x + b.x) / 2, 'x');
    close(entry.point.y, (a.y + b.y) / 2, 'y');
    close(entry.radius, (2.4 * 0.2) / 2, 'radius');
    close(entry.charge, 0.5, 'charge');
  }
});

test('fireball reports steps 1 and 2 of 3, casts from between the hands, then 0', () => {
  const r = rig();
  const log = [];
  r.engine.onProgress((event) => log.push(event));
  r.engine.onCast(() => log.push('cast'));
  const where = { x: 0.3, y: 0.7 };
  ignite(r, where);
  feedPair(r, range(500, 1900, 100), where);
  feedPair(r, [2000], { ...where, push: 1.4 });
  const shared = { spell: 'fireball', hand: '1+2', handedness: 'Both', steps: 3 };
  assert.deepEqual(log, [
    { ...shared, step: 1 },
    { ...shared, step: 2 },
    'cast',
    { ...shared, step: 0 },
  ]);

  const [a, b] = duo({ ...where, push: 1.4 }).map(palmOf);
  const [cast] = r.casts;
  assert.equal(cast.spell, 'fireball');
  assert.equal(cast.hand, '1+2');
  assert.equal(cast.handedness, 'Both');
  assert.equal(cast.timestamp, 2000);
  assert.equal(cast.throw, 'push');
  close(cast.charge, 1600 / 3000, 'charge');
  close(cast.origin.x, (a.x + b.x) / 2, 'x');
  close(cast.origin.y, (a.y + b.y) / 2, 'y');
  close(cast.radius, 0.2, 'radius');
  assert.deepEqual(r.engine.active(), []);
});

test('a fireball puts both hands on cooldown', () => {
  const r = rig();
  gatherAndPush(r);
  assert.equal(r.casts.length, 1);
  const before = r.progress.length;
  // A pinching hand may not start lightning yet, nor the two a new sphere.
  r.pair(400, () => ({ shapes: ['pinch', 'pinch'] }));
  r.pair(450);
  assert.equal(r.progress.length, before);
  r.pair(900);
  assert.equal(lastStep(r.progress, 'fireball'), 1);
});

test('a lost hand takes its sphere with it, and reset forgets it', () => {
  const lost = rig();
  lost.pair(1000);
  lost.run(800, () => duo()[0]);
  assert.equal(lastStep(lost.progress, 'fireball'), 0);
  assert.deepEqual(lost.engine.active(), []);

  const reset = rig();
  burn(reset, 600);
  reset.engine.reset();
  assert.equal(lastStep(reset.progress, 'fireball'), 0);
  assert.deepEqual(reset.engine.active(), []);
});

test('a pinching hand casts lightning while the other hand idles beside it', () => {
  const r = rig();
  const idle = () => makeHand('relaxed', { x: 0.7 });
  r.run(600, () => [makeHand('pinch', { x: 0.45 }), idle()]);
  for (let leg = 0; leg < 3; leg++) {
    const [fromX, fromY] = Z[leg];
    const [toX, toY] = Z[leg + 1];
    r.run(200, (t) => [
      makeHand('pinch', { x: 0.45, shift: fromX + (toX - fromX) * t, drop: fromY + (toY - fromY) * t }),
      idle(),
    ]);
  }
  r.frame(makeHand('pinch', { x: 0.45, shift: 1.3, drop: 0.9, pinch: 1.1 }), idle());
  assert.deepEqual(names(r.casts), ['lightning']);
  assert.deepEqual(stepsOf(r.progress, 'fireball'), []);
});

test('the hands of an armed sphere do not start lightning', () => {
  const r = rig();
  burn(r, 600);
  r.pair(200, () => ({ shapes: ['pinch', 'relaxed'] }));
  assert.deepEqual(stepsOf(r.progress, 'lightning'), []);
  // Once the sphere is given up, the pinching hand is free.
  r.pair(800, () => ({ shapes: ['pinch', 'relaxed'] }));
  assert.equal(lastStep(r.progress, 'lightning'), 1);
});

// ---- tilted hands and the push ----

// Palm length and width measured on real hands, in pixels, over the flat length.
const measured = (len, width) => ({ len: len / 122, width: width / 122 });
const FLAT = measured(122, 94);
const TILTED = measured(94, 89);
const SIDEWAYS = measured(128, 63);
const CLOSER = measured(163, 121);

// Holds the hands shaped `from`, then changes them to `to` over `ms`.
function reshaped(r, from, to, ms = 150) {
  burn(r, 1800, { palms: from });
  r.pair(ms, (t) => ({
    palms: {
      len: from.len + (to.len - from.len) * t,
      width: from.width + (to.width - from.width) * t,
    },
  }));
  r.pair(300, () => ({ palms: to }));
}

for (const fps of [10, 15, 30]) {
  test(`${fps} fps: tilting and untilting the hands is not a push`, () => {
    for (const [from, to] of [
      [TILTED, FLAT],
      [FLAT, TILTED],
      [SIDEWAYS, FLAT],
      [FLAT, SIDEWAYS],
      [TILTED, SIDEWAYS],
    ]) {
      const r = rig({ fps });
      reshaped(r, from, to);
      assert.equal(r.casts.length, 0, JSON.stringify([from, to]));
    }
  });

  test(`${fps} fps: hands really coming closer are a push, flat or tilted before`, () => {
    for (const from of [FLAT, TILTED, SIDEWAYS]) {
      const r = rig({ fps });
      reshaped(r, from, CLOSER);
      assert.deepEqual(names(r.casts), ['fireball'], JSON.stringify(from));
      assert.equal(r.casts[0].throw, 'push');
    }
  });
}

test('a palm counts as 1.33 times as long as it is wide, if that is more than its length', () => {
  for (const [width, expected] of [[121 / 125, ['fireball']], [101 / 125, []]]) {
    const r = rig();
    reshaped(r, { len: 1, width: 80 / 125 }, { len: 1, width });
    assert.deepEqual(names(r.casts), expected, `width ${width}`);
  }
});

test('frames closer than 60 ms must show a push twice', () => {
  for (const [dt, expected] of [[30, []], [50, []], [70, ['fireball']], [100, ['fireball']]]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    feedPair(r, [1800 + dt], { push: 1.4 });
    assert.deepEqual(names(r.casts), expected, `${dt} ms`);
    if (dt < 60) {
      feedPair(r, [1800 + 2 * dt], { push: 1.4 });
      assert.deepEqual(names(r.casts), ['fireball'], `${dt} ms, second frame`);
    }
  }
});

test('a push is growth within about 350 ms', () => {
  for (const [ms, expected] of [[450, ['fireball']], [700, []]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(ms, (t) => ({ push: 1 + 0.4 * t }));
    r.pair(500, () => ({ push: 1.4 }));
    assert.deepEqual(names(r.casts), expected, `over ${ms} ms`);
  }
});

test('a push is measured against the last second, no more and not much less', () => {
  // The hands were close for long, moved away, and come back.
  for (const [away, expected] of [[550, []], [1050, ['fireball']]]) {
    const r = rig();
    ignite(r, { push: 1.4, gap: 2.8 });
    feedPair(r, range(450, 1800, 50), { push: 1.4, gap: 2.8 });
    feedPair(r, range(1850, 1800 + away, 50), { gap: 2.8 });
    feedPair(r, [1900 + away, 1950 + away], { push: 1.4, gap: 2.8 });
    assert.deepEqual(names(r.casts), expected, `away for ${away} ms`);
  }
});

// ---- throws that are not throws ----

for (const fps of [10, 15, 30]) {
  test(`${fps} fps: clapping does not cast`, () => {
    for (const [from, to] of [[2.5, 0.2], [3, 1]]) {
      const r = rig({ fps });
      burn(r, 1800, { gap: from });
      for (let clap = 0; clap < 2; clap++) {
        r.pair(150, (t) => ({ gap: from + (to - from) * t }));
        r.pair(150, (t) => ({ gap: to + (from - to) * t }));
      }
      r.pair(500, () => ({ gap: from }));
      assert.equal(r.casts.length, 0, `${from} to ${to}`);
    }
  });

  test(`${fps} fps: closing the hands and opening them wide does not cast`, () => {
    for (const lostHand of [false, true]) {
      for (const open of [100, 200]) {
        const r = rig({ fps });
        burn(r, 1800);
        r.pair(100, (t) => ({ gap: 2 - 1.7 * t }));
        if (lostHand) r.run(300, () => duo({ gap: 0.3 })[0]);
        else r.pair(300, () => ({ gap: 0.3 }));
        r.pair(open, (t) => ({ gap: 0.3 + 3.7 * t }));
        r.pair(600, () => ({ gap: 4 - 1 }));
        assert.equal(r.casts.length, 0, `${open} ms, hand lost: ${lostHand}`);
      }
    }
  });
}

test('a throw is compared with at least 150 ms of the past after a long freeze', () => {
  // The hands come back closed up to a normal distance and then fly apart.
  for (const [thrownAt, thrown, expected] of [
    [350, { gap: 4.3 }, []],
    [450, { gap: 4.3 }, ['fireball']],
    [400, { push: 1.4 }, []],
    [550, { push: 1.4 }, ['fireball']],
  ]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    feedPair(r, [1900, 2000], { gap: 0.3 });
    feedPair(r, range(2100, 2050 + thrownAt, 50));
    feedPair(r, [2100 + thrownAt, 2130 + thrownAt], thrown);
    assert.deepEqual(names(r.casts), expected, `${thrownAt} ms after, ${JSON.stringify(thrown)}`);
  }
});

test('the first frame after a freeze throws nothing', () => {
  for (const thrown of [{ gap: 4.3 }, { push: 1.4 }]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    feedPair(r, [1900, 2000], { gap: 0.3 });
    feedPair(r, range(2100, 2600, 100), thrown);
    assert.equal(r.casts.length, 0, JSON.stringify(thrown));
  }
});

test('a spread is growth within about 250 ms', () => {
  const slow = rig();
  burn(slow, 1800, { gap: 1.2 });
  slow.pair(500, (t) => ({ gap: 1.2 + 2.4 * t }));
  slow.pair(500, () => ({ gap: 3.6 }));
  assert.equal(slow.casts.length, 0);

  const quick = rig();
  burn(quick, 1800, { gap: 1.2 });
  quick.pair(220, (t) => ({ gap: 1.2 + 2.3 * t }));
  assert.deepEqual(names(quick.casts), ['fireball']);
});

test('in a spread each hand moves at least 0.7 palm outwards, neither twice as far', () => {
  // [left, right] movement in palms.
  for (const [left, right, expected] of [
    [0.65, 1.45, []],
    [1.45, 0.65, []],
    [0.75, 1.35, ['fireball']],
    [1.35, 0.75, ['fireball']],
    [0.8, 1.75, []],
    [1.75, 0.8, []],
    [0.9, 1.65, ['fireball']],
    [1.65, 0.9, ['fireball']],
  ]) {
    const r = rig();
    burn(r, 1800);
    r.pair(100, () => ({ gap: 2 + left + right, x: 0.5 + ((right - left) / 2) * (0.2 / WIDE) }));
    assert.deepEqual(names(r.casts), expected, `${left} and ${right}`);
  }
});

test('a spread is a level fling: not slanting, and not up and down', () => {
  // One hand rises as the other falls.
  for (const [angle, expected] of [[0.2, ['fireball']], [-0.2, ['fireball']], [0.3, []], [-0.3, []]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(100, () => ({ gap: 4.4, angle }));
    assert.deepEqual(names(r.casts), expected, `slant ${angle}`);
  }
  const upright = rig();
  burn(upright, 1800, { angle: Math.PI / 2 });
  upright.pair(100, () => ({ angle: Math.PI / 2, gap: 4.4 }));
  assert.equal(upright.casts.length, 0);
});

test('a fling is level as a whole too: the midpoint moves at most half a palm up or down', () => {
  for (const [down, expected] of [[0.4, ['fireball']], [0.65, []]]) {
    const r = rig();
    burn(r, 1800);
    r.pair(100, () => ({ gap: 6, down }));
    assert.deepEqual(names(r.casts), expected, `down ${down}`);
  }
});

test('a spread is outwards whichever of the two hands was seen first', () => {
  const r = rig();
  burn(r, 1800, { angle: Math.PI });
  r.pair(100, () => ({ angle: Math.PI, gap: 4.4 }));
  assert.deepEqual(names(r.casts), ['fireball']);
});

test('a hand hardly moving sideways is no part of a spread, even if the other makes up for it', () => {
  // [sideways, down] in palms for each hand: the slant adds to the distance between them.
  for (const [out, expected] of [[0.67, []], [0.73, ['fireball']]]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    r.at(1900, ball([-1 - out, -0.33], [2.3, 0.64]));
    assert.deepEqual(names(r.casts), expected, `${out}`);
  }
});

// ---- a frozen sphere ----

const chargeOf = (r) => activeOf(r, 'fireball').charge;

for (const fps of [10, 15, 30]) {
  for (const lost of [2, 3]) {
    test(`${fps} fps: hands crossing with one lost for ${lost} frames keep the charge`, () => {
      const r = rig({ fps });
      burn(r, 1500);
      r.pair(200, (t) => ({ gap: 2 - 1.5 * t }));
      const before = activeOf(r, 'fireball');
      r.run((lost * 1000) / fps, () => duo({ gap: 0.5 })[0]);
      const during = activeOf(r, 'fireball');
      assert.equal(during.frozen, true);
      assert.equal(during.charge, before.charge);
      assert.deepEqual(during.point, before.point);
      assert.equal(during.radius, before.radius);
      r.pair(1000 / fps);
      assert.equal(activeOf(r, 'fireball').frozen, false);
      close(chargeOf(r), before.charge, 'on resuming');
      r.pair(700);
      r.pair(150, (t) => ({ push: 1 + 0.4 * t }));
      assert.deepEqual(names(r.casts), ['fireball']);
      assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
    });
  }
}

test('frozen time is not charged', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1400, 100)); // armed at 400
  close(chargeOf(r), 1000 / 3000, 'before');
  feedPair(r, range(1500, 1900, 100), { gap: 0.5 });
  feedPair(r, [2000]);
  close(chargeOf(r), 1000 / 3000, 'on resuming');
  feedPair(r, [2100, 2200]);
  close(chargeOf(r), 1200 / 3000, 'after');
});

test('a re-found hand with a new track rejoins the sphere under its old id', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1400, 100));
  const [left] = duo();
  range(1500, 1900, 100).forEach((time) => r.at(time, left));
  assert.equal(activeOf(r, 'fireball').frozen, true);
  feedPair(r, range(2000, 2500, 100));
  const entry = activeOf(r, 'fireball');
  assert.equal(entry.hand, '1+2');
  assert.equal(entry.frozen, false);
  // The new track is busy with the sphere, so pinching with it starts no lightning.
  feedPair(r, range(2520, 2760, 20), { shapes: ['relaxed', 'pinch'] });
  assert.deepEqual(stepsOf(r.progress, 'lightning'), []);
  feedPair(r, range(2780, 3200, 20));
  feedPair(r, [3300], { push: 1.4 });
  assert.deepEqual(names(r.casts), ['fireball']);
  assert.deepEqual(
    r.progress.map(({ hand, step }) => [hand, step]),
    [['1+2', 1], ['1+2', 2], ['1+2', 0]],
  );
  // Both hands now cooling down, the new track too.
  feedPair(r, range(3400, 4100, 100));
  assert.equal(lastStep(r.progress, 'fireball'), 0);
});

test('both hands lost and found again keep the sphere', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1400, 100));
  range(1500, 1900, 100).forEach((time) => r.at(time));
  assert.equal(activeOf(r, 'fireball').frozen, true);
  feedPair(r, range(2000, 2500, 100));
  assert.equal(activeOf(r, 'fireball').hand, '1+2');
});

test('a frozen sphere expires after the grace and reports 0', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1400, 100));
  range(1500, 2100, 100).forEach((time) => r.at(time));
  assert.equal(activeOf(r, 'fireball').frozen, true);
  r.at(2200);
  assert.equal(lastStep(r.progress, 'fireball'), 0);
  assert.deepEqual(r.engine.active(), []);
});

test('other hands neither take over nor reset an armed sphere', () => {
  const size = 0.1;
  const here = { x: 0.2, size };
  const far = () => duo({ x: 0.85, size });
  // Beside the pair.
  const beside = rig();
  burn(beside, 600, here);
  beside.run(900, () => [duo(here), far()[0]]);
  beside.run(150, (t) => [duo({ ...here, push: 1 + 0.4 * t }), far()[0]]);
  assert.deepEqual(names(beside.casts), ['fireball']);
  // Instead of the pair, for a moment.
  const instead = rig();
  burn(instead, 1500, here);
  instead.run(66, far);
  assert.equal(activeOf(instead, 'fireball').frozen, true);
  assert.equal(activeOf(instead, 'fireball').hand, '1+2');
  close(activeOf(instead, 'fireball').point.x, 0.2, 'x');
  instead.run(600, () => duo(here));
  instead.run(150, (t) => duo({ ...here, push: 1 + 0.4 * t }));
  assert.deepEqual(names(instead.casts), ['fireball']);
  assert.equal(instead.casts[0].hand, '1+2');
});

// ---- duplicate detections ----

// Draws `points` like draw(), but each moving frame also reports the hand `lag` palms behind.
function drawDoubled(r, points, { ms, fps, lagFirst, lag = 0.5 }) {
  const dt = 1000 / fps;
  for (let i = 1; i < points.length; i++) {
    const [fromX, fromY] = points[i - 1];
    const [toX, toY] = points[i];
    const length = Math.hypot(toX - fromX, toY - fromY);
    const count = Math.ceil(ms / dt - 1e-6);
    for (let k = 1; k <= count; k++) {
      const t = Math.min(1, (k * dt) / ms);
      const at = (part) =>
        makeHand('pinch', {
          shift: fromX + (toX - fromX) * part,
          drop: fromY + (toY - fromY) * part,
        });
      const hands = [at(t), at(Math.max(0, t - lag / length))];
      r.frame(...(lagFirst ? hands.reverse() : hands));
    }
  }
  const [shift, drop] = points.at(-1);
  r.release({ shift, drop });
}

for (const fps of [10, 15, 30]) {
  test(`${fps} fps: a fast zig-zag reported twice per frame still casts`, () => {
    for (const width of [2, 2.5]) {
      for (const lagFirst of [false, true]) {
        const r = rig({ fps });
        r.show(300, 'pinch');
        drawDoubled(r, [[0, 0], [width, 0], [0, 0.9], [width, 0.9]], { ms: 200, fps, lagFirst });
        assert.deepEqual(names(r.casts), ['lightning'], `${width} palms, lag first: ${lagFirst}`);
        assert.equal(new Set(r.progress.map((event) => event.hand)).size, 1);
      }
    }
  });
}

test('one label twice within 0.6 palm is one hand', () => {
  for (const [gap, hands] of [[0.55, 1], [0.65, 2]]) {
    for (const labels of [['Right', 'Right'], ['Left', 'Right']]) {
      const r = rig();
      const shapes = ['pinch', 'pinch'];
      r.pair(400, () => ({ gap, labels, shapes }));
      const expected = labels[0] === labels[1] ? hands : 2;
      assert.equal(r.engine.active().length, expected, `gap ${gap}, ${labels}`);
    }
  }
});

test('two hands 0.8 palm apart with one label still make a sphere', () => {
  const r = rig();
  r.pair(1000, () => ({ gap: 0.81, labels: ['Right', 'Right'] }));
  assert.equal(lastStep(r.progress, 'fireball'), 1);
});

test('of two copies the pinching one is kept for a hand drawing lightning', () => {
  for (const order of [1, -1]) {
    const r = rig();
    r.show(300, 'pinch');
    r.run(600, () => [makeHand('pinch'), makeHand('open', { shift: 0.4 })].sort(() => order));
    assert.equal(activeOf(r, 'lightning')?.step, 1);
    assert.equal(r.engine.active().length, 1);
  }
});

test('of two copies, a relaxed one does not replace the pinching hand', () => {
  for (const reversed of [false, true]) {
    const r = rig();
    r.show(300, 'pinch');
    const hands = [makeHand('pinch'), makeHand('open', { shift: 0.4 })];
    r.frame(reversed ? hands.reverse() : hands);
    close(activeOf(r, 'lightning').point.x, pinchOf(makeHand('pinch')).x, 'x');
  }
});

test('of two copies, the one further from where the hand was is the new one', () => {
  // Going on to the right, and turning back.
  for (const [was, now, stale] of [[1, 1.5, 1.1], [2, 1.5, 1.9]]) {
    for (const reversed of [false, true]) {
      const r = rig();
      r.show(300, 'pinch', { shift: was });
      const hands = [makeHand('pinch', { shift: now }), makeHand('pinch', { shift: stale })];
      r.frame(reversed ? hands.reverse() : hands);
      const tip = pinchOf(makeHand('pinch', { shift: now }));
      close(activeOf(r, 'lightning').point.x, tip.x, `from ${was} to ${now}`);
    }
  }
});

test('of two copies of a new hand the larger is kept', () => {
  for (const reversed of [false, true]) {
    const r = rig();
    const hands = [makeHand('pinch'), makeHand('pinch', { size: 0.26, shift: 0.3 })];
    if (reversed) hands.reverse();
    range(0, 200, 50).forEach((time) => r.at(time, hands));
    const tip = pinchOf(makeHand('pinch', { size: 0.26, shift: 0.3 }));
    close(activeOf(r, 'lightning').point.x, tip.x, 'x');
  }
});

// ---- circles and curves ----

// The pinch goes round an ellipse; `radius` and `height` are in palms, `turn` in ms.
function circle(r, { radius, height = radius, turn, direction, phase, ms = 3000 }) {
  let elapsed = 0;
  const dt = 1000 / r.fps;
  const at = (time) => {
    const angle = phase + (direction * Math.PI * 2 * time) / turn;
    return { shift: radius * Math.cos(angle), drop: height * Math.sin(angle) };
  };
  r.show(300, 'pinch', at(0));
  r.run(ms, () => makeHand('pinch', at((elapsed += dt))));
}

for (const fps of [15, 30]) {
  test(`${fps} fps: circles drawn with a pinch do not cast`, () => {
    for (const radius of [0.45, 0.55, 0.7]) {
      for (const height of [1, 0.7, 1.4]) {
        for (const turn of [600, 800, 1000]) {
          for (const direction of [1, -1]) {
            for (const phase of [0, 1.6, 3.1, 4.7]) {
              const r = Object.assign(rig({ fps }), { fps });
              circle(r, { radius, height: radius * height, turn, direction, phase });
              r.incomplete(`r ${radius}×${height}, ${turn} ms, ${direction}, ${phase}`);
            }
          }
        }
      }
    }
  });
}

// Strokes that bulge sideways off their chord by `bow` of its length.
function drawCurved(r, points, bow) {
  for (let i = 1; i < points.length; i++) {
    const [fromX, fromY] = points[i - 1];
    const [toX, toY] = points[i];
    r.run(250, (t) => {
      const off = bow * Math.sin(Math.PI * t);
      return makeHand('pinch', {
        shift: fromX + (toX - fromX) * t + (toY - fromY) * off,
        drop: fromY + (toY - fromY) * t - (toX - fromX) * off,
      });
    });
  }
}

test('slightly curved strokes cast, well curved ones do not', () => {
  const points = [[0, 0], [1.6, 0.2], [0, 1.2], [1.6, 1.4]];
  for (const [bow, expected] of [[0.2, ['lightning']], [-0.2, ['lightning']], [0.32, []], [-0.32, []]]) {
    const r = rig();
    r.show(300, 'pinch');
    drawCurved(r, points, bow);
    r.release({ shift: 1.6, drop: 1.4 });
    assert.deepEqual(names(r.casts), expected, `bow ${bow}`);
  }
});

test('raising the pinch straight up just before the first stroke does not spoil it', () => {
  const r = rig();
  r.show(300, 'pinch', { drop: 1 });
  r.draw([[0, 1], [0, 0]]);
  r.strike(Z);
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a curved stroke breaks the zig-zag instead of being skipped', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw([[0, 0], [1.4, 0.2]], { ms: 150 });
  drawCurved(r, [[1.4, 0.2], [0, 0.4]], 0.6);
  // Too short a way back to be a stroke, so the next leftward one does not repeat a direction.
  r.draw([[0, 0.4], [0.35, 0.5], [-0.8, 0.7], [0.6, 0.9]], { ms: 150 });
  r.incomplete();
});

// ---- stroke lengths ----

const bolt = (first, middle, last) => [
  [0, 0],
  [-first, 0.9],
  [-first + middle, 0.9],
  [-first + middle - last, 1.9],
];

for (const fps of [10, 15, 30]) {
  test(`${fps} fps: a ⚡ with a short middle stroke casts`, () => {
    const r = rig({ fps });
    r.show(300, 'pinch');
    r.strike(bolt(1.1, 0.6, 1.1));
    assert.deepEqual(names(r.casts), ['lightning']);
  });
}

test('the middle stroke needs 0.5 palm, the first and last 0.8', () => {
  for (const [lengths, expected] of [
    [[1.1, 0.58, 1.1], ['lightning']],
    [[1.1, 0.43, 1.1], []],
    [[0.87, 1.3, 0.87], ['lightning']],
    [[0.65, 1.3, 1.3], []],
    [[1.3, 1.3, 0.65], []],
  ]) {
    const r = rig();
    r.show(300, 'pinch');
    r.strike(bolt(...lengths));
    assert.deepEqual(names(r.casts), expected, String(lengths));
  }
});

test('a short first stroke is not counted as one', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw([[0, 0], [0.65, 0.3]]);
  assert.deepEqual(stepsOf(r.progress, 'lightning'), [1]);
});

test('a last stroke that has been left behind does not cast later', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw([[0, 0], [1.3, 0], [0, 0.15], [1.3, 0.3]]);
  r.draw([[1.3, 0.3], [0.9, 0.3], [0.9, 1.3]]);
  r.release();
  assert.equal(r.casts.length, 0);
});

// ---- the pinching hand ----

test('the palm length comes from more than the last few frames', () => {
  const r = rig({ fps: 10 });
  r.show(900, 'pinch');
  r.draw([[0, 0], [0.7, 0.3], [0, 0.6], [0.7, 0.9]]);
  // Three frames with the hand looking small: two landmarks squeezed.
  const small = () =>
    reshape(makeHand('pinch', { shift: 0.7, drop: 0.9 }), {
      size: 0.2,
      aspect: WIDE,
      len: 0.5,
      width: 0.35,
    });
  r.run(300, small);
  r.incomplete();
});

test('a hand turned to the camera is measured by its width, so tiny strokes do not count', () => {
  for (const [width, expected] of [[0.6, []], [1.1, ['lightning']]]) {
    const r = rig({ fps: 10 });
    const tip = ([shift, drop]) =>
      reshape(makeHand('pinch', { shift, drop }), {
        size: 0.2,
        aspect: WIDE,
        len: 0.45,
        width: 0.75,
      });
    range(0, 300, 100).forEach((time) => r.at(time, tip([0, 0])));
    const points = [[0, 0], [width, 0.3], [0, 0.6], [width, 0.9]];
    const path = points.slice(1).flatMap(([x, y], i) => {
      const [fromX, fromY] = points[i];
      return [tip([(fromX + x) / 2, (fromY + y) / 2]), tip([x, y])];
    });
    path.forEach((hand) => r.frame(hand));
    r.release({ shift: width, drop: 0.9 });
    assert.deepEqual(names(r.casts), expected, `strokes of ${width}`);
  }
});

test('the pinch may be broken for 90 ms but not for 110 ms', () => {
  for (const [gap, step] of [[90, 1], [110, 0]]) {
    const r = rig();
    feed(r, 'pinch', range(0, 200, 50));
    feed(r, 'relaxed', [210, 210 + gap]);
    assert.equal(lastStep(r.progress, 'lightning'), step, `${gap} ms`);
  }
});

test('a pinching hand 2.5 palms further after 100 ms is the same hand', () => {
  const r = rig();
  feed(r, 'pinch', range(0, 200, 50));
  feed(r, 'pinch', [300], { drop: 2.5 });
  const [entry, ...others] = r.engine.active();
  assert.equal(others.length, 0);
  assert.equal(entry.point.y, pinchOf(makeHand('pinch', { drop: 2.5 })).y);
});

test('a hand 4 palms away after 100 ms is another hand', () => {
  const r = rig();
  feed(r, 'pinch', range(0, 200, 50));
  const { hand } = r.progress[0];
  feed(r, 'pinch', [300, 350, 400, 450, 500], { shift: 4 });
  const [entry] = r.engine.active().filter((other) => other.hand !== hand);
  assert.ok(entry, 'a new hand');
});

test('active() drops a hand not seen for more than 150 ms', () => {
  for (const [unseen, listed] of [[140, 1], [160, 0]]) {
    const r = rig();
    feed(r, 'pinch', range(0, 200, 50));
    r.at(200 + unseen);
    assert.equal(r.engine.active().length, listed, `${unseen} ms`);
  }
});

// ---- fist-like hands ----

test('pose: fist-like is three curled fingers or a high mean bend, but never pointing', () => {
  for (const [bends, expected] of [
    [[170, 170, 170, 170], true],
    [[0, 0, 0, 0], false],
    [[65, 65, 65, 65], false],
    [[72, 72, 72, 72], false],
    [[77, 77, 77, 77], true],
    [[0, 82, 82, 82], false], // pointing
    [[60, 82, 82, 82], true], // three curled, mean 76
    [[52, 82, 82, 82], true], // three curled, mean 74.5
    [[20, 20, 130, 130], true], // two curled, mean 75
    [[20, 20, 120, 120], false],
  ]) {
    assert.equal(isFistLike(makeHand(bends)), expected, String(bends));
  }
  assert.equal(FIST_LIKE_MEAN_BEND_DEG, 75);
});

test('two fists brought together and pushed give nothing at all', () => {
  for (const shapes of [['fist', 'fist'], [[90, 90, 90, 40], [78, 78, 78, 78]]]) {
    const r = rig();
    r.pair(700, (t) => ({ shapes, gap: 3.5 - 2 * t }));
    r.pair(3000, () => ({ shapes }));
    r.pair(150, (t) => ({ shapes, push: 1 + 0.4 * t }));
    r.pair(700, (t) => ({ shapes, angle: Math.sin(t * 9) }));
    assert.deepEqual(r.progress, []);
    assert.equal(r.casts.length, 0);
    assert.deepEqual(r.engine.active(), []);
  }
});

test('one fist is enough to keep the ball away', () => {
  const r = rig();
  r.pair(1500, stroking(0.2));
  assert.equal(lastStep(r.progress, 'fireball'), 2);
  const other = rig();
  other.pair(1500, (t) => ({ ...stroking(0.2)(t), shapes: ['relaxed', 'fist'] }));
  assert.deepEqual(other.progress, []);
});

test('two relaxed hands held still stay at step 1: no flame, no charge, no throw', () => {
  for (const thrown of [(t) => ({ push: 1 + 0.4 * t }), (t) => ({ gap: 2 + 2 * t })]) {
    const r = rig();
    r.pair(5000);
    const entry = activeOf(r, 'fireball');
    assert.equal(entry.step, 1);
    assert.equal(entry.charge, 0);
    r.pair(150, thrown);
    r.pair(300, () => thrown(1));
    assert.equal(r.casts.length, 0);
    // The push drops the held ball; flinging the hands apart does nothing to it.
    const pushedIt = 'push' in thrown(1);
    assert.deepEqual(stepsOf(r.progress, 'fireball'), pushedIt ? [1, 0] : [1]);
    assert.equal(r.fizzles.length, pushedIt ? 1 : 0);
  }
});

test('closing a hand gives a held ball up after the debounce, not a burning one', () => {
  for (const [fps, frames, expected] of [[30, 2, 1], [30, 3, 0], [10, 1, 1], [10, 2, 0]]) {
    const r = rig({ fps });
    r.pair(800);
    r.pair((frames * 1000) / fps, () => ({ shapes: ['relaxed', 'fist'] }));
    assert.equal(lastStep(r.progress, 'fireball') === 1 ? 1 : 0, expected, `${fps} fps, ${frames}`);
  }
  const burning = rig();
  burn(burning, 500);
  burning.pair(400, () => ({ shapes: ['relaxed', 'fist'] }));
  assert.equal(activeOf(burning, 'fireball').frozen, true);
  assert.equal(activeOf(burning, 'fireball').step, 2);
  burning.pair(400, () => ({ shapes: ['relaxed', 'fist'] }));
  assert.equal(lastStep(burning.progress, 'fireball'), 0);
});

test('a hand pinching releases a held ball, and can then draw lightning', () => {
  const r = rig();
  r.pair(1000);
  r.pair(500, () => ({ shapes: ['pinch', 'relaxed'] }));
  assert.equal(lastStep(r.progress, 'fireball'), 0);
  assert.equal(lastStep(r.progress, 'lightning'), 1);
});

// ---- stroking ----

// Two hands given as points [right, down], in palms from the centre of the ball.
function ball(left, right, { size = 0.2, aspect = WIDE, shape = 'relaxed' } = {}) {
  return [left, right].map(([x, y], i) =>
    handAt(0.5 + (x * size) / aspect, 0.5 + y * size, {
      shape,
      size,
      aspect,
      handedness: ['Left', 'Right'][i],
    }),
  );
}

// `arc` palms of travel around a ball of the given gap, as hand positions.
function around(arc, { gap = 2, stretch = 1, carry = 0, ...options } = {}) {
  const angle = arc / gap;
  const x = (stretch * gap * Math.cos(angle)) / 2;
  const y = (stretch * gap * Math.sin(angle)) / 2;
  return ball([carry - x, -y], [carry + x, y], options);
}

// Holds the ball until step 1, then shows each of `positions` at 100 ms intervals.
function strokeThrough(positions, still = around(0)) {
  const r = rig();
  range(0, 400, 100).forEach((time) => r.at(time, still));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1]);
  positions.forEach((hands, i) => r.at(500 + 100 * i, hands));
  return lastStep(r.progress, 'fireball') === 2;
}

const SECONDS = 1000;
const orbit = (ms) => ({ angle: 0.6 * Math.sin((ms / SECONDS) * Math.PI * 2) });

for (const fps of [10, 12, 15, 30]) {
  for (const size of [0.15, 0.25, 0.35]) {
    for (const [name, hands] of [
      ['orbiting', (ms) => duo({ size, ...orbit(ms) })],
      [
        'sliding up and down',
        (ms) => {
          const off = 0.6 * Math.sin((ms / SECONDS) * Math.PI * 2);
          return ball([-1, off], [1, -off], { size });
        },
      ],
    ]) {
      test(`${fps} fps, palm ${size * 100}%: ${name} ignites, charges and throws`, () => {
        const r = rig({ fps });
        let elapsed = 0;
        let ignited = null;
        r.engine.onProgress(({ step }) => {
          if (step === 2) ignited ??= elapsed;
        });
        r.run(2000, () => hands((elapsed += 1000 / fps)));
        assert.ok(ignited >= 400 && ignited <= 1500, `ignited after ${ignited} ms`);
        const { charge } = activeOf(r, 'fireball');
        assert.ok(Math.abs(charge - (elapsed - ignited) / 3000) < 1e-6, `charge ${charge}`);
        r.pair(1000, () => ({ size }));
        assert.ok(activeOf(r, 'fireball').charge > charge + 0.3, 'charges while still');
        r.pair(150, (t) => ({ size, push: 1 + 0.4 * t }));
        assert.deepEqual(names(r.casts), ['fireball']);
        assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
      });
    }
  }
}

test('each of two swings has to travel a palm, jitter allowance taken off', () => {
  for (const [x, expected] of [[1.05, false], [1.15, true]]) {
    assert.equal(strokeThrough([around(x), around(x - 2)]), expected, `first ${x}`);
  }
  for (const [back, expected] of [[1.15, false], [1.25, true]]) {
    assert.equal(strokeThrough([around(2), around(2 - back)]), expected, `back ${back}`);
  }
});

test('one turn one way does not ignite, however wide', () => {
  const positions = [1, 2, 3, 4].map((arc) => around(arc, { gap: 3 }));
  assert.equal(strokeThrough(positions, around(0, { gap: 3 })), false);
});

test('a way back of less than 0.3 palm does not end a swing', () => {
  // 0 → 0.8 → middle → 1.2 → -1: one swing forward only if the step back is ignored.
  for (const [middle, expected] of [[0.35, true], [0.2, false]]) {
    const positions = [around(0.8), around(middle), around(1.2), around(-1)];
    assert.equal(strokeThrough(positions), expected, `back to ${middle}`);
  }
});

test('the gap has to stay within 30% of its median while stroking', () => {
  for (const [stretch, expected] of [[1.25, true], [1.35, false], [0.75, true], [0.65, false]]) {
    const positions = [around(1.2), around(0, { stretch }), around(-1.2)];
    assert.equal(strokeThrough(positions), expected, `stretch ${stretch}`);
  }
});

test('only the last 2.5 s of stroking count', () => {
  for (const [wait, expected] of [[2300, true], [2500, false]]) {
    const positions = [...Array(wait / 100).fill(around(1.2)), around(-0.2)];
    assert.equal(strokeThrough(positions), expected, `${wait} ms`);
  }
});

test('jitter does not ignite the ball', () => {
  for (const fps of [10, 30]) {
    const r = rig({ fps });
    let odd = false;
    r.run(6000, () => {
      const off = (odd = !odd) ? 0.045 : -0.045;
      return ball([-1, off], [1, -off]);
    });
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1], `${fps} fps`);
  }
});

test('hands carried across the frame together do not ignite the ball', () => {
  const r = rig();
  r.pair(600);
  r.pair(1200, (t) => ({ x: 0.2 + 0.6 * t }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1]);
});

test('the midpoint has to move less than the hands do', () => {
  for (const [carry, expected] of [[0.5, true], [1.2, false]]) {
    const positions = [around(1.2, { carry: carry / 2 }), around(-1.2, { carry })];
    assert.equal(strokeThrough(positions), expected, `carried ${carry}`);
  }
});

test('both hands have to move: one doing most of it does not ignite', () => {
  for (const [share, expected] of [[0, false], [0.4, false], [0.7, true]]) {
    const at = (off) => ball([-1, share * off], [1, -off]);
    const positions = [at(1), at(-1), at(1), at(-1)];
    assert.equal(strokeThrough(positions), expected, `share ${share}`);
  }
});

test('hands brought together or pulled apart do not ignite', () => {
  const r = rig();
  r.pair(600, () => ({ gap: 3.4 }));
  r.pair(400, (t) => ({ gap: 3.4 - 2.4 * t }));
  r.pair(400, (t) => ({ gap: 1 + 2.4 * t }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1]);
});

test('the movement starts anew after the hands met or one was lost', () => {
  for (const break_ of [[around(0, { gap: 0.5 })], [around(0).slice(0, 1)]]) {
    const positions = [around(1.2), ...break_, around(-1.2), around(-1.2)];
    assert.equal(strokeThrough(positions), false);
  }
  assert.equal(strokeThrough([around(1.2), around(-1.2)]), true);
});

// ---- hands turned other ways ----

// The lean of the synthetic hand's own wrist-to-middle-knuckle line, clockwise from upright.
const OWN_LEAN = 5.08;

// The same hand turned in the image about its wrist, so that it heads `heading` degrees clockwise
// from straight up: 0 is fingers up, 180 fingers down.
function headed(hand, heading, aspect) {
  const wrist = hand.landmarks[0];
  const angle = ((heading - OWN_LEAN) * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const landmarks = hand.landmarks.map((point) => {
    const x = (point.x - wrist.x) * aspect;
    const y = point.y - wrist.y;
    return { x: wrist.x + (x * cos - y * sin) / aspect, y: wrist.y + x * sin + y * cos, z: 0 };
  });
  return { ...hand, landmarks };
}

test('stroking through a one-above-the-other position does not make frost', () => {
  // Fingers up as usual, fingers sideways, fingers towards the ball and fingers away from a big
  // one: whichever way the hands head, the wrists stay far apart.
  for (const [gap, headings] of [
    [2, null],
    [2, () => [90, -90]],
    [2, (turn) => [180 + turn, turn]],
    [3, (turn) => [turn, 180 + turn]],
  ]) {
    for (const fps of [10, 30]) {
      for (const amplitude of [0.45, 0.8]) {
        const r = rig({ fps });
        let elapsed = 0;
        r.run(2500, () => {
          elapsed += 1000 / fps;
          const angle = Math.PI / 2 + amplitude * Math.sin((elapsed / 1200) * Math.PI * 2);
          const hands = duo({ angle, gap, shapes: ['open', 'open'] });
          if (!headings) return hands;
          const turn = ((angle - Math.PI / 2) * 180) / Math.PI;
          return hands.map((hand, i) => {
            const centre = palmOf(hand);
            const rotated = headed(hand, headings(turn)[i], WIDE);
            const moved = palmOf(rotated);
            const landmarks = rotated.landmarks.map((point) => ({
              x: point.x + centre.x - moved.x,
              y: point.y + centre.y - moved.y,
              z: 0,
            }));
            return { ...rotated, landmarks };
          });
        });
        const what = `${gap} ${headings} ${fps} fps, ${amplitude}`;
        assert.deepEqual(stepsOf(r.progress, 'frost'), [], what);
        assert.equal(lastStep(r.progress, 'fireball'), 2, what);
      }
    }
  }
});

test('hands further apart than a ball do not ignite', () => {
  const still = around(0, { gap: 3.4 });
  for (const [gap, expected] of [[3.4, true], [3.8, false]]) {
    const positions = [around(1.2, { gap }), around(-1.2, { gap })];
    assert.equal(strokeThrough(positions, still), expected, `gap ${gap}`);
  }
});

// ---- how much stroking it takes ----

// Strokes a ball of 2 palms from the first frame and returns when it lit, or null.
function ignitedAfter(hands, fps, ms = 6000) {
  const r = rig({ fps });
  let elapsed = 0;
  let ignited = null;
  r.engine.onProgress(({ spell, step }) => {
    if (spell === 'fireball' && step === 2) ignited ??= elapsed;
  });
  r.run(ms, () => hands((elapsed += 1000 / fps)));
  return ignited;
}

const wave = (ms) => Math.sin((ms / 1000) * 0.8 * Math.PI * 2);

for (const fps of [10, 15, 30]) {
  test(`${fps} fps: strokes of 20° and more at 0.8 Hz ignite, of 14° never`, () => {
    for (const [degrees, limit] of [[20, 2300], [29, 2000], [40, 1500]]) {
      const ignited = ignitedAfter((ms) => duo({ angle: ((degrees * Math.PI) / 180) * wave(ms) }), fps);
      assert.ok(ignited !== null && ignited <= limit, `±${degrees}°: ${ignited}`);
    }
    assert.equal(ignitedAfter((ms) => duo({ angle: ((14 * Math.PI) / 180) * wave(ms) }), fps), null);
  });

  test(`${fps} fps: hands sliding opposite ways ignite`, () => {
    const hands = (ms) => ball([-1, 0.6 * wave(ms)], [1, -0.6 * wave(ms)]);
    const ignited = ignitedAfter(hands, fps);
    assert.ok(ignited !== null && ignited <= 2000, `${ignited}`);
  });

  // The first hand listed is on the right, so that the line between them points along ±180°.
  test(`${fps} fps: stroking across ±180° is measured the short way round`, () => {
    const at = (degrees) => (ms) => duo({ angle: Math.PI + ((degrees * Math.PI) / 180) * wave(ms) });
    assert.equal(ignitedAfter(at(14), fps), null);
    const ignited = ignitedAfter(at(29), fps);
    assert.ok(ignited !== null && ignited <= 2000, `${ignited}`);
  });
}

test('active() shows how far the stroking has got, without falling back at a turn', () => {
  const r = rig();
  range(0, 400, 100).forEach((time) => r.at(time, around(0)));
  assert.equal(activeOf(r, 'fireball').stroke, 0);
  const seen = [around(0.6), around(1.5), around(0.6), around(-0.2)].map((hands, i) => {
    r.at(500 + 100 * i, hands);
    return activeOf(r, 'fireball').stroke;
  });
  close(seen[0], 0.25, 'half a swing');
  close(seen[1], 0.5, 'one swing is half the way');
  assert.ok(seen[2] > seen[1] && seen[2] < 1, `${seen}`);
  assert.equal(seen[3], 1);
  assert.equal(activeOf(r, 'fireball').step, 2);
});

test('a short new swing does not take back the progress of the two before it', () => {
  const r = rig();
  range(0, 400, 100).forEach((time) => r.at(time, around(0)));
  [0.8, -0.9, -0.25].forEach((arc, i) => r.at(500 + 100 * i, around(arc)));
  close(activeOf(r, 'fireball').stroke, 0.85, 'swings of 0.7 and 1.5, then 0.45');
});

test('stroking shows no progress when carried across or when the hands are too far apart', () => {
  for (const second of [around(0, { carry: 2 }), around(0, { gap: 3.8 })]) {
    const r = rig();
    range(0, 400, 100).forEach((time) => r.at(time, around(0)));
    r.at(500, around(1.5));
    close(activeOf(r, 'fireball').stroke, 0.5, 'before');
    r.at(600, second);
    assert.equal(activeOf(r, 'fireball').stroke, 0);
  }
});

// ---- a burning ball goes out ----

// Lit at 400 ms; the hands then keep where the last stroke left them. They last move "within the
// window" at 800 ms, so from there on the ball is untended.
function leftAlone() {
  const r = rig();
  ignite(r);
  r.held = { angle: -0.6 };
  r.until = (from, to) => feedPair(r, range(from, to, 100), r.held);
  r.until(500, 800);
  return r;
}

test('a ball left alone dies down and goes out after 2.5 s, without casting', () => {
  const r = leftAlone();
  let previous = 800;
  for (const [time, fade] of [[1300, 0], [1400, 0.05], [2300, 0.5], [3200, 0.95]]) {
    r.until(previous + 100, time);
    previous = time;
    close(activeOf(r, 'fireball').fade, fade, `${time} ms`);
    assert.equal(activeOf(r, 'fireball').step, 2);
  }
  close(activeOf(r, 'fireball').charge, 2800 / 3000, 'charging all along');
  r.until(3300, 3300);
  const entry = activeOf(r, 'fireball');
  assert.deepEqual([entry.step, entry.charge, entry.fade, entry.stroke], [1, 0, 0, 0]);
  r.until(3400, 6000);
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 1]);
  assert.equal(r.casts.length, 0);
  feedPair(r, [6100], { angle: 0.6 });
  feedPair(r, [6200], { angle: -0.6 });
  assert.equal(activeOf(r, 'fireball').step, 2);
  close(activeOf(r, 'fireball').charge, 0, 'from nothing');
  assert.equal(activeOf(r, 'fireball').fade, 0);
});

test('a stroke now and then keeps the ball alight, and it goes on growing', () => {
  const r = rig();
  ignite(r);
  tend(r, 400, 12000, 100);
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2]);
  assert.equal(activeOf(r, 'fireball').charge, 1);
});

test('it takes 0.6 palm around within 0.5 s to tend a ball', () => {
  for (const [palms, step] of [[0.56, 1], [0.64, 2]]) {
    const r = leftAlone();
    r.until(900, 2000);
    feedPair(r, range(2100, 3400, 100), { angle: -0.6 + palms / 2 });
    assert.equal(activeOf(r, 'fireball').step, step, `${palms} palms`);
  }
  // Turning steadily, in palms a second.
  for (const [rate, step] of [[1, 1], [1.4, 2]]) {
    const r = leftAlone();
    for (const time of range(900, 4500, 100)) {
      feedPair(r, [time], { angle: -0.6 + (rate * (time - 800)) / 2000 });
    }
    assert.equal(activeOf(r, 'fireball').step, step, `${rate} palms a second`);
  }
});

test('hands moving closer and apart do not tend a ball', () => {
  const r = leftAlone();
  for (const time of range(900, 3300, 100)) {
    feedPair(r, [time], { ...r.held, gap: time % 200 ? 2.5 : 1.5 });
  }
  assert.equal(activeOf(r, 'fireball').step, 1);
});

test('the ball does not go out while it is frozen', () => {
  const r = leftAlone();
  r.until(900, 3000);
  feedPair(r, range(3100, 3600, 100), { gap: 0.5 });
  r.until(3700, 3700);
  assert.equal(activeOf(r, 'fireball').step, 2);
  close(activeOf(r, 'fireball').fade, (2200 - 500) / 2000, 'as before');
});

// ---- foreshortened and briefly lost hands ----

test('hands with fingers forward hold a ball at the same distances', () => {
  const palms = { len: 0.55, width: 0.75 };
  for (const [gap, armed] of [[0.7, false], [0.9, true], [2.2, true], [3.4, true], [3.6, false]]) {
    const r = rig();
    r.pair(800, () => ({ gap, palms }));
    assert.equal(r.progress.length > 0, armed, `gap ${gap}`);
  }
});

for (const fps of [15, 30]) {
  for (const lost of [1, 2]) {
    test(`${fps} fps: a push right after ${lost} frames without a hand casts`, () => {
      const fire = rig({ fps });
      burn(fire, 1500);
      fire.run((lost * 1000) / fps, () => duo()[0]);
      fire.pair(150, (t) => ({ push: 1 + 0.4 * t }));
      assert.deepEqual(names(fire.casts), ['fireball']);
    });
  }
}

test('the past is kept through up to 220 ms without one hand', () => {
  for (const [gap, expected] of [[200, ['fireball']], [250, []]]) {
    const r = rig();
    ignite(r);
    feedPair(r, range(500, 1800, 100));
    [1850, 1900].forEach((time) => r.at(time, duo()[0]));
    feedPair(r, [1800 + gap, 1870 + gap], { push: 1.4 });
    assert.deepEqual(names(r.casts), expected, `${gap} ms`);
  }
});

// ---- the wind-up before a push ----

// A burning ball, with how to show its two hands.
const ARMED = {
  fireball: (fps) => {
    const r = rig({ fps });
    burn(r, 1500);
    return { r, hands: duo, show: r.pair };
  },
};
const misread = { shapes: ['fist', 'fist'] }; // fingers at the camera read as closed

for (const [spell, arm] of Object.entries(ARMED)) {
  for (const fps of [15, 30]) {
    test(`${fps} fps: ${spell}: a push right after 330 ms of misread hands casts`, () => {
      const { r, show } = arm(fps);
      show(330, () => misread);
      assert.equal(r.casts.length, 0);
      show(133, (t) => ({ push: 1 + 0.4 * t }));
      assert.deepEqual(names(r.casts), [spell]);
    });

    test(`${fps} fps: ${spell}: a push begun during the misread casts once readable`, () => {
      for (const grown of [0.2, 0.6]) {
        const { r, hands, show } = arm(fps);
        show(200, () => misread);
        show(133, (t) => ({ ...misread, push: 1 + grown * t }));
        assert.equal(r.casts.length, 0, 'not while misread');
        r.run(1000 / fps, () => hands({ push: 1.1 + grown }));
        assert.deepEqual(names(r.casts), [spell], `grown by ${grown}`);
      }
    });
  }

  test(`${spell}: a hand lost for 330 ms and found bigger does not cast`, () => {
    for (const before of [0, 200]) {
      const { r, hands, show } = arm(30);
      show(before, () => misread);
      r.run(330, () => hands()[0]);
      show(600, () => ({ push: 1.4 }));
      assert.equal(r.casts.length, 0, `misread for ${before} ms first`);
      assert.equal(r.engine.active()[0].spell, spell, 'still armed');
    }
  });

  test(`${spell}: after a long misread, a hand lost for 100 ms keeps the past`, () => {
    const { r, hands, show } = arm(30);
    show(330, () => misread);
    r.run(100, () => hands()[0]);
    show(100, () => ({ push: 1.4 }));
    assert.deepEqual(names(r.casts), [spell]);
  });
}

test('hands that met for 330 ms and come apart bigger do not cast', () => {
  const r = rig();
  burn(r, 1500);
  r.pair(330, () => ({ gap: 0.3 }));
  r.pair(600, () => ({ push: 1.4 }));
  assert.equal(r.casts.length, 0);
});

test('hands moved apart during a long misread are not read as flung apart', () => {
  const r = rig();
  burn(r, 1500);
  r.pair(330, () => misread);
  r.pair(600, () => ({ gap: 4.5 }));
  assert.equal(r.casts.length, 0);
});

test('the glow of a push eases over a long misread instead of staying', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  feedPair(r, [1900], { push: 1.11 });
  feedPair(r, range(1950, 2350, 50), { shapes: ['fist', 'fist'] });
  close(pushOf(r), 1, 'kept while frozen');
  feedPair(r, [2400]);
  assert.ok(pushOf(r) < 0.05, String(pushOf(r)));
});

test('the debug readout shows no rise in a frame that was not read', () => {
  const engine = createSpellEngine({ debug: true });
  const at = (time, options) => engine.update({ timestamp: time, aspect: WIDE, hands: duo(options) });
  for (const time of range(0, 1000, 100)) at(time);
  at(1033, { ...misread, push: 1.1 });
  at(1066, { ...misread, push: 1.2 });
  assert.equal(engine.debug().fireball.push.rising, false);
  at(1100, { push: 1.3 });
  assert.equal(engine.debug().fireball.push.rising, true);
});

test('real fists from the start never arm either spell, whatever they do', () => {
  for (const hands of [duo]) {
    const r = rig();
    r.run(800, () => hands(misread));
    r.run(1200, (t) => hands({ ...misread, angle: 0.8 * Math.sin(t * Math.PI * 4) }));
    r.run(330, () => hands(misread));
    r.run(200, (t) => hands({ ...misread, push: 1 + 0.8 * t }));
    r.run(500, () => hands({ ...misread, push: 1.8 }));
    assert.deepEqual(r.progress, []);
    assert.deepEqual(r.casts, []);
  }
});

// ---- which hand is which ----

test('a lost hand of a pair is replaced by the nearest new one', () => {
  for (const reversed of [false, true]) {
    const r = rig();
    ignite(r);
    const [left] = duo();
    range(500, 800, 100).forEach((time) => r.at(time, left));
    const near = duo({ gap: 2, x: 0.5 })[1];
    const far = duo({ gap: 6, x: 0.5 })[1];
    const strangers = reversed ? [far, near] : [near, far];
    r.at(900, left, strangers[0], { ...strangers[1], handedness: 'Left' });
    close(activeOf(r, 'fireball').radius, 0.2, 'radius');
  }
});

test('a pair being formed starts over when different hands appear', () => {
  const r = rig();
  feedPair(r, range(0, 300, 100), { x: 0.2, size: 0.1 });
  feedPair(r, range(400, 700, 100), { x: 0.8, size: 0.1 });
  assert.deepEqual(r.progress, []);
  feedPair(r, [800], { x: 0.8, size: 0.1 });
  assert.equal(r.progress[0].hand, '3+4');
});

test('a track too far off has no say in which copy of a new hand is kept', () => {
  const r = rig();
  const away = makeHand('open', { x: 0.15 });
  const large = makeHand('pinch', { x: 0.75, size: 0.26 });
  const small = makeHand('relaxed', { x: 0.75, size: 0.2, shift: 0.3 });
  r.at(0, away);
  r.at(50, away, large, small);
  r.at(200, away, large);
  assert.deepEqual(stepsOf(r.progress, 'lightning'), [1]);
});

test('a pinching copy is not preferred before lightning is armed', () => {
  const r = rig();
  r.at(0, makeHand('pinch'));
  r.at(100, makeHand('pinch'), makeHand('open', { shift: 0.4 }));
  r.at(200, makeHand('pinch', { shift: 0.4 }), makeHand('open', { shift: 0.8 }));
  r.at(250, makeHand('pinch', { shift: 0.8 }));
  assert.deepEqual(r.progress, []);
});

// ---- how soon a push casts ----

const easeOut = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3; // a thrust: fast, then slowing
const PHASES = [0.03, 0.25, 0.5, 0.75, 0.97]; // where the push begins between two frames

// Arms the spell, holds it at the frame rate, then grows the hands to `grow` times over `ms` along
// `curve`. Returns how long after the start of the push it was cast, or null.
function thrustDelay(spell, { grow, ms, fps, phase, curve = easeOut }) {
  const r = rig({ fps });
  const dt = 1000 / fps;
  const hands = duo;
  ignite(r);
  let time = 400;
  while (time < 1500) r.at((time += dt), hands());
  const start = time + phase * dt;
  while (!r.casts.length && time < start + ms + 600) {
    time += dt;
    const t = Math.min(1, Math.max(0, (time - start) / ms));
    r.at(time, hands({ push: 1 + (grow - 1) * curve(t) }));
  }
  return r.casts.length ? r.casts[0].timestamp - start : null;
}

for (const spell of ['fireball']) {
  for (const [fps, within] of [[30, 100], [15, 170]]) {
    test(`${fps} fps: a push casts ${spell} within ${within} ms, before the push is over`, () => {
      for (const grow of [1.3, 1.5, 1.8]) {
        for (const ms of [250, 400]) {
          for (const phase of PHASES) {
            const delay = thrustDelay(spell, { grow, ms, fps, phase });
            const what = `${grow}× over ${ms} ms, phase ${phase}: ${delay} ms`;
            assert.ok(delay !== null && delay <= within && delay < ms, what);
          }
        }
      }
    });
  }
}

test('leaning in slowly casts nothing', () => {
  const linear = (t) => t;
  const smooth = (t) => t * t * (3 - 2 * t);
  for (const spell of ['fireball']) {
    for (const [curve, durations] of [[linear, [600, 800, 1000]], [smooth, [800, 1000]]]) {
      for (const ms of durations) {
        for (const fps of [10, 15, 30]) {
          for (const phase of PHASES) {
            const delay = thrustDelay(spell, { grow: 1.3, ms, fps, phase, curve });
            assert.equal(delay, null, `${spell} ${ms} ms, ${fps} fps, phase ${phase}`);
          }
        }
      }
    }
  }
});

// A burning ball, held until 1800, then one frame every 1/30 s with each of `sizes`: a number for
// both hands, or one for each. Returns which of those frames cast, counting from 1, or null.
function castsAt(sizes) {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  let cast = null;
  sizes.forEach((size, i) => {
    r.at(1800 + (1000 / 30) * (i + 1), duo({ grow: [size].flat().length > 1 ? size : [size, size] }));
    if (r.casts.length) cast ??= i + 1;
  });
  return cast;
}

test('a push casts from 1.11 times the size, growing over two frames', () => {
  assert.equal(castsAt([1.05, 1.105, 1.105, 1.105]), null);
  assert.equal(castsAt([1.06, 1.115, 1.115, 1.115]), 2);
});

test('a push has to grow by 0.8 of the size a second, in every one of its frames', () => {
  assert.equal(castsAt([1.09, 1.115, 1.115]), null, '0.75 a second');
  assert.equal(castsAt([1.09, 1.119, 1.119]), 2, '0.87 a second');
});

test('one noisy frame at 30 fps casts nothing, nor do two that are not in a row', () => {
  assert.equal(castsAt([1.2, 1, 1, 1]), null);
  assert.equal(castsAt([1.15, 1.15, 1.15]), null);
  assert.equal(castsAt([1.06, 1.06, 1.13, 1.13]), null);
});

test('one hand starting a push casts nothing, even beside a hand that is already nearer', () => {
  assert.equal(castsAt([[1.06, 1], [1.13, 1], [1.2, 1]]), null);
  assert.equal(castsAt([[1.15, 1.06], [1.15, 1.13]]), null);
  assert.equal(castsAt([[1.06, 1.15], [1.13, 1.15]]), null);
});

test('10 fps: a large jump between two frames casts at once', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  feedPair(r, [1900], { push: 1.4 });
  assert.equal(r.casts[0]?.timestamp, 1900);
});

test('a push begun before the charge is ready fizzles, though it goes on past that', () => {
  // Burning from 400, ready at 760; the hands keep growing across that.
  const r = rig();
  ignite(r);
  for (const [time, push] of [[500, 1], [600, 1], [700, 1.15], [733, 1.22], [766, 1.29]]) {
    feedPair(r, [time], { push });
  }
  assert.equal(r.casts.length, 0);
  assert.deepEqual(names(r.fizzles), ['fireball']);
});

// ---- a push that comes too soon ----

test('a push at a ball only held drops it, with one fizzle and no cast', () => {
  for (const fps of [10, 15, 30]) {
    const r = rig({ fps });
    r.pair(800);
    r.pair(200, (t) => ({ push: 1 + 0.4 * t }));
    r.pair(500, () => ({ push: 1.4 }));
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0], `${fps} fps`);
    assert.equal(r.casts.length, 0);
    assert.equal(r.fizzles.length, 1);
    const [{ spell, lit, charge, origin }] = r.fizzles;
    assert.deepEqual([spell, lit, charge], ['fireball', false, 0]);
    close(origin.y, 0.5, 'where the ball was');
    assert.deepEqual(r.engine.active(), []);
  }
});

test('a push at a ball with a charge of 0.05 drops it', () => {
  const r = rig();
  ignite(r);
  feedPair(r, [450]);
  feedPair(r, [550], { push: 1.4 });
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 2, 0]);
  assert.equal(r.casts.length, 0);
  assert.equal(r.fizzles.length, 1);
  assert.equal(r.fizzles[0].lit, true);
  close(r.fizzles[0].charge, 0.05, 'charge');
});

// A held ball pushed too soon, the hands still forward.
function fizzled() {
  const r = rig();
  r.pair(800);
  r.pair(150, (t) => ({ push: 1 + 0.4 * t }));
  assert.equal(r.fizzles.length, 1);
  return r;
}

test('after a fizzle, hands staying forward begin nothing, even stroking', () => {
  const r = fizzled();
  r.pair(2000, () => ({ push: 1.4 }));
  r.pair(2000, (t) => ({ push: 1.4, angle: 0.8 * Math.sin(t * Math.PI * 8) }));
  r.pair(500, () => ({ push: 1.13 }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0]);
  assert.deepEqual(r.engine.active(), []);
  assert.equal(r.fizzles.length, 1);
});

test('after a fizzle, hands drawn back hold, stroke and throw as before', () => {
  for (const back of [1.09, 1]) {
    const r = fizzled();
    r.pair(1500, () => ({ push: back }));
    burn(r, 1800, { push: back });
    r.pair(150, (t) => ({ push: back * (1 + 0.4 * t) }));
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0, 1, 2, 0], `${back}`);
    assert.deepEqual(names(r.casts), ['fireball']);
    assert.equal(r.fizzles.length, 1);
  }
});

test('one hand drawn back is not enough', () => {
  const r = fizzled();
  r.pair(800, () => ({ grow: [1.4, 1] }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0]);
});

test('after a fizzle, hands taken away for over 300 ms may begin anywhere', () => {
  for (const hands of [() => [], () => duo()[0]]) {
    for (const [away, steps] of [[250, [1, 0]], [400, [1, 0, 1]]]) {
      const r = fizzled();
      r.run(away, hands);
      r.pair(600, () => ({ push: 1.4 }));
      assert.deepEqual(stepsOf(r.progress, 'fireball'), steps, `${away} ms`);
    }
  }
});

test('reset forgets a fizzle', () => {
  const r = fizzled();
  r.engine.reset();
  r.pair(600, () => ({ push: 1.4 }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0, 1]);
});

test('pushing again and again without stroking never lights a ball', () => {
  const r = rig();
  for (let i = 0; i < 5; i++) {
    r.pair(700);
    r.pair(200, (t) => ({ push: 1 + 0.5 * t }));
    r.pair(200, (t) => ({ push: 1.5 - 0.5 * t }));
  }
  assert.ok(!stepsOf(r.progress, 'fireball').includes(2));
  assert.equal(r.casts.length, 0);
});

test('wobble, a slow lean-in and one hand alone do not drop a ball not yet ready', () => {
  for (const [name, hands] of [
    ['wobble', (t) => ({ push: 1 + 0.04 * Math.sin(t * 60) })],
    ['lean-in', (t) => ({ push: 1 + 0.4 * t })],
    ['one hand', (t) => ({ grow: [1 + 0.5 * Math.min(1, 10 * t), 1] })],
  ]) {
    const r = rig();
    r.pair(800);
    r.pair(2000, hands);
    assert.deepEqual(stepsOf(r.progress, 'fireball'), [1], name);
    assert.equal(r.fizzles.length, 0, name);
  }
});

test('hands of unlike size are back when the larger one is', () => {
  const r = rig();
  const grow = [1, 0.8];
  r.pair(800, () => ({ grow }));
  r.pair(150, (t) => ({ grow, push: 1 + 0.4 * t }));
  r.pair(600, () => ({ grow }));
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0, 1]);
});

test('a slow frame long after a lost one does not forget the past', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 900, 100));
  r.at(1000, duo()[0]);
  feedPair(r, range(1100, 1800, 100));
  feedPair(r, [2100], { push: 1.4 }); // 300 ms after the frame before
  feedPair(r, [2200], { push: 1.4 });
  assert.deepEqual(names(r.casts), ['fireball']);
});

test('the glow of a push shows right after a long misread', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  feedPair(r, range(1850, 2150, 50), { shapes: ['fist', 'fist'] });
  feedPair(r, [2200], { push: 1.075 });
  close(pushOf(r), 0.5, 'half way');
});

test('the debug readout says that a fizzle is waiting for the hands to come back', () => {
  const engine = createSpellEngine({ debug: true });
  const at = (time, options) => engine.update({ timestamp: time, aspect: WIDE, hands: duo(options) });
  for (const time of range(0, 800, 100)) at(time);
  at(900, { push: 1.4 });
  at(1000, { push: 1.4 });
  assert.match(engine.debug().fireball.reasons.join('; '), /fizzled: waiting for the hands/);
});

// ---- how far a push has got, for the look ----

const pushOf = (r, spell = 'fireball') => activeOf(r, spell).push;

test('push goes from 0 at 1.04 times the size to 1 at 1.11', () => {
  for (const spell of ['fireball']) {
    const r = rig();
    const hands = duo;
    ignite(r);
    range(500, 1800, 100).forEach((time) => r.at(time, hands()));
    assert.equal(pushOf(r, spell), 0, 'at rest');
    r.at(1900, hands({ push: 1.035 }));
    assert.equal(pushOf(r, spell), 0, 'wobble');
    r.at(2000, hands({ push: 1.075 }));
    close(pushOf(r, spell), 0.5, 'half way');
    r.at(2100, hands({ push: 1.11 }));
    close(pushOf(r, spell), 1, 'at the threshold');
    assert.equal(r.casts.length, 0);
  }
});

test('push rises at once and eases back, down to 0', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  feedPair(r, [1900], { push: 1.11 });
  close(pushOf(r), 1, 'at once');
  feedPair(r, [1990]);
  close(pushOf(r), Math.exp(-1), '90 ms later');
  feedPair(r, range(2000, 2600, 100));
  assert.equal(pushOf(r), 0);
});

test('push never falls while the hands keep coming closer', () => {
  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  const seen = range(1, 9, 1).map((i) => {
    feedPair(r, [1800 + (i * 1000) / 30], { push: 1 + 0.02 * i });
    return pushOf(r);
  });
  assert.equal(r.casts.length, 0);
  seen.forEach((push, i) => assert.ok(i === 0 || push >= seen[i - 1], String(seen)));
  assert.equal(seen[0], 0);
  assert.equal(seen.at(-1), 1);
});

test('push stays 0 through wobble of up to 4% in size, and for one hand alone', () => {
  const r = rig();
  ignite(r);
  const check = (time, options) => {
    feedPair(r, [time], options);
    assert.equal(pushOf(r), 0, `${time} ms`);
  };
  range(500, 1800, 100).forEach((time) => check(time));
  range(1833, 3000, 33).forEach((time, i) => check(time, { push: i % 2 ? 1.019 : 0.981 }));
  range(3100, 3400, 100).forEach((time) => check(time, { grow: [1.3, 1] }));
});

test('push is 0 while the ball is only held, and forgotten after a long interruption', () => {
  const held = rig();
  feedPair(held, range(0, 800, 100));
  feedPair(held, [900], { push: 1.11 });
  assert.equal(activeOf(held, 'fireball').step, 1);
  assert.equal(pushOf(held), 0);

  const r = rig();
  ignite(r);
  feedPair(r, range(500, 1800, 100));
  feedPair(r, [1900], { push: 1.11 });
  range(1950, 2150, 50).forEach((time) => r.at(time, duo()[0]));
  close(pushOf(r), 1, 'kept while frozen');
  feedPair(r, [2200]);
  assert.equal(pushOf(r), 0);
});

// ---- frost: wiggle, fist, open ----

const FIST = [100, 100, 100, 100];
const FLAT_HAND = [8, 10, 12, 18];
// Open fingers fluttering, each between 5 and 55 degrees at its own phase.
const flutter = (ms, { depth = 25, hz = 3 } = {}) =>
  [0, 1, 2, 3].map((i) => 30 + depth * Math.sin((ms / 1000) * hz * 2 * Math.PI + i * 1.7));

// A rig with one hand whose finger bends are set frame by frame.
function caster(options = {}) {
  const r = rig(options);
  const look = { handedness: options.handedness ?? 'Right', aspect: options.aspect ?? WIDE };
  let clock = 0;
  const dt = 1000 / (options.fps ?? 30);
  r.hand = (bends, more) => makeHand(bends, { ...look, ...more });
  r.wiggle = (ms, args, more) => r.run(ms, () => r.hand(flutter((clock += dt), args), more));
  r.hold = (ms, bends, more) => r.run(ms, () => r.hand(bends, more));
  r.fist = (ms = 250) => r.hold(ms, FIST);
  r.open = (ms = 200) => r.hold(ms, FLAT_HAND);
  r.frost = () => activeOf(r, 'frost');
  r.steps = () => stepsOf(r.progress, 'frost');
  r.whole = (ms = 1000) => {
    r.wiggle(ms);
    r.fist();
    r.open();
  };
  return r;
}

for (const fps of [15, 30]) {
  for (const handedness of ['Left', 'Right']) {
    test(`${fps} fps, ${handedness}: wiggle, fist, open casts frost once, from the palm`, () => {
      for (const aspect of [WIDE, 1 / WIDE]) {
        const r = caster({ fps, handedness, aspect });
        r.whole();
        r.open(600);
        assert.deepEqual(names(r.casts), ['frost']);
        assert.deepEqual(r.steps(), [1, 2, 0]);
        const [cast] = r.casts;
        assert.deepEqual(Object.keys(cast).sort(), [
          'charge',
          'hand',
          'handedness',
          'origin',
          'radius',
          'spell',
          'timestamp',
        ]);
        assert.equal(cast.handedness, handedness);
        assert.equal(cast.hand, 1);
        assert.deepEqual(cast.origin, palmOf(r.hand(FLAT_HAND)));
        if (aspect === WIDE) close(cast.radius, 0.8 * makeSize(r.hand(FLAT_HAND)), 'radius');
        assert.ok(cast.charge > 0.2 && cast.charge <= 0.4, `charge ${cast.charge}`);
        assert.equal(r.progress[0].steps, 3);
        assert.equal(r.fizzles.length, 0);
      }
    });
  }

  test(`${fps} fps: no wiggle, no frost`, () => {
    for (const still of [FLAT_HAND, FIST]) {
      const r = caster({ fps });
      r.hold(1500, still);
      r.fist();
      r.open(600);
      assert.deepEqual(r.progress, []);
      assert.deepEqual(r.casts, []);
    }
  });

  test(`${fps} fps: a wiggle without a fist casts nothing, and is forgotten`, () => {
    const r = caster({ fps });
    r.wiggle(1500);
    assert.deepEqual(r.steps(), [1]);
    r.open(1200);
    assert.deepEqual(r.steps(), [1, 0]);
    assert.deepEqual(r.casts, []);
  });

  test(`${fps} fps: a fist held 2 s is dropped, and opening it casts nothing`, () => {
    const r = caster({ fps });
    r.wiggle(1000);
    r.fist(2000);
    assert.deepEqual(r.steps(), [1, 2, 0]);
    r.open(600);
    r.fist(2000);
    r.open();
    assert.deepEqual(r.casts, []);
  });

  test(`${fps} fps: a fist 800 ms after the wiggling does not arm`, () => {
    for (const closing of [false, true]) {
      const r = caster({ fps });
      r.wiggle(1000);
      r.open(800);
      // Also when the fingers take their time to close.
      if (closing) r.run(200, (t) => r.hand([10, 10, 10, 10].map((bend) => bend + 90 * t)));
      r.fist();
      r.open(600);
      assert.deepEqual(r.casts, [], `closing ${closing}`);
      assert.ok(!r.steps().includes(2));
    }
  });

  test(`${fps} fps: a fist that uncurls slowly casts nothing`, () => {
    for (const ms of [600, 900]) {
      const r = caster({ fps });
      r.wiggle(1000);
      r.fist();
      r.run(ms, (t) => r.hand(FIST.map((bend) => bend + (10 - bend) * t)));
      r.open(600);
      assert.deepEqual(r.casts, [], `${ms} ms`);
      assert.deepEqual(r.steps(), [1, 2, 0]);
    }
  });

  test(`${fps} fps: a fist uncurling within 130 ms casts`, () => {
    const r = caster({ fps });
    r.wiggle(1000);
    r.fist();
    r.run(130, (t) => r.hand(FIST.map((bend) => bend + (10 - bend) * t)));
    r.open();
    assert.deepEqual(names(r.casts), ['frost']);
  });

  test(`${fps} fps: a still open hand with jitter for 5 s does nothing`, () => {
    const r = caster({ fps });
    let n = 0;
    // Up to 17 degrees from peak to peak, as the noisiest finger of the still stretches of the
    // recording of the user's own Frost.
    const noise = (i) => 8.5 * Math.sin(n * (2.3 + i) + i * i);
    let off = 0;
    r.run(5000, () => {
      n++;
      off = n % 2 ? 0.02 : -0.02;
      return r.hand([25, 25, 20, 30].map((bend, i) => bend + noise(i)), { shift: off });
    });
    r.fist();
    r.open();
    assert.deepEqual(r.progress, []);
    assert.deepEqual(r.casts, []);
  });

  test(`${fps} fps: a hand waving as a whole does nothing, fingers flapping or not`, () => {
    const r = caster({ fps });
    let ms = 0;
    r.run(4000, () => {
      ms += 1000 / fps;
      return r.hand(flutter(ms), { shift: 1.5 * Math.sin((ms / 1000) * 2 * Math.PI * 1.2) });
    });
    assert.deepEqual(r.progress, []);
  });

  test(`${fps} fps: opening and closing once is no wiggle`, () => {
    const r = caster({ fps });
    const curl = (from, to) => (t) => r.hand(from.map((bend, i) => bend + (to[i] - bend) * t));
    r.fist(500);
    r.run(300, curl(FIST, FLAT_HAND));
    r.open(400);
    r.run(300, curl(FLAT_HAND, FIST));
    r.fist(200);
    r.open();
    // Half closing once and opening again, too.
    r.run(300, curl(FLAT_HAND, [70, 70, 70, 70]));
    r.run(300, curl([70, 70, 70, 70], FLAT_HAND));
    r.open(300);
    assert.deepEqual(r.progress, []);
    assert.deepEqual(r.casts, []);
  });

  for (const lost of [1, 2]) {
    test(`${fps} fps: a hand lost for ${lost} frames while wiggling or in the fist still casts`, () => {
      const r = caster({ fps });
      r.wiggle(500);
      r.lose(lost);
      r.wiggle(500);
      r.fist(100);
      r.lose(lost);
      assert.equal(r.frost().frozen, true);
      r.fist(100);
      r.open();
      assert.deepEqual(names(r.casts), ['frost']);
      assert.deepEqual(r.steps(), [1, 2, 0]);
    });
  }
}

test('the charge grows with the time wiggled, full after 2.5 s', () => {
  const charges = [700, 1500, 2200, 4000].map((ms) => {
    const r = caster();
    r.whole(ms);
    assert.deepEqual(names(r.casts), ['frost'], `${ms} ms`);
    return r.casts[0].charge;
  });
  charges.forEach((charge, i) => assert.ok(i === 0 || charge > charges[i - 1], String(charges)));
  assert.equal(charges.at(-1), 1);
  // What is counted starts at the first turn of a finger and ends at the last wiggling frame.
  assert.ok(charges[1] > 1200 / 2500 && charges[1] <= 1500 / 2500, String(charges));
});

test('the charge is kept while the fist is held', () => {
  const r = caster();
  r.wiggle(1500);
  r.fist(200);
  const { charge } = r.frost();
  r.fist(1000);
  assert.equal(r.frost().charge, charge);
  r.open();
  assert.equal(r.casts[0].charge, charge);
});

// Two fingers in step, up and down every 200 ms; at 10 fps each turn is seen one frame later.
function beat(r, frames, { fingers = [1, 1, 0, 0], low = 10, high = 45 } = {}) {
  for (let i = 0; i < frames; i++) {
    r.frame(r.hand(fingers.map((moves) => (moves && i % 2 ? high : low))));
  }
}

test('wiggling takes two fingers, turning twice each, by more than 20 degrees', () => {
  for (const [what, options, expected] of [
    ['two fingers', {}, true],
    ['one finger', { fingers: [1, 0, 0, 0] }, false],
    ['swing of 21', { low: 10, high: 31 }, true],
    ['swing of 19', { low: 10, high: 29 }, false],
  ]) {
    const r = caster({ fps: 10 });
    beat(r, 12, options);
    assert.equal(r.steps().length > 0, expected, what);
  }
});

test('a finger has to turn twice within 900 ms', () => {
  for (const [every, expected] of [[800, true], [1000, false]]) {
    const r = caster({ fps: 10 });
    for (let i = 0; i < 50; i++) {
      // Two pairs of fingers, half a period apart, so that there is never a long pause.
      const [one, other] = [0, every / 2].map((late) => (Math.floor((i * 100 + late) / every) % 2 ? 45 : 10));
      r.frame(r.hand([one, one, other, other]));
    }
    assert.equal(r.steps().includes(1), expected, `a turn every ${every} ms`);
  }
});

test('it takes 400 ms of wiggling to show, and to cast', () => {
  for (const [frames, shown] of [[5, false], [6, true]]) {
    const r = caster({ fps: 10 });
    beat(r, frames);
    assert.equal(r.steps().length > 0, shown, `${frames} frames`);
    r.hold(300, FIST);
    r.hold(200, FLAT_HAND);
    assert.deepEqual(names(r.casts), shown ? ['frost'] : [], `${frames} frames`);
  }
});

test('wiggling takes an open hand: three fingers out on average', () => {
  for (const [bends, expected] of [
    [(up) => [up, up, 5, 5], true],
    [(up) => [up, up, 70, 5], true],
    [(up) => [up, up, 70, 70], false],
  ]) {
    const r = caster({ fps: 10 });
    for (let i = 0; i < 20; i++) r.frame(r.hand(bends(i % 2 ? 45 : 10)));
    assert.equal(r.steps().length > 0, expected, String(bends(45)));
  }
});

test('the palm may travel half a palm in half a second while wiggling, no more', () => {
  for (const size of [0.2, 0.35]) {
    for (const [palms, expected] of [[0.4, true], [0.65, false]]) {
      const r = caster({ fps: 10 });
      for (let i = 0; i < 20; i++) {
        const bend = i % 2 ? 45 : 10;
        r.frame(r.hand([bend, bend, 5, 5], { size, shift: i % 4 < 2 ? 0 : palms }));
      }
      assert.equal(r.steps().length > 0, expected, `${palms} palms, size ${size}`);
    }
  }
});

test('a move more than half a second old does not count against the wiggling', () => {
  const r = caster({ fps: 10 });
  r.frame(r.hand([10, 10, 10, 10], { shift: 1.5 }));
  beat(r, 6);
  assert.deepEqual(r.steps(), [1]);
});

test('the fist has to close within 500 ms of the last wiggling', () => {
  // The last turn is seen in the 12th frame; the wiggling lasts 250 ms past it.
  for (const [wait, expected] of [[600, ['frost']], [700, []]]) {
    const r = caster({ fps: 10 });
    beat(r, 12);
    r.hold(wait, [45, 45, 10, 10]);
    r.hold(300, FIST);
    r.hold(200, FLAT_HAND);
    assert.deepEqual(names(r.casts), expected, `${wait} ms`);
  }
});

test('the fist has to open within 1.5 s of closing', () => {
  for (const [held, expected] of [[1500, ['frost']], [1600, []]]) {
    const r = caster({ fps: 10 });
    r.wiggle(1000);
    r.hold(held, FIST);
    r.open(200);
    assert.deepEqual(names(r.casts), expected, `${held} ms`);
  }
});

test('a fist takes 60 ms of closed frames', () => {
  for (const [frames, casts] of [[1, 0], [2, 0], [3, 1]]) {
    const r = caster();
    r.wiggle(700);
    r.hold((frames * 1000) / 30, FIST);
    r.open(200);
    assert.equal(r.casts.length, casts, `${frames} frames`);
  }
});

test('open means all four fingers out, opened wide, within 220 ms of the fist', () => {
  for (const [bends, ms, expected] of [
    [[33, 33, 33, 33], 100, ['frost']],
    [[40, 40, 40, 40], 100, []],
    [[10, 10, 10, 60], 100, []],
    [FLAT_HAND, 200, ['frost']],
    [FLAT_HAND, 240, []],
  ]) {
    const r = caster();
    r.wiggle(1000);
    r.fist(133);
    r.at(r.now() + ms, r.hand(bends));
    assert.deepEqual(names(r.casts), expected, `${bends} after ${ms} ms`);
  }
});

test('a half open frame on the way does not lose the fist', () => {
  const r = caster();
  r.wiggle(1000);
  r.fist();
  r.hold(100, [60, 60, 60, 60]);
  r.open();
  assert.deepEqual(names(r.casts), ['frost']);
});

test('active() shows the gathering round the hand, then the fist', () => {
  const r = caster();
  r.wiggle(1000);
  let entry = r.frost();
  assert.deepEqual(Object.keys(entry).sort(), [
    'charge',
    'frozen',
    'hand',
    'point',
    'radius',
    'spell',
    'step',
    'tips',
  ]);
  assert.deepEqual([entry.step, entry.hand, entry.frozen], [1, 1, false]);
  assert.deepEqual(entry.point, palmOf(r.hand(FLAT_HAND)));
  assert.equal(entry.tips.length, 5);
  close(entry.radius, 0.8 * makeSize(r.hand(FLAT_HAND)), 'radius');
  assert.ok(entry.charge > 0.2 && entry.charge < 0.4, `${entry.charge}`);
  r.fist();
  entry = r.frost();
  assert.equal(entry.step, 2);
  r.lose(6);
  assert.equal(r.frost(), undefined, 'not seen for too long');
});

test('a hand that leaves, and reset, forget the frost', () => {
  for (const forget of [(r) => r.lose(12), (r) => r.engine.reset()]) {
    const r = caster();
    r.wiggle(1000);
    r.fist();
    forget(r);
    assert.deepEqual(r.steps(), [1, 2, 0]);
    assert.deepEqual(r.engine.active(), []);
    r.open();
    assert.deepEqual(r.casts, []);
  }
});

test('frost cools a hand down for 900 ms', () => {
  for (const [rest, casts] of [[0, 1], [900, 2]]) {
    const r = caster();
    r.whole();
    const at = r.casts[0].timestamp;
    r.open(rest);
    // A short wiggle: within the cooldown, it is not even shown.
    r.wiggle(rest ? 800 : 600);
    if (!rest) assert.deepEqual(r.steps(), [1, 2, 0]);
    r.fist(150);
    r.open();
    assert.equal(r.casts.length, casts, `${rest} ms`);
    assert.ok(r.casts.length < 2 || r.casts[1].timestamp - at >= 900);
  }
});

test('two hands can each make frost', () => {
  const r = caster();
  const both = (bends, shifted) => [
    r.hand(bends, { x: 0.25 }),
    makeHand(shifted, { x: 0.8, handedness: 'Left' }),
  ];
  let ms = 0;
  r.run(1000, () => both(flutter((ms += 1000 / 30)), flutter(ms + 111)));
  r.run(250, () => both(FIST, FIST));
  r.run(200, () => both(FLAT_HAND, FLAT_HAND));
  assert.deepEqual(names(r.casts), ['frost', 'frost']);
  assert.deepEqual(r.casts.map((cast) => cast.handedness).sort(), ['Left', 'Right']);
});

test('a pinching hand is not wiggling, and frost leaves lightning alone', () => {
  const r = caster({ fps: 10 });
  for (let i = 0; i < 20; i++) {
    r.frame(makeHand([i % 2 ? 40 : 5, 170, 170, 170], { pinch: 0.1 }));
  }
  assert.deepEqual(r.steps(), []);
  assert.equal(lastStep(r.progress, 'lightning'), 1);
});

// ---- frost beside a ball ----

// Two hands around a ball; the first one's fingers are set by `bends`.
function withOther(r, ms, bends, { second = 'relaxed', gap = 2 } = {}) {
  let elapsed = 0;
  r.run(ms, () => duo({ gap, shapes: [bends((elapsed += 1000 / 30)), second] }));
}

test('a wiggling hand is taken out of a held ball, and frost casts beside the other hand', () => {
  const r = rig();
  r.pair(600);
  assert.equal(activeOf(r, 'fireball').step, 1);
  withOther(r, 2000, flutter);
  // Dropped once, and not held again while the hand goes on wiggling.
  assert.deepEqual(stepsOf(r.progress, 'fireball'), [1, 0]);
  assert.equal(activeOf(r, 'fireball'), undefined);
  assert.equal(activeOf(r, 'frost').step, 1);
  withOther(r, 250, () => FIST);
  withOther(r, 200, () => FLAT_HAND);
  assert.deepEqual(names(r.casts), ['frost']);
});

test('the hands of a burning ball are not read for frost', () => {
  const r = rig();
  burn(r, 600);
  withOther(r, 1500, flutter);
  assert.deepEqual(stepsOf(r.progress, 'frost'), []);
  assert.equal(activeOf(r, 'fireball').step, 2);
});

test('the hands of a wiggling pair make no ball', () => {
  const r = rig();
  let elapsed = 0;
  r.run(2000, () => duo({ shapes: [flutter((elapsed += 1000 / 30)), flutter(elapsed + 100)] }));
  assert.equal(lastStep(r.progress, 'fireball') ?? 0, 0);
  assert.deepEqual(r.engine.active().map((entry) => entry.spell), ['frost', 'frost']);
});

test('the debug readout follows frost, and says why it does not get on', () => {
  const engine = createSpellEngine({ debug: true });
  let time = 0;
  const show = (ms, bends) => {
    for (let i = 0; i < ms / 100; i++) {
      time += 100;
      engine.update({ timestamp: time, aspect: WIDE, hands: [makeHand(bends(i))] });
    }
    return engine.debug().frost[0];
  };
  assert.match(show(500, () => FLAT_HAND).reason, /fingers wiggling 0 < 2/);
  assert.match(show(300, () => FIST).reason, /fist without wiggling/);
  const wiggling = show(1200, (i) => (i % 2 ? [45, 45, 10, 10] : [10, 10, 10, 10]));
  assert.deepEqual([wiggling.step, wiggling.score >= 2, wiggling.fingers], [1, true, 2]);
  assert.match(wiggling.reason, /close the hand/);
  const fist = show(400, () => FIST);
  assert.deepEqual([fist.step, fist.fist, fist.sinceFist], [2, true, 300]);
  assert.match(show(1500, () => FIST).reason, /dropped: fist held too long/);
  assert.match(show(1600, () => FIST).reason, /fist without wiggling/);
});

// ---- the pinch and its release ----

// A pinching hand at [right, down] in palms; `more` sets its gap or shape.
const held = ([shift, drop], { shape = 'pinch', ...more } = {}) =>
  makeHand(shape, { shift, drop, ...more });
const END = Z.at(-1);

// A rig with the Z drawn and the pinch still closed.
function drawn(options) {
  const r = rig(options);
  r.show(300, 'pinch');
  r.draw(Z);
  return r;
}

for (const fps of [15, 30]) {
  test(`${fps} fps: nothing casts until the pinch opens, then at once, along the whole Z`, () => {
    for (const points of [Z, mirrored(Z)]) {
      for (const handedness of ['Left', 'Right']) {
        const r = rig({ fps });
        r.show(300, 'pinch', { handedness });
        r.draw(points, { handedness });
        assert.equal(r.casts.length, 0);
        const entry = activeOf(r, 'lightning');
        assert.deepEqual([entry.ready, entry.step], [true, 3]);
        r.release();
        assert.deepEqual(names(r.casts), ['lightning']);
        const [cast] = r.casts;
        assert.equal(cast.timestamp, r.now());
        const keys = ['hand', 'handedness', 'origin', 'path', 'spell', 'timestamp'];
        assert.deepEqual(Object.keys(cast).sort(), keys);
        assert.equal(cast.path.length, 4);
        points.forEach(([shift, drop], i) => {
          const corner = pinchOf(held([shift, drop]));
          // A stroke begins at the last sample within a quarter palm of where it set off.
          assert.ok(Math.abs(cast.path[i].x - corner.x) < 0.03, `corner ${i} x`);
          assert.ok(Math.abs(cast.path[i].y - corner.y) < 0.03, `corner ${i} y`);
        });
        // Where the pinch was last closed, not where the fingers went.
        assert.deepEqual(cast.origin, cast.path.at(-1));
        close(cast.origin.x, pinchOf(held(points.at(-1))).x, 'origin');
      }
    }
  });

  test(`${fps} fps: the pinch misread for two frames in the middle of a stroke still casts`, () => {
    for (const bad of [{ pinch: 0.45 }, { pinch: 1.1 }, { shape: 'fist', pinch: 0.1 }]) {
      for (const frames of [1, 2]) {
        const r = rig({ fps });
        r.show(300, 'pinch');
        r.draw([Z[0], Z[1], [0.65, 0.45]]);
        for (let i = 0; i < frames; i++) r.frame(held([0.65, 0.45], bad));
        r.strike([[0.65, 0.45], Z[2], Z[3]]);
        assert.deepEqual(names(r.casts), ['lightning'], `${frames} × ${JSON.stringify(bad)}`);
      }
    }
  });
}

test('opening the pinch before the Z is complete casts nothing and drops to 0', () => {
  for (const legs of [1, 2, 3]) {
    const r = rig();
    r.show(300, 'pinch');
    r.draw(Z.slice(0, legs));
    const [shift, drop] = Z[legs - 1];
    r.show(200, 'pinch', { shift, drop, pinch: 1.1 });
    assert.equal(lastStep(r.progress, 'lightning'), 0, `after ${legs - 1} strokes`);
    r.draw(Z.slice(legs - 1), { pinch: 1.1 });
    r.incomplete();
  }
});

test('a pinch held closed after the Z casts nothing, and the Z drops after 700 ms', () => {
  const r = drawn();
  r.show(600, 'pinch', { shift: 1.3, drop: 0.9 });
  assert.equal(activeOf(r, 'lightning').ready, true);
  r.show(1400, 'pinch', { shift: 1.3, drop: 0.9 });
  assert.ok(stepsOf(r.progress, 'lightning').includes(0));
  assert.equal(activeOf(r, 'lightning').ready, false);
  r.release();
  assert.equal(r.casts.length, 0);
});

test('the release may come 660 ms after the last stroke stops, not 760 ms', () => {
  // Frames every 20 ms; the last stroke stops where it is completed or a little after.
  for (const [wait, casts] of [[640, 1], [760, 0]]) {
    const r = drawn({ fps: 50 });
    r.show(wait, 'pinch', { shift: 1.3, drop: 0.9 });
    r.release();
    assert.equal(r.casts.length, casts, `${wait} ms`);
  }
});

test('the last stroke may go on after it is complete, and the wait starts again with it', () => {
  const r = drawn();
  r.draw([END, [2.5, 0.9]], { ms: 500 });
  r.show(500, 'pinch', { shift: 2.5, drop: 0.9 });
  r.release();
  assert.deepEqual(names(r.casts), ['lightning']);
  close(r.casts[0].origin.x, pinchOf(held([2.5, 0.9])).x, 'the end goes with it');
  assert.equal(r.casts[0].path.length, 4);
});

test('going on by less than a tenth of a palm does not start the wait again', () => {
  for (const [on, casts] of [[0.06, 0], [0.2, 1]]) {
    const r = drawn();
    r.show(500, 'pinch', { shift: 1.3, drop: 0.9 });
    r.show(350, 'pinch', { shift: 1.3 + on, drop: 0.9 });
    r.release({ shift: 1.3 + on });
    assert.equal(r.casts.length, casts, `${on} palm`);
  }
});

test('turning back by more than a quarter palm after the Z drops it', () => {
  for (const [back, casts] of [[0.15, 1], [0.35, 0]]) {
    const r = drawn();
    r.draw([END, [1.3 - back, 0.9]], { ms: 100 });
    r.release();
    assert.equal(r.casts.length, casts, `back ${back}`);
  }
});

test('the release has to come within 1.8 s of the start of the Z', () => {
  for (const [wait, casts] of [[150, 1], [450, 0]]) {
    const r = rig();
    r.show(300, 'pinch');
    r.draw(Z, { ms: 500 });
    r.show(wait, 'pinch', { shift: 1.3, drop: 0.9 });
    r.release();
    assert.equal(r.casts.length, casts, `${wait} ms`);
  }
});

test('the pinch has to snap open: within 200 ms of being closed', () => {
  for (const [gap, casts] of [[190, 1], [210, 0]]) {
    const r = drawn();
    const last = r.now();
    for (let at = last + 40; at < last + gap; at += 40) r.at(at, held(END, { pinch: 0.45 }));
    r.at(last + gap, held(END, { pinch: 1.1 }));
    assert.equal(r.casts.length, casts, `${gap} ms`);
  }
});

test('a pinch eased open over 600 ms casts nothing, over 150 ms it casts', () => {
  for (const [ms, casts] of [[150, 1], [600, 0]]) {
    const r = drawn();
    r.run(ms, (t) => held(END, { pinch: 0.1 + 0.9 * t }));
    assert.equal(r.casts.length, casts, `${ms} ms`);
  }
});

test('the hand lost for two frames, in a stroke or just before the release, still casts', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 3));
  r.lose(2);
  r.draw(Z.slice(2));
  r.lose(2);
  r.release();
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('closed is a gap up to 0.3 palm, open from 0.6', () => {
  for (const [pinch, step] of [[0.29, 1], [0.31, undefined]]) {
    const r = rig();
    r.show(300, 'pinch', { pinch });
    assert.equal(lastStep(r.progress, 'lightning'), step, `${pinch}`);
  }
  for (const [pinch, casts] of [[0.59, 0], [0.61, 1]]) {
    const r = drawn();
    r.frame(held(END, { pinch }));
    assert.equal(r.casts.length, casts, `${pinch}`);
  }
});

test('a pinch that loosens to 0.55 palm in the middle of the Z stays a pinch', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 2));
  r.draw(Z.slice(1, 3), { pinch: 0.55 });
  r.strike(Z.slice(2));
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a pinch has its index bent 70° at most, so a fist with its tips together is none', () => {
  for (const [bend, step] of [[69, 1], [71, undefined]]) {
    const r = rig();
    r.show(300, [bend, 120, 115, 110], { pinch: 0.1 });
    assert.equal(lastStep(r.progress, 'lightning'), step, `${bend}°`);
  }
  const fist = rig();
  fist.show(300, 'fist', { pinch: 0.1 });
  fist.draw(Z, { shape: 'fist', pinch: 0.1 });
  fist.show(100, 'open', { shift: 1.3, drop: 0.9 });
  assert.deepEqual([fist.progress, fist.casts], [[], []]);
});

test('a pinch closed into a fist in the middle of the Z is given up', () => {
  const r = rig();
  r.show(300, 'pinch');
  r.draw(Z.slice(0, 2));
  r.draw(Z.slice(1), { shape: 'fist', pinch: 0.1 });
  r.incomplete();
});

test('a pinch with the other fingers straight casts too', () => {
  const r = rig();
  r.show(300, OK, { pinch: 0.1 });
  r.draw(Z, { shape: OK, pinch: 0.1 });
  r.frame(held(END, { shape: OK, pinch: 1.1 }));
  assert.deepEqual(names(r.casts), ['lightning']);
});

test('a Z drawn with a pointing finger or an open hand does nothing at all', () => {
  for (const shape of ['point', 'open', 'relaxed']) {
    const r = rig();
    r.show(300, shape);
    r.draw(Z, { shape });
    r.show(100, 'open', { shift: 1.3, drop: 0.9 });
    assert.deepEqual([r.progress, r.casts], [[], []], shape);
  }
});

test('the gap is measured in the tilt-proof palm, not in one foreshortened', () => {
  const r = rig();
  const tilted = () =>
    reshape(makeHand('pinch', { pinch: 0.25 }), { size: 0.2, aspect: WIDE, len: 0.45, width: 0.75 });
  r.run(300, tilted);
  assert.equal(lastStep(r.progress, 'lightning'), 1);
});

// ---- a pinch is no ball and no frost ----

test('a pinching hand holds no ball, even with its other fingers straight', () => {
  const engine = createSpellEngine({ debug: true });
  const progress = [];
  engine.onProgress((event) => progress.push(event));
  const hands = duo({ shapes: [OK, 'relaxed'] });
  const [a, b] = hands;
  // Its thumb brought to its index.
  a.landmarks[4] = { ...a.landmarks[8] };
  for (let time = 0; time <= 1000; time += 50) {
    engine.update({ timestamp: time, aspect: WIDE, hands: [a, b] });
  }
  assert.deepEqual(stepsOf(progress, 'fireball'), []);
  assert.ok(engine.debug().fireball.reasons.includes('hand A pinching'));
  assert.equal(engine.debug().hands[0].pinching, true);
});

// The other three fingers moving as for frost, the pinch closed or `pinch` apart.
function okFlutter(pinch) {
  const r = rig();
  let ms = 0;
  r.run(1500, () => makeHand([45, ...flutter((ms += 1000 / 30)).slice(1)], { pinch }));
  return r;
}

test('no frost starts with a pinching hand', () => {
  assert.deepEqual(stepsOf(okFlutter(0.1).progress, 'frost'), []);
  // The same fingers with the thumb away from the index gather it.
  assert.deepEqual(stepsOf(okFlutter(1.1).progress, 'frost'), [1]);
  // Nor while the pinch is made but loose.
  const r = rig();
  r.show(300, 'pinch');
  let ms = 0;
  r.run(1500, () => makeHand([45, ...flutter((ms += 1000 / 30)).slice(1)], { pinch: 0.45 }));
  assert.deepEqual(stepsOf(r.progress, 'frost'), []);
});

test('the open hand after a release begins nothing', () => {
  const r = drawn();
  r.release();
  const before = r.progress.length;
  r.show(800, 'open', { shift: 1.3, drop: 0.9 });
  assert.equal(r.progress.length, before);
  assert.deepEqual(names(r.casts), ['lightning']);
});

// ---- the debug readout of lightning ----

test('the debug readout follows lightning, and says why it does not get on', () => {
  const engine = createSpellEngine({ debug: true });
  let time = 0;
  const show = (ms, at, more) => {
    for (let i = 0; i < ms / 50; i++) {
      time += 50;
      engine.update({ timestamp: time, aspect: WIDE, hands: [held(at, more)] });
    }
    return engine.debug().lightning[0];
  };
  const move = (from, to) => {
    for (let i = 1; i <= 4; i++) {
      show(50, [from[0] + ((to[0] - from[0]) * i) / 4, from[1] + ((to[1] - from[1]) * i) / 4]);
    }
    return engine.debug().lightning[0];
  };
  const open = show(100, Z[0], { pinch: 1.1 });
  assert.deepEqual([open.pinch, open.step, open.reason], ['open', 0, 'pinch open']);
  assert.equal(show(100, Z[0], { pinch: 0.45 }).reason, 'pinch not closed');
  assert.equal(show(100, Z[0], { pinch: 0.45 }).pinch, 'between');
  assert.equal(show(50, Z[0], { shape: 'fist' }).reason, 'index curled');
  assert.equal(show(100, Z[0]).reason, 'hold the pinch');
  const armed = show(200, Z[0]);
  close(armed.gap, 0.1, 'gap');
  close(armed.bend, 40, 'bend');
  assert.deepEqual([armed.pinch, armed.step, armed.reason], ['closed', 1, 'draw the first stroke']);
  assert.equal(move(Z[0], Z[1]).reason, 'draw the next stroke');
  move(Z[1], Z[2]);
  const ready = move(Z[2], Z[3]);
  assert.deepEqual([ready.strokes, ready.ready, ready.reason], [2, true, 'open the pinch']);
  assert.ok(ready.sinceReady >= 0 && ready.sinceReady < 200);
  assert.equal(show(900, Z[3]).reason, 'dropped: not released in time');
  assert.equal(show(2000, Z[3]).reason, 'draw the first stroke');
  assert.equal(show(200, Z[3], { pinch: 1.1 }).reason, 'dropped: opened before the Z was done');
  show(2000, Z[0], { pinch: 1.1 });
  show(300, Z[0]);
  move(Z[0], Z[1]);
  move(Z[1], Z[2]);
  move(Z[2], Z[3]);
  assert.equal(show(50, Z[3], { pinch: 1.1 }).reason, 'cooldown after a cast');
});

test('a fist made of the pinch after the Z is no release', () => {
  const r = drawn();
  r.show(66, 'fist', { shift: 1.3, drop: 0.9, pinch: 0.45 });
  assert.equal(r.casts.length, 0);
});

test('the palm length is that of the latest pinching frames, however long the pinch was held', () => {
  const r = rig();
  r.show(2000, 'pinch', { size: 0.2 });
  r.show(500, 'pinch', { size: 0.3 });
  // 0.6 palm of the nearer hand, 0.9 of where it was.
  r.draw([[0, 0], [0.6, 0.3], [0, 0.6], [0.6, 0.9]], { size: 0.3 });
  r.incomplete();
});

test('pinches too short to arm leave nothing of their size behind', () => {
  const r = rig({ fps: 10 });
  for (let i = 0; i < 8; i++) {
    r.show(100, 'pinch', { size: 0.4 });
    r.show(300, 'open', { size: 0.4 });
  }
  // Armed, and at once a stroke that counts in palms of the hand as it is now.
  r.show(300, 'pinch');
  r.draw([[0, 0], [1.3, 0]], { ms: 100 });
  assert.equal(lastStep(r.progress, 'lightning'), 2);
});

test('of a pinched and an open copy, the pinched one is kept, so a lagging box casts nothing', () => {
  for (const reversed of [false, true]) {
    const r = drawn();
    const hands = [held(END), held([END[0] + 0.4, END[1]], { pinch: 1.1 })];
    r.frame(reversed ? hands.reverse() : hands);
    assert.equal(r.casts.length, 0);
  }
});

test('the frost readout says that a pinching hand is why nothing gathers', () => {
  const engine = createSpellEngine({ debug: true });
  for (let time = 0; time <= 300; time += 50) {
    engine.update({ timestamp: time, aspect: WIDE, hands: [makeHand(OK, { pinch: 0.1 })] });
  }
  assert.equal(engine.debug().frost[0].reason, 'pinching');
});
