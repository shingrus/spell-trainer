// The recording format: hand points of tracker frames, never images.
// {version, userAgent, video: {width, height}, startedAt, frames: [{timestamp, aspect,
//   hands: [{handedness, landmarks: [[x, y, z], …], worldLandmarks: [[x, y, z], …]}]}]}
export const RECORDING_VERSION = 1;

const round = (value) => Math.round(value * 1e5) / 1e5;
const pack = (points) => points.map(({ x, y, z }) => [round(x), round(y), round(z)]);
const unpack = (points) => points.map(([x, y, z]) => ({ x, y, z }));

export const packFrame = ({ timestamp, aspect, hands }) => ({
  timestamp: round(timestamp),
  aspect: round(aspect),
  hands: hands.map(({ handedness, landmarks, worldLandmarks }) => ({
    handedness,
    landmarks: pack(landmarks),
    worldLandmarks: pack(worldLandmarks),
  })),
});

export const unpackFrame = ({ timestamp, aspect, hands }) => ({
  timestamp,
  aspect,
  hands: hands.map(({ handedness, landmarks, worldLandmarks }) => ({
    handedness,
    landmarks: unpack(landmarks),
    worldLandmarks: unpack(worldLandmarks),
  })),
});

export function fileName(date) {
  const two = (value) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `spellbook-recording-${day}-${time}.json`;
}
