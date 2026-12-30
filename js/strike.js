// Lightning, a one-hand gesture: pinch thumb and index together, draw a Z with the pinch, and open
// it at the end of the last stroke. The bolt strikes along what was drawn.
import { hold, median, newPose } from './measure.js';
import { pinchPoint } from './pinch.js';
import {
  readZigzag,
  ZIG_HYSTERESIS_PALMS,
  ZIG_STROKE_MS,
  ZIG_TOTAL_MS,
} from './zigzag.js';

export const PINCH_HOLD_MS = 150;
// A pinch misread as open, or its index as curled, for no longer than this does not end the spell.
export const PINCH_GRACE_MS = 100;
// The release is a snap: from the last closed frame to an open one within this.
export const PINCH_SNAP_MS = 200;
// A finished Z has to be released this soon after the last stroke stopped.
export const RELEASE_WAIT_MS = 700;
export const RELEASE_STILL_PALMS = 0.1; // going on by less than this is no longer drawing
export const PALM_SAMPLES = 9; // pinching frames whose median gives the palm length
const DROPPED_SHOWN_MS = 1500; // for the debug readout

// Longer than a whole zig-zag, so that a stroke begun too long ago is not mistaken for a shorter one.
const TRAIL_MS = ZIG_TOTAL_MS + ZIG_STROKE_MS;

const newState = (track, dropped = null) => ({
  track,
  pose: newPose(),
  palms: [],
  trail: [], // where the pinch has been, {time, x, y}
  closedAt: -Infinity, // the last closed frame
  brokenSince: null,
  strokes: 0,
  ready: null, // a finished Z waiting for the release, see finish()
  step: 0,
  dropped, // {why, time}
});

// `report(track, step)` and `cast(track, time, details)` are how the engine hears about it.
export function createStrike({ report, cast }) {
  const states = new Map(); // track → state

  function setStep(state, step) {
    if (state.step === step) return;
    state.step = step;
    report(state.track, step);
  }

  function forget(track) {
    const state = states.get(track);
    if (!state) return;
    setStep(state, 0);
    states.delete(track);
  }

  // Gives the spell up: the user has to start again with the pinch.
  function drop(state, time, why) {
    setStep(state, 0);
    states.set(state.track, newState(state.track, { why, time }));
  }

  // The Z has just been completed. `far` and `anchor` are how far along the last stroke, in palms.
  function finish(state, { path, since, direction }, time, aspect, palm) {
    const far = (path.at(-1).x * aspect) / palm;
    state.ready = { path, since, direction, palm, far, anchor: far, at: time, movedAt: time };
  }

  // The pinch is still closed after the Z: the last stroke may go on, but not turn back.
  function extend(state, point, time, aspect) {
    const { ready } = state;
    const x = (point.x * aspect) / ready.palm;
    const gone = (x - ready.far) * ready.direction;
    if (gone < -ZIG_HYSTERESIS_PALMS) {
      drop(state, time, 'turned back after the Z');
      return;
    }
    if (gone <= 0) return;
    ready.far = x;
    ready.path[ready.path.length - 1] = { ...point };
    if ((x - ready.anchor) * ready.direction < RELEASE_STILL_PALMS) return;
    ready.anchor = x;
    ready.movedAt = time;
  }

  // The pinch has opened on a finished Z.
  function release(state, time) {
    if (time - state.closedAt > PINCH_SNAP_MS) {
      drop(state, time, 'opened too slowly');
      return;
    }
    const { track, ready } = state;
    cast(track, time, { origin: { ...ready.path.at(-1) }, path: ready.path });
    setStep(state, 0);
    states.delete(track);
  }

  // One frame of one hand; `pinch` is what readPinch() made of it.
  function update(track, hand, pinch, time, aspect) {
    if (!states.has(track)) states.set(track, newState(track));
    const state = states.get(track);
    const { pose, ready } = state;
    hold(pose, pinch.closed, time, PINCH_HOLD_MS);
    if (pinch.closed) {
      state.closedAt = time;
      // The tilt-proof size: a hand turned to the camera must not make tiny strokes count.
      state.palms.push(track.size);
      if (state.palms.length > PALM_SAMPLES) state.palms.shift();
    } else if (pose.since === null) {
      state.palms = [];
    }
    if (!pose.armed) return;

    if (ready) {
      if (time - ready.movedAt > RELEASE_WAIT_MS) drop(state, time, 'not released in time');
      else if (time - ready.since > ZIG_TOTAL_MS) drop(state, time, 'the Z took too long');
      else if (pinch.open) release(state, time);
      if (states.get(track) !== state) return;
    }

    state.brokenSince = pinch.held ? null : (state.brokenSince ?? time);
    if (state.brokenSince !== null) {
      // The tips of an opening pinch are no part of the drawing.
      if (time - state.brokenSince > PINCH_GRACE_MS) {
        drop(state, time, pinch.open ? 'opened before the Z was done' : 'index curled');
      }
      return;
    }

    const point = pinchPoint(hand);
    state.trail.push({ time, ...point });
    while (time - state.trail[0].time > TRAIL_MS) state.trail.shift();
    if (state.ready) {
      extend(state, point, time, aspect);
      return;
    }
    const palm = median(state.palms);
    const read = readZigzag(state.trail, aspect, palm);
    state.strokes = read.strokes;
    if (read.path) finish(state, read, time, aspect, palm);
    setStep(state, 1 + read.strokes);
  }

  // Whether this hand has a pinch made, so that no Frost may begin with it.
  const holds = (track) => Boolean(states.get(track)?.pose.armed);

  // One entry per pinching hand seen since `stale` ms before `time`.
  function active(time, stale) {
    return [...states.values()]
      .filter((state) => state.step && time - state.track.seenAt <= stale)
      .map(({ track, step, trail, ready }) => {
        const path = trail
          .filter((point) => track.seenAt - point.time <= ZIG_TOTAL_MS)
          .map(({ x, y }) => ({ x, y }));
        const entry = { hand: track.id, spell: 'lightning', step, point: { ...path.at(-1) } };
        return { ...entry, path, ready: Boolean(ready) };
      });
  }

  // Why the hand is not getting further.
  function reason(state, pinch, time, cooling) {
    if (cooling) return 'cooldown after a cast';
    if (state?.ready) return 'open the pinch';
    const { dropped } = state ?? {};
    if (dropped && time - dropped.time <= DROPPED_SHOWN_MS) return `dropped: ${dropped.why}`;
    if (state?.step) return state.strokes ? 'draw the next stroke' : 'draw the first stroke';
    if (pinch.closed) return 'hold the pinch';
    if (pinch.open) return 'pinch open';
    return pinch.held ? 'pinch not closed' : 'index curled';
  }

  // For the debug readout; changes nothing. `seen` holds {track, pinch, cooling} of this frame.
  function debug(seen, time) {
    return seen.map(({ track, pinch, cooling }) => {
      const state = states.get(track);
      return {
        id: track.id,
        handedness: track.handedness,
        gap: pinch.gap,
        bend: pinch.bend,
        pinch: pinch.open ? 'open' : pinch.closed ? 'closed' : 'between',
        step: state?.step ?? 0,
        strokes: state?.strokes ?? 0,
        ready: Boolean(state?.ready),
        sinceReady: state?.ready ? time - state.ready.at : null,
        reason: reason(state, pinch, time, cooling),
      };
    });
  }

  return { update, forget, holds, active, debug };
}
