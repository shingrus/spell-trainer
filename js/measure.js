// What the gesture readers share. Distances are in image heights: x is scaled by the frame aspect.

export const DEBOUNCE_MS = 80; // contradiction tolerated while a pose is being held; one frame always is

// A palm is about this many times longer than it is wide (knuckle 5 to knuckle 17).
export const WIDTH_FACTOR = 1.33;
// How far a hand may be from where it was last seen, in palm lengths, to count as the same one.
export const MATCH_PALMS = 1.5;
export const MATCH_PALMS_PER_SECOND = 12; // added for the time since then

const PALM = [0, 5, 9, 13, 17];

export function palmCentre(landmarks) {
  const sum = (axis) => PALM.reduce((total, i) => total + landmarks[i][axis], 0);
  return { x: sum('x') / PALM.length, y: sum('y') / PALM.length };
}

export const distance = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

// The palm length, not shrunk by a tilt: the width across the knuckles barely changes then.
export const steadySize = (landmarks, aspect) =>
  Math.max(
    distance(landmarks[0], landmarks[9], aspect),
    WIDTH_FACTOR * distance(landmarks[5], landmarks[17], aspect),
  );

// Whether a hand seen now at `centre` can be the one that `track` last saw.
export function withinReach(track, { centre, palm }, time, aspect) {
  const seconds = (time - track.seenAt) / 1000;
  // The larger palm: a blurred frame can shrink either.
  const reach = Math.max(track.palm, palm) * (MATCH_PALMS + MATCH_PALMS_PER_SECOND * seconds);
  return distance(track.centre, centre, aspect) <= reach;
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export const newPose = () => ({ since: null, lastMatch: 0, misses: 0, armed: false });

// Arms the pose once it has matched for holdMs.
export function hold(pose, matches, time, holdMs) {
  if (matches) {
    pose.since ??= time;
    pose.lastMatch = time;
    pose.misses = 0;
    if (time - pose.since >= holdMs) pose.armed = true;
  } else if (!pose.armed && pose.since !== null) {
    pose.misses++;
    // At a low frame rate a single bad frame already lasts longer than DEBOUNCE_MS.
    if (pose.misses > 1 && time - pose.lastMatch > DEBOUNCE_MS) pose.since = null;
  }
}
