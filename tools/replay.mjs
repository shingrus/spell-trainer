#!/usr/bin/env node
// Feeds a ?debug recording through the real spell engine and prints what it made of each frame.
// node tools/replay.mjs <recording.json> [--spell fireball|frost|lightning] [--from ms] [--to ms]
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { frostText, handText, lightningText, pairText } from '../js/debugText.js';
import { FROST_TURNS } from '../js/frost.js';
import { PUSH_GROWTH, PUSH_ONSET } from '../js/pair.js';
import { RECORDING_VERSION, unpackFrame } from '../js/recording.js';
import { createSpellEngine } from '../js/spells.js';

const SPELLS = ['fireball', 'frost', 'lightning'];
const NEAR_PUSH = 1.05; // a ratio above this is worth explaining
const WINDOW_MS = 500;

const ms = (value) => `${Math.round(value)} ms`;

// Why a frame with this pair did not throw.
function blocked(spell, pair) {
  if (pair.gone) return 'pair lost';
  const why = pair.reasons.join('; ');
  if (pair.frozen) return `frozen (${why || 'interrupted'})`;
  if (!pair.ready) {
    if (pair.state !== 'armed') return `not ready: pair not armed (${why || 'holding'})`;
    if (pair.step < 2) return 'not ready: ball not burning yet (stroke it)';
    return 'not ready: charge too low';
  }
  if (pair.push.min < PUSH_ONSET) return `below onset ${PUSH_ONSET}`;
  if (pair.push.min < PUSH_GROWTH && !pair.push.rising) return 'not rising';
  if (!pair.push.rising) return `jump over ${PUSH_GROWTH} not confirmed yet`;
  return why ? `interrupted (${why})` : 'no cast';
}

const count = (values) => {
  const tally = new Map();
  for (const value of values) tally.set(value, (tally.get(value) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1]);
};

// Consecutive near-push frames, cut into pieces of at most WINDOW_MS.
function windowsOf(frames) {
  const windows = [];
  for (const frame of frames) {
    const last = windows.at(-1);
    if (last && frame.time - last[0].time <= WINDOW_MS) last.push(frame);
    else windows.push([frame]);
  }
  return windows;
}

function pairSummary(spell, rows, casts, fizzles) {
  const lines = [];
  const seen = rows.filter(({ info }) => info[spell]?.push);
  const time = (test) => rows.reduce((sum, row) => sum + (test(row.info[spell]) ? row.ms : 0), 0);
  lines.push(
    `${spell}: armed ${ms(time((pair) => pair?.state === 'armed'))}, ` +
      `ready to throw ${ms(time((pair) => pair?.ready))}, ` +
      `frozen ${ms(time((pair) => pair?.frozen))}`,
  );
  if (!seen.length) {
    lines.push('  push ratio: never measured (no pair with half a second of readable past)');
  } else {
    const best = seen.reduce((a, b) => (b.info[spell].push.min > a.info[spell].push.min ? b : a));
    const frozen = best.info[spell].frozen ? ' (frozen: that frame was not read)' : '';
    lines.push(`  max push ratio ${best.info[spell].push.min.toFixed(2)} at ${ms(best.time)}${frozen}`);
  }
  const near = seen.filter(({ info }) => info[spell].push.min > NEAR_PUSH);
  for (const window of windowsOf(near)) {
    const [from, to] = [window[0].time, window.at(-1).time];
    const peak = window.reduce((a, b) => (b.info[spell].push.min > a.info[spell].push.min ? b : a));
    const head = `  ${ms(from)}..${ms(to)} peak ${peak.info[spell].push.min.toFixed(2)}`;
    const thrown = casts.find((c) => c.spell === spell && c.time >= from && c.time <= to + WINDOW_MS);
    if (thrown) {
      lines.push(`${head}: CAST at ${ms(thrown.time)}`);
      continue;
    }
    const lost = fizzles.find((f) => f.spell === spell && f.time >= from && f.time <= to + WINDOW_MS);
    if (lost) {
      lines.push(`${head}: FIZZLED at ${ms(lost.time)}, pushed before it could be thrown`);
      continue;
    }
    const all = count(window.map((row) => blocked(spell, row.info[spell])))
      .map(([reason, frames]) => `${reason} ×${frames}`)
      .join(', ');
    lines.push(`${head}: no cast, at the peak: ${blocked(spell, peak.info[spell])} [${all}]`);
  }
  // Also what broke the pair while no ratio could be measured.
  const broken = rows.flatMap(({ info }) => {
    const pair = info[spell];
    return pair?.state === 'armed' ? pair.reasons : [];
  });
  if (broken.length) {
    // Numbers differ from frame to frame; group by the kind of reason.
    const kinds = count(broken.map((reason) => reason.replace(/ \d+(\.\d+)?°?(?= from| apart| [<>])/, '')));
    lines.push(`  while armed: ${kinds.map(([kind, n]) => `${kind} ×${n}`).join(', ')}`);
  }
  return lines;
}

