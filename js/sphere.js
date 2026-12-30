// Fireball, a two-hand gesture: hold an invisible ball, stroke it until it catches fire, let it
// grow, then throw it. Step 1 is the hold, step 2 the burning ball, which goes out if left alone.
// Pushed before it can be thrown, the ball fizzles and has to be begun again.
import { isFistLike, isPointing } from './pose.js';
import { DEBOUNCE_MS, distance, median } from './measure.js';
import { baseline, between, charge as addCharge, createPair, pushed } from './pair.js';

export const SPHERE_MIN_PALMS = 0.8; // between the palm centres, in the mean palm length of the two
export const SPHERE_MAX_PALMS = 3.5;
export const SPHERE_HOLD_MS = 400;
// An armed sphere survives this long without the pair, its charge frozen while a hand is missing,
// pointing, pinching, closed or too close to the other.
export const SPHERE_GRACE_MS = 700;
export const SPHERE_MIN_CHARGE = 0.12; // needed to throw it; a throw this early is a small one
export const SPHERE_FULL_MS = 3000; // the charge is the time since step 2, as a part of this
// Stroking is the line between the hands turning while its length stays about the same. The
// distances are in palms of the tilt-proof size.
export const STROKE_WINDOW_MS = 2500;
// It takes two swings in a row, one each way, so that adjusting the hands once is not enough.
export const STROKE_SWING_PALMS = 1; // travel of each swing
export const STROKE_REVERSAL_PALMS = 0.3; // travel back that ends a swing
export const STROKE_DEAD_PALMS = 0.1; // movement this small is landmark jitter
export const STROKE_GAP_TOLERANCE = 0.3; // of the median distance between the hands
export const STROKE_MAX_DRIFT = 0.3; // the midpoint's travel, as a part of the mean hand's
// A burning ball is tended by hands still moving around it: this far within the window.
export const TEND_PALMS = 0.6;
export const TEND_WINDOW_MS = 500;
export const SPHERE_IDLE_MS = 2500; // untended for this long, it goes out
export const SPHERE_FADE_AFTER_MS = 500; // untended for this long, it starts to die down
// Stir only livens up the flame: how fast the hands move around their midpoint, in palm lengths.
export const STIR_MIN_SPEED = 0.6; // palms per second; slower is landmark jitter
export const STIR_FULL_SPEED = 6;
export const STIR_SMOOTHING_MS = 200;
export const SPREAD_PALMS = 2; // growth of the distance between the hands
export const SPREAD_EACH_PALMS = 0.7; // each hand has to move sideways and outwards, this far
export const SPREAD_MAX_RATIO = 2; // between the two hands' outward travels
export const SPREAD_MAX_SLOPE = 0.5; // of each hand's path, vertical to outward
export const SPREAD_WINDOW_MS = 250;
export const SPREAD_MAX_DROP_PALMS = 0.5; // vertical movement of the midpoint

export const palmsApart = ([a, b], aspect) =>
  distance(a.track.centre, b.track.centre, aspect) / ((a.track.size + b.track.size) / 2);

// `pinch` is what readPinch() made of the hand: one pinching is drawing, not holding.
const unfit = ({ hand, pinch }) => isPointing(hand) || isFistLike(hand) || pinch.closed;

// Hands that cannot be read as holding a ball right now; too far apart is not one of these.
const interrupted = (both, aspect) =>
  palmsApart(both, aspect) < SPHERE_MIN_PALMS || both.some(unfit);

const fits = (both, aspect) =>
  !interrupted(both, aspect) && palmsApart(both, aspect) <= SPHERE_MAX_PALMS;

// Hands that have met hide each other, so their sizes are not to be trusted.
const measurable = (both, aspect) => palmsApart(both, aspect) >= SPHERE_MIN_PALMS;

// For the debug readout: why these two hands are not holding a ball.
function problems(both, aspect) {
  const list = both.flatMap((entry, i) => {
    if (!unfit(entry)) return [];
    const { hand, pinch } = entry;
    const pose = pinch.closed ? 'pinching' : isPointing(hand) ? 'pointing' : 'fist-like';
    return [`hand ${'AB'[i]} ${pose}`];
  });
  const gap = palmsApart(both, aspect);
  if (gap < SPHERE_MIN_PALMS) list.push(`gap ${gap.toFixed(2)} < ${SPHERE_MIN_PALMS}`);
  if (gap > SPHERE_MAX_PALMS) list.push(`gap ${gap.toFixed(2)} > ${SPHERE_MAX_PALMS}`);
  return list;
}

// How far a burning ball has died down, 0..1.
function fadeOf({ step, idleMs }) {
  const dying = (idleMs - SPHERE_FADE_AFTER_MS) / (SPHERE_IDLE_MS - SPHERE_FADE_AFTER_MS);
  return step === 2 ? Math.min(1, Math.max(0, dying)) : 0;
}

