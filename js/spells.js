// Gesture recognition: turns tracker frames into spell progress and casts.
// All timing comes from frame.timestamp. Distances are in image heights: x is scaled by frame.aspect.
// Lightning and Frost are one-hand gestures, see strike.js and frost.js; Fireball takes two, see
// sphere.js.
// A hand wiggling for Frost is taken out of a ball that is only held, and cannot join one; the hands
// of a burning ball are not read for Frost. A pinching hand holds no ball and starts no Frost.
import { isFistLike, isOpen, isPointing } from './pose.js';
import { distance, palmCentre, steadySize, withinReach } from './measure.js';
import { createFrost } from './frost.js';
import { readPinch } from './pinch.js';
import { createSphere } from './sphere.js';
import { createStrike } from './strike.js';
import { ZIG_STROKES } from './zigzag.js';

export const COOLDOWN_MS = 900;
export const HAND_LOST_MS = 300; // a hand missing for longer than this is forgotten
export const LABEL_MISMATCH_PALMS = 0.5; // handedness only breaks near ties: the model can flip it
// Two detections with one label and palm centres this close are one hand, reported twice. Must stay
// below SPHERE_MIN_PALMS.
export const DUPLICATE_PALMS = 0.6;
export const ACTIVE_STALE_MS = 150; // active() leaves out hands not seen for longer than this

// Lightning: pinched, one stroke, two strokes; opening the pinch after the third one casts.
const STEPS = { fireball: 3, lightning: ZIG_STROKES + 1, frost: 3 };

