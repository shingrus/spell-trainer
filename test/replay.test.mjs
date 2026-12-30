import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packFrame, RECORDING_VERSION } from '../js/recording.js';
import { createSpellEngine } from '../js/spells.js';
import { replay } from '../tools/replay.mjs';

const ASPECT = 16 / 9;
const SIZE = 0.2; // palm length, as a part of the frame height
const FRAME_MS = 1000 / 30;
const PALM = [0, 5, 9, 13, 17];

// A relaxed hand with its palm centre at (cx, cy) in the image.
function hand(cx, cy, size, handedness) {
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
  const scale = size / Math.hypot(0.008, 0.09);
  const mean = (axis) => PALM.reduce((sum, i) => sum + world[i][axis], 0) / PALM.length;
  const [mx, my] = [mean('x'), mean('y')];
  const landmarks = world.map(({ x, y }) => ({
    x: cx + ((x - mx) * scale) / ASPECT,
    y: cy + (y - my) * scale,
    z: 0,
  }));
  return { handedness, landmarks, worldLandmarks: world };
}

// Two hands around a ball, `angle` turning the line between them.
const duo = ({ angle = 0, push = 1 } = {}) =>
  [-1, 1].map((side, i) =>
    hand(
      0.5 + (side * SIZE * Math.cos(angle)) / ASPECT,
      0.5 + side * SIZE * Math.sin(angle),
      SIZE * push,
      ['Left', 'Right'][i],
    ),
  );

