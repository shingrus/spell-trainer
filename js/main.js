import { createTracker } from './tracker.js';
import { drawFrame, toCanvasPoint, viewRect } from './draw.js';
import { createSpellEngine } from './spells.js';
import { createEffects } from './effects.js';
import { createHints } from './hints.js';
import { createPanel } from './panel.js';
import { createDebug } from './debug.js';
import { createClips } from './clip.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const canvas = $('overlay');
const startPanel = $('start-panel');
const startButton = $('start');
const cancelButton = $('cancel');
const stopButton = $('stop');
const handsText = $('hands');
const statusText = $('status');
const errorText = $('error');
const hud = $('hud');
const videoToggle = $('toggle-video');
const indicesToggle = $('toggle-indices');
const spellsToggle = $('toggle-spells');
const spellsPanel = $('spells');
const effectsCanvas = $('effects');

let lastFrame = null;
let frameCount = 0;
let fpsTimer = 0;

const debugging = new URLSearchParams(location.search).has('debug');
const engine = createSpellEngine({ debug: debugging });
const panel = createPanel(spellsPanel, $('announcer'));
const getViewRect = () => viewRect(effectsCanvas, video.videoWidth, video.videoHeight);
const effects = createEffects(effectsCanvas, getViewRect);
// Null where the browser cannot record video.
const clips = createClips(
  { video, overlay: canvas, effects: effectsCanvas },
  {
    badge: $('clip-rec'),
    card: $('clip'),
    preview: $('clip-video'),
    share: $('clip-share'),
    save: $('clip-save'),
    close: $('clip-close'),
    // A region of its own, so that "Clip ready" and the news of a cast do not overwrite each other.
    announcer: $('clip-announcer'),
    closed: () =>
      [stopButton, startButton, cancelButton]
        .find((button) => !button.disabled && !button.closest('[hidden]'))
        ?.focus(),
  },
);
createHints(
  Object.fromEntries(
    [...spellsPanel.querySelectorAll('[data-spell]')].map((card) => [
      card.dataset.spell,
      card.querySelector('.hint'),
    ]),
  ),
);

engine.onProgress(panel.progress);
engine.onCast((spellCast) => {
  panel.cast(spellCast);
  const rect = getViewRect();
  if (!rect) return;
  const toCanvas = (point) => toCanvasPoint(rect, point);
  const origin = toCanvas(spellCast.origin);
  if (spellCast.spell === 'lightning') {
    effects.lightning(origin, spellCast.path.map(toCanvas));
    return;
  }
  // Fireball and Frost: lengths come in image heights.
  const { spell, charge, radius, throw: kind } = spellCast;
  effects[spell](origin, { charge, kind, radius: radius * rect.height });
});

engine.onFizzle((fizzle) => {
  panel.fizzle(fizzle);
  const rect = getViewRect();
  if (!rect) return;
  const { spell, origin, radius, lit } = fizzle;
  effects.fizzle(spell, toCanvasPoint(rect, origin), { lit, radius: radius * rect.height });
});

// The charging sphere and the pinch trails follow the hands.
function showActive() {
  const rect = getViewRect();
  if (!rect) return;
  const toCanvas = (point) => toCanvasPoint(rect, point);
  effects.setActive(
    engine.active().map((entry) => ({
      ...entry,
      point: toCanvas(entry.point),
      // Lengths come in image heights; only Fireball and Frost have one.
      radius: (entry.radius ?? 0) * rect.height,
      path: entry.path?.map(toCanvas),
      tips: entry.tips?.map(toCanvas),
    })),
  );
}

if (clips) {
  engine.onProgress(clips.progress);
  engine.onCast(clips.cast);
  engine.onFizzle(clips.fizzle);
}

function stopSpells() {
  // First, so that a clip with a cast in it is kept before the effects are cleared.
  clips?.finish();
  engine.reset();
  effects.clear();
}

const tracker = createTracker(video, {
  onStatus: (text) => {
    statusText.textContent = text;
  },
  onError: (message) => showStartScreen(message),
});

function render() {
  drawFrame(canvas, lastFrame, {
    sourceWidth: video.videoWidth,
    sourceHeight: video.videoHeight,
    showIndices: indicesToggle.checked,
  });
}

tracker.onFrame((frame) => {
  lastFrame = frame;
  frameCount++;
  const hands = String(frame.hands.length);
  if (handsText.textContent !== hands) handsText.textContent = hands;
  render();
});

tracker.onFrame((frame) => {
  if (!spellsToggle.checked) return;
  engine.update(frame);
  showActive();
  clips?.tick();
});

const debug = debugging
  ? createDebug($('debug'), { engine, video, spellsOn: () => spellsToggle.checked })
  : null;
// After the engine's subscriber, so that the readout is of the frame just read.
if (debug) tracker.onFrame(debug.frame);

function showStartScreen(error = '') {
  debug?.stop();
  clearInterval(fpsTimer);
  lastFrame = null;
  render();
  stopSpells();
  spellsPanel.hidden = true;
  hud.hidden = true;
  startPanel.hidden = false;
  startButton.disabled = false;
  cancelButton.hidden = true;
  statusText.textContent = '';
  errorText.textContent = error;
  startButton.focus();
}

function showTrackingScreen() {
  startPanel.hidden = true;
  hud.hidden = false;
  spellsPanel.hidden = !spellsToggle.checked;
  cancelButton.hidden = true;
  stopButton.focus();
  frameCount = 0;
  $('fps').textContent = '0';
  handsText.textContent = '0';
  let since = performance.now();
  fpsTimer = setInterval(() => {
    const now = performance.now();
    $('fps').textContent = Math.round((frameCount * 1000) / (now - since));
    frameCount = 0;
    since = now;
  }, 500);
}

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  cancelButton.hidden = false;
  errorText.textContent = '';
  try {
    // false means that stop() interrupted it, and whoever called stop() has updated the screen.
    if (await tracker.start()) showTrackingScreen();
  } catch (error) {
    showStartScreen(error.message);
  }
});

function stopTracking() {
  tracker.stop();
  showStartScreen();
}
cancelButton.addEventListener('click', stopTracking);
stopButton.addEventListener('click', stopTracking);

videoToggle.addEventListener('change', () => {
  video.classList.toggle('concealed', !videoToggle.checked);
});
indicesToggle.addEventListener('change', render);
spellsToggle.addEventListener('change', () => {
  spellsPanel.hidden = !spellsToggle.checked;
  if (!spellsToggle.checked) stopSpells();
});
new ResizeObserver(render).observe(canvas);
video.classList.toggle('concealed', !videoToggle.checked);
// Read by index.html: everything above has loaded and run.
window.spellbookReady = true;
