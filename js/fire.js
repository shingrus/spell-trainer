// How Fireball looks: a burning ball between the hands, then the throw.
// `scene` is {ctx, sprites, particles, wash}; positions are canvas pixels, times are milliseconds.
import { random } from './particles.js';
import { HEAT_LEVELS, lick, spin, stamp, TONGUE_SHAPES } from './sprites.js';

const EMBERS_PER_SECOND = 40;
const LICKS_PER_SECOND = 14; // small flames that tear off and rise from the charging ball
const SMOKE_PER_SECOND = 9; // from a ball that is going out
const PUSH_SWELL = 0.3; // how much bigger the ball looks as the hands get all the way to a push
const SURGE_MS = 80; // a pushed ball surges at the viewer while it is already bursting
const CORE_SWELL_MS = 150; // for the mass of flame of a burst to reach its size
const PUSH_END_MS = 1450;
const SHOCK_MS = 520;
const FLASH_MS = 220; // the white-hot heart of the burst
const CORE_MS = 560; // the mass of flame in the middle
const STREAK_MS = 280;
const SMOKE_AT = 170;
const ROLL_AT = 130;
const SPREAD_MS = 850;
const PATH_STEP = 0.24; // between the flames left on a spread path, in ball radii
const TINT_MS = 170;
const TINT_ALPHA = 0.2;
const TINT_RGB = '255, 130, 30';
const SIMPLE_MS = 500;
const IGNITE_MS = 320; // the spark in which the flame appears
const FIZZLE_MS = 400;

const TAU = Math.PI * 2;
const easeOut = (t) => 1 - (1 - t) ** 3;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
// A repeatable pseudo-random number in 0..1.
function hash(a, b = 0) {
  const value = Math.sin(a * 91.7 + b * 47.3) * 43758.5453;
  return value - Math.floor(value);
}

// The ball starts small and grows with the charge, staying between the hands.
const ballRadius = (radius, charge, unit) =>
  Math.min(radius, Math.max(11 * unit, radius * (0.16 + 0.64 * charge)));

// Soft tongues of flame that swell, lean and die, each on its own beat. They rise from the ball,
// or with `outward` stream away from its middle. `front` picks the ones drawn over its body.
function tongues(ctx, sprites, x, y, radius, seconds, power, alpha, outward, front) {
  const count = front ? 6 : 12;
  for (let i = 0; i < count; i++) {
    const key = front ? i + 20 : i;
    const turn = seconds * (1.5 + hash(key) * 1.3) + hash(key, 1) + i / count;
    const cycle = Math.floor(turn);
    const p = turn - cycle;
    const swell = Math.sin(p * Math.PI);
    const sway = 0.2 * Math.sin(seconds * 6.5 + key * 2.4);
    let rootX;
    let rootY;
    let heading;
    if (outward) {
      const angle = ((i + hash(key, cycle)) / count) * TAU + seconds * 0.6;
      rootX = x + Math.cos(angle) * radius * 0.4;
      rootY = y + Math.sin(angle) * radius * 0.4;
      heading = angle + Math.PI / 2 + sway;
    } else {
      // Spread over the width of the ball, the outer ones leaning away from the middle.
      const across = ((i + 0.2 + 0.6 * hash(key, cycle)) / count - 0.5) * 2;
      rootX = x + across * radius * (front ? 0.55 : 0.75);
      rootY = y + radius * ((front ? 0.55 : 0.3) - 0.22 * p - 0.2 * (1 - across * across));
      heading = across * (front ? 0.2 : 0.5) + sway;
    }
    const height =
      radius * (outward ? 0.95 : front ? 1.15 : 1.75) * (0.55 + 0.75 * hash(key, cycle + 7)) * (0.55 + 0.45 * swell) * (0.85 + 0.25 * power);
    const width = radius * ((outward ? 0.68 : 0.48) + 0.26 * hash(key, cycle + 3)) * (1 - 0.3 * p);
    const fade = Math.min(1, swell * 1.7) * alpha;
    const shape = (key + cycle) % TONGUE_SHAPES;
    const set = sprites.tongues[front ? 'orange' : 'red'];
    lick(ctx, set[shape], rootX, rootY, width, height, heading, fade * 0.95);
    if (!front) {
      lick(ctx, sprites.tongues.orange[(shape + 1) % TONGUE_SHAPES], rootX, rootY, width * 0.66, height * 0.7, heading, fade);
    }
  }
}

