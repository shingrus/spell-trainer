// The two-hand side of Fireball: following a pair of hands, arming a pose they hold, freezing it
// through short interruptions, charging with time and spotting a push towards the camera.
import { distance, hold, median, newPose, withinReach } from './measure.js';

// A push is read from its start: both palms already look a little bigger and keep growing fast.
export const PUSH_ONSET = 1.11; // above what tilting the hands does to their size
export const PUSH_RISES = 2; // frame to frame steps in a row that must each be that fast
export const PUSH_RATE = 0.8; // growth a second, as a part of the usual size; a lean-in is slower
// Or they look this much bigger, however that came about: a jump between two slow frames.
export const PUSH_GROWTH = 1.25;
export const PUSH_CONFIRM_MS = 60; // frames closer together than this: two must show the growth
// For the look only, see `push`: growth this small is wobble, and it dies away this gently.
export const PUSH_DEAD = 0.04;
export const PUSH_RELEASE_MS = 90;
export const BASELINE_MIN_MS = 150; // a throw is compared with at least this much of the past
export const PUSH_WINDOW_MS = 350;
export const PUSH_BASELINE_MS = 1000; // samples this recent, but before the window, are compared to
// After a fizzle with the hands then out of sight, a new pair may form once they have been gone this long.
export const FIZZLE_AWAY_MS = 300;
// An interruption this short keeps the past: hands overlap as they push. It is counted between
// readable frames for the movement, and between measured ones for the sizes, see `measure`.
export const KEEP_SAMPLES_GAP_MS = 220;

export const between = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// The samples from before a throw window, or null if there is too little of that past to judge by.
export function baseline(samples, now, windowMs) {
  const earlier = samples.filter((sample) => now.time - sample.time > windowMs);
  const enough = earlier.length && earlier.at(-1).time - earlier[0].time >= BASELINE_MIN_MS;
  return enough ? earlier : null;
}

const SIZES = ['sizeA', 'sizeB'];

// The push is judged by `sizes`, {time, sizeA, sizeB} of every frame in which the hands could be
// measured, whether or not their pose could be read.
// What a push is compared with: the size each hand usually had before the window, or had when the
// window began, whichever is larger. Null while there is too little of that past.
function usualSizes(samples, now) {
  const earlier = baseline(samples, now, PUSH_WINDOW_MS);
  if (!earlier) return null;
  const usual = (key) =>
    Math.max(median(earlier.map((sample) => sample[key])), earlier.at(-1)[key]);
  return { sizeA: usual('sizeA'), sizeB: usual('sizeB') };
}

// How many times the usual size the hand that grew less looks, so that one hand alone is nothing.
const growth = (sample, usual) => Math.min(...SIZES.map((key) => sample[key] / usual[key]));

function rising(samples, usual) {
  if (samples.length <= PUSH_RISES) return false;
  const last = samples.slice(-PUSH_RISES - 1);
  return last.slice(1).every((sample, i) => {
    const least = (PUSH_RATE * (sample.time - last[i].time)) / 1000;
    return SIZES.every((key) => (sample[key] - last[i][key]) / usual[key] >= least);
  });
}

// For the debug readout: what `pushed` sees if the hands now have the sizes in `now`.
export function pushStats(samples, now) {
  const usual = usualSizes(samples, now);
  if (!usual) return null;
  const [a, b] = SIZES.map((key) => now[key] / usual[key]);
  return { a, b, min: growth(now, usual), rising: rising(samples, usual) };
}

// Both hands coming quickly towards the camera, as of the newest sample. The spell decides whether it
// throws or, when it is not ready, fizzles.
export function pushed(pair, now) {
  const usual = usualSizes(pair.sizes, now);
  if (!usual) return false;
  if (growth(now, usual) >= PUSH_ONSET && rising(pair.sizes, usual)) return true;
  if (growth(now, usual) < PUSH_GROWTH) return false;
  const previous = pair.sizes.at(-2);
  return now.time - previous.time >= PUSH_CONFIRM_MS || growth(previous, usual) >= PUSH_GROWTH;
}

