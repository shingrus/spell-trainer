// The ?debug panel: live numbers behind the recognition, and a recorder of hand points.
import { frostText, handText, lightningText, pairText } from './debugText.js';
import { fileName, packFrame, RECORDING_VERSION } from './recording.js';

const RECORD_MS = 10000;
const PEAK_MS = 2000;
const FPS_MS = 1000;

export function createDebug(panel, { engine, video, spellsOn }) {
  const part = (id) => panel.querySelector(`#${id}`);
  const output = part('debug-text');
  const recordButton = part('record');
  const stopButton = part('record-stop');
  const indicator = part('rec');
  let times = [];
  let peaks = [];
  let recording = null; // {header, frames, since, timers}

  // The highest push ratio of the last PEAK_MS, which outlasts the push for reading.
  function peak(time, min) {
    peaks = peaks.filter((sample) => time - sample.time <= PEAK_MS);
    if (min !== undefined) peaks.push({ time, min });
    const list = peaks;
    return list.length ? Math.max(...list.map((sample) => sample.min)).toFixed(2) : '-';
  }

  function show({ timestamp, hands }) {
    times.push(timestamp);
    while (timestamp - times[0] > FPS_MS) times.shift();
    const span = timestamp - times[0];
    const fps = span ? (((times.length - 1) * 1000) / span).toFixed(0) : '-';
    const lines = [`FPS ${fps}  hands ${hands.length}`];
    const info = spellsOn() ? engine.debug() : null;
    if (!info) {
      output.textContent = [...lines, 'Spells are off.'].join('\n');
      return;
    }
    lines.push(...info.hands.map(handText));
    const best = peak(timestamp, info.fireball?.push?.min);
    lines.push('', `FIREBALL  peak(2s) ${best}`, ...pairText(info.fireball));
    lines.push('', 'FROST');
    lines.push(...(info.frost.length ? info.frost.map(frostText) : ['no hand']));
    lines.push('', 'LIGHTNING');
    lines.push(...(info.lightning.length ? info.lightning.map(lightningText) : ['no hand']));
    output.textContent = lines.join('\n');
  }

  function frame(published) {
    show(published);
    if (!recording) return;
    recording.header.video ??= { width: video.videoWidth, height: video.videoHeight };
    recording.frames.push(packFrame(published));
  }

  function download({ header, frames }) {
    const json = JSON.stringify({ ...header, frames });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    link.download = fileName(new Date(header.startedAt));
    link.click();
    // Not at once: some browsers read the blob only after the click has returned.
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  function setRecording(on) {
    recordButton.disabled = on;
    stopButton.disabled = !on;
    indicator.hidden = !on;
  }

  function save() {
    if (!recording) return;
    clearTimeout(recording.timeout);
    clearInterval(recording.tick);
    const done = recording;
    recording = null;
    setRecording(false);
    if (done.frames.length) download(done);
  }

  function record() {
    const since = performance.now();
    const elapsed = () => {
      indicator.textContent = `REC ${((performance.now() - since) / 1000).toFixed(1)} s`;
    };
    recording = {
      header: {
        version: RECORDING_VERSION,
        userAgent: navigator.userAgent,
        video: null,
        startedAt: new Date().toISOString(),
      },
      frames: [],
      timeout: setTimeout(save, RECORD_MS),
      tick: setInterval(elapsed, 100),
    };
    elapsed();
    setRecording(true);
  }

  // The camera stopped: keep what was recorded, and forget the past.
  function stop() {
    save();
    times = [];
    peaks = [];
    output.textContent = 'Waiting for the camera.';
  }

  recordButton.addEventListener('click', record);
  stopButton.addEventListener('click', save);
  panel.hidden = false;
  return { frame, stop };
}