// The burning ball itself: a soft orange body churning inside its flames, with a warm core. The body
// covers the picture behind it; only the heart of it is additive.
function fireMass({ ctx, sprites }, x, y, radius, seconds, power, alpha, outward = false, heart = 1) {
  const { puffs } = sprites;
  const level = (part) => Math.round(part * (HEAT_LEVELS - 1));
  ctx.globalCompositeOperation = 'source-over';
  stamp(ctx, sprites.red, x, y, radius * 1.7, 0.45 * alpha);
  tongues(ctx, sprites, x, y, radius, seconds, power, alpha, outward, false);
  // Three layers of tufts circling against each other, from the cool edge to the hot middle.
  for (const [count, heat, orbit, size, speed, strength] of [
    [5, 0.55, 0.34, 0.68, 1.9, 0.7],
    [4, 0.36, 0.22, 0.68, -3.1, 0.85],
    [3, 0.17, 0.12, 0.58, 4.3, 0.9],
  ]) {
    for (let i = 0; i < count; i++) {
      const angle = seconds * speed + (i / count) * TAU + heat * 7;
      const wave = Math.sin(seconds * 7 + i * 2.1 + heat * 11);
      spin(
        ctx,
        puffs[(i + count) % puffs.length][level(heat)],
        x + Math.cos(angle) * radius * orbit * (1 + 0.3 * wave),
        y + Math.sin(angle * 1.3) * radius * orbit + radius * (0.08 - 0.1 * (heat < 0.3)),
        radius * size * (1 + 0.14 * wave),
        angle * 0.8 + i,
        strength * alpha,
      );
    }
  }
  tongues(ctx, sprites, x, y, radius, seconds, power, 0.85 * alpha, outward, true);
  ctx.globalCompositeOperation = 'lighter';
  // Bright flames rising across the face of the ball.
  for (let i = 0; i < 5; i++) {
    const turn = seconds * (1.7 + hash(i, 3)) + i * 0.37;
    const p = turn - Math.floor(turn);
    const bx = x + (hash(i, Math.floor(turn)) - 0.5) * radius * 0.9;
    lick(
      ctx,
      sprites.tongues.yellow[i % TONGUE_SHAPES],
      bx,
      y + radius * (0.55 - 0.6 * p),
      radius * 0.44 * (1 - 0.4 * p),
      radius * (0.75 + 0.35 * power),
      0.22 * Math.sin(seconds * 8 + i),
      0.6 * Math.sin(p * Math.PI) * alpha * heart * heart,
    );
  }
  const beat = 1 + 0.12 * Math.sin(seconds * 23) + 0.06 * Math.sin(seconds * 41);
  stamp(ctx, sprites.orange, x, y + radius * 0.1, radius * 1.1 * beat, 0.25 * alpha * heart);
  stamp(ctx, sprites.yellow, x, y + radius * 0.2, radius * 0.65 * beat, (0.3 + 0.2 * power) * alpha * heart);
  stamp(ctx, sprites.white, x, y + radius * 0.26, radius * 0.3 * beat, (0.22 + 0.22 * power) * alpha * heart);
}

