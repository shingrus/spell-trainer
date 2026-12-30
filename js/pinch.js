// The pinch of thumb and index fingertips, read from one hand. The gap is measured in the image, in
// palms of the tilt-proof size: the 3D points are much noisier where the two tips meet.
import { fingerBends } from './pose.js';
import { distance } from './measure.js';

// The gap between the two limits is neither, so a pinch that loosens a little stays a pinch.
export const PINCH_CLOSED_PALMS = 0.3;
export const PINCH_OPEN_PALMS = 0.6;
// The tips of a fist meet too, but its index is curled.
export const PINCH_MAX_BEND_DEG = 70;

// `size` is the hand's steadySize(). Returns {gap, bend, closed, open, held}: `held` is whether a
// pinch made before still counts as one.
export function readPinch(hand, size, aspect) {
  const gap = distance(hand.landmarks[4], hand.landmarks[8], aspect) / size;
  const bend = fingerBends(hand)[0];
  const curled = bend > PINCH_MAX_BEND_DEG;
  const open = gap >= PINCH_OPEN_PALMS;
  return { gap, bend, closed: !curled && gap <= PINCH_CLOSED_PALMS, open, held: !curled && !open };
}

export function pinchPoint({ landmarks }) {
  return { x: (landmarks[4].x + landmarks[8].x) / 2, y: (landmarks[4].y + landmarks[8].y) / 2 };
}
