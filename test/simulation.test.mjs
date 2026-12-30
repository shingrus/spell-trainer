// Hands in range that only move about: seeded smoothed random motion, to bound how often the
// engine takes it for a spell. The same seed gives the same frames on every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpellEngine } from '../js/spells.js';

const ASPECT = 16 / 9;
const SIZE = 0.2; // palm length, as a part of the frame height
const RUNS = 10; // of a minute each
const DEPTH = 0.15; // change of apparent size, as a part of the sideways motion
const PALM = [0, 5, 9, 13, 17];

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Sines of random frequency up to `hz`, with the given rms: a function of the time in seconds.
function motion(rand, rms, hz) {
  const parts = Array.from({ length: 8 }, () => ({
    frequency: (0.15 + 0.85 * rand()) * hz,
    phase: rand() * 2 * Math.PI,
  }));
  const at = (time) =>
    parts.reduce((sum, { frequency, phase }) => {
      return sum + Math.sin(2 * Math.PI * frequency * time + phase);
    }, 0);
  return (time) => (rms * at(time)) / Math.sqrt(parts.length / 2);
}

// A relaxed hand of palm length 1, around its palm centre.
function shape() {
  const world = [[0, 0], [0.02, -0.015], [0.035, -0.035], [0.055, -0.055], [0.07, -0.075]].map(
    ([x, y]) => ({ x, y, z: 0 }),
  );
  for (let finger = 0; finger < 4; finger++) {
    let point = { x: 0.025 - finger * 0.017, y: -0.09, z: 0 };
    world.push(point);
    const bend = (65 * Math.PI) / 180;
    for (const angle of [0, bend, bend]) {
      point = {
        x: point.x,
        y: point.y - 0.03 * Math.cos(angle),
        z: point.z - 0.03 * Math.sin(angle),
      };
      world.push(point);
    }
  }
  const palm = Math.hypot(0.008, 0.09);
  const centre = (axis) => PALM.reduce((sum, i) => sum + world[i][axis], 0) / PALM.length;
  const flat = world.map(({ x, y }) => ({
    x: (x - centre('x')) / palm,
    y: (y - centre('y')) / palm,
  }));
  return { world, flat };
}
const HAND = shape();

// `centre` in palms from the middle of the frame, `scale` of the apparent size.
const hand = ([x, y], scale, handedness) => ({
  handedness,
  worldLandmarks: HAND.world,
  landmarks: HAND.flat.map((point) => ({
    x: 0.5 + ((x + point.x * scale) * SIZE) / ASPECT,
    y: 0.5 + (y + point.y * scale) * SIZE,
    z: 0,
  })),
});

function gesture({ rms, hz, fps }) {
  let frames = 0;
  let lit = 0;
  let casts = 0;
  let frost = 0;
  for (let run = 0; run < RUNS; run++) {
    const rand = random(1000 + run);
    const engine = createSpellEngine();
    engine.onCast(() => casts++);
    engine.onProgress(({ spell }) => (frost += spell === 'frost'));
    const gap = 1.6 + 0.9 * rand();
    const tilt = (rand() - 0.5) / 2;
    const hands = [-1, 1].map((side) => ({
      side,
      x: motion(rand, rms, hz),
      y: motion(rand, rms, hz),
      depth: motion(rand, DEPTH * rms, hz),
    }));
    for (let i = 0; i < 60 * fps; i++) {
      const time = i / fps;
      const seen = hands.map(({ side, x, y, depth }, n) => {
        const centre = [
          ((side * gap) / 2) * Math.cos(tilt) + x(time),
          ((side * gap) / 2) * Math.sin(tilt) + y(time),
        ];
        return hand(centre, 1 + depth(time), ['Left', 'Right'][n]);
      });
      engine.update({ timestamp: 1000 * time, aspect: ASPECT, hands: seen });
      frames++;
      if (engine.active().some((entry) => entry.spell === 'fireball' && entry.step === 2)) lit++;
    }
  }
  return { lit: lit / frames, castsPerMinute: casts / RUNS, frost };
}