function frameText(spells, { time, hands, info }) {
  const head = `${String(Math.round(time)).padStart(6)} ms ${hands}h`;
  if (spells.length === 1) {
    const [spell] = spells;
    const detail =
      spell === 'lightning'
        ? info.lightning.map(lightningText)
        : [
            ...info.hands.map(handText),
            ...(spell === 'frost' ? info.frost.map(frostText) : pairText(info.fireball)),
          ];
    return `${head} | ${detail.join(' | ')}`;
  }
  // Compact: sizes, then a few numbers per spell that has something going on.
  const parts = info.hands.map((hand) => {
    const flags = `${hand.pointing ? ' point' : ''}${hand.fistLike ? ' fist' : ''}`;
    return `${hand.handedness[0]}#${hand.id} ${(hand.size * 100).toFixed(1)}%${flags}`;
  });
  const pair = info.fireball;
  if (pair && pair.state !== 'none') {
    const push = pair.push ? `${pair.push.min.toFixed(2)}${pair.push.rising ? '^' : ''}` : '-';
    const frozen = pair.frozen ? ' frozen' : '';
    parts.push(`FB s${pair.step} c${pair.charge.toFixed(2)} push ${push}${frozen}`);
  }
  for (const { id, step, charge, score, fist } of info.frost) {
    if (step || score) {
      parts.push(`FR #${id} s${step} c${charge.toFixed(2)} wiggle ${score}${fist ? ' fist' : ''}`);
    }
  }
  for (const { id, step, gap, ready } of info.lightning) {
    if (step) parts.push(`LT #${id} s${step} pinch ${gap.toFixed(2)}${ready ? ' ready' : ''}`);
  }
  return `${head} | ${parts.join(' | ')}`;
}

// How long Frost stood at each step, the best wiggle score and what dropped the spell.
function frostSummary(rows) {
  const time = (test) => ms(rows.reduce((sum, row) => sum + (row.info.frost.some(test) ? row.ms : 0), 0));
  const best = Math.max(0, ...rows.flatMap((row) => row.info.frost.map((hand) => hand.score)));
  const lines = [
    `frost: wiggling recognised ${time((hand) => hand.step === 1)}, ` +
      `fist armed ${time((hand) => hand.step === 2)}`,
    `  max wiggle score ${best} (needs ${FROST_TURNS})`,
  ];
  const last = new Map();
  for (const { time: at, info } of rows) {
    for (const { id, reason } of info.frost) {
      if (reason.startsWith('dropped') && last.get(id) !== reason) lines.push(`  ${ms(at)} #${id} ${reason}`);
      last.set(id, reason);
    }
  }
  return lines;
}

// What dropped Lightning, and when.
function lightningSummary(rows) {
  const lines = [];
  const last = new Map();
  for (const { time, info } of rows) {
    for (const { id, reason } of info.lightning) {
      if (reason.startsWith('dropped') && last.get(id) !== reason) {
        lines.push(`  ${ms(time)} #${id} ${reason}`);
      }
      last.set(id, reason);
    }
  }
  return lines.length ? ['lightning:', ...lines] : [];
}

