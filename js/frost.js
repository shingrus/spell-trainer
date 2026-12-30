// Frost, a one-hand gesture: wiggle the fingers of an open hand to gather the cold, close the hand
// into a fist, then spring it open. The longer the wiggling, the bigger the frost.
import { EXTENDED_MAX_BEND_DEG, fingerBends, isFistLike } from './pose.js';

// Wiggling is each of a few fingers bending and straightening again and again. A turn is a finger
// going back the way it came; a hand that only opens or only closes turns each finger once at most.
export const FROST_SWING_DEG = 20; // travel back that makes a turn; smaller is landmark jitter
export const FROST_TURNS = 2; // turns a finger needs within the window to count as wiggling
export const FROST_FINGERS = 2; // fingers that have to be wiggling
export const FROST_WINDOW_MS = 900;
export const FROST_IDLE_MS = 250; // without a turn of any finger for this long, the wiggling is over
export const FROST_MIN_OPEN = 3; // fingers extended on average over the window
// How far the palm may travel within the shorter window, in palms: a waving hand is not wiggling.
export const FROST_STILL_PALMS = 0.5;
export const FROST_STILL_WINDOW_MS = 500;
export const FROST_MIN_WIGGLE_MS = 400; // needed to show, and to cast
export const FROST_FULL_MS = 2500; // the charge is the time wiggled, as a part of this
export const FROST_CLOSE_MS = 500; // the fist has to close this soon after the wiggling
export const FROST_FIST_MS = 60; // closed this long, it is a fist and not a misread frame
export const FROST_HOLD_MS = 1500; // the fist has to open this soon after closing
// The fist springs open: from the last closed frame to all four fingers straight within this.
export const FROST_OPEN_MS = 220;
export const FROST_OPEN_BEND_DEG = 35; // mean bend of a hand that has opened wide
export const FROST_RADIUS_PALMS = 0.8; // of the gathered cold around the palm
const DROPPED_SHOWN_MS = 1500; // for the debug readout

const TIPS = [4, 8, 12, 16, 20];

const newFinger = () => ({ way: 0, low: null, high: null, lowAt: 0, highAt: 0, turns: [] });

const newState = (track) => ({
  track,
  fingers: [newFinger(), newFinger(), newFinger(), newFinger()],
  samples: [], // {time, x, y, extended} of the frames that were not closed
  turnedAt: -Infinity,
  wiggle: null, // {since, last}
  fistSince: null,
  fistAt: -Infinity, // the last closed frame
  armed: null, // {closedAt, charge}
  step: 0,
  point: null,
  tips: null,
  dropped: null, // {why, time}
  seen: null, // what the last frame read, for debug()
});

// Follows one finger's bend; returns whether it has just turned.
function turned(finger, bend, time) {
  if (finger.low === null) {
    Object.assign(finger, { low: bend, high: bend, lowAt: time, highAt: time });
    return false;
  }
  if (!finger.way) {
    if (bend < finger.low) Object.assign(finger, { low: bend, lowAt: time });
    if (bend > finger.high) Object.assign(finger, { high: bend, highAt: time });
    if (bend - finger.low > FROST_SWING_DEG) {
      Object.assign(finger, { way: 1, high: bend, highAt: time });
    } else if (finger.high - bend > FROST_SWING_DEG) {
      Object.assign(finger, { way: -1, low: bend, lowAt: time });
    }
    return false;
  }
  const up = finger.way > 0;
  const [end, endAt] = up ? [finger.high, finger.highAt] : [finger.low, finger.lowAt];
  if ((bend - end) * finger.way >= 0) {
    Object.assign(finger, up ? { high: bend, highAt: time } : { low: bend, lowAt: time });
    return false;
  }
  if ((end - bend) * finger.way <= FROST_SWING_DEG) return false;
  finger.way = -finger.way;
  Object.assign(finger, up ? { low: bend, lowAt: time } : { high: bend, highAt: time });
  finger.turns.push(endAt);
  return true;
}

// How far the palm has travelled lately, in palms: the diagonal of the box around where it was.
function travel(samples, time, size) {
  const recent = samples.filter((sample) => time - sample.time <= FROST_STILL_WINDOW_MS);
  const span = (axis) => {
    const values = recent.map((sample) => sample[axis]);
    return values.length ? Math.max(...values) - Math.min(...values) : 0;
  };
  return Math.hypot(span('x'), span('y')) / size;
}

