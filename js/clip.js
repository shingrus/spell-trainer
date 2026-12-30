// Video clips of casts. While an attempt is on, what the stage shows is composed into an offscreen
// canvas and recorded; a clip with a cast in it is offered to share or save. Nothing is uploaded.
import { clipFileName, createClipLogic, createStepTracker, pickMimeType } from './clipLogic.js';
import { viewRect } from './draw.js';

const FPS = 30;
const MAX_SIDE_PX = 1280;
const BITS_PER_SECOND = 5_000_000;
const ADDRESS = 'spell-trainer.pages.dev';
const BACKGROUND = '#07060c'; // --bg in style.css
// A download reads its object URL some time after the click, so it outlives the card this long.
const REVOKE_AFTER_SAVE_MS = 60_000;

const even = (n) => Math.max(2, 2 * Math.round(n / 2));

// The address, rendered once per clip to be laid over the bottom of every frame: the shadow is costly.
// It stands clear of the edge, where social apps lay their own UI and crop.
function renderWatermark(width, height) {
  const font = (px) => `600 ${px}px system-ui, -apple-system, sans-serif`;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  let ctx = canvas.getContext('2d');
  // Measured near the size it will have: the system font's spacing changes with the size.
  const probe = width / 16;
  ctx.font = font(probe);
  // 89% of the width, unless that makes a line too tall, as on a landscape clip.
  const size = Math.min((probe * width * 0.89) / ctx.measureText(ADDRESS).width, height * 0.09);
  const blur = size * 0.25;
  const offset = size * 0.05;
  const lift = height * 0.095; // from the bottom of the frame up to the baseline
  // Reaches down to the bottom of the frame, with room above the letters for the shadow.
  canvas.height = Math.ceil(lift + size + blur + offset);
  ctx = canvas.getContext('2d'); // resizing has reset its state
  ctx.font = font(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = offset;
  ctx.fillText(ADDRESS, width / 2, canvas.height - lift, width * 0.9);
  return canvas;
}

// `source`: {video, overlay, effects}, the three layers of the stage. `ui`: {badge, card, preview,
// share, save, close, announcer, closed}. Returns null where the browser cannot record: the feature is off.
export function createClips(source, ui) {
  const Recorder = window.MediaRecorder;
  if (!Recorder || !HTMLCanvasElement.prototype.captureStream) return null;
  const mimeType = pickMimeType((type) => Recorder.isTypeSupported(type));
  if (!mimeType) return null;

  const logic = createClipLogic();
  const steps = createStepTracker();
  let cast = null; // events since the last tick
  let fizzle = false;
  let current = null; // the clip being recorded
  let shown = null; // the clip in the card: {file, url, saved}
  let started = 0; // counts clips, so that one that finishes late does not replace a newer one
  let shownNumber = 0;
  let rafId = 0;

  // Where the camera picture is on the stage, in CSS pixels; null while its size is unknown.
  const pictureRect = () =>
    viewRect(source.effects, source.video.videoWidth, source.video.videoHeight);

  // The camera picture's part of the stage, as it is on screen.
  function compose({ canvas, ctx, mark }) {
    const { video, overlay, effects } = source;
    const { clientWidth: width, clientHeight: height } = effects;
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const rect = pictureRect();
    if (rect?.width && rect.height) {
      let sx = canvas.width / rect.width;
      let sy = canvas.height / rect.height;
      // Rounding to even sizes is stretched away. A stage that has changed its shape is fitted.
      if (Math.abs(sx / sy - 1) > 0.02) sx = sy = Math.min(sx, sy);
      ctx.save();
      ctx.translate((canvas.width - rect.width * sx) / 2, (canvas.height - rect.height * sy) / 2);
      ctx.scale(sx, sy);
      ctx.translate(-rect.x, -rect.y);
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.clip();
      if (!video.classList.contains('concealed')) {
        ctx.save();
        ctx.translate(rect.x + rect.width, rect.y);
        ctx.scale(-1, 1); // mirrored, as the CSS does on screen
        ctx.drawImage(video, 0, 0, rect.width, rect.height);
        ctx.restore();
      }
      if (overlay.width && overlay.height) ctx.drawImage(overlay, 0, 0, width, height);
      if (effects.width && effects.height) {
        // The shake of a strike is a CSS transform of the effects layer.
        const shake = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(effects.style.transform);
        ctx.drawImage(effects, Number(shake?.[1] ?? 0), Number(shake?.[2] ?? 0), width, height);
      }
      ctx.restore();
    }
    ctx.drawImage(mark, 0, canvas.height - mark.height);
  }

  function release(clip) {
    clip.stream?.getTracks().forEach((track) => track.stop());
  }

  // Gives the clip being recorded up, without a word to the user.
  function abort(clip, error) {
    console.warn('Could not record the clip', error);
    clip.failed = true;
    if (current === clip) {
      current = null;
      ui.badge.hidden = true;
    }
    try {
      if (clip.recorder && clip.recorder.state !== 'inactive') clip.recorder.stop();
    } catch (stopError) {
      console.warn(stopError);
    }
    release(clip);
  }

  function start() {
    const clip = { number: ++started, chunks: [], spell: null, failed: false, drawnAt: 0 };
    try {
      const rect = pictureRect();
      if (!rect?.width || !rect.height) return;
      const { width, height } = rect;
      const density = window.devicePixelRatio || 1;
      const scale = Math.min(density, MAX_SIDE_PX / Math.max(width, height));
      clip.canvas = document.createElement('canvas');
      clip.canvas.width = even(width * scale);
      clip.canvas.height = even(height * scale);
      clip.ctx = clip.canvas.getContext('2d');
      clip.mark = renderWatermark(clip.canvas.width, clip.canvas.height);
      compose(clip);
      clip.stream = clip.canvas.captureStream(FPS);
      clip.recorder = new Recorder(clip.stream, { mimeType, videoBitsPerSecond: BITS_PER_SECOND });
      clip.recorder.addEventListener('dataavailable', ({ data }) => {
        if (data.size) clip.chunks.push(data);
      });
      clip.recorder.addEventListener('error', (event) => abort(clip, event.error ?? event));
      clip.recorder.addEventListener('stop', () => {
        release(clip);
        clip.canvas.width = 0; // frees the pixels without waiting for the garbage collector
        clip.mark.width = 0;
        if (clip.spell && !clip.failed) offer(clip);
        clip.chunks = [];
      });
      clip.recorder.start();
    } catch (error) {
      abort(clip, error);
      return;
    }
    current = clip;
    ui.badge.hidden = false;
    rafId ||= requestAnimationFrame(loop);
  }

  // `spell` is null to discard.
  function stop(spell) {
    const clip = current;
    if (!clip) return;
    current = null;
    ui.badge.hidden = true;
    clip.spell = spell;
    try {
      clip.recorder.stop();
    } catch (error) {
      abort(clip, error);
    }
  }

  function apply(actions) {
    for (const action of actions) {
      if (action.type === 'start') start();
      else stop(action.type === 'stop-keep' ? action.spell : null);
    }
  }

  // Once per tracker frame, and on every animation frame while recording, so that a clip ends on
  // time even if the camera stalls.
  function tick() {
    const now = performance.now();
    const actions = logic.update({ timestamp: now, maxStep: steps.max(), cast, fizzle });
    cast = null;
    fizzle = false;
    apply(actions);
  }

  function loop(time) {
    rafId = 0;
    tick();
    if (!current) return;
    // Half a frame of slack, so that a 60 Hz screen gives 30 frames a second and not 20.
    if (time - current.drawnAt >= 1000 / FPS - 8) {
      current.drawnAt = time;
      try {
        compose(current);
      } catch (error) {
        abort(current, error);
        return;
      }
    }
    rafId ||= requestAnimationFrame(loop);
  }

  // No more frames are coming: the camera or the spells were turned off, or the page was hidden.
  function finish() {
    // A frame still pending would tick with the old steps, and start a clip on the way back.
    cancelAnimationFrame(rafId);
    rafId = 0;
    cast = null;
    fizzle = false;
    apply(logic.end());
  }

  function announce(news) {
    ui.announcer.textContent = '';
    setTimeout(() => {
      ui.announcer.textContent = news;
    }, 50);
  }

  const stillPreview = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Looping by itself, or left to the user under reduced motion.
  function play() {
    if (stillPreview()) return;
    // Autoplay may be refused, e.g. in a low power mode; the first frame still shows.
    ui.preview.play().catch(() => {});
  }

  function canShare(file) {
    try {
      return Boolean(navigator.canShare?.({ files: [file] }));
    } catch {
      return false;
    }
  }

  function discardShown() {
    if (!shown) return;
    const { url, saved } = shown;
    shown = null;
    ui.preview.removeAttribute('src');
    ui.preview.load();
    if (saved) setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_SAVE_MS);
    else URL.revokeObjectURL(url);
  }

  function offer(clip) {
    if (clip.number < shownNumber) return;
    let file;
    try {
      const type = clip.recorder.mimeType || mimeType;
      const blob = new Blob(clip.chunks, { type: type.split(';')[0] });
      if (!blob.size) return;
      file = new File([blob], clipFileName(clip.spell, new Date(), blob.type), { type: blob.type });
    } catch (error) {
      console.warn('Could not make the clip', error);
      return;
    }
    discardShown();
    shownNumber = clip.number;
    shown = { file, url: URL.createObjectURL(file), saved: false };
    ui.preview.muted = true;
    const still = stillPreview();
    ui.preview.controls = still;
    ui.preview.loop = !still;
    ui.preview.autoplay = !still;
    ui.preview.src = shown.url;
    ui.share.hidden = !canShare(file);
    ui.card.hidden = false;
    play();
    announce('Clip ready');
  }

  function save() {
    if (!shown) return;
    const link = document.createElement('a');
    link.href = shown.url;
    link.download = shown.file.name;
    link.click();
    shown.saved = true;
  }

  ui.save.addEventListener('click', save);
  ui.share.addEventListener('click', () => {
    if (!shown) return;
    const { file } = shown;
    const failed = (error) => {
      // The user closed the share sheet, or it is still open from an earlier click.
      if (error.name === 'AbortError' || error.name === 'InvalidStateError') return;
      if (shown?.file === file) save();
    };
    try {
      // Called here and now: sharing needs the user's click.
      navigator.share({ files: [file] }).catch(failed);
    } catch (error) {
      failed(error);
    }
  });
  ui.close.addEventListener('click', () => {
    const focused = ui.card.contains(document.activeElement);
    ui.card.hidden = true;
    // Not left on a button that is gone.
    if (focused) ui.closed();
    discardShown();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) finish();
    else if (shown) play(); // browsers pause videos in the background
  });

  return {
    progress: (event) => steps.progress(event),
    cast: ({ spell }) => {
      cast = spell;
    },
    fizzle: () => {
      fizzle = true;
    },
    tick,
    finish,
  };
}
