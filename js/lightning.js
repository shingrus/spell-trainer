// How Lightning looks: the crackling trail while drawing, then the bolt along the drawn path.
// `scene` is {ctx, sprites, particles}; positions are canvas pixels, times are milliseconds.
import { random } from './particles.js';
import { stamp } from './sprites.js';

const SPARKS_PER_SECOND = 26;
const CRACKLE_MS = 60; // how often the trail takes a new shape
const TRAIL_CHUNKS = 5; // steps of fading from tail to tip
const HELD_ARCS = 3; // about the spark in the pinch
const READY_ARCS = 8;
const READY_JITTER = 8; // px, how far a finished trail shakes
const READY_SWELL = 1.35;
// [start, brightness] of the first stroke and the two re-strikes; each is a new shape of the bolt.
// Between them the bolt itself sinks and leaps back. The screen flashes only once.
const STRIKES = [[0, 1], [170, 0.9], [330, 1]];
const STRIKE_GAP_MS = 170;
const STRIKE_END_MS = 500; // the last stroke has held until here
const BOLT_END_MS = 720;
const AFTERGLOW_END_MS = 1150;
const FLASH_MS = 140;
const FLASH_ALPHA = 0.22;
const FLASH_RGB = '185, 205, 255';
const BOLT_WIDTH = 1.45; // the main bolt, relative to the layers below
const IMPACT_SPARKS = 46;
const SIMPLE_MS = 600;
// Widest and faintest first: two halos, body, white-hot core.
const LAYERS = [['#4a24e0', 46, 0.13], ['#7a48ff', 26, 0.3], ['#5fb0ff', 13, 0.7], ['#ffffff', 5.5, 1]];

// A repeatable pseudo-random number in -1..1.
function noise(a, b) {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

// Strokes the current path once per layer.
function strokeLayers(ctx, unit, scale, alpha) {
  for (const [color, width, strength] of LAYERS) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * unit * scale;
    ctx.globalAlpha = strength * alpha;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function trace(ctx, points, from = 0, to = points.length - 1) {
  ctx.beginPath();
  ctx.moveTo(points[from].x, points[from].y);
  for (let i = from + 1; i <= to; i++) ctx.lineTo(points[i].x, points[i].y);
}

// Little arcs jumping about the point held between the two fingers.
function sparkInPinch(ctx, { x, y }, bucket, unit, count) {
  ctx.strokeStyle = '#e8f2ff';
  ctx.lineWidth = 1.6 * unit;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const angle = (noise(bucket, i + 60) + i * 0.7) * Math.PI;
    const reach = (12 + 8 * noise(i + 61, bucket)) * unit;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle + 0.5) * reach * 0.55, y + Math.sin(angle + 0.5) * reach * 0.55);
    ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
  }
  ctx.stroke();
}

