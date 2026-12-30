// Reads a zig-zag out of a trail of points: strokes that alternate left and right while going down.
// The trail is [{time, x, y}] in normalized image coordinates; distances here are in palm lengths.

export const ZIG_STROKES = 3;
export const ZIG_MIN_PALMS = 0.8; // horizontal travel of the first and last stroke
export const ZIG_MID_MIN_PALMS = 0.5; // of the middle one, which is short in a ⚡ shape
// How far a stroke may stray from the straight line between its ends, as a part of that line's
// length. A half circle strays 0.5.
export const ZIG_MAX_BOW = 0.25;
export const ZIG_HYSTERESIS_PALMS = 0.25; // travel back that confirms a reversal
export const ZIG_DOWN_PALMS = 0.5; // net drop, which tells a zig-zag from a wagging finger
export const ZIG_STROKE_MS = 900;
export const ZIG_TOTAL_MS = 1800; // from the start of the first stroke to the release

// Runs of movement in one horizontal direction, as indices into xs.
function findRuns(xs) {
  const runs = [];
  let direction = 0;
  let from = 0;
  let to = 0;
  let low = 0;
  let high = 0;
  xs.forEach((x, i) => {
    if (!direction) {
      if (x < xs[low]) low = i;
      if (x > xs[high]) high = i;
      if (x - xs[low] > ZIG_HYSTERESIS_PALMS) [direction, from, to] = [1, low, i];
      else if (xs[high] - x > ZIG_HYSTERESIS_PALMS) [direction, from, to] = [-1, high, i];
    } else if ((x - xs[to]) * direction >= 0) {
      to = i;
    } else if ((xs[to] - x) * direction > ZIG_HYSTERESIS_PALMS) {
      runs.push({ from, to, direction });
      [direction, from, to] = [-direction, to, i];
    }
  });
  if (direction) runs.push({ from, to, direction });
  return runs;
}

// How far the samples from `start` to `end` bulge off the chord, relative to its length.
function bowOf(xs, ys, start, end) {
  const dx = xs[end] - xs[start];
  const dy = ys[end] - ys[start];
  let off = 0;
  for (let i = start + 1; i < end; i++) {
    off = Math.max(off, Math.abs(dx * (ys[i] - ys[start]) - dy * (xs[i] - xs[start])));
  }
  return off / (dx * dx + dy * dy);
}

// The stroke within a run, or null if it is too short. Only the last ZIG_STROKE_MS before the run
// arrived at its end count, so resting or drifting beforehand does not spoil the stroke that follows.
function strokeOf(trail, xs, ys, run) {
  const { from, to, direction } = run;
  let arrival = from;
  while ((xs[to] - xs[arrival]) * direction > ZIG_HYSTERESIS_PALMS) arrival++;
  let first = from;
  while (trail[arrival].time - trail[first].time > ZIG_STROKE_MS) first++;
  const travel = (xs[to] - xs[first]) * direction;
  if (travel < ZIG_MID_MIN_PALMS) return null;
  let start = first; // the last sample before the tip left
  for (let i = first + 1; i <= arrival; i++) {
    if (Math.abs(xs[i] - xs[first]) <= ZIG_HYSTERESIS_PALMS) start = i;
  }
  const straightFrom = (i) => bowOf(xs, ys, i, to) <= ZIG_MAX_BOW;
  // A later stroke begins where the one before turned. The first may follow a move up or down that
  // is no part of it, so it is judged only from where the tip left sideways.
  return {
    run,
    direction,
    start,
    long: travel >= ZIG_MIN_PALMS,
    straight: straightFrom(first),
    straightAsFirst: straightFrom(start),
  };
}

// Returns {strokes, path}: how many strokes of an unfinished zig-zag there are, and, once it is
// complete, its corner points [start, corner, corner, end]; otherwise path is null. A complete one
// also has `since`, when its first stroke began, and `direction`, which way the last one goes.
export function readZigzag(trail, aspect, palm) {
  const xs = trail.map((point) => (point.x * aspect) / palm);
  const ys = trail.map((point) => point.y / palm);
  const runs = findRuns(xs);
  let chain = [];
  for (const run of runs) {
    const stroke = strokeOf(trail, xs, ys, run);
    if (!stroke) continue;
    // A curve, as when circling, breaks the zig-zag.
    if (chain.at(-1)?.direction === stroke.direction) chain = [];
    if (chain.length ? stroke.straight : stroke.straightAsFirst) chain.push(stroke);
    else chain = [];
  }
  const last = trail.at(-1);
  // A sliding window: strokes that are too old drop out, the later ones stay.
  chain = chain
    .slice(-ZIG_STROKES)
    .filter((stroke) => last.time - trail[stroke.start].time <= ZIG_TOTAL_MS);
  while (chain.length && !chain[0].long) chain.shift();
  const complete =
    chain.length === ZIG_STROKES &&
    chain.at(-1).long &&
    chain.at(-1).run === runs.at(-1) &&
    ys.at(-1) - ys[chain[0].start] >= ZIG_DOWN_PALMS;
  const corner = ({ x, y }) => ({ x, y });
  const path = complete
    ? [
        corner(trail[chain[0].start]),
        ...chain.slice(1).map((stroke) => corner(trail[stroke.run.from])),
        corner(last),
      ]
    : null;
  const strokes = Math.min(chain.length, ZIG_STROKES - 1);
  if (!path) return { strokes, path };
  return { strokes, path, since: trail[chain[0].start].time, direction: chain.at(-1).direction };
}