// How far the hands have got towards a push, 0..1, for the look: it rises at once and eases back.
function followPush(level, samples, ms) {
  const now = samples.at(-1);
  const usual = usualSizes(samples, now);
  const past = usual ? growth(now, usual) - 1 - PUSH_DEAD : 0;
  const raw = Math.min(1, Math.max(0, past / (PUSH_ONSET - 1 - PUSH_DEAD)));
  const eased = level * Math.exp(-ms / PUSH_RELEASE_MS);
  return Math.max(raw, eased < 0.01 ? 0 : eased);
}

function keep(history, sample) {
  history.push(sample);
  while (sample.time - history[0].time > PUSH_BASELINE_MS) history.shift();
}

// Records the hands' sizes. After a longer stretch in which they could not be measured, a push is
// judged afresh, so that the jump back is not read as one.
function measure(pair, time, [a, b]) {
  if (pair.unmeasured && time - pair.sizes.at(-1)?.time > KEEP_SAMPLES_GAP_MS) {
    Object.assign(pair, { sizes: [], push: 0 });
  }
  pair.unmeasured = false;
  keep(pair.sizes, { time, sizeA: a.track.size, sizeB: b.track.size });
}

// Adds the time since the last readable frame to the charge of an armed pair.
export function charge(pair, time, fullMs) {
  if (pair.countedAt !== null) pair.heldMs += time - pair.countedAt;
  pair.countedAt = time;
  pair.charge = Math.min(1, pair.heldMs / fullMs);
}