// Reads one frame of an open or half open hand. Returns what the wiggling looks like.
function readFingers(state, hand, time, aspect) {
  const bends = fingerBends(hand);
  const { x, y } = state.track.centre;
  const extended = bends.filter((bend) => bend <= EXTENDED_MAX_BEND_DEG).length;
  state.samples.push({ time, x: x * aspect, y, extended });
  while (time - state.samples[0].time > FROST_WINDOW_MS) state.samples.shift();
  bends.forEach((bend, i) => {
    if (!turned(state.fingers[i], bend, time)) return;
    // After a pause, what went before is no part of this wiggling.
    if (time - state.turnedAt > FROST_CLOSE_MS) {
      for (const [other, finger] of state.fingers.entries()) if (other !== i) finger.turns = [];
      state.fingers[i].turns = state.fingers[i].turns.slice(-1);
    }
    state.turnedAt = time;
  });
  for (const finger of state.fingers) {
    finger.turns = finger.turns.filter((at) => time - at <= FROST_WINDOW_MS);
  }
}

// The numbers behind "is it wiggling", as of `time`.
function judge(state, time) {
  const counts = state.fingers.map((finger) => finger.turns.length);
  const busy = state.fingers.filter((finger) => finger.turns.length >= FROST_TURNS);
  const extended = state.samples.reduce((sum, sample) => sum + sample.extended, 0);
  const open = extended / (state.samples.length || 1);
  const moved = travel(state.samples, time, state.track.size);
  return {
    // The turns of the FROST_FINGERS-th busiest finger: FROST_TURNS of them are enough.
    score: counts.sort((a, b) => b - a)[FROST_FINGERS - 1],
    fingers: busy.length,
    open,
    travel: moved,
    idle: time - state.turnedAt,
    since: Math.min(...busy.map((finger) => finger.turns[0])),
  };
}

const wiggling = ({ fingers, open, travel: moved, idle }) =>
  fingers >= FROST_FINGERS &&
  open >= FROST_MIN_OPEN &&
  moved <= FROST_STILL_PALMS &&
  idle <= FROST_IDLE_MS;

const wiggled = ({ wiggle }) => (wiggle ? wiggle.last - wiggle.since : 0);
const chargeOf = (state) => Math.min(1, wiggled(state) / FROST_FULL_MS);

const sprungOpen = (hand) => {
  const bends = fingerBends(hand);
  return (
    bends.every((bend) => bend <= EXTENDED_MAX_BEND_DEG) &&
    bends.reduce((sum, bend) => sum + bend) / bends.length <= FROST_OPEN_BEND_DEG
  );
};

