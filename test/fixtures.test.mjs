// Real MediaPipe results (tasks-vision 0.10.35, float16 hand model) for Google's public sample images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isFist, isFistLike, isOpen, isPointing } from '../js/pose.js';
import { createSpellEngine } from '../js/spells.js';

const CHECKS = { fist: isFist, open: isOpen, point: isPointing };
const directory = new URL('fixtures/', import.meta.url);
const files = readdirSync(directory).filter((file) => file.endsWith('.json'));

test('there are fixtures for every pose', () => {
  const expected = files.map((file) => JSON.parse(readFileSync(new URL(file, directory))).expected);
  for (const pose of ['fist', 'open', 'point', 'none']) assert.ok(expected.includes(pose), pose);
});

for (const file of files) {
  const { expected, hands } = JSON.parse(readFileSync(new URL(file, directory)));
  test(`real hand ${file}: ${expected}`, () => {
    assert.ok(hands.length > 0);
    for (const hand of hands) {
      for (const [pose, check] of Object.entries(CHECKS)) {
        assert.equal(check(hand), pose === expected, pose);
      }
      assert.equal(isFistLike(hand), expected === 'fist', 'fist-like');
    }
  });
}

for (const file of files) {
  test(`real hand ${file}: held still for 3 s makes no frost`, () => {
    const { hands } = JSON.parse(readFileSync(new URL(file, directory)));
    const engine = createSpellEngine();
    const progress = [];
    engine.onProgress((event) => event.spell === 'frost' && progress.push(event));
    for (let time = 0; time < 3000; time += 33) {
      engine.update({ timestamp: time, aspect: 1, hands });
    }
    assert.deepEqual(progress, []);
  });
}