// `fits(both, aspect)`: the hands are making the pose. `interrupted(both, aspect)`: the hands cannot be read right now; if both are there and
// `measurable(both, aspect)`, their sizes still count. `report(pair, step)`.
// `debug`: keep what the last frame looked like, for inspect().
export function createPair(options) {
  const { holdMs, graceMs, fits, interrupted, report, debug = false } = options;
  const { measurable = () => true } = options;
  let pair = null;
  let trace = null;
  let locked = null; // after a fizzle: {size, seenAt}, the hands' usual size before that push

  // The id stays for the life of the pair, even when a re-found hand gets a new track.
  const newPair = ([a, b]) => ({
    ...newPose(),
    id: `${a.track.id}+${b.track.id}`,
    tracks: [a.track, b.track],
    samples: [], // where the hands were in the readable frames
    sizes: [], // see `measure`
    unmeasured: false, // the hands could not be measured since the last entry in `sizes`
    heldMs: 0, // charging time, without the frozen parts
    countedAt: null,
    frozen: false,
    charge: 0,
    push: 0,
    step: 0,
    point: null,
    radius: 0,
  });

  function setStep(step) {
    if (pair.step === step) return;
    pair.step = step;
    report(pair, step);
  }

  function reset() {
    locked = null;
    if (!pair) return;
    setStep(0);
    pair = null;
  }

  // Gives up a pair that was pushed too soon. No new one forms until the hands pushed forward have
  // come back, or gone.
  function fizzle() {
    const sample = pair.sizes.at(-1);
    const { sizeA, sizeB } = usualSizes(pair.sizes, sample);
    reset();
    locked = { size: Math.max(sizeA, sizeB), seenAt: sample.time };
  }

  function released(seen, time) {
    if (seen.length !== 2) return time - locked.seenAt > FIZZLE_AWAY_MS;
    locked.seenAt = time;
    return Math.max(...seen.map(({ track }) => track.size)) <= PUSH_ONSET * locked.size;
  }

  // The armed pair's hands in this frame, or null if one is missing. A hand that turns up near
  // where a missing one was takes its place; any other is a stranger and ignored.
  function members(seen, time, aspect) {
    const found = pair.tracks.map((track) => seen.find((entry) => entry.track === track));
    pair.tracks.forEach((lost, i) => {
      if (found[i]) return;
      const gap = ({ track }) => distance(lost.centre, track.centre, aspect);
      const [nearest] = seen
        .filter(({ track }) => !pair.tracks.includes(track))
        .filter(({ track }) => withinReach(lost, track, time, aspect))
        .sort((a, b) => gap(a) - gap(b));
      if (!nearest) return;
      found[i] = nearest;
      pair.tracks[i] = nearest.track;
    });
    return found.every(Boolean) ? found : null;
  }

  // `seen` holds the hands of this frame that may take part, as {track, hand, pinch}. Returns null when
  // no pair is armed, and otherwise {pair, both, now}: `both` is null while a hand is missing and
  // `now`, the sample of this frame, is null while the pair is interrupted.
  function update(seen, time, aspect) {
    if (debug) trace = { seen, time, aspect, pair: null };
    if (pair?.armed && time - pair.lastMatch > graceMs) reset();
    if (locked) {
      if (!released(seen, time)) return null;
      locked = null;
    }
    let both = seen.length === 2 ? [...seen].sort((a, b) => a.track.id - b.track.id) : null;
    if (pair?.armed) both = members(seen, time, aspect);
    else if (pair && both?.some(({ track }) => !pair.tracks.includes(track))) reset();
    const matches = Boolean(both) && fits(both, aspect);
    if (!pair && matches) pair = newPair(both);
    if (!pair) return null;
    if (debug) trace.pair = pair;
    hold(pair, matches, time, holdMs);
    if (pair.since === null) {
      pair = null;
      return null;
    }
    if (!both || interrupted(both, aspect)) {
      if (!pair.armed) return null;
      Object.assign(pair, { frozen: true, countedAt: null });
      // A hand misread as closed or pointing is still there to be measured.
      if (both && measurable(both, aspect)) measure(pair, time, both);
      else pair.unmeasured = true;
      return { pair, both, now: null };
    }

    const [a, b] = both.map(({ track }) => track);
    const corrected = ({ x, y }) => ({ x: x * aspect, y });
    const now = {
      time,
      a: corrected(a.centre),
      b: corrected(b.centre),
      sizeA: a.size,
      sizeB: b.size,
    };
    const since = time - (pair.samples.at(-1)?.time ?? time);
    // After a longer one, the movement starts anew.
    if (pair.frozen && time - pair.samples.at(-1)?.time > KEEP_SAMPLES_GAP_MS) pair.samples = [];
    pair.frozen = false;
    pair.point = between(a.centre, b.centre);
    pair.radius = distance(a.centre, b.centre, aspect) / 2;
    keep(pair.samples, now);
    measure(pair, time, both);
    pair.push = followPush(pair.push, pair.sizes, since);
    return pair.armed ? { pair, both, now } : null;
  }

  // Whether this hand is busy with the armed pair.
  const holds = (track) => Boolean(pair?.armed) && pair.tracks.includes(track);
  const current = () => (pair?.armed ? pair : null);

  // For the debug readout; changes nothing. Null if the frame at `time` was not looked at. A pair
  // that was thrown or given up in that very frame is still described, with `gone` set.
  function inspect(time) {
    if (trace?.time !== time) return null;
    const { seen, aspect } = trace;
    const used = trace.pair && (trace.pair === pair || trace.pair.armed) ? trace.pair : null;
    let both = seen.length === 2 ? [...seen].sort((a, b) => a.track.id - b.track.id) : null;
    if (used) {
      const found = used.tracks.map((track) => seen.find((entry) => entry.track === track));
      both = found.every(Boolean) ? found : null;
    }
    const reasons = [];
    if (!both && used?.armed) reasons.push('one hand missing');
    else if (!both) reasons.push(`needs two hands, sees ${seen.length}`);
    if (used && !used.armed) reasons.push(`holding ${Math.round(time - used.since)}/${holdMs} ms`);
    if (locked) reasons.push('fizzled: waiting for the hands to come back');
    let push = null;
    if (used && both) {
      const [a, b] = both.map(({ track }) => track.size);
      push = pushStats(used.sizes, { time, sizeA: a, sizeB: b });
      // A frame that was not read throws nothing.
      if (push && used.frozen) push.rising = false;
    }
    const info = {
      state: used ? (used.armed ? 'armed' : 'holding') : 'none',
      gone: Boolean(used) && used !== pair,
      step: used && used === pair ? used.step : 0,
      charge: used?.charge ?? 0,
      frozen: used?.frozen ?? false,
      level: used?.push ?? 0,
      hands: both?.map(({ track }) => `${track.handedness}#${track.id}`) ?? [],
      push,
      reasons,
    };
    return { info, both, aspect, pair: used };
  }

  return { update, setStep, reset, fizzle, holds, current, inspect };
}