// Returns {lines, events, summary}. Times are ms from the first frame. `from` and `to` limit what is
// reported; the engine is fed every frame, so that its state is right.
export function replay(recording, { spell, from = 0, to = Infinity } = {}) {
  if (recording.version !== RECORDING_VERSION) {
    throw new Error(`Unsupported recording version: ${recording.version}`);
  }
  if (spell && !SPELLS.includes(spell)) throw new Error(`Unknown spell: ${spell}`);
  const spells = spell ? [spell] : SPELLS;
  const engine = createSpellEngine({ debug: true });
  const events = [];
  const marks = [];
  let time = 0;
  const inRange = () => time >= from && time <= to;
  const wanted = (event) => inRange() && spells.includes(event.spell);
  engine.onProgress((event) => {
    if (!wanted(event)) return;
    events.push({ type: 'progress', time, ...event });
    marks.push(`  *** ${event.spell} step ${event.step}/${event.steps} (${event.handedness})`);
  });
  engine.onCast((event) => {
    if (!wanted(event)) return;
    events.push({ type: 'cast', time, ...event });
    const how = event.throw ? ` by ${event.throw}` : '';
    const charge = event.charge === undefined ? '' : ` charge ${event.charge.toFixed(2)}`;
    marks.push(`  >>> CAST ${event.spell}${how}${charge}`);
  });

  engine.onFizzle((event) => {
    if (!wanted(event)) return;
    events.push({ type: 'fizzle', time, ...event });
    marks.push(`  >>> FIZZLE ${event.spell} charge ${event.charge.toFixed(2)}`);
  });

  const lines = [];
  const rows = [];
  const frames = recording.frames.map(unpackFrame);
  const first = frames[0]?.timestamp;
  frames.forEach((frame, i) => {
    time = frame.timestamp - first;
    engine.update(frame);
    if (!inRange()) return;
    // How long this frame stood for: until the next one.
    const length = i + 1 < frames.length ? frames[i + 1].timestamp - frame.timestamp : 0;
    const row = { time, ms: length, hands: frame.hands.length, info: engine.debug() };
    rows.push(row);
    lines.push(frameText(spells, row), ...marks.splice(0));
  });

  const gaps = rows.slice(1).map((row, i) => row.time - rows[i].time);
  const span = rows.length ? rows.at(-1).time - rows[0].time : 0;
  const withHands = (test) => ms(rows.reduce((sum, r) => sum + (test(r.hands) ? r.ms : 0), 0));
  const casts = events.filter((event) => event.type === 'cast');
  const fizzles = events.filter((event) => event.type === 'fizzle');
  const summary = [
    `frames ${rows.length} over ${ms(span)}`,
    span
      ? `fps mean ${((gaps.length * 1000) / span).toFixed(1)}, min ${(1000 / Math.max(...gaps)).toFixed(1)}`
      : 'fps unknown',
    `hands: none ${withHands((n) => n === 0)}, one ${withHands((n) => n === 1)}, ` +
      `two or more ${withHands((n) => n >= 2)}`,
    `casts: ${casts.map((c) => `${c.spell} at ${ms(c.time)}`).join(', ') || 'none'}`,
    ...(spells.includes('fireball') ? pairSummary('fireball', rows, casts, fizzles) : []),
    ...(spells.includes('frost') ? frostSummary(rows) : []),
    ...(spells.includes('lightning') ? lightningSummary(rows) : []),
  ];
  return { lines, events, summary };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { spell: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
  });
  if (positionals.length !== 1) {
    console.error(
      'Usage: node tools/replay.mjs <recording.json> [--spell fireball|frost|lightning] [--from ms] [--to ms]',
    );
    process.exit(2);
  }
  const limit = (name, fallback) => {
    if (values[name] === undefined) return fallback;
    const value = Number(values[name]);
    if (Number.isNaN(value)) throw new Error(`--${name} takes a number of milliseconds`);
    return value;
  };
  const recording = JSON.parse(readFileSync(positionals[0], 'utf8'));
  const options = { spell: values.spell, from: limit('from', 0), to: limit('to', Infinity) };
  const { lines, summary } = replay(recording, options);
  console.log([...lines, '', 'SUMMARY', ...summary].join('\n'));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