// The stir level after `ms` more, following the current speed with some smoothing.
function stirred(level, before, now, ms) {
  const change = Math.hypot(
    now.b.x - now.a.x - (before.b.x - before.a.x),
    now.b.y - now.a.y - (before.b.y - before.a.y),
  );
  const speed = change / ((now.sizeA + now.sizeB) / 2) / (ms / 1000);
  const target = speed < STIR_MIN_SPEED ? 0 : Math.min(1, speed / STIR_FULL_SPEED);
  return level + (target - level) * (1 - Math.exp(-ms / STIR_SMOOTHING_MS));
}

// How far a point travelled, not counting jitter: it drags an anchor on a leash of `slack`.
function travelled(points, slack) {
  let { x, y } = points[0];
  let total = 0;
  for (const point of points) {
    const far = Math.hypot(point.x - x, point.y - y);
    if (far <= slack) continue;
    const part = (far - slack) / far;
    x += (point.x - x) * part;
    y += (point.y - y) * part;
    total += far - slack;
  }
  return total;
}

const angle = ({ a, b }) => Math.atan2(b.y - a.y, b.x - a.x);

// The shorter way from one direction to another, so that crossing ±180° is no full turn.
const turnBetween = (before, now) => {
  const change = angle(now) - angle(before);
  return change - 2 * Math.PI * Math.round(change / (2 * Math.PI));
};

// Where the end of the line from a to b is along its way round, in palms and without jitter.
function pathAround(samples, gaps, palm) {
  let arc = 0;
  let anchor = 0;
  return samples.map((sample, i) => {
    if (i) arc += (turnBetween(samples[i - 1], sample) * gaps[i]) / palm;
    const move = arc - anchor;
    if (Math.abs(move) > STROKE_DEAD_PALMS) anchor += move - Math.sign(move) * STROKE_DEAD_PALMS;
    return anchor;
  });
}

// The travel of each swing: a run in one direction, ended by a real way back.
function swings(path) {
  const lengths = [];
  let direction = 0;
  let from = 0;
  let to = 0;
  let low = 0;
  let high = 0;
  for (const at of path) {
    if (!direction) {
      low = Math.min(low, at);
      high = Math.max(high, at);
      if (at - low > STROKE_REVERSAL_PALMS) [direction, from, to] = [1, low, at];
      else if (high - at > STROKE_REVERSAL_PALMS) [direction, from, to] = [-1, high, at];
    } else if ((at - to) * direction >= 0) {
      to = at;
    } else if ((to - at) * direction > STROKE_REVERSAL_PALMS) {
      lengths.push(Math.abs(to - from));
      [direction, from, to] = [-direction, to, at];
    }
  }
  if (direction) lengths.push(Math.abs(to - from));
  return lengths;
}

// How far the samples have got towards stroking a ball, 0..1; at 1 it catches fire.
function stroked(samples) {
  const gaps = samples.map(({ a, b }) => distance(a, b, 1));
  const usual = median(gaps);
  if (gaps.some((gap) => Math.abs(gap - usual) > STROKE_GAP_TOLERANCE * usual)) return 0;
  const palm = median(samples.map(({ sizeA, sizeB }) => (sizeA + sizeB) / 2));
  const lengths = swings(pathAround(samples, gaps, palm));
  if (!lengths.length) return 0;
  const part = (length = 0) => Math.min(1, length / STROKE_SWING_PALMS);
  const done = Math.max(...lengths.map((length, i) => (part(length) + part(lengths[i + 1])) / 2));
  const slack = STROKE_DEAD_PALMS * palm;
  const a = travelled(samples.map((sample) => sample.a), slack) / palm;
  const b = travelled(samples.map((sample) => sample.b), slack) / palm;
  const middle = travelled(samples.map((sample) => between(sample.a, sample.b)), slack) / palm;
  // Carried across the frame, or one hand doing most of it, rather than both around each other.
  return middle < (STROKE_MAX_DRIFT * (a + b)) / 2 ? done : 0;
}

// Whether the hands have moved around each other lately.
function tending(samples, now) {
  const then = samples.findLast((sample) => now.time - sample.time >= TEND_WINDOW_MS);
  if (!then) return false;
  const gap = distance(now.a, now.b, 1) / ((now.sizeA + now.sizeB) / 2);
  return Math.abs(turnBetween(then, now)) * gap >= TEND_PALMS;
}

// Both hands were flung apart sideways. Sample positions are already aspect-corrected.
function spread(samples, now) {
  const earlier = baseline(samples, now, SPREAD_WINDOW_MS);
  if (!earlier) return false;
  const then = earlier.at(-1);
  const palm = (then.sizeA + then.sizeB) / 2;
  const apart = distance(then.a, then.b, 1);
  // Like a push: further apart than usual, so that reopening closed hands does not count.
  const usual = median(earlier.map((sample) => distance(sample.a, sample.b, 1)));
  if (distance(now.a, now.b, 1) - Math.max(usual, apart) < SPREAD_PALMS * palm) return false;
  const drop = Math.abs(between(now.a, now.b).y - between(then.a, then.b).y);
  if (drop > SPREAD_MAX_DROP_PALMS * palm) return false;
  const side = Math.sign(then.a.x - then.b.x); // which way is outwards for the first hand
  const paths = [
    [then.a, now.a, side],
    [then.b, now.b, -side],
  ].map(([from, to, outwards]) => ({ out: (to.x - from.x) * outwards, rise: to.y - from.y }));
  const level = ({ out, rise }) =>
    out >= SPREAD_EACH_PALMS * palm && Math.abs(rise) <= SPREAD_MAX_SLOPE * out;
  const [first, second] = paths.map(({ out }) => out);
  return (
    paths.every(level) &&
    Math.max(first, second) <= SPREAD_MAX_RATIO * Math.min(first, second)
  );
}