// The electric trail behind a drawing pinch, with a spark held in it. A `ready` one, waiting for the
// pinch to open, is fully charged and crackles harder.
export function drawTrail(scene, charge, now, dt, unit, simple) {
  const { ctx, sprites, particles } = scene;
  const { path, point, step, ready } = charge;
  const bucket = Math.floor(now / CRACKLE_MS);
  const jitter = (ready ? READY_JITTER : 4) * unit;
  const swell = ready ? READY_SWELL : 1;
  // The end itself stays in the pinch.
  const points = simple
    ? path
    : path.map((p, i) =>
        i === path.length - 1
          ? p
          : { x: p.x + noise(i, bucket) * jitter, y: p.y + noise(bucket, i) * jitter },
      );
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  const last = points.length - 1;
  for (let chunk = 0; chunk < TRAIL_CHUNKS && last > 0; chunk++) {
    const from = Math.floor((chunk * last) / TRAIL_CHUNKS);
    const to = Math.floor(((chunk + 1) * last) / TRAIL_CHUNKS);
    if (to === from) continue;
    const near = (chunk + 1) / TRAIL_CHUNKS;
    trace(ctx, points, from, to);
    // The oldest part stays bright enough to read the whole zig-zag while it is drawn.
    strokeLayers(ctx, unit, (0.45 + 0.3 * near) * swell, ready ? 1 : 0.7 + 0.3 * near);
  }
  stamp(ctx, sprites.violet, point.x, point.y, (30 + 14 * step) * unit * swell, 0.6);
  stamp(ctx, sprites.blue, point.x, point.y, (14 + 7 * step) * unit * swell, 0.9);
  stamp(ctx, sprites.white, point.x, point.y, 10 * unit * swell, 1);
  if (simple) {
    // A still ring instead of the crackle says that the pinch may be opened.
    if (ready) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 26 * unit, 0, Math.PI * 2);
      ctx.stroke();
    }
    return;
  }
  sparkInPinch(ctx, point, bucket, unit, ready ? READY_ARCS : HELD_ARCS);

  // Tiny forks jumping off the newest part of the trail.
  ctx.strokeStyle = '#cfe4ff';
  ctx.lineWidth = 1.4 * unit;
  ctx.beginPath();
  for (let i = 0; i < (ready ? 10 : 4); i++) {
    const at = points[Math.max(0, last - Math.floor(Math.abs(noise(bucket, i + 40)) * 9))];
    const midX = at.x + noise(bucket, i) * 16 * unit;
    const midY = at.y + noise(i, bucket + 7) * 16 * unit;
    ctx.moveTo(at.x, at.y);
    ctx.lineTo(midX, midY);
    ctx.lineTo(midX + noise(bucket + 3, i) * 14 * unit, midY + noise(i + 5, bucket) * 14 * unit);
  }
  ctx.stroke();
  for (charge.due += SPARKS_PER_SECOND * (ready ? 2.5 : 1) * dt; charge.due >= 1; charge.due--) {
    particles.spawn(
      'spark',
      point.x,
      point.y,
      random(-110, 110) * unit,
      random(-150, 40) * unit,
      random(2, 3.5) * unit,
      random(0.2, 0.55),
      unit,
      charge.key,
    );
  }
}

// A jagged line through the corners.
function jagged(corners, unit) {
  const points = [corners[0]];
  for (let c = 1; c < corners.length; c++) {
    const a = corners[c - 1];
    const b = corners[c];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    const count = Math.min(16, Math.max(2, Math.round(length / (20 * unit))));
    // Small beside the strokes of the zig-zag, which have to stay readable.
    const spread = Math.min(length * 0.1, 15 * unit);
    for (let i = 1; i < count; i++) {
      const offset = random(-spread, spread);
      points.push({
        x: a.x + (dx * i) / count - (dy / length) * offset,
        y: a.y + (dy * i) / count + (dx / length) * offset,
      });
    }
    points.push(b);
  }
  return points;
}

function branch(from, angle, length, unit) {
  const end = { x: from.x + Math.sin(angle) * length, y: from.y + Math.cos(angle) * length };
  return jagged([from, end], unit);
}

// Three branches off the main line, one of them forked.
function branches(main, unit) {
  const list = [];
  for (let i = 0; i < 5; i++) {
    const start = main[Math.floor((main.length - 1) * random(0.08 + i * 0.17, 0.22 + i * 0.17))];
    const angle = (i % 2 ? 1 : -1) * random(0.5, 1.3);
    list.push({ points: branch(start, angle, random(60, 150) * unit, unit), scale: 0.52 });
  }
  const [first] = list;
  const middle = first.points[first.points.length >> 1];
  list.push({ points: branch(middle, random(-0.4, 0.4), random(30, 70) * unit, unit), scale: 0.35 });
  return list;
}

// Draws a branch segment by segment, getting thinner towards its end.
function taper(ctx, points, unit, scale, alpha) {
  for (let i = 1; i < points.length; i++) {
    const thinner = 1 - (0.85 * (i - 1)) / (points.length - 1);
    trace(ctx, points, i - 1, i);
    strokeLayers(ctx, unit, scale * thinner, alpha);
  }
}

function impact(particles, { x, y }, unit, count = IMPACT_SPARKS) {
  for (let i = 0; i < count; i++) {
    const angle = random(-1.35, 1.35);
    const speed = random(150, 560) * unit;
    particles.spawn(
      'spark',
      x,
      y,
      Math.sin(angle) * speed,
      -Math.cos(angle) * speed,
      random(2, 4.5) * unit,
      random(0.35, 0.9),
      unit,
    );
  }
}