// Hold, stroke, keep stroking, then push.
function fireballFrames() {
  const frames = [];
  const run = (ms, options) => {
    const total = Math.round(ms / FRAME_MS);
    for (let i = 1; i <= total; i++) {
      const timestamp = 1000 + frames.length * FRAME_MS;
      frames.push({ timestamp, aspect: ASPECT, hands: duo(options(i / total)) });
    }
  };
  const stroke = (t) => ({ angle: 0.8 * Math.sin(t * Math.PI * 4) });
  run(600, () => ({}));
  run(2500, stroke);
  run(1000, stroke);
  run(600, () => ({}));
  run(400, (t) => ({ push: 1 + 0.4 * t }));
  return frames;
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const recordingOf = (frames) => ({
  version: RECORDING_VERSION,
  userAgent: 'test',
  video: { width: 1280, height: 720 },
  startedAt: '2026-01-01T00:00:00.000Z',
  frames: frames.map(packFrame),
});

// The events of an engine fed the frames as they are, with the time since the first one.
function direct(frames, options) {
  const engine = createSpellEngine(options);
  const events = [];
  let time = 0;
  engine.onProgress((event) => events.push({ type: 'progress', time, ...event }));
  engine.onCast((event) => events.push({ type: 'cast', time, ...event }));
  for (const frame of frames) {
    time = frame.timestamp - frames[0].timestamp;
    engine.update(frame);
    engine.debug();
  }
  return events;
}

const brief = (events) =>
  events.map(({ type, spell, step, throw: kind, time }) => [type, spell, step ?? kind, Math.round(time)]);

test('a recording written to disk replays with the same events as the frames themselves', () => {
  const frames = fireballFrames();
  const directory = mkdtempSync(join(tmpdir(), 'spellbook-replay-'));
  try {
    const file = join(directory, 'recording.json');
    writeFileSync(file, JSON.stringify(recordingOf(frames)));
    const result = replay(JSON.parse(readFileSync(file, 'utf8')));
    assert.deepEqual(brief(result.events), brief(direct(frames)));
    const casts = result.events.filter((event) => event.type === 'cast');
    assert.deepEqual(casts.map((cast) => [cast.spell, cast.throw]), [['fireball', 'push']]);
    assert.match(result.summary.join('\n'), /casts: fireball at \d+ ms/);
    assert.match(result.summary.join('\n'), /max push ratio 1\.\d\d at \d+ ms/);
    assert.match(result.summary.join('\n'), /peak 1\.\d\d: CAST at/);
    assert.ok(result.lines.some((line) => line.includes('>>> CAST fireball by push')));

    const tool = fileURLToPath(new URL('../tools/replay.mjs', import.meta.url));
    const output = execFileSync(process.execPath, [tool, file, '--spell', 'fireball'], {
      encoding: 'utf8',
    });
    assert.match(output, /SUMMARY/);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

// Webcam recordings (hand points only). Times are ms from the first frame.
function recordedCasts(name) {
  const file = new URL(`fixtures/recordings/${name}.json`, import.meta.url);
  const { events } = replay(JSON.parse(readFileSync(file, 'utf8')));
  assert.deepEqual(events.filter((event) => event.type === 'fizzle'), [], name);
  return events.filter((event) => event.type === 'cast');
}

test('recorded: a push whose wind-up reads as fists casts', () => {
  const casts = recordedCasts('push-missed-after-windup');
  assert.deepEqual(casts.map((cast) => [cast.spell, cast.throw]), [['fireball', 'push']]);
  assert.ok(casts[0].time >= 4613 && casts[0].time <= 4860, `${casts[0].time}`);
});

test('recorded: two pushes cast twice, each no later than when recorded', () => {
  const casts = recordedCasts('push-two-casts');
  assert.deepEqual(casts.map((cast) => [cast.spell, cast.throw]), [
    ['fireball', 'push'],
    ['fireball', 'push'],
  ]);
  // Not much earlier either: that would be a different movement.
  for (const [i, then] of [5379, 9554].entries()) {
    assert.ok(casts[i].time > then - 100 && casts[i].time <= then + 34, `${casts[i].time}`);
  }
});

test('recorded: pushing again and again after a throw casts nothing more', () => {
  const casts = recordedCasts('push-then-repeat-pushes');
  assert.deepEqual(casts.map((cast) => [cast.spell, cast.throw]), [
    ['fireball', 'push'],
    ['fireball', 'push'],
  ]);
  for (const [i, then] of [3283, 7169].entries()) {
    assert.ok(casts[i].time > then - 100 && casts[i].time <= then + 34, `${casts[i].time}`);
  }
  const file = new URL('fixtures/recordings/push-then-repeat-pushes.json', import.meta.url);
  const { events } = replay(JSON.parse(readFileSync(file, 'utf8')));
  assert.deepEqual(events.filter((event) => event.time > 7300), []);
});

// The user's four attempts: wiggle, fist, open. Times are of the hand springing open.
test('recorded: four wiggles, fists and openings cast frost four times, and nothing else', (t) => {
  const casts = recordedCasts('frost-wiggle-fist-open');
  assert.deepEqual(casts.map((cast) => cast.spell), ['frost', 'frost', 'frost', 'frost']);
  for (const [i, [from, opened]] of [[3102, 3151], [5231, 5266], [7147, 7180], [8894, 8961]].entries()) {
    const { time, charge } = casts[i];
    assert.ok(time >= from && time <= opened + 150, `${i}: ${time}`);
    assert.ok(charge > 0 && charge <= 1, `${i}: ${charge}`);
    t.diagnostic(`cast ${i + 1} at ${Math.round(time)} ms, charge ${charge.toFixed(2)}`);
  }
});

test('recorded: no fireball recording makes frost', () => {
  for (const name of ['push-missed-after-windup', 'push-then-repeat-pushes', 'push-two-casts']) {
    const file = new URL(`fixtures/recordings/${name}.json`, import.meta.url);
    const { events, summary } = replay(JSON.parse(readFileSync(file, 'utf8')));
    assert.deepEqual(events.filter((event) => event.spell === 'frost'), [], name);
    assert.match(summary.join('\n'), /wiggling recognised 0 ms, fist armed 0 ms/);
  }
});

test('the replay tells the frost: its steps, the cast, and why it was given up', () => {
  const file = new URL('fixtures/recordings/frost-wiggle-fist-open.json', import.meta.url);
  const recording = JSON.parse(readFileSync(file, 'utf8'));
  const { lines, summary } = replay(recording, { spell: 'frost' });
  assert.match(summary.join('\n'), /casts: frost at 3151 ms/);
  assert.match(summary.join('\n'), /max wiggle score \d \(needs 2\)/);
  assert.ok(lines.some((line) => line.includes('wiggle 2/2 fingers')));
  assert.ok(lines.some((line) => line.includes('>>> CAST frost charge')));
  // Cut off while the first fist is closed: the hand stays in it.
  const fist = recording.frames.findLast((frame) => frame.timestamp - recording.frames[0].timestamp < 2950);
  const held = range(1, 60).map((i) => ({ ...fist, timestamp: fist.timestamp + i * 33 }));
  const frames = [...recording.frames.slice(0, recording.frames.indexOf(fist) + 1), ...held];
  assert.match(replay({ ...recording, frames }).summary.join('\n'), /dropped: fist held too long/);
});

test('the summary says that a push before the ball burns made it fizzle', () => {
  const frames = [];
  for (let i = 0; i < 45; i++) {
    const push = i < 30 ? 1 : 1 + 0.4 * ((i - 29) / 15);
    frames.push({ timestamp: 1000 + i * FRAME_MS, aspect: ASPECT, hands: duo({ push }) });
  }
  const { summary } = replay(recordingOf(frames), { spell: 'fireball' });
  assert.match(summary.join('\n'), /casts: none/);
  assert.match(summary.join('\n'), /peak 1\.\d\d: FIZZLED at \d+ ms, pushed before it could be thrown/);
});

test('collecting debug numbers changes no event, and is off by default', () => {
  const frames = fireballFrames();
  assert.deepEqual(direct(frames, { debug: true }), direct(frames));
  const engine = createSpellEngine();
  engine.update(frames[0]);
  assert.equal(engine.debug(), null);
});

// The user's four attempts: pinch, Z, open. The frames at which the pinch first reads as open are
// those of the recording: from 0.33, 0.12, 0.38 and 0.35 palm to 0.74, 0.70, 0.83 and 0.76.
const RELEASES = [1811, 4438, 6734, 8929];

test('recorded: four Zs drawn with a pinch cast lightning as the pinch opens, and nothing else', (t) => {
  const casts = recordedCasts('lightning-pinch-z-release');
  assert.deepEqual(casts.map((cast) => cast.spell), Array(4).fill('lightning'));
  for (const [i, opened] of RELEASES.entries()) {
    const { time, path, origin } = casts[i];
    assert.ok(time >= opened - 1 && time <= opened + 150, `${i}: ${time}`);
    assert.equal(path.length, 4);
    assert.deepEqual(origin, path.at(-1));
    t.diagnostic(`cast ${i + 1} at ${Math.round(time)} ms`);
  }
});

test('recorded: the same pinches held closed cast nothing', () => {
  const file = new URL('fixtures/recordings/lightning-pinch-z-release.json', import.meta.url);
  const recording = JSON.parse(readFileSync(file, 'utf8'));
  const first = recording.frames[0].timestamp;
  // Each opening is cut out, and the last closed frame repeated in its place for a second.
  for (const opened of RELEASES) {
    const closed = recording.frames.findLast((frame) => frame.timestamp - first < opened - 50);
    const still = range(1, 30).map((i) => ({ ...closed, timestamp: closed.timestamp + i * 33 }));
    const frames = [...recording.frames.slice(0, recording.frames.indexOf(closed) + 1), ...still];
    const { events } = replay({ ...recording, frames });
    const casts = events.filter((event) => event.type === 'cast' && event.time > opened - 1000);
    assert.deepEqual(casts, [], `${opened}`);
  }
});

test('recorded: no fireball or frost recording makes lightning', () => {
  for (const name of [
    'push-missed-after-windup',
    'push-then-repeat-pushes',
    'push-two-casts',
    'frost-wiggle-fist-open',
  ]) {
    const file = new URL(`fixtures/recordings/${name}.json`, import.meta.url);
    const { events } = replay(JSON.parse(readFileSync(file, 'utf8')));
    assert.deepEqual(events.filter((event) => event.spell === 'lightning' && event.type === 'cast'), [], name);
  }
});

test('the replay tells the lightning: the pinch, the steps and what dropped it', () => {
  const file = new URL('fixtures/recordings/lightning-pinch-z-release.json', import.meta.url);
  const recording = JSON.parse(readFileSync(file, 'utf8'));
  const { lines, summary } = replay(recording, { spell: 'lightning' });
  assert.match(summary.join('\n'), /casts: lightning at 1811 ms/);
  assert.ok(lines.some((line) => /pinch 0\.12 closed index \d+° step 3 strokes 2 ready yes/.test(line)));
  const compact = replay(recording).lines;
  assert.ok(compact.some((line) => /LT #1 s3 pinch 0\.\d\d ready/.test(line)));
  // The hand is taken away in the middle of the first Z, open.
  const cut = recording.frames.findIndex((frame) => frame.timestamp - recording.frames[0].timestamp > 1400);
  const opened = recording.frames.findLast((frame) => frame.timestamp - recording.frames[0].timestamp < 2000);
  const held = range(1, 10).map((i) => ({ ...opened, timestamp: recording.frames[cut - 1].timestamp + i * 33 }));
  const frames = [...recording.frames.slice(0, cut), ...held];
  assert.match(replay({ ...recording, frames }).summary.join('\n'), /lightning:\n +\d+ ms #1 dropped: opened before the Z was done/);
});