// The hands are in place but there is no fire yet: a ring that fills as the stroking takes hold.
function drawHold({ ctx, sprites }, charge, now, dt, unit, simple) {
  const { x, y } = charge.point;
  const target = clamp(charge.stroke ?? 0, 0, 1);
  // The progress comes in steps; the arc runs up to it.
  charge.shown = simple ? target : (charge.shown ?? 0) + (target - (charge.shown ?? 0)) * Math.min(1, dt * 9);
  const stroke = charge.shown < 0.01 ? 0 : charge.shown;
  const radius = Math.max(20 * unit, charge.radius * 0.6);
  // Its own clock, which runs faster the further the stroking has got.
  if (!simple) charge.clock = (charge.clock ?? 0) + dt * (charge.frozen ? 0.4 : 1 + 4 * stroke);
  const seconds = simple ? 0 : charge.clock;
  const dim = charge.frozen ? 0.5 : 1;
  if (stroke) {
    stamp(ctx, sprites.orange, x, y, radius * (0.7 + 0.8 * stroke), 0.6 * stroke * dim);
    stamp(ctx, sprites.yellow, x, y, radius * 0.6 * stroke, 0.8 * stroke * dim);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.setLineDash([radius * 0.2, radius * 0.22]);
  ctx.lineDashOffset = -seconds * radius * 0.35;
  ctx.lineCap = 'round';
  ctx.globalAlpha = dim;
  // A dark line under the warm one keeps it visible over a bright picture.
  for (const [color, width] of [['rgba(40, 12, 0, 0.35)', 4], ['rgba(255, 190, 110, 0.7)', 1.8]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * unit;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const end = -Math.PI / 2 + stroke * TAU;
  if (stroke) {
    for (const [color, width] of [
      ['rgba(60, 16, 0, 0.45)', 9],
      ['#ff7a12', 6],
      ['#ffe07a', 2.6],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * unit;
      ctx.beginPath();
      ctx.arc(x, y, radius, -Math.PI / 2, end);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'lighter';
  if (stroke) {
    const hx = x + Math.cos(end) * radius;
    const hy = y + Math.sin(end) * radius;
    stamp(ctx, sprites.orange, hx, hy, (16 + 14 * stroke) * unit, dim);
    stamp(ctx, sprites.white, hx, hy, (5 + 5 * stroke) * unit, dim);
  }
  const motes = 9 + Math.round(12 * stroke);
  for (let i = 0; i < motes; i++) {
    const turn = seconds * (0.25 + 0.2 * hash(i)) + hash(i, 1);
    const p = turn - Math.floor(turn);
    const angle = hash(i, 2) * TAU + seconds * 0.5;
    const out = radius * (1.15 - 0.85 * p);
    const alpha = Math.sin(p * Math.PI) * 0.9 * dim;
    const mx = x + Math.cos(angle) * out;
    const my = y + Math.sin(angle) * out;
    stamp(ctx, sprites.orange, mx, my, (6 + 4 * hash(i, 3)) * unit * (1 + 0.4 * stroke), alpha);
    stamp(ctx, sprites.yellow, mx, my, 3 * unit, alpha);
  }
}

function puffOut({ particles }, charge, unit) {
  const { x, y } = charge.point;
  for (let i = 0; i < 8; i++) {
    const puff = particles.spawn(
      'smoke',
      x + random(-20, 20) * unit,
      y + random(-20, 10) * unit,
      random(-50, 50) * unit,
      random(-90, -20) * unit,
      random(22, 36) * unit,
      random(0.7, 1.2),
      unit,
      charge.key,
    );
    puff.peak = 0.55;
  }
}

// The moment the stroking takes: a spark, and the flame springs out of it.
function ignite(scene, charge, unit) {
  const { x, y } = charge.point;
  embers(scene, x, y, 18, 0.34, unit);
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * TAU + random(-0.3, 0.3);
    const speed = random(60, 140) * unit;
    const puff = scene.particles.spawn(
      'puff',
      x,
      y,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed,
      random(9, 15) * unit,
      random(0.3, 0.5),
      unit,
      charge.key,
    );
    puff.heat = random(0.05, 0.2);
  }
}

function ignitionFlash({ ctx, sprites }, x, y, t, unit) {
  if (t >= 1) return;
  const left = (1 - t) ** 2;
  stamp(ctx, sprites.orange, x, y, (45 + 70 * t) * unit, left);
  stamp(ctx, sprites.white, x, y, (16 + 24 * t) * unit, left);
  stamp(ctx, sprites.glint, x, y, (30 + 60 * easeOut(t)) * unit, left);
}

// The hands have started forward: the ball lights up and, with `lines`, streaks towards the viewer.
function lunge({ ctx, sprites }, x, y, radius, seconds, push, unit, lines) {
  if (!push) return;
  stamp(ctx, sprites.orange, x, y, radius * 2.2, 0.5 * push);
  stamp(ctx, sprites.yellow, x, y + radius * 0.1, radius * 1.2, 0.55 * push);
  stamp(ctx, sprites.white, x, y + radius * 0.15, radius * 0.6, 0.65 * push);
  if (lines) speedLines(ctx, x, y, radius * 1.1, seconds, 0.9 * push, unit);
}

// The ball between the hands. charge.radius is half the distance between them; stirring the hands
// makes it churn faster and throw more embers, without changing its size. While `frozen` (the hands
// are briefly lost) it gutters and takes in nothing; as `fade` nears 1 (nobody strokes it) it
// shrinks, dims and sputters.
export function drawCharge(scene, charge, now, dt, unit, simple) {
  const { x, y } = charge.point;
  const { charge: power, stir = 0, frozen = false, push = 0 } = charge;
  const { ctx, sprites, particles } = scene;
  if (charge.step < 2) {
    // A flame that was burning has gone out: a last breath of smoke.
    if (charge.lit !== undefined && !simple) puffOut(scene, charge, unit);
    charge.lit = undefined;
    drawHold(scene, charge, now, dt, unit, simple);
    return;
  }
  if (charge.lit === undefined) {
    charge.lit = now;
    charge.clock = 0;
    charge.shown = 0;
    if (!simple) ignite(scene, charge, unit);
  }
  const age = simple ? 1 : Math.min(1, (now - charge.lit) / IGNITE_MS);
  // Springs out of the spark, a little past its size and back.
  const fade = clamp(charge.fade ?? 0, 0, 1);
  const radius =
    ballRadius(charge.radius, power, unit) *
    (0.3 + 0.7 * easeOut(age) + 0.25 * Math.sin(age * Math.PI)) *
    (1 - 0.38 * fade) *
    (1 + PUSH_SWELL * push);
  if (simple) {
    fireMass(scene, x, y, radius, 1.3, power, (frozen ? 0.55 : 1) * (1 - 0.5 * fade));
    lunge(scene, x, y, radius, 0, push, unit, false);
    return;
  }
  // Its own clock, which runs faster while stirred: changing a multiplier of `now` would jump.
  charge.clock = (charge.clock ?? 0) + dt * (frozen ? 0.45 : 1 + 1.6 * stir);
  const seconds = charge.clock;
  // A dying flame cuts out in irregular gasps.
  const gasp = fade * (0.25 + 0.3 * Math.max(0, Math.sin(now / 47) * Math.sin(now / 29 + 1)));
  const flicker = (frozen ? 0.46 + 0.14 * Math.sin(now / 37) * Math.sin(now / 91) : 1) * (1 - gasp);
  const shiver = Math.sin(now / 23) * radius * (frozen ? 0.035 : 0.06 * fade);
  const pulse = 1 + (frozen ? 0 : (0.03 + 0.05 * power) * Math.sin(seconds * (7 + 6 * power)));
  // Light spilling on the hands.
  stamp(ctx, sprites.orange, x, y, charge.radius * (1.5 + 0.6 * power) * pulse, (0.12 + 0.18 * power) * flicker);
  fireMass(scene, x + shiver, y, radius * pulse, seconds, power, (0.82 + 0.18 * power) * flicker * (1 - 0.3 * fade), false, 1 - 0.85 * fade);
  lunge(scene, x, y, radius * pulse, now / 1000, push, unit, true);
  ignitionFlash(scene, x, y, age, unit);
  if (frozen) return;

  charge.smoke = (charge.smoke ?? 0) + SMOKE_PER_SECOND * Math.max(0, fade - 0.25) * dt;
  for (; charge.smoke >= 1; charge.smoke--) {
    const puff = particles.spawn(
      'smoke',
      x + random(-0.6, 0.6) * radius,
      y - radius * random(0.5, 1),
      random(-20, 20) * unit,
      -radius * random(0.8, 1.6),
      radius * random(0.4, 0.65),
      random(0.8, 1.3),
      unit,
      charge.key,
    );
    puff.peak = 0.5;
  }

  charge.licks = (charge.licks ?? 0) + LICKS_PER_SECOND * (0.3 + power + stir) * (1 - 0.8 * fade) * dt;
  for (; charge.licks >= 1; charge.licks--) {
    const offset = random(-0.8, 0.8);
    const puff = particles.spawn(
      'puff',
      x + offset * radius,
      y - radius * random(0.5, 0.9),
      offset * radius * random(0.2, 1.2),
      -radius * random(1.6, 3.4),
      radius * random(0.22, 0.36),
      random(0.3, 0.6),
      unit,
      charge.key,
    );
    puff.heat = random(0.15, 0.35);
    puff.cool = 0.66;
    puff.stretch = 1.6;
    puff.angle = Math.atan2(puff.vy, puff.vx);
    puff.turn = 0;
  }
  charge.due += EMBERS_PER_SECOND * (0.4 + power + 1.5 * stir) * (1 - 0.85 * fade) * dt;
  for (; charge.due >= 1; charge.due--) {
    const angle = random(0, TAU);
    const distance = radius * 1.3 + random(30, 100) * unit;
    const life = random(0.35, 0.65);
    const fromX = x + Math.cos(angle) * distance;
    const fromY = y + Math.sin(angle) * distance;
    // Starts sideways and accelerates inwards, so it spirals into the ball and ends there.
    const swirl = (distance * (1.1 + stir)) / life;
    const ember = particles.spawn(
      'charge',
      fromX,
      fromY,
      -Math.sin(angle) * swirl,
      Math.cos(angle) * swirl,
      random(2.5, 5) * unit,
      life,
      unit,
      charge.key,
    );
    ember.ax = (2 * (x - fromX - ember.vx * life)) / life ** 2;
    ember.ay = (2 * (y - fromY - ember.vy * life)) / life ** 2;
  }
}

// One thick blurred ring. Only the band itself is filled, which is much cheaper than a big sprite.
function shockwave(ctx, x, y, t, reach, unit) {
  if (t <= 0 || t >= 1) return;
  const radius = reach * (0.25 + 0.75 * easeOut(t));
  const half = Math.min(radius, (44 + 60 * t) * unit);
  const gradient = ctx.createRadialGradient(x, y, radius - half, x, y, radius + half);
  gradient.addColorStop(0, 'rgba(255, 90, 10, 0)');
  gradient.addColorStop(0.62, 'rgba(255, 220, 160, 1)');
  gradient.addColorStop(1, 'rgba(255, 90, 10, 0)');
  ctx.fillStyle = gradient;
  ctx.globalAlpha = 0.55 * (1 - t) ** 1.4 * Math.min(1, t * 8);
  ctx.beginPath();
  ctx.arc(x, y, radius + half, 0, TAU);
  ctx.arc(x, y, radius - half, 0, TAU, true);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function embers({ particles }, x, y, count, power, unit) {
  for (let i = 0; i < count; i++) {
    const angle = ((i + random(-0.5, 0.5)) / count) * TAU;
    const speed = random(150, 1700) * power * unit;
    particles.spawn(
      'ember',
      x,
      y,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed - random(60, 320) * unit,
      random(2.5, 6) * unit * (0.7 + 0.3 * power),
      random(0.6, 1.5),
      unit,
    );
  }
}

// Flame flung out of a ball of fire; it ends up within about `reach` of its middle, cooling on the
// way. It starts spread out and drawn out along its flight, so that it reads as one mass.
function blast({ particles }, x, y, count, reach, size, unit) {
  for (let i = 0; i < count; i++) {
    const angle = ((i + random(-0.6, 0.6)) / count) * TAU * 3; // three turns, evenly filled
    const far = Math.sqrt(Math.random());
    const speed = far * reach * random(2, 3.4);
    const puff = particles.spawn(
      'puff',
      x + Math.cos(angle) * far * reach * 0.5,
      y + Math.sin(angle) * far * reach * 0.5,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed,
      size * random(0.7, 1.3),
      random(0.45, 1.15),
      unit,
    );
    // Uneven, so that the mass keeps light and dark patches as it cools.
    puff.heat = 0.08 + 0.24 * far + random(0, 0.34);
    puff.cool = random(0.68, 0.98);
    puff.stretch = random(1.15, 1.7);
    puff.angle = angle + random(-0.2, 0.2);
    puff.turn = random(-2, 2);
  }
}

function roll({ particles }, x, y, count, reach, unit) {
  for (let i = 0; i < count; i++) {
    const angle = ((i + random(-0.5, 0.5)) / count) * TAU;
    const speed = reach * random(0.7, 2.6);
    const hot = i % 3 > 0;
    const puff = particles.spawn(
      'puff',
      x + Math.cos(angle) * reach * 0.2,
      y + Math.sin(angle) * reach * 0.2,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed,
      reach * random(0.16, 0.27),
      random(0.45, 0.85),
      unit,
    );
    puff.heat = hot ? random(0.02, 0.14) : random(0.62, 0.72);
    puff.cool = hot ? 0.6 : 0.95;
    puff.angle = angle;
  }
}

// The dark cloud a burst leaves behind.
function smoke({ particles }, x, y, count, reach, unit) {
  for (let i = 0; i < count; i++) {
    const angle = ((i + random(-0.4, 0.4)) / count) * TAU;
    const far = random(0.25, 0.8);
    const puff = particles.spawn(
      'smoke',
      x + Math.cos(angle) * far * reach,
      y + Math.sin(angle) * far * reach,
      Math.cos(angle) * reach * far * 1.1,
      Math.sin(angle) * reach * far * 1.1 - 30 * unit,
      reach * random(0.3, 0.5),
      random(0.9, 1.45),
      unit,
    );
    puff.peak = random(0.5, 0.7);
    puff.stretch = random(1, 1.35);
  }
}

// One gentle warm wash over the picture, shared by all casts.
function tint(scene, age) {
  if (age >= 0 && age < TINT_MS) scene.wash(TINT_RGB, TINT_ALPHA * (1 - age / TINT_MS));
}

// Lines flying out from behind the approaching ball, which read as speed.
function speedLines(ctx, x, y, size, seconds, alpha, unit) {
  ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const p = (seconds * (2.6 + hash(i, 1)) + hash(i)) % 1;
    const angle = (i / 26) * TAU + hash(i, 2) * 0.25;
    const from = size * (0.95 + 1.1 * p);
    const to = from + size * (0.3 + 0.5 * hash(i, 4)) * (0.4 + p);
    ctx.strokeStyle = i % 3 ? '#ffb040' : '#fff0c0';
    ctx.lineWidth = (2 + 3 * p) * unit;
    ctx.globalAlpha = Math.sin(p * Math.PI) * alpha;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * from, y + Math.sin(angle) * from);
    ctx.lineTo(x + Math.cos(angle) * to, y + Math.sin(angle) * to);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// Thin bright streaks shooting out of the heart of a burst.
function rays(ctx, x, y, t, reach, unit) {
  if (t >= 1) return;
  ctx.lineCap = 'round';
  for (let i = 0; i < 22; i++) {
    const angle = ((i + 0.7 * hash(i, 8)) / 22) * TAU;
    const long = 0.7 + 0.9 * hash(i, 9);
    const to = reach * (0.45 + 1.15 * easeOut(t)) * long;
    const from = to * (0.3 + 0.65 * t);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.globalAlpha = (1 - t) ** 1.3;
    for (const [color, width, part] of [['#ff8a14', 6, 0], ['#fff2b4', 2.2, 0.25]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * unit * (1 - 0.6 * t);
      ctx.beginPath();
      ctx.moveTo(x + cos * (from + (to - from) * part), y + sin * (from + (to - from) * part));
      ctx.lineTo(x + cos * (to - (to - from) * part), y + sin * (to - (to - from) * part));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

// The middle of a burst: big tufts piled on each other, swelling and cooling as one.
function burstCore({ ctx, sprites }, x, y, since, reach) {
  const t = since / CORE_MS;
  if (t >= 1) return;
  const swell = easeOut(Math.min(1, since / CORE_SWELL_MS));
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.39996;
    const out = reach * (i ? 0.2 + 0.32 * swell : 0);
    const heat = clamp(t * 0.75 + (i ? 0.22 + 0.2 * hash(i, 11) : 0.04), 0, 0.66);
    spin(
      ctx,
      sprites.puffs[i % 3][Math.round(heat * (HEAT_LEVELS - 1))],
      x + Math.cos(angle) * out,
      y + Math.sin(angle) * out,
      reach * (0.55 + 0.35 * swell) * (0.85 + 0.3 * hash(i, 6)),
      angle + (i % 2 ? 1 : -1) * since / 500,
      Math.min(1, (1 - t) * 1.7),
    );
  }
  ctx.globalCompositeOperation = 'lighter';
  stamp(ctx, sprites.orange, x, y, reach * (0.7 + 0.4 * swell), 0.45 * (1 - t) ** 2);
}

// The ball bursts at once, what was left of it surging at the viewer.
function pushThrow(scene, point, { radius, charge }) {
  const power = 0.45 + 0.8 * charge;
  let burstDone = false;
  let smoked = false;
  let rolled = false;
  const reachIn = (rect) => Math.min(rect.width, rect.height) * 0.31 * power;

  return {
    emit(now, dt, rect, unit, age) {
      const { x, y } = point;
      const reach = reachIn(rect);
      if (!burstDone) {
        burstDone = true;
        blast(scene, x, y, Math.round(54 + 18 * charge), reach * 1.1, reach * 0.3, unit);
        embers(scene, x, y, Math.round(30 + 26 * charge), power, unit);
      }
      // A second wave from the middle: bright lobes and dark ones rolling inside the cloud.
      if (age >= ROLL_AT && !rolled) {
        rolled = true;
        roll(scene, x, y, 20, reach, unit);
      }
      if (age >= SMOKE_AT && !smoked) {
        smoked = true;
        smoke(scene, x, y, 18, reach, unit);
      }
    },
    draw(now, dt, rect, unit, age) {
      const { ctx, sprites } = scene;
      const { x, y } = point;
      const start = ballRadius(radius, charge, unit) * (1 + PUSH_SWELL);
      const reach = reachIn(rect);
      tint(scene, age);
      burstCore(scene, x, y, age, reach);
      if (age < SURGE_MS) {
        const t = age / SURGE_MS;
        const size = start + Math.max(0, reach * 0.9 - start) * easeOut(t);
        fireMass(scene, x, y, size, (now / 1000) * 1.8, 0.6, 1 - t * t, true);
      }
      ctx.globalCompositeOperation = 'lighter';
      if (age < STREAK_MS) {
        const size = start + (reach - start) * easeOut(age / STREAK_MS);
        speedLines(ctx, x, y, size, now / 1000, 1 - age / STREAK_MS, unit);
      }
      // The glow that lingers where it burst.
      const left = Math.max(0, 1 - age / PUSH_END_MS);
      stamp(ctx, sprites.orange, x, y, reach * (1.1 + 0.4 * (1 - left)), 0.4 * left ** 2);
      if (age < FLASH_MS) {
        const t = age / FLASH_MS;
        // Starts bigger than the ball was, so that nothing shrinks, and swells.
        const size = Math.max(start * 1.4, reach * (0.75 + 0.75 * easeOut(t)));
        stamp(ctx, sprites.flash, x, y, size, 0.75 * (1 - t) ** 1.8);
      }
      rays(ctx, x, y, age / STREAK_MS, reach * 1.25, unit);
      shockwave(ctx, x, y, age / SHOCK_MS, reach * 2.1, unit);
      return age < PUSH_END_MS;
    },
  };
}

// The ball splits in two, which fly apart leaving a trail of fire and burst at the end of their way.
function spreadThrow(scene, point, { radius, charge }) {
  const power = 0.45 + 0.8 * charge;
  let balls = null;
  let burstAt = 0;
  const sizeIn = (unit) => Math.max(26 * unit, ballRadius(radius, charge, unit) * 0.85);

  // A stretch of the trail: flame drawn out along the way the ball went.
  function trail(x, y, angle, size, side, unit, index) {
    const { particles } = scene;
    const puff = particles.spawn(
      'puff',
      x + random(-0.05, 0.05) * size,
      y + random(-0.1, 0.1) * size,
      -side * random(10, 40) * unit,
      random(-25, 15) * unit,
      size * random(0.66, 0.86),
      random(0.42, 0.62),
      unit,
    );
    puff.heat = random(0.14, 0.24);
    puff.cool = 0.68;
    puff.stretch = 1.75;
    puff.angle = angle;
    puff.turn = 0;
    if (index % 4) return;
    const haze = particles.spawn('smoke', x, y, -side * 10 * unit, -30 * unit, size * 0.85, random(0.6, 0.85), unit);
    haze.peak = 0.2;
    haze.stretch = 1.6;
    haze.angle = angle;
    haze.turn = 0;
  }

  return {
    emit(now, dt, rect, unit, age) {
      const { x, y } = point;
      const size = sizeIn(unit);
      if (!balls) {
        embers(scene, x, y, Math.round(16 + 14 * charge), power * 0.7, unit);
        blast(scene, x, y, 14, size * 1.6, size * 0.7, unit);
        balls = [-1, 1].map((side) => ({
          side,
          x,
          y,
          owed: 0,
          laid: 0,
          size,
          // Ends inside the picture, so that the last burst is seen.
          end: clamp(x + side * rect.width * 0.42, rect.x + size * 1.5, rect.x + rect.width - size * 1.5),
        }));
      }
      if (burstAt) return;
      const t = Math.min(1, age / SPREAD_MS);
      for (const ball of balls) {
        const bx = x + (ball.end - x) * (1 - (1 - t) ** 1.5);
        const by = y - Math.sin(t * Math.PI) * rect.height * 0.06;
        ball.size = size * (1 - 0.3 * t);
        // Flame is left at even distances along the way, however far a frame jumps.
        const step = ball.size * PATH_STEP;
        const moved = Math.hypot(bx - ball.x, by - ball.y);
        const angle = Math.atan2(by - ball.y, bx - ball.x);
        for (let at = step - ball.owed; at <= moved; at += step) {
          const part = at / moved;
          trail(ball.x + (bx - ball.x) * part, ball.y + (by - ball.y) * part, angle, ball.size, ball.side, unit, ball.laid++);
        }
        ball.owed = (ball.owed + moved) % step;
        ball.x = bx;
        ball.y = by;
        if (t >= 1) {
          blast(scene, bx, by, 16, size * 1.8, size * 0.75, unit);
          smoke(scene, bx, by, 5, size * 1.6, unit);
          embers(scene, bx, by, 14, power * 0.55, unit);
        }
      }
      if (t >= 1) burstAt = age;
    },
    draw(now, dt, rect, unit, age) {
      const { ctx, sprites } = scene;
      const { x, y } = point;
      const size = sizeIn(unit);
      tint(scene, age);
      shockwave(ctx, x, y, age / SHOCK_MS, rect.width * 0.22 * power, unit);
      stamp(ctx, sprites.flash, x, y, size * (1.8 + age / 180), 1 - age / 240);
      for (const ball of balls) {
        if (!burstAt) {
          fireMass(scene, ball.x, ball.y, ball.size, (now / 1000) * 1.8 + ball.side, 0.6, 1);
          continue;
        }
        const t = (age - burstAt) / FLASH_MS;
        stamp(ctx, sprites.flash, ball.x, ball.y, size * (2 + 2 * easeOut(Math.min(1, t))), (1 - t) ** 1.3);
        rays(ctx, ball.x, ball.y, (age - burstAt) / STREAK_MS, size * 2.2, unit);
      }
      return !burstAt || age - burstAt < FLASH_MS;
    },
  };
}

// `shot` is {charge, radius, kind}. Returns {emit, draw}, see effects.js.
// A ball pushed too soon: a puff of smoke and a few dying sparks, smaller if it was not burning yet.
export function fireFizzle(scene, point, { lit }, born, simple) {
  const size = lit ? 1 : 0.55;
  let done = simple;
  return {
    emit(now, dt, rect, unit) {
      if (done) return;
      done = true;
      const { particles } = scene;
      const { x, y } = point;
      const reach = size * unit;
      for (let i = 0; i < (lit ? 6 : 3); i++) {
        const [vx, vy] = [random(-60, 60) * unit, random(-70, 10) * unit];
        particles.spawn('smoke', x, y, vx, vy, random(20, 32) * reach, random(0.28, 0.4), unit);
      }
      for (let i = 0; i < (lit ? 10 : 4); i++) {
        const [vx, vy] = [random(-150, 150) * reach, random(-130, 60) * reach];
        particles.spawn('ember', x, y, vx, vy, random(2, 3.5) * unit, random(0.2, 0.38), unit);
      }
    },
    draw(now, dt, rect, unit) {
      const left = 1 - (now - born) / FIZZLE_MS;
      if (left <= 0) return false;
      stamp(scene.ctx, scene.sprites.orange, point.x, point.y, 46 * size * unit, 0.6 * left ** 2);
      return true;
    },
  };
}

export function fireballCast(scene, point, shot, born, simple) {
  if (simple) {
    return {
      draw(now, dt, rect, unit) {
        const left = 1 - (now - born) / SIMPLE_MS;
        const size = (40 + 40 * shot.charge) * unit;
        if (left > 0) fireMass(scene, point.x, point.y, size, 1.3, shot.charge, left);
        return left > 0;
      },
    };
  }
  const { emit, draw } = (shot.kind === 'spread' ? spreadThrow : pushThrow)(scene, point, shot);
  return {
    emit: (now, dt, rect, unit) => emit(now, dt, rect, unit, now - born),
    draw: (now, dt, rect, unit) => draw(now, dt, rect, unit, now - born),
  };
}