function groundGlow({ ctx, sprites }, { x, y }, t, unit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, 0.28);
  stamp(ctx, sprites.violet, 0, 0, (90 + 90 * t) * unit, 1 - t);
  stamp(ctx, sprites.blue, 0, 0, 80 * unit, 1 - t);
  stamp(ctx, sprites.white, 0, 0, 34 * unit, 1 - t * 2);
  ctx.strokeStyle = '#a9d4ff';
  ctx.lineWidth = 6 * unit * (1 - t);
  ctx.globalAlpha = 1 - t;
  ctx.beginPath();
  ctx.arc(0, 0, (20 + 120 * Math.sqrt(t)) * unit, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// A knot of light where the bolt turns, which marks out the zig-zag.
function knots({ ctx, sprites }, corners, unit, alpha) {
  for (const [i, { x, y }] of corners.entries()) {
    const size = (i === corners.length - 1 ? 46 : 30) * unit;
    stamp(ctx, sprites.violet, x, y, size * 1.6, 0.6 * alpha);
    stamp(ctx, sprites.blue, x, y, size * 0.8, 0.8 * alpha);
    stamp(ctx, sprites.white, x, y, size * 0.4, alpha);
  }
}

// How bright the bolt is: each stroke starts full, sags, and the next one leaps back.
function brightness(age, strike) {
  const [start, level] = STRIKES[strike];
  if (age >= STRIKE_END_MS) return 0.85 * (1 - (age - STRIKE_END_MS) / (BOLT_END_MS - STRIKE_END_MS));
  const t = Math.min(1, (age - start) / STRIKE_GAP_MS);
  const last = strike === STRIKES.length - 1;
  return level * (1 - (last ? 0.15 : 0.62) * t ** 2);
}

// Returns {draw(now, dt, rect, unit) → still going}. `corners` is the path the pinch drew.
export function lightningCast(scene, corners, born, simple) {
  const offset = random(-45, 45);
  let strike = -1;
  let main = null;
  let forks = null;
  let ground = null;

  function draw(now, dt, rect, unit) {
    const { ctx, particles } = scene;
    const age = now - born;
    const from = corners.at(-1);
    ground ??= {
      x: Math.min(rect.x + rect.width, Math.max(rect.x, from.x + offset * unit)),
      y: rect.y + rect.height - 3,
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (simple) {
      const left = 1 - age / SIMPLE_MS;
      if (left <= 0) return false;
      trace(ctx, [...corners, ground]);
      strokeLayers(ctx, unit, 1.2, left);
      return true;
    }
    if (age >= AFTERGLOW_END_MS) return false;

    if (strike < 0) impact(particles, ground, unit);
    while (strike + 1 < STRIKES.length && age >= STRIKES[strike + 1][0]) {
      strike++;
      main = jagged([...corners, ground], unit);
      forks = branches(main, unit);
      if (strike) impact(particles, corners[strike % corners.length], unit * 0.6, 12);
    }
    if (age < FLASH_MS) scene.wash(FLASH_RGB, FLASH_ALPHA * (1 - age / FLASH_MS));

    // The lingering trace, in the shape of the last strike.
    const glow = 1 - age / AFTERGLOW_END_MS;
    trace(ctx, main);
    for (const [color, width, strength] of [
      ['#5a32e8', 30, 0.22],
      ['#8a68ff', 14, 0.5],
      ['#d4ecff', 4, 0.9],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * unit * (0.3 + 0.7 * glow);
      ctx.globalAlpha = strength * glow;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (age < BOLT_END_MS) {
      const level = brightness(age, strike);
      trace(ctx, main);
      strokeLayers(ctx, unit, BOLT_WIDTH * (0.65 + 0.45 * level), level);
      // A second pass over the core burns it white.
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6 * unit * BOLT_WIDTH * (0.5 + 0.5 * level);
      ctx.globalAlpha = level;
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (const { points, scale } of forks) taper(ctx, points, unit, scale, level * 0.85);
      knots(scene, corners, unit, level);
    }

    groundGlow(scene, ground, age / AFTERGLOW_END_MS, unit);
    return true;
  }

  return { draw };
}
