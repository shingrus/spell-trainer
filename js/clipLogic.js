// When to record a clip of a cast, and what to call it. No DOM: everything is driven by the
// timestamps given to it, like the spell engine.

export const CLIP_TAIL_MS = 2000; // recorded after a cast, so that the effect is in the clip
export const CLIP_GRACE_MS = 600; // an attempt may vanish for this long between two steps
export const CLIP_MAX_MS = 20000;
// With no cast by now a clip is given up, so that a cast always has room for its tail.
const NO_CAST_MAX_MS = CLIP_MAX_MS - CLIP_TAIL_MS;

// MP4 first: it is what phones and social apps take.
export const CLIP_MIME_TYPES = [
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

// '' if none is supported.
export const pickMimeType = (isTypeSupported) =>
  CLIP_MIME_TYPES.find((type) => isTypeSupported(type)) ?? '';

export function clipFileName(spell, date, mimeType) {
  const two = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  const extension = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
  return `spell-trainer-${spell}-${day}-${time}.${extension}`;
}

// The furthest step of any spell, from the engine's progress events.
export function createStepTracker() {
  const steps = new Map(); // 'spell:hand' → step
  return {
    progress({ spell, hand, step }) {
      if (step) steps.set(`${spell}:${hand}`, step);
      else steps.delete(`${spell}:${hand}`);
    },
    max: () => Math.max(0, ...steps.values()),
  };
}

// update() and end() return what the recorder has to do, in order: {type: 'start'},
// {type: 'stop-keep', spell} or {type: 'stop-discard'}.
export function createClipLogic() {
  let clip = null; // {startedAt, spell, stopAt, goneAt}; spell is null until a cast

  const begin = (time, actions) => {
    clip = { startedAt: time, spell: null, stopAt: 0, goneAt: null };
    actions.push({ type: 'start' });
  };

  const finish = (actions) => {
    actions.push(clip.spell ? { type: 'stop-keep', spell: clip.spell } : { type: 'stop-discard' });
    clip = null;
  };

  // One frame. `maxStep` is the furthest step of any spell after it, `cast` the spell cast in it
  // (or null), `fizzle` whether an attempt fizzled in it.
  function update({ timestamp: time, maxStep, cast = null, fizzle = false }) {
    const actions = [];
    if (!clip && (cast || maxStep)) begin(time, actions);
    if (!clip) return actions;

    if (cast) Object.assign(clip, { spell: cast, stopAt: time + CLIP_TAIL_MS });
    const age = time - clip.startedAt;

    if (clip.spell) {
      if (age < CLIP_MAX_MS && time < clip.stopAt) return actions;
    } else {
      if (maxStep && !fizzle) clip.goneAt = null;
      else clip.goneAt ??= time;
      const gone = clip.goneAt !== null && time - clip.goneAt >= CLIP_GRACE_MS;
      if (age < NO_CAST_MAX_MS && !gone) return actions;
    }
    finish(actions);
    // An attempt still under way gets a clip of its own, with a lead-in to its cast.
    if (maxStep) begin(time, actions);
    return actions;
  }

  // No more frames are coming: a clip with a cast is kept, any other is dropped.
  function end() {
    const actions = [];
    if (clip) finish(actions);
    return actions;
  }

  return {
    update,
    end,
    get recording() {
      return clip !== null;
    },
  };
}
