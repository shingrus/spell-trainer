// js/clip.js against a fake MediaRecorder and just enough of a DOM.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createClips } from '../js/clip.js';

let now, frames, recorders, revoked, saved, shares, shareError, reducedMotion, page, ui, clips;

function element(extra = {}) {
  const listeners = {};
  return {
    hidden: false,
    addEventListener: (type, callback) => (listeners[type] ??= []).push(callback),
    emit: (type, event) => (listeners[type] ?? []).forEach((callback) => callback(event)),
    ...extra,
  };
}

const context = () =>
  new Proxy(
    { measureText: () => ({ width: 100 }) },
    { get: (target, key) => target[key] ?? (() => {}) },
  );
const canvasElement = () => ({
  width: 300,
  height: 150,
  getContext: context,
  captureStream: () => ({ getTracks: () => [{ stop() {} }] }),
});

class FakeRecorder {
  static isTypeSupported = () => true;
  constructor(stream, { mimeType }) {
    this.mimeType = mimeType;
    this.state = 'inactive';
    this.listeners = {};
    recorders.push(this);
  }
  addEventListener(type, callback) {
    this.listeners[type] = callback;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
  }
  // The events a real recorder sends some time after stop().
  flush() {
    this.listeners.dataavailable({ data: new Blob(['frames']) });
    this.listeners.stop();
  }
}

const globals = {
  window: () => ({
    MediaRecorder: FakeRecorder,
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: reducedMotion }),
  }),
  HTMLCanvasElement: () => Object.assign(function () {}, { prototype: { captureStream() {} } }),
  document: () => page,
  navigator: () => ({
    canShare: () => true,
    share: (data) => {
      shares.push(data);
      return shareError ? Promise.reject(new DOMException('x', shareError)) : Promise.resolve();
    },
  }),
  performance: () => ({ now: () => now }),
  requestAnimationFrame: () => (callback) => {
    frames.set(frames.size + 1, callback);
    return frames.size;
  },
  cancelAnimationFrame: () => (id) => frames.delete(id),
};
const originals = new Map();

beforeEach(() => {
  now = 0;
  frames = new Map();
  recorders = [];
  revoked = [];
  saved = [];
  shares = [];
  shareError = null;
  reducedMotion = false;
  page = element({
    activeElement: null,
    createElement: (tag) => {
      if (tag === 'canvas') return canvasElement();
      const link = { click: () => saved.push(link.download) };
      return link;
    },
  });
  for (const [name, make] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: make(), configurable: true, writable: true });
  }
  let urls = 0;
  mock.method(URL, 'createObjectURL', () => `blob:${++urls}`);
  mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url));
  mock.timers.enable({ apis: ['setTimeout'] });

  const preview = element({
    plays: 0,
    play() {
      this.plays++;
      return Promise.resolve();
    },
    load() {},
    removeAttribute() {},
  });
  ui = {
    badge: element({ hidden: true }),
    card: element({ hidden: true, contains: () => false }),
    preview,
    share: element(),
    save: element(),
    close: element(),
    announcer: element(),
    closed: () => {},
  };
  const stage = { clientWidth: 1600, clientHeight: 900, width: 1600, height: 900, style: {} };
  clips = createClips(
    {
      video: { videoWidth: 1280, videoHeight: 720, classList: { contains: () => false } },
      overlay: stage,
      effects: stage,
    },
    ui,
  );
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

const attempt = (step) => clips.progress({ spell: 'frost', hand: 1, step });
const at = (time) => {
  now = time;
  clips.tick();
};

// A whole clip with a cast, from `from` ms. Its recorder has stopped but not yet flushed.
function castClip(from, spell = 'frost') {
  attempt(1);
  at(from);
  const recorder = recorders.at(-1);
  clips.cast({ spell });
  attempt(0);
  at(from + 100);
  at(from + 2100);
  return recorder;
}

test('a discarded clip that stops late shows no card', () => {
  attempt(1);
  at(0);
  assert.equal(ui.badge.hidden, false);
  attempt(0);
  at(100);
  at(800);
  assert.equal(ui.badge.hidden, true);
  recorders[0].flush();
  assert.equal(ui.card.hidden, true);
});

test('an older clip that finishes late does not replace a newer one', () => {
  const older = castClip(0, 'frost');
  const newer = castClip(5000, 'lightning');
  newer.flush();
  older.flush();
  ui.save.emit('click');
  assert.match(saved[0], /^spell-trainer-lightning-.*\.mp4$/);
  assert.deepEqual(revoked, []);
});

test('replacing and closing revoke the object URL', () => {
  castClip(0).flush();
  assert.equal(ui.card.hidden, false);
  castClip(5000).flush();
  assert.deepEqual(revoked, ['blob:1']);
  ui.close.emit('click');
  assert.equal(ui.card.hidden, true);
  assert.deepEqual(revoked, ['blob:1', 'blob:2']);
});

test('a saved clip is revoked only later, so that the download can finish', () => {
  castClip(0).flush();
  ui.save.emit('click');
  ui.close.emit('click');
  assert.deepEqual(revoked, []);
  mock.timers.tick(60_000);
  assert.deepEqual(revoked, ['blob:1']);
});

for (const [error, downloads] of [
  [null, 0],
  ['AbortError', 0],
  ['InvalidStateError', 0],
  ['NotAllowedError', 1],
  ['DataError', 1],
]) {
  test(`share, ${error ?? 'succeeding'}: ${downloads} downloads`, async () => {
    shareError = error;
    castClip(0).flush();
    ui.share.emit('click');
    await new Promise(setImmediate);
    assert.deepEqual(Object.keys(shares[0]), ['files']);
    assert.equal(saved.length, downloads);
  });
}

test('hiding the page ends the clip, and nothing starts again from the old steps', () => {
  attempt(1);
  at(0);
  assert.equal(frames.size, 1);
  page.hidden = true;
  page.emit('visibilitychange');
  page.hidden = false;
  page.emit('visibilitychange');
  assert.equal(frames.size, 0);
  assert.equal(recorders.length, 1);
  assert.equal(recorders[0].state, 'inactive');
  assert.equal(ui.badge.hidden, true);
});

test('coming back to the page resumes the preview', () => {
  castClip(0).flush();
  const plays = ui.preview.plays;
  page.emit('visibilitychange');
  assert.equal(ui.preview.plays, plays + 1);
});

test('under reduced motion the preview has controls and does not play by itself', () => {
  reducedMotion = true;
  castClip(0).flush();
  page.emit('visibilitychange');
  assert.deepEqual(
    [ui.preview.controls, ui.preview.loop, ui.preview.autoplay, ui.preview.plays],
    [true, false, false, 0],
  );
});

test('"Clip ready" is announced', () => {
  castClip(0).flush();
  mock.timers.tick(50);
  assert.equal(ui.announcer.textContent, 'Clip ready');
});