// name, rms in palms, bandwidth in Hz, largest share of the time lit
for (const [name, rms, hz, most] of [
  ['held still', 0, 1, 0],
  ['swaying', 0.08, 0.5, 0],
  ['typing', 0.1, 3, 0.05],
  ['talking calmly', 0.2, 1.2, 0.05],
  ['talking', 0.3, 1.5, 0.1],
  ['talking with lively hands', 0.5, 1.5, 0.15],
]) {
  test(`simulation: ${name} seldom lights or casts a fireball`, (t) => {
    for (const fps of [15, 30]) {
      const { lit, castsPerMinute, frost } = gesture({ rms, hz, fps });
      const measured = `${fps} fps: lit ${(100 * lit).toFixed(1)}%, ${castsPerMinute} casts a minute`;
      t.diagnostic(measured);
      assert.ok(lit <= most, measured);
      assert.ok(castsPerMinute <= 0.3, measured);
      assert.equal(frost, 0, `frost armed: ${measured}`);
    }
  });
}

test('simulation: unsteady stroking still lights the ball within 4 s', (t) => {
  const tries = 60;
  for (const degrees of [20, 29, 40]) {
    let lit = 0;
    for (let run = 0; run < tries; run++) {
      const rand = random(run * 7 + degrees);
      const engine = createSpellEngine();
      let burning = false;
      engine.onProgress(({ step }) => (burning ||= step === 2));
      const shake = [0, 1, 2, 3].map(() => motion(rand, 0.07, 2));
      const breathe = motion(rand, 0.2, 1);
      const gap = 1.7 + 0.6 * rand();
      const phase = rand() * 7;
      for (let i = 1; i <= 120; i++) {
        const time = i / 30;
        const angle = ((degrees * Math.PI) / 180) * Math.sin(2 * Math.PI * 0.8 * time + phase);
        const seen = [-1, 1].map((side, n) => {
          const radius = (side * (gap + breathe(time))) / 2;
          const centre = [
            radius * Math.cos(angle) + shake[2 * n](time),
            radius * Math.sin(angle) + shake[2 * n + 1](time),
          ];
          return hand(centre, 1, ['Left', 'Right'][n]);
        });
        engine.update({ timestamp: 1000 * time, aspect: ASPECT, hands: seen });
      }
      if (burning) lit++;
    }
    t.diagnostic(`±${degrees}°: ${lit} of ${tries}`);
    assert.ok(lit >= 0.9 * tries, `±${degrees}°: ${lit} of ${tries}`);
  }
});

const smooth = (t) => t * t * (3 - 2 * t);

// A ball is stroked alight, then the hands talk for 5 s. `depth` is the change of apparent size as
// a part of the sideways motion. Returns the share of episodes in which the ball was thrown.
function talkingWithBall({ rms, hz, depth, episodes = 200 }) {
  let thrown = 0;
  for (let episode = 0; episode < episodes; episode++) {
    const fps = episode % 2 ? 30 : 15;
    const rand = random(5000 + episode);
    const engine = createSpellEngine();
    let casts = 0;
    engine.onCast(() => casts++);
    let time = 0;
    const step = (seen) => {
      time += 1000 / fps;
      engine.update({ timestamp: time, aspect: ASPECT, hands: seen });
    };
    while (time < 2500) {
      const angle = time < 1200 ? 0.8 * Math.sin((time / 1200) * Math.PI * 4) : 0;
      step(
        [-1, 1].map((side, n) => {
          const centre = [side * Math.cos(angle), side * Math.sin(angle)];
          return hand(centre, 1, ['Left', 'Right'][n]);
        }),
      );
    }
    assert.equal(engine.active()[0]?.step, 2, `episode ${episode} burns`);
    const gap = 1.6 + 0.9 * rand();
    const hands = [-1, 1].map((side) => ({
      side,
      x: motion(rand, rms, hz),
      y: motion(rand, rms, hz),
      z: motion(rand, depth * rms, hz),
    }));
    const start = time;
    while (time - start < 5000 && !casts) {
      const t = (time - start) / 1000;
      const ramp = smooth(Math.min(1, t / 0.6)); // from the held ball into the talking
      step(
        hands.map(({ side, x, y, z }, n) => {
          const centre = [(side * (2 + (gap - 2) * ramp)) / 2 + ramp * x(t), ramp * y(t)];
          return hand(centre, 1 + ramp * z(t), ['Left', 'Right'][n]);
        }),
      );
    }
    if (casts) thrown++;
  }
  return thrown / episodes;
}