// `debug`: keep what debug() needs.
export function createSpellEngine({ debug: debugging = false } = {}) {
  let lastSeen = null; // the hands of the last frame, for debug() only
  const tracks = new Set(); // one per hand being followed
  let nextId = 1;
  let latest = 0; // timestamp of the last frame
  const progressSubscribers = new Set();
  const castSubscribers = new Set();
  const fizzleSubscribers = new Set();
  const sphere = createSphere({
    report: (pair, step) => emitProgress('fireball', pair.id, 'Both', step),
    cast: (pair, time, details) => {
      for (const track of pair.tracks) track.cooldownUntil = time + COOLDOWN_MS;
      emitCast('fireball', pair.id, 'Both', time, details);
    },
    fizzle: (pair, time, details) => {
      const event = { spell: 'fireball', hand: pair.id, handedness: 'Both', timestamp: time, ...details };
      fizzleSubscribers.forEach((callback) => callback(event));
    },
    debug: debugging,
  });
  const frost = createFrost({
    report: (track, step) => emitProgress('frost', track.id, track.handedness, step),
    cast: (track, time, details) => {
      track.cooldownUntil = time + COOLDOWN_MS;
      emitCast('frost', track.id, track.handedness, time, details);
    },
  });

  const strike = createStrike({
    report: (track, step) => emitProgress('lightning', track.id, track.handedness, step),
    cast: (track, time, details) => {
      track.cooldownUntil = time + COOLDOWN_MS;
      emitCast('lightning', track.id, track.handedness, time, details);
    },
  });

  function emitProgress(spell, hand, handedness, step) {
    const event = { spell, hand, handedness, step, steps: STEPS[spell] };
    progressSubscribers.forEach((callback) => callback(event));
  }

  function emitCast(spell, hand, handedness, timestamp, details) {
    const event = { spell, hand, handedness, timestamp, ...details };
    castSubscribers.forEach((callback) => callback(event));
  }

  function drop(track) {
    strike.forget(track);
    frost.forget(track);
    tracks.delete(track);
  }

  function newTrack() {
    const track = { id: nextId++, cooldownUntil: -Infinity };
    tracks.add(track);
    return track;
  }

  // Which of two detections of one hand to keep.
  function better(a, b, time, aspect) {
    const apart = (track) =>
      Math.min(distance(track.centre, a.centre, aspect), distance(track.centre, b.centre, aspect));
    const [track] = [...tracks]
      .filter((track) => withinReach(track, a, time, aspect) || withinReach(track, b, time, aspect))
      .sort((one, other) => apart(one) - apart(other));
    if (track && strike.holds(track)) {
      const held = [a, b].map(({ hand, size }) => readPinch(hand, size, aspect).held);
      if (held[0] !== held[1]) return held[0] ? a : b;
    }
    // The stale copy stays near where the hand was, whichever way the hand is going now.
    const moved = track
      ? distance(track.centre, b.centre, aspect) - distance(track.centre, a.centre, aspect)
      : 0;
    return (moved || b.palm - a.palm) > 0 ? b : a;
  }

  // The model sometimes reports a fast hand twice in one frame: a lagging box beside the new one.
  function withoutDuplicates(found, time, aspect) {
    const kept = [];
    for (const detection of found) {
      const i = kept.findIndex(
        (other) =>
          other.hand.handedness === detection.hand.handedness &&
          distance(other.centre, detection.centre, aspect) <
            (DUPLICATE_PALMS * (other.palm + detection.palm)) / 2,
      );
      if (i < 0) kept.push(detection);
      else kept[i] = better(kept[i], detection, time, aspect);
    }
    return kept;
  }

  // Pairs detections with tracks, nearest first; the rest start new tracks.
  function follow(detected, time, aspect) {
    const measured = detected.map((hand) => ({
      hand,
      centre: palmCentre(hand.landmarks),
      palm: distance(hand.landmarks[0], hand.landmarks[9], aspect),
      size: steadySize(hand.landmarks, aspect),
    }));
    const found = withoutDuplicates(measured, time, aspect);
    const pairs = [];
    for (const detection of found) {
      for (const track of tracks) {
        if (!withinReach(track, detection, time, aspect)) continue;
        const apart = distance(track.centre, detection.centre, aspect);
        const flipped = track.handedness !== detection.hand.handedness;
        const palm = Math.max(track.palm, detection.palm);
        const cost = apart + (flipped ? LABEL_MISMATCH_PALMS * palm : 0);
        pairs.push({ cost, track, detection });
      }
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const taken = new Set();
    for (const { track, detection } of pairs) {
      if (detection.track || taken.has(track)) continue;
      detection.track = track;
      taken.add(track);
    }
    return found.map(({ hand, centre, palm, size, track = newTrack() }) => {
      Object.assign(track, { handedness: hand.handedness, centre, palm, size, seenAt: time });
      return { track, hand, pinch: readPinch(hand, size, aspect) };
    });
  }

  function update({ timestamp: time, aspect = 1, hands: detected }) {
    latest = time;
    // First, so that nothing stale survives a long gap between frames.
    for (const track of tracks) {
      if (time - track.seenAt > HAND_LOST_MS) drop(track);
    }
    const seen = follow(detected, time, aspect);
    if (debugging) lastSeen = seen;
    const ready = () => seen.filter(({ track }) => time >= track.cooldownUntil);
    for (const { track, hand, pinch } of seen) {
      const state = {
        blocked: sphere.burning(track),
        cooling: time < track.cooldownUntil,
        pinching: strike.holds(track),
      };
      frost.update(track, hand, time, aspect, state);
    }
    if (seen.some(({ track }) => frost.holds(track) && sphere.holds(track))) sphere.reset();
    const free = ready().filter(({ track }) => !frost.holds(track));
    sphere.update(free, time, aspect);
    for (const { track, hand, pinch } of ready()) {
      if (sphere.holds(track)) strike.forget(track);
      else strike.update(track, hand, pinch, time, aspect);
    }
  }

  // Forgets everything, e.g. when the camera stops.
  function reset() {
    tracks.forEach(drop);
    sphere.reset();
    lastSeen = null;
  }

  // Read-only numbers behind the last frame's decisions. Null unless the engine was created with
  // `debug`, and before the first frame.
  function debug() {
    if (!lastSeen) return null;
    const hands = lastSeen.map(({ track, hand, pinch }) => ({
      id: track.id,
      handedness: track.handedness,
      palm: track.palm,
      size: track.size,
      pointing: isPointing(hand),
      fistLike: isFistLike(hand),
      open: isOpen(hand),
      pinching: pinch.closed,
      cooling: latest < track.cooldownUntil,
    }));
    const fireball = sphere.debug(latest);
    // Cooling hands and Frost's are withheld from the ball, so "needs two hands" would mislead.
    const withheld = [];
    if (hands.some((hand) => hand.cooling)) withheld.push('cooldown after a cast');
    if (lastSeen.some(({ track }) => frost.holds(track))) withheld.push('a hand is making Frost');
    if (withheld.length && fireball && !fireball.gone) {
      const rest = fireball.reasons.filter((reason) => !reason.startsWith('needs two hands'));
      fireball.reasons = [...withheld, ...rest];
    }
    const lightning = strike.debug(
      lastSeen.map((entry) => ({ ...entry, cooling: latest < entry.track.cooldownUntil })),
      latest,
    );
    return { time: latest, hands, fireball, frost: frost.debug(latest), lightning };
  }

  // What is being built up right now, for live feedback: one entry per hand (or pair) and spell.
  function active() {
    return [
      sphere.active(),
      ...frost.active(latest, ACTIVE_STALE_MS),
      ...strike.active(latest, ACTIVE_STALE_MS),
    ].filter(Boolean);
  }

  function onProgress(callback) {
    progressSubscribers.add(callback);
    return () => progressSubscribers.delete(callback);
  }

  function onCast(callback) {
    castSubscribers.add(callback);
    return () => castSubscribers.delete(callback);
  }

  // A ball pushed before it could be thrown.
  function onFizzle(callback) {
    fizzleSubscribers.add(callback);
    return () => fizzleSubscribers.delete(callback);
  }

  return { update, reset, active, onProgress, onCast, onFizzle, debug };
}
