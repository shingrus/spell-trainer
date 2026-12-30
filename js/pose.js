// Pure hand-shape tests on one hand's worldLandmarks (3D metres, so rotation does not matter).

// Bend is the angle at the middle joint between MCP→PIP and PIP→TIP: 0 is straight.
// The gap between the two limits is "neither", so a half-bent finger does not flicker.
export const EXTENDED_MAX_BEND_DEG = 50;
export const CURLED_MIN_BEND_DEG = 80;
// A loosely closed hand leaves fingers short of 'curled', so it is also judged by these.
export const FIST_LIKE_MIN_CURLED = 3;
export const FIST_LIKE_MEAN_BEND_DEG = 75;

const FINGERS = {
  index: [5, 6, 8],
  middle: [9, 10, 12],
  ring: [13, 14, 16],
  pinky: [17, 18, 20],
};

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const length = (v) => Math.hypot(v.x, v.y, v.z);

function bendDegrees(points, [mcp, pip, tip]) {
  const a = sub(points[pip], points[mcp]);
  const b = sub(points[tip], points[pip]);
  const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (length(a) * length(b) || 1);
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}

// The bends of index, middle, ring and pinky, in degrees.
export const fingerBends = ({ worldLandmarks }) =>
  Object.values(FINGERS).map((joints) => bendDegrees(worldLandmarks, joints));

// Returns {index, middle, ring, pinky}, each 'extended', 'curled' or 'between'.
export function fingerStates({ worldLandmarks }) {
  const states = {};
  for (const [name, joints] of Object.entries(FINGERS)) {
    const bend = bendDegrees(worldLandmarks, joints);
    if (bend <= EXTENDED_MAX_BEND_DEG) states[name] = 'extended';
    else if (bend >= CURLED_MIN_BEND_DEG) states[name] = 'curled';
    else states[name] = 'between';
  }
  return states;
}

export function isFist(hand) {
  return Object.values(fingerStates(hand)).every((state) => state === 'curled');
}

// Closed or nearly so. A pointing hand is not, though it has three curled fingers.
export function isFistLike(hand) {
  if (isPointing(hand)) return false;
  const bends = fingerBends(hand);
  return (
    bends.filter((bend) => bend >= CURLED_MIN_BEND_DEG).length >= FIST_LIKE_MIN_CURLED ||
    bends.reduce((sum, bend) => sum + bend) / bends.length >= FIST_LIKE_MEAN_BEND_DEG
  );
}

// The thumb is ignored: a relaxed open hand often keeps it beside the palm.
export function isOpen(hand) {
  return Object.values(fingerStates(hand)).every((state) => state === 'extended');
}

export function isPointing(hand) {
  const { index, middle, ring, pinky } = fingerStates(hand);
  return index === 'extended' && [middle, ring, pinky].every((state) => state === 'curled');
}