for (const [rms, hz, depth, most] of [
  [0.2, 1.2, DEPTH, 0.005],
  [0.3, 1.5, DEPTH, 0.005],
  [0.5, 1.5, DEPTH, 0.03],
  [0.2, 1.2, 2 * DEPTH, 0.005],
  [0.3, 1.5, 2 * DEPTH, 0.01],
]) {
  test(`simulation: a lit ball is seldom thrown by talking, rms ${rms}, depth ${depth}`, (t) => {
    const share = talkingWithBall({ rms, hz, depth });
    t.diagnostic(`thrown in ${(100 * share).toFixed(1)}% of episodes`);
    assert.ok(share <= most, `${share}`);
  });
}

// Frost is read from the fingers, so here they move too: each finger's bend wanders around a half
// open hand by `bend` degrees rms, up to `hz` times a second, while the hand moves as above.
function fingered(bends) {
  const world = HAND.world.map((point) => ({ ...point }));
  for (let finger = 0; finger < 4; finger++) {
    let point = world[5 + 4 * finger];
    const angle = (bends[finger] * Math.PI) / 180;
    for (const [joint, turn] of [0, angle, angle].entries()) {
      point = {
        x: point.x,
        y: point.y - 0.03 * Math.cos(turn),
        z: point.z - 0.03 * Math.sin(turn),
      };
      world[6 + 4 * finger + joint] = point;
    }
  }
  return world;
}

function fingering({ rms, hz, bend, fps }) {
  let frames = 0;
  let gathering = 0;
  let casts = 0;
  for (let run = 0; run < RUNS; run++) {
    const rand = random(9000 + run);
    const engine = createSpellEngine();
    engine.onCast(({ spell }) => (casts += spell === 'frost'));
    const hands = [-1, 1].map((side) => ({
      side,
      x: motion(rand, rms, hz),
      y: motion(rand, rms, hz),
      bends: [0, 1, 2, 3].map(() => motion(rand, bend, hz)),
    }));
    for (let i = 0; i < 60 * fps; i++) {
      const time = i / fps;
      const seen = hands.map(({ side, x, y, bends }, n) => {
        const shown = hand([side + x(time), y(time)], 1, ['Left', 'Right'][n]);
        const angles = bends.map((move) => Math.min(100, Math.max(0, 35 + move(time))));
        return { ...shown, worldLandmarks: fingered(angles) };
      });
      engine.update({ timestamp: 1000 * time, aspect: ASPECT, hands: seen });
      frames++;
      gathering += engine.active().filter((entry) => entry.spell === 'frost').length;
    }
  }
  // Shares are per hand.
  return { gathering: gathering / (2 * frames), castsPerMinute: casts / (2 * RUNS) };
}

// name, hand rms in palms, Hz, finger rms in degrees, largest share of the time gathering frost.
// Measured: 5–8%, 96%, 2–3% and 2%. Fingers that wander 15° rms each on a hand held almost still are
// what the gesture asks for, so that one does gather; what matters there is that nothing casts.
for (const [name, rms, hz, bend, most] of [
  ['typing, fingers hardly bending', 0.1, 3, 6, 0.12],
  ['typing', 0.1, 3, 15, 1],
  ['talking', 0.3, 1.5, 10, 0.06],
  ['talking with lively hands', 0.5, 1.5, 20, 0.05],
]) {
  test(`simulation: ${name}: moving fingers gather and cast little frost`, (t) => {
    for (const fps of [15, 30]) {
      const { gathering, castsPerMinute } = fingering({ rms, hz, bend, fps });
      const measured = `${fps} fps: gathering ${(100 * gathering).toFixed(1)}%, ${castsPerMinute} casts a minute`;
      t.diagnostic(measured);
      assert.ok(gathering <= most, measured);
      assert.equal(castsPerMinute, 0, measured);
    }
  });
}

