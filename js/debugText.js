// The text of engine.debug(), shared by the ?debug panel and tools/replay.mjs.
import { FROST_FINGERS, FROST_TURNS } from './frost.js';

const percent = (value) => (value * 100).toFixed(1);
const yesNo = (value) => (value ? 'yes' : 'no');

export function handText({ handedness, id, palm, size, pointing, fistLike, open, pinching }) {
  const flags = [pointing && 'pointing', fistLike && 'fist-like', open && 'open', pinching && 'pinching'].filter(Boolean);
  const pose = flags.join(' ') || '-';
  return `${handedness}#${id} palm ${percent(palm)}% size ${percent(size)}% ${pose}`;
}

export function pushText({ push, level }) {
  const ratios = push
    ? `A ${push.a.toFixed(2)} B ${push.b.toFixed(2)} min ${push.min.toFixed(2)} rising ${yesNo(push.rising)}`
    : 'no baseline';
  return `push ${ratios} level ${level.toFixed(2)}`;
}

function stateText({ state, gone, step, charge, frozen, ready }) {
  const flags = `charge ${charge.toFixed(2)} ready ${yesNo(ready)}${frozen ? ' FROZEN' : ''}`;
  return `${gone ? 'ended this frame' : state} step ${step} ${flags}`;
}

// The lines of the two-hand spell: state, pose, push and, if any, why it does not fit.
export function pairText(pair) {
  if (!pair) return ['not looked at'];
  const gap = pair.gap === null ? '-' : pair.gap.toFixed(2);
  const lines = [
    stateText(pair),
    `stroke ${pair.stroke.toFixed(2)} fade ${pair.fade.toFixed(2)} gap ${gap} palms`,
  ];
  if (pair.hands.length) lines.push(`A=${pair.hands[0]} B=${pair.hands[1]}`);
  lines.push(pushText(pair));
  if (pair.reasons.length) lines.push(`why: ${pair.reasons.join('; ')}`);
  return lines;
}

// One hand's Frost: the step and charge, the wiggle score against what it takes, and the fist.
export function frostText(frost) {
  const { handedness, id, step, charge, score, fingers, open, travel, wiggled } = frost;
  const since = frost.sinceFist === null ? '-' : `${Math.round(frost.sinceFist)} ms ago`;
  return (
    `${handedness}#${id} step ${step} charge ${charge.toFixed(2)} ` +
    `wiggle ${score}/${FROST_TURNS} fingers ${fingers}/${FROST_FINGERS} open ${open.toFixed(1)} ` +
    `travel ${travel.toFixed(2)} wiggled ${Math.round(wiggled)} ms fist ${yesNo(frost.fist)} ` +
    `closed ${since}: ${frost.reason}`
  );
}

// One hand's Lightning: the pinch, how far the Z has got, and why it is not getting further.
export function lightningText(lightning) {
  const { handedness, id, gap, bend, pinch, step, strokes, ready, reason } = lightning;
  const since = lightning.sinceReady === null ? '' : ` for ${Math.round(lightning.sinceReady)} ms`;
  return (
    `${handedness}#${id} pinch ${gap.toFixed(2)} ${pinch} index ${Math.round(bend)}° ` +
    `step ${step} strokes ${strokes} ready ${yesNo(ready)}${since}: ${reason}`
  );
}