// `report(track, step)` and `cast(track, time, details)` are how the engine hears about it.
export function createFrost({ report, cast }) {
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

  // Gives the spell up: the user has to start again with the wiggling.
  function drop(state, time, why) {
    Object.assign(state, { wiggle: null, armed: null, dropped: { why, time } });
    setStep(state, 0);
  }

  // The hand is closed. Once that is sure, it arms the cast if enough wiggling led up to it.
  function closed(state, time) {
    state.fistSince ??= time;
    state.fistAt = time;
    if (state.armed) {
      if (time - state.armed.closedAt > FROST_HOLD_MS) drop(state, time, 'fist held too long');
      return;
    }
    if (time - state.fistSince < FROST_FIST_MS) return;
    // A closed hand is no part of any wiggling.
    Object.assign(state, {
      fingers: state.fingers.map(newFinger),
      samples: [],
      turnedAt: -Infinity,
    });
    if (!state.wiggle) return;
    if (state.fistSince - state.wiggle.last > FROST_CLOSE_MS) {
      drop(state, time, 'fist too late');
    } else if (wiggled(state) < FROST_MIN_WIGGLE_MS) {
      drop(state, time, 'wiggled too briefly');
    } else {
      state.armed = { closedAt: state.fistSince, charge: chargeOf(state) };
      setStep(state, 2);
    }
  }

  function opened(state, hand, time, aspect, resting) {
    state.fistSince = null;
    if (state.armed) {
      if (time - state.fistAt > FROST_OPEN_MS) drop(state, time, 'opened too slowly');
      else if (time - state.armed.closedAt > FROST_HOLD_MS) drop(state, time, 'fist held too long');
      else if (sprungOpen(hand)) {
        const { track, armed } = state;
        const radius = FROST_RADIUS_PALMS * track.size;
        cast(track, time, { origin: { ...track.centre }, radius, charge: armed.charge });
        setStep(state, 0);
        states.delete(track);
      }
      return;
    }
    readFingers(state, hand, time, aspect);
    const read = judge(state, time);
    if (resting) return;
    if (wiggling(read)) {
      state.wiggle ??= { since: read.since };
      state.wiggle.last = time;
      if (wiggled(state) >= FROST_MIN_WIGGLE_MS) setStep(state, 1);
    } else if (state.wiggle && time - state.wiggle.last > FROST_CLOSE_MS) {
      drop(state, time, 'no fist in time');
    }
  }

  // One frame of one hand. A `blocked` hand is busy with another spell; a `cooling` one has just
  // cast and a `pinching` one is at Lightning: both are watched without beginning anything.
  function update(track, hand, time, aspect, flags = {}) {
    const { blocked = false, cooling = false, pinching = false } = flags;
    if (blocked) {
      forget(track);
      return;
    }
    if (!states.has(track)) states.set(track, newState(track));
    const state = states.get(track);
    state.point = { ...track.centre };
    state.tips = TIPS.map((i) => ({ x: hand.landmarks[i].x, y: hand.landmarks[i].y }));
    state.seen = { time, fist: isFistLike(hand), cooling, pinching };
    if (state.seen.fist) closed(state, time);
    else opened(state, hand, time, aspect, cooling || pinching);
  }

  // Whether this hand is making Frost, so that no ball may have it.
  const holds = (track) => Boolean(states.get(track)?.step);

  // One entry per hand that has got somewhere and was seen since `stale` ms before `time`.
  function active(time, stale) {
    return [...states.values()]
      .filter((state) => state.step && time - state.track.seenAt <= stale)
      .map(({ track, step, point, tips, wiggle, armed }) => ({
        hand: track.id,
        spell: 'frost',
        step,
        point: { ...point },
        tips: tips.map((tip) => ({ ...tip })),
        radius: FROST_RADIUS_PALMS * track.size,
        charge: armed ? armed.charge : chargeOf({ wiggle }),
        frozen: track.seenAt < time,
      }));
  }

  // Why the hand is not getting further.
  function reason(state, read, time) {
    if (state.armed) return 'spring the hand open';
    if (state.seen.cooling) return 'cooldown after a cast';
    if (state.seen.pinching) return 'pinching';
    if (state.step) return 'close the hand into a fist';
    const { dropped } = state;
    if (dropped && time - dropped.time <= DROPPED_SHOWN_MS) return `dropped: ${dropped.why}`;
    if (state.seen.fist) return 'fist without wiggling before it';
    if (read.fingers < FROST_FINGERS) return `fingers wiggling ${read.fingers} < ${FROST_FINGERS}`;
    if (read.open < FROST_MIN_OPEN) return 'hand not open';
    if (read.travel > FROST_STILL_PALMS) return 'hand moving';
    if (read.idle > FROST_IDLE_MS) return 'fingers stopped';
    return `wiggled ${Math.round(wiggled(state))} < ${FROST_MIN_WIGGLE_MS} ms`;
  }

  // For the debug readout; changes nothing. One entry per hand read in the frame at `time`.
  function debug(time) {
    return [...states.values()]
      .filter((state) => state.seen?.time === time)
      .map((state) => {
        const read = judge(state, time);
        const { track, step, armed, seen } = state;
        return {
          id: track.id,
          handedness: track.handedness,
          step,
          charge: armed ? armed.charge : chargeOf(state),
          score: read.score,
          fingers: read.fingers,
          open: read.open,
          travel: read.travel,
          wiggled: wiggled(state),
          fist: seen.fist,
          sinceFist: armed ? time - armed.closedAt : null,
          reason: reason(state, read, time),
        };
      });
  }

  return { update, forget, holds, active, debug };
}