// Lightning is read from the thumb and index tips, so here the gap between them wanders too: around
// `pinch` palms by `spread` rms, up to `hz` times a second, while the hand moves as above. The other
// fingers are bent 65°, the index as well, which a pinch allows.
function pinched(flat, gap) {
  return flat.map((point, i) => (i === 4 ? { x: flat[8].x + gap, y: flat[8].y } : point));
}

function pinching({ rms, hz, pinch, spread, fps }) {
  let frames = 0;
  let armed = 0;
  let drawing = 0;
  let ready = 0;
  let casts = 0;
  for (let run = 0; run < RUNS; run++) {
    const rand = random(13000 + run);
    const engine = createSpellEngine();
    engine.onCast(({ spell }) => (casts += spell === 'lightning'));
    const hands = [-1, 1].map((side) => ({
      side,
      x: motion(rand, rms, hz),
      y: motion(rand, rms, hz),
      gap: motion(rand, spread, hz),
    }));
    for (let i = 0; i < 60 * fps; i++) {
      const time = i / fps;
      const seen = hands.map(({ side, x, y, gap }, n) => {
        const centre = [side + x(time), y(time)];
        const flat = pinched(HAND.flat, Math.max(0, pinch + gap(time)));
        return {
          handedness: ['Left', 'Right'][n],
          worldLandmarks: HAND.world,
          landmarks: flat.map((point) => ({
            x: 0.5 + ((centre[0] + point.x) * SIZE) / ASPECT,
            y: 0.5 + (centre[1] + point.y) * SIZE,
            z: 0,
          })),
        };
      });
      engine.update({ timestamp: 1000 * time, aspect: ASPECT, hands: seen });
      frames++;
      for (const entry of engine.active()) {
        if (entry.spell !== 'lightning') continue;
        armed++;
        if (entry.step > 1) drawing++;
        if (entry.ready) ready++;
      }
    }
  }
  // Shares are per hand.
  const share = (count) => count / (2 * frames);
  return { armed: share(armed), drawing: share(drawing), ready: share(ready), casts: casts / (2 * RUNS) };
}

// name, hand rms in palms, Hz, mean gap and its rms in palms, largest share of the time with a stroke
// and largest casts a minute for one hand. Measured, with a stroke: 0, 1.9–2.5%, 5.5–6.8%, 0 and 53%
// (a hand flying about with the pinch held does draw strokes); casts: none in any.
for (const [name, rms, hz, pinch, spread, most, mostCasts] of [
  ['typing, thumb and index apart', 0.1, 3, 0.8, 0.2, 0, 0],
  ['talking, thumb and index often meeting', 0.3, 1.5, 0.5, 0.3, 0.04, 0.1],
  ['talking with lively hands, often meeting', 0.5, 1.5, 0.5, 0.3, 0.09, 0.1],
  ['swaying, pinching all along', 0.08, 0.5, 0.1, 0, 0, 0],
  ['talking with lively hands, pinching all along', 0.5, 1.5, 0.1, 0, 0.6, 0],
]) {
  test(`simulation: ${name}: little lightning`, (t) => {
    for (const fps of [15, 30]) {
      const { armed, drawing, ready, casts } = pinching({ rms, hz, pinch, spread, fps });
      const percent = (value) => `${(100 * value).toFixed(1)}%`;
      const measured =
        `${fps} fps: pinched ${percent(armed)}, with a stroke ${percent(drawing)}, ` +
        `ready ${percent(ready)}, ${casts} casts a minute`;
      t.diagnostic(measured);
      assert.ok(drawing <= most, measured);
      assert.ok(casts <= mostCasts, measured);
    }
  });
}