// `report(pair, step)`, `cast(pair, time, details)` and `fizzle(pair, time, details)` are how the
// engine hears about it.
export function createSphere({ report, cast, fizzle, debug: debugging = false }) {
  const hands = createPair({
    holdMs: SPHERE_HOLD_MS,
    graceMs: SPHERE_GRACE_MS,
    fits,
    interrupted,
    measurable,
    report,
    debug: debugging,
  });

  // Before it burns, a hand that stays closed, pointing or pinching gives the ball up.
  function closedForGood(pair, both, time) {
    if (!both.some(unfit)) {
      pair.closedFrames = 0;
      pair.openAt = time;
      return false;
    }
    pair.closedFrames++;
    return pair.closedFrames > 1 && time - pair.openAt > DEBOUNCE_MS;
  }

  function drop(pair, time) {
    const { point: origin, radius, charge, step } = pair;
    hands.fizzle();
    fizzle(pair, time, { origin, radius, charge, lit: step === 2 });
  }

  // Back to being held, to be stroked alight again.
  function goOut(pair) {
    Object.assign(pair, { heldMs: 0, countedAt: null, charge: 0, stroke: [], strokeDone: 0 });
    hands.setStep(1);
  }

  function update(seen, time, aspect) {
    const read = hands.update(seen, time, aspect);
    if (!read) return;
    const { pair, both, now } = read;
    if (pair.step < 2 && both && closedForGood(pair, both, time)) {
      hands.reset();
      return;
    }
    if (!now) {
      // Where the hands were lost or met, the movement starts anew.
      if (!both || palmsApart(both, aspect) < SPHERE_MIN_PALMS) {
        Object.assign(pair, { stroke: [], strokeDone: 0 });
      }
      return;
    }

    const before = pair.samples.at(-2);
    pair.stir ??= 0;
    if (before) pair.stir = stirred(pair.stir, before, now, time - before.time);
    const push = pushed(pair, now);
    if (pair.step < 2) {
      hands.setStep(1);
      if (push) {
        drop(pair, time);
        return;
      }
      pair.stroke ??= [];
      pair.stroke.push(now);
      while (time - pair.stroke[0].time > STROKE_WINDOW_MS) pair.stroke.shift();
      // lastMatch: only while the hands are still close enough to hold a ball.
      pair.strokeDone = pair.lastMatch === time ? stroked(pair.stroke) : 0;
      if (pair.strokeDone < 1) return;
      pair.idleMs = 0;
    } else {
      const idle = pair.countedAt === null ? 0 : time - pair.countedAt;
      pair.idleMs = tending(pair.samples, now) ? 0 : pair.idleMs + idle;
      if (pair.idleMs >= SPHERE_IDLE_MS) {
        goOut(pair);
        return;
      }
    }
    addCharge(pair, time, SPHERE_FULL_MS);
    hands.setStep(2);

    if (pair.charge < SPHERE_MIN_CHARGE) {
      if (push) drop(pair, time);
      return;
    }
    const kind = push ? 'push' : spread(pair.samples, now) ? 'spread' : null;
    if (!kind) return;
    const { point: origin, radius, charge } = pair;
    cast(pair, time, { origin, radius, charge, throw: kind });
    hands.reset();
  }

  function active() {
    const pair = hands.current();
    if (!pair?.step) return null;
    const { id: hand, step, point, radius, charge, stir, frozen } = pair;
    const lit = step === 2;
    const stroke = lit ? 1 : (pair.strokeDone ?? 0);
    const fade = fadeOf(pair);
    const push = lit ? pair.push : 0;
    const shown = { point: { ...point }, radius, charge, stir, stroke, fade, frozen, push };
    return { hand, spell: 'fireball', step, ...shown };
  }

  // For the debug readout; see createPair's inspect().
  function debug(time) {
    const seen = hands.inspect(time);
    if (!seen) return null;
    const { info, both, aspect, pair } = seen;
    if (both) info.reasons.unshift(...problems(both, aspect));
    return {
      ...info,
      gap: both ? palmsApart(both, aspect) : null,
      stroke: info.step === 2 ? 1 : (pair?.strokeDone ?? 0),
      fade: info.step === 2 ? fadeOf(pair) : 0,
      ready: info.step === 2 && info.charge >= SPHERE_MIN_CHARGE,
    };
  }

  // Whether this hand is one of a burning ball's.
  const burning = (track) => hands.holds(track) && hands.current().step === 2;

  return { update, holds: hands.holds, burning, reset: hands.reset, active, debug };
}
