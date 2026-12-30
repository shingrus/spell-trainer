import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipFileName,
  createClipLogic,
  createStepTracker,
  pickMimeType,
} from '../js/clipLogic.js';

// Feeds frames given as [timestamp, maxStep, extra]; returns every action with its time.
function run(logic, frames) {
  return frames.flatMap(([timestamp, maxStep, extra]) =>
    logic
      .update({ timestamp, maxStep, ...extra })
      .map(({ type, spell }) => [timestamp, type, ...(spell ? [spell] : [])]),
  );
}
const cast = (spell) => ({ cast: spell });

test('records from the first step, once', () => {
  const logic = createClipLogic();
  assert.deepEqual(run(logic, [[0, 0], [100, 0]]), []);
  assert.equal(logic.recording, false);
  assert.deepEqual(run(logic, [[200, 1], [300, 2], [400, 3]]), [[200, 'start']]);
  assert.equal(logic.recording, true);
});

test('keeps the clip 2 s after a cast, whatever the steps do then', () => {
  const logic = createClipLogic();
  const actions = run(logic, [
    [0, 1],
    [500, 0, cast('frost')],
    [1200, 0],
    [2499, 0],
    [2500, 0],
    [2600, 0],
  ]);
  assert.deepEqual(actions, [[0, 'start'], [2500, 'stop-keep', 'frost']]);
});

test('a second cast within the tail extends it and names the clip', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [500, 0, cast('frost')],
    [2000, 0, cast('lightning')],
    [2500, 0],
    [3999, 0],
    [4000, 0],
  ]);
  assert.deepEqual(actions, [[0, 'start'], [4000, 'stop-keep', 'lightning']]);
});

test('an attempt under way when the tail ends gets its own clip', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [500, 0, cast('frost')],
    [2000, 1],
    [2500, 1],
    [3000, 0],
    [3600, 0],
  ]);
  assert.deepEqual(actions, [
    [0, 'start'],
    [2500, 'stop-keep', 'frost'],
    [2500, 'start'],
    [3600, 'stop-discard'],
  ]);
});

test('discards after 600 ms without any step or cast', () => {
  const actions = run(createClipLogic(), [[0, 1], [100, 0], [699, 0], [700, 0], [800, 0]]);
  assert.deepEqual(actions, [[0, 'start'], [700, 'stop-discard']]);
});

test('flicker shorter than the grace does not discard, and starts the grace anew', () => {
  const logic = createClipLogic();
  const actions = run(logic, [[0, 1], [100, 0], [600, 1], [700, 0], [1299, 0]]);
  assert.deepEqual(actions, [[0, 'start']]);
  assert.equal(logic.recording, true);
});

test('a fizzle discards after the grace, which begins with it', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [100, 1, { fizzle: true }],
    [200, 0],
    [699, 0],
    [700, 0],
  ]);
  assert.deepEqual(actions, [[0, 'start'], [700, 'stop-discard']]);
});

test('a fizzle does not end another spell still under way, nor a clip with a cast', () => {
  const other = createClipLogic();
  assert.deepEqual(run(other, [[0, 2], [100, 1, { fizzle: true }], [200, 1], [900, 1]]), [
    [0, 'start'],
  ]);
  const kept = createClipLogic();
  const actions = run(kept, [[0, 1], [100, 0, cast('frost')], [200, 0, { fizzle: true }], [2100, 0]]);
  assert.deepEqual(actions, [[0, 'start'], [2100, 'stop-keep', 'frost']]);
});

test('with no cast by 18 s the clip is dropped, and a new one begins while the attempt goes on', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [17999, 2],
    [18000, 2],
    [20000, 2],
    [25000, 0, cast('fireball')],
    [27000, 0],
  ]);
  assert.deepEqual(actions, [
    [0, 'start'],
    [18000, 'stop-discard'],
    [18000, 'start'],
    [27000, 'stop-keep', 'fireball'],
  ]);
});

test('no new clip at the limit when the attempt has just vanished', () => {
  const actions = run(createClipLogic(), [[0, 1], [17800, 0], [18000, 0], [18100, 0]]);
  assert.deepEqual(actions, [[0, 'start'], [18000, 'stop-discard']]);
});

test('a cast in the frame of the limit is kept, with its whole tail', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [18000, 0, cast('fireball')],
    [19999, 0],
    [20000, 0],
  ]);
  assert.deepEqual(actions, [[0, 'start'], [20000, 'stop-keep', 'fireball']]);
});

test('the 20 s cap keeps a clip whose tail was extended, and an attempt then gets its own', () => {
  const actions = run(createClipLogic(), [
    [0, 1],
    [17000, 0, cast('frost')],
    [18500, 0, cast('lightning')],
    [19999, 1],
    [20000, 1],
  ]);
  assert.deepEqual(actions, [
    [0, 'start'],
    [20000, 'stop-keep', 'lightning'],
    [20000, 'start'],
  ]);
});

test('a retry within the grace after a fizzle goes on in the same clip', () => {
  const logic = createClipLogic();
  const actions = run(logic, [
    [0, 2],
    [100, 0, { fizzle: true }],
    [500, 1],
    [800, 1],
    [1000, 0],
    [1599, 0],
  ]);
  assert.deepEqual(actions, [[0, 'start']]);
  assert.equal(logic.recording, true);
});

test('end() keeps a clip with a cast and discards any other', () => {
  const logic = createClipLogic();
  assert.deepEqual(logic.end(), []);
  run(logic, [[0, 1]]);
  assert.deepEqual(logic.end(), [{ type: 'stop-discard' }]);
  run(logic, [[100, 1], [200, 0, cast('frost')]]);
  assert.deepEqual(logic.end(), [{ type: 'stop-keep', spell: 'frost' }]);
  assert.equal(logic.recording, false);
});

test('the step tracker reports the furthest of all spells and hands', () => {
  const steps = createStepTracker();
  assert.equal(steps.max(), 0);
  steps.progress({ spell: 'frost', hand: 1, step: 1 });
  steps.progress({ spell: 'lightning', hand: 1, step: 3 });
  steps.progress({ spell: 'lightning', hand: 2, step: 2 });
  assert.equal(steps.max(), 3);
  steps.progress({ spell: 'lightning', hand: 1, step: 0 });
  steps.progress({ spell: 'lightning', hand: 2, step: 0 });
  assert.equal(steps.max(), 1);
  steps.progress({ spell: 'frost', hand: 1, step: 0 });
  assert.equal(steps.max(), 0);
});

test('file name has the spell, the local time and the extension of the type', () => {
  const date = new Date(2026, 0, 5, 7, 8, 9);
  assert.equal(
    clipFileName('frost', date, 'video/mp4;codecs=avc1'),
    'spell-trainer-frost-20260105-070809.mp4',
  );
  assert.equal(clipFileName('fireball', date, 'video/webm'), 'spell-trainer-fireball-20260105-070809.webm');
});

test('the mime type is the first supported one, MP4 before WebM', () => {
  assert.equal(pickMimeType(() => true), 'video/mp4;codecs=avc1');
  assert.equal(pickMimeType((type) => type === 'video/mp4' || type === 'video/webm'), 'video/mp4');
  assert.equal(pickMimeType((type) => type.startsWith('video/webm')), 'video/webm;codecs=vp9');
  assert.equal(pickMimeType((type) => type === 'video/webm;codecs=vp8'), 'video/webm;codecs=vp8');
  assert.equal(pickMimeType(() => false), '');
});
