// How Frost looks: cold gathering around wiggling fingers, packed tight in the fist, then the blast
// that freezes the "glass".
// `scene` is {ctx, sprites, particles, wash}; positions are canvas pixels, times are milliseconds.
import { random } from './particles.js';
import { shard, spin, stamp } from './sprites.js';

const SPARKLES_PER_SECOND = 26;
const MIST_PER_SECOND = 9;
const CRYSTALS = 17;
const ORB_MAX = 0.09; // the gathered ice never reaches further than this part of the picture height
const BREAK_SWELL = 0.3; // how much the orb swells as it starts to break
const FIST_ORB = 0.4; // the gathered cold packed into a fist, as a part of the open orb
const GROW_MS = 800; // frost creeping over the picture, from the moment of the shatter
// The glass is made a moment into the shatter, so that its first frame does not pay for it.
const GLASS_AFTER_MS = 30;
const HOLD_MS = 750;
const MELT_MS = 1800;
const SHOCK_MS = 560;
const CHUNK_MS = 700; // the big pieces that pass the viewer
const FLASH_MS = 200;
const BREAK_MS = 140; // the orb surges at the viewer as it breaks apart
const FLASH_ALPHA = 0.22;
const FLASH_RGB = '190, 230, 255';
const SNOW_PER_SECOND = 34;
const SIMPLE_MS = 1500;
const MAX_SEGMENTS = 8000;
const SETTLE_MS = 260; // the soft glow comes up once the frost has grown
// Width and colour of the frost strokes: stems, their side branches, the finest needles.
const TIERS = [
  [2, 'rgba(250, 254, 255, 0.95)'],
  [1.15, 'rgba(232, 248, 255, 0.85)'],
  [0.7, 'rgba(222, 245, 255, 0.75)'],
];

const TAU = Math.PI * 2;
const easeOut = (t) => 1 - (1 - t) ** 3;
const clamp01 = (value) => Math.min(1, Math.max(0, value));
// A repeatable pseudo-random number in 0..1.
function hash(a, b = 0) {
  const value = Math.sin(a * 91.7 + b * 47.3) * 43758.5453;
  return value - Math.floor(value);
}

// How far the ice reaches from its middle, shards and all: never past the room the hands leave,
// nor far enough to hide a face.
function orbRadius(room, charge, unit, rect) {
  const most = Math.min(room, rect.height * ORB_MAX);
  return Math.min(most, Math.max(16 * unit, most * (0.42 + 0.58 * charge)));
}

// The ice itself: a translucent orb with shards growing out of it, more on some sides than others.
// `charge` decides how many have grown and how long they are; `seed` picks the arrangement.
function iceOrb({ ctx, sprites }, x, y, radius, seconds, charge, alpha, seed = 0) {
  const { crystals, orbs } = sprites;
  const previous = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'source-over';
  const body = radius * 0.64;
  // A cold shadow behind, so that the pale ice reads over a bright picture.
  stamp(ctx, sprites.blue, x, y, radius * 1.7, 0.3 * alpha);
  stamp(ctx, sprites.cyan, x, y, radius * 1.45, 0.3 * alpha);
  for (let i = 0; i < CRYSTALS; i++) {
    const born = hash(i, seed + 4) * 0.6; // crystals sprout one after another
    const grown = clamp01((charge + 0.2 - born) * 2.2);
    if (!grown) continue;
    // Gathered in clumps: four of them, unevenly spaced.
    const clump = i % 4;
    const angle =
      clump * (TAU / 4) + hash(clump, seed) * 1.1 + (hash(i, seed + 1) - 0.5) * 1.3 + seconds * 0.11;
    const long = i < 4 ? 1 : hash(i, seed + 2) ** 1.7; // one long spear per clump
    const length = radius * (0.24 + 0.55 * long) * (0.7 + 0.3 * charge) * (0.3 + 0.7 * easeOut(grown));
    const root = body * 0.72;
    shard(
      ctx,
      crystals[i % 3],
      x + Math.sin(angle) * root,
      y - Math.cos(angle) * root,
      radius * (0.13 + 0.17 * hash(i, seed + 3)),
      length,
      angle + (hash(i, seed + 5) - 0.5) * 0.45,
      alpha * Math.min(1, grown * 3) * 0.92,
    );
  }
  // Two skins turning against each other, so the facets and cracks shift inside.
  spin(ctx, orbs[seed % 2], x, y, body * 1.2, seed + seconds * 0.22, alpha);
  spin(ctx, orbs[(seed + 1) % 2], x, y, body * 0.82, -seconds * 0.5, 0.45 * alpha);
  spin(ctx, sprites.mist, x, y, body * 0.9, seconds * 0.9, 0.22 * alpha);
  ctx.globalCompositeOperation = 'lighter';
  // A cold light inside. Blue and cyan only, weak enough never to burn out to white.
  const beat = 1 + 0.12 * Math.sin(seconds * 5) + 0.05 * Math.sin(seconds * 13);
  stamp(ctx, sprites.blue, x, y, body * 1.05 * beat, (0.18 + 0.14 * charge) * alpha);
  stamp(ctx, sprites.cyan, x + body * 0.08, y + body * 0.12, body * 0.6 * beat, (0.2 + 0.16 * charge) * alpha);
  // Glints travelling over the facets.
  for (let i = 0; i < 4; i++) {
    const turn = seconds * (0.9 + 0.2 * i) + i * 0.27;
    const p = turn - Math.floor(turn);
    const angle = hash(i, Math.floor(turn)) * TAU;
    const out = radius * (0.25 + 0.7 * hash(i + 4, Math.floor(turn)));
    stamp(
      ctx,
      sprites.glint,
      x + Math.cos(angle) * out,
      y + Math.sin(angle) * out,
      radius * (0.09 + 0.1 * charge),
      Math.sin(p * Math.PI) * alpha * 0.9,
    );
  }
  ctx.globalCompositeOperation = previous;
}

// Cold vapour circling flat around the orb, one bank behind it and one in front.
function swirl({ ctx, sprites }, x, y, radius, seconds, alpha, front) {
  const previous = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 9; i++) {
    const angle = seconds * (0.9 + 0.3 * hash(i)) + (i / 9) * TAU;
    if (Math.sin(angle) > 0 !== front) continue;
    const out = radius * (0.95 + 0.45 * hash(i, 1));
    spin(
      ctx,
      sprites.mist,
      x + Math.cos(angle) * out,
      y + Math.sin(angle) * out * 0.36 + radius * 0.14,
      radius * (0.5 + 0.25 * hash(i, 2)),
      angle * 0.4 + i,
      alpha * (front ? 0.32 : 0.55),
    );
  }
  ctx.globalCompositeOperation = previous;
}

// Cold packed into the closed fist: a small hard orb with a bright beating glint.
function glint({ ctx, sprites }, x, y, radius, seconds, alpha) {
  const previous = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  const beat = 1 + 0.18 * Math.sin(seconds * 14);
  stamp(ctx, sprites.cyan, x, y, radius * 3.2, 0.5 * alpha);
  stamp(ctx, sprites.ice, x, y, radius * 1.4 * beat, 0.75 * alpha);
  stamp(ctx, sprites.glint, x, y, radius * 3 * beat, 0.9 * alpha);
  ctx.globalCompositeOperation = previous;
}

// While the fingers wiggle (step 1) an orb grows in the palm and mist and flakes gather round the
// fingertips; in the fist (step 2) it is packed into a glint. charge.radius is about the hand's
// size; while `frozen` (the hand is briefly lost) it dims, flickers and takes in nothing.
export function drawGather(scene, charge, now, dt, unit, simple) {
  const { ctx, sprites, particles } = scene;
  const { x, y } = charge.point;
  const { charge: power = 0, frozen = false, step = 1, tips = [] } = charge;
  const open = orbRadius(charge.radius, power, unit, scene.rect);
  const fist = step === 2;
  const radius = fist ? open * FIST_ORB : open;
  // A new arrangement of shards each time.
  charge.seed ??= Math.floor(random(0, 1000));
  if (simple) {
    iceOrb(scene, x, y, radius, 1.3, power, frozen ? 0.5 : 1, charge.seed);
    if (fist) glint(scene, x, y, radius, 0, frozen ? 0.5 : 1);
    return;
  }
  charge.clock = (charge.clock ?? 0) + dt * (frozen ? 0.15 : 1 + 0.6 * power);
  const seconds = charge.clock;
  const flicker = frozen ? 0.45 + 0.14 * Math.sin(now / 37) * Math.sin(now / 91) : 1;
  // Blue light spilling on the hand.
  stamp(ctx, sprites.cyan, x, y, charge.radius * (0.9 + 0.5 * power), (0.1 + 0.14 * power) * flicker);
  const around = fist ? 0.25 : 0.55 + 0.45 * power;
  swirl(scene, x, y, radius, seconds, flicker * around, false);
  iceOrb(scene, x, y, radius, seconds, power, flicker, charge.seed);
  swirl(scene, x, y, radius, seconds, flicker * around, true);
  if (fist) glint(scene, x, y, radius, seconds, flicker);
  if (frozen) return;

  charge.vapour = (charge.vapour ?? 0) + (fist ? 0 : MIST_PER_SECOND * (0.4 + power) * dt);
  for (; charge.vapour >= 1 && tips.length; charge.vapour--) {
    const tip = tips[Math.floor(Math.random() * tips.length)];
    particles.spawn(
      'mist',
      tip.x + random(-6, 6) * unit,
      tip.y + random(-6, 6) * unit,
      random(-18, 18) * unit,
      random(8, 40) * unit, // cold air sinks
      open * random(0.3, 0.55),
      random(0.6, 1.2),
      unit,
      charge.key,
    );
  }
  charge.due += SPARKLES_PER_SECOND * (0.35 + power) * dt;
  for (; charge.due >= 1; charge.due--) {
    // Motes drawn to the fingertips while they wiggle, into the fist once it is closed.
    const target = fist || !tips.length ? charge.point : tips[Math.floor(Math.random() * tips.length)];
    const angle = random(0, TAU);
    const distance = open * 0.6 + random(35, 100) * unit;
    const life = fist ? random(0.25, 0.45) : random(0.5, 0.9);
    const fromX = target.x + Math.cos(angle) * distance;
    const fromY = target.y + Math.sin(angle) * distance;
    const flake = Math.random() < 0.35;
    const mote = particles.spawn(
      flake ? 'snow' : 'twinkle',
      fromX,
      fromY,
      -Math.sin(angle) * distance * 0.6,
      Math.cos(angle) * distance * 0.6,
      (flake ? random(4, 7) : random(3.5, 8)) * unit,
      life,
      unit,
      charge.key,
    );
    // Aimed to arrive as it dies.
    mote.ax = (2 * (target.x - fromX - mote.vx * life)) / life ** 2;
    mote.ay = (2 * (target.y - fromY - mote.vy * life)) / life ** 2;
  }
}

/* ---------- Frost on the glass ---------- */

// Grows fern-like frost from the seeds: stems first, then side branches, then needles, so that the
// segment cap only ever trims the finest detail. `born` is the distance grown when a segment appears.
function ferns(seeds, unit) {
  const segments = [];
  const queue = seeds.map((seed) => ({ ...seed, tier: 0, born: 0 }));
  for (let q = 0; q < queue.length && segments.length < MAX_SEGMENTS; q++) {
    const { x, y, angle, length, tier, born } = queue[q];
    const count = Math.max(2, Math.round(length / ((tier ? 8 : 11) * unit)));
    const step = length / count;
    const curl = random(-0.09, 0.09);
    let heading = angle;
    let fromX = x;
    let fromY = y;
    for (let i = 0; i < count; i++) {
      heading += curl + random(-0.14, 0.14);
      const toX = fromX + Math.cos(heading) * step;
      const toY = fromY + Math.sin(heading) * step;
      const grown = born + (i + 1) * step;
      segments.push({ fromX, fromY, toX, toY, tier, born: grown });
      // Branches at about sixty degrees, shorter towards the tip and never quite in pairs.
      if (tier < 2 && i < count - 1) {
        for (const side of [-1, 1]) {
          if (Math.random() < (tier ? 0.45 : 0.18)) continue;
          const reach = length * (tier ? 0.34 : 0.4) * (1 - (0.85 * i) / count) * random(0.35, 1.3);
          if (reach < 5 * unit) continue;
          queue.push({
            x: toX,
            y: toY,
            angle: heading + side * random(0.75, 1.2),
            length: reach,
            tier: tier + 1,
            born: grown,
          });
        }
      }
      fromX = toX;
      fromY = toY;
    }
  }
  return segments.sort((a, b) => a.born - b.born);
}

// Seeds along the four edges, with long ones in the corners.
function seeds(width, height, power, unit) {
  const min = Math.min(width, height);
  const list = [];
  const edges = [
    [0, 0, width, 0, Math.PI / 2],
    [width, 0, width, height, Math.PI],
    [width, height, 0, height, -Math.PI / 2],
    [0, height, 0, 0, 0],
  ];
  for (const [x, y, angle] of [
    [0, 0, 0.75],
    [width, 0, 2.35],
    [width, height, 3.9],
    [0, height, 5.5],
  ]) {
    for (const off of [-0.5, 0, 0.5]) {
      const length = min * (off ? 0.24 : 0.4) * (0.55 + 0.45 * power) * random(0.8, 1.15);
      list.push({ x, y, angle: angle + off * random(0.7, 1.2), length });
    }
  }
  for (const [x0, y0, x1, y1, inward] of edges) {
    const span = Math.hypot(x1 - x0, y1 - y0);
    const along = (at) => ({ x: x0 + (x1 - x0) * at, y: y0 + (y1 - y0) * at });
    const count = Math.max(3, Math.round(span / (100 * unit)));
    for (let i = 0; i < count; i++) {
      list.push({
        ...along((i + random(0.1, 0.9)) / count),
        angle: inward + random(-0.9, 0.9),
        length: min * random(0.08, 0.25) * (0.55 + 0.45 * power),
      });
    }
    // A crust of short crystals all along the rim.
    for (let at = 0; at < span; at += 34 * unit) {
      list.push({
        ...along((at + random(0, 30 * unit)) / span),
        angle: inward + random(-1.2, 1.2),
        length: random(14, 46) * unit * (0.6 + 0.4 * power),
      });
    }
  }
  // Shuffled, so that whatever the cap does trim is spread over the whole rim.
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Where the ice struck: jagged cracks of uneven length with splinters off them and short arcs
// between neighbours, like a starred pane. Returned as segments that grow with the frost.
function cracks(impact, reach, unit) {
  const segments = [];
  function run(x, y, angle, length, tier, born) {
    const count = Math.max(2, Math.round(length / (16 * unit)));
    let heading = angle;
    let [fromX, fromY] = [x, y];
    const points = [];
    for (let i = 0; i < count; i++) {
      heading = angle + random(-0.45, 0.45);
      const step = (length / count) * random(0.6, 1.4);
      const toX = fromX + Math.cos(heading) * step;
      const toY = fromY + Math.sin(heading) * step;
      born += step;
      segments.push({ fromX, fromY, toX, toY, tier: tier + (i > count * 0.65 ? 1 : 0), born });
      points.push([toX, toY, born]);
      if (tier < 1 && Math.random() < 0.45) {
        const side = Math.random() < 0.5 ? -1 : 1;
        run(toX, toY, heading + side * random(0.5, 1.2), length * random(0.14, 0.34), 2, born);
      }
      [fromX, fromY] = [toX, toY];
    }
    return points;
  }
  let angle = random(0, TAU);
  const spokes = [];
  for (let i = 0; i < 9; i++) {
    angle += (TAU / 9) * random(0.55, 1.45);
    const from = reach * random(0.02, 0.1);
    spokes.push(
      run(impact.x + Math.cos(angle) * from, impact.y + Math.sin(angle) * from, angle, reach * random(0.3, 1), 1, from),
    );
  }
  spokes.forEach((spoke, i) => {
    const next = spokes[(i + 1) % spokes.length];
    for (const at of [1, 3]) {
      if (at >= spoke.length || at >= next.length || Math.random() < 0.75) continue;
      const [fromX, fromY, born] = spoke[at];
      const [toX, toY] = next[at];
      segments.push({ fromX, fromY, toX, toY, tier: 2, born });
    }
  });
  return segments;
}

function layer(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext('2d')];
}

// The misted rim of the pane, painted once at low resolution and scaled up: patchy, thickest at the
// edges and corners, with a cloud where the ice struck.
function hazeLayer(width, height, impact, sprites) {
  const [canvas, ctx] = layer(width / 4, height / 4);
  const { width: w, height: h } = canvas;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(w / 2, h / 2);
  const gradient = ctx.createRadialGradient(0, 0, 0.7, 0, 0, 1.42);
  gradient.addColorStop(0, 'rgba(160, 215, 255, 0)');
  gradient.addColorStop(0.5, 'rgba(165, 218, 255, 0.2)');
  gradient.addColorStop(1, 'rgba(232, 248, 255, 0.72)');
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
  // Uneven, as ice is: clouds of all sizes along the rim, some reaching far in.
  const size = Math.min(w, h) * 0.3;
  const rim = (i) => {
    const along = random(0, 1);
    return [
      [along * w, 0],
      [w, along * h],
      [along * w, h],
      [0, along * h],
    ][i % 4];
  };
  for (let i = 0; i < 90; i++) {
    const [x, y] = rim(i);
    const inward = random(0, 1) ** 3 * size * 0.6;
    // Wisps drawn out along different slants, not round clouds.
    ctx.save();
    ctx.translate(x + (x < w / 2 ? inward : -inward), y + (y < h / 2 ? inward : -inward));
    ctx.rotate(random(0, TAU));
    ctx.scale(1, random(0.3, 0.6));
    stamp(ctx, sprites.mist, 0, 0, size * random(0.2, 0.95), random(0.2, 0.7));
    ctx.restore();
  }
  // Grains of rime, thick at the rim and thinning inwards.
  ctx.fillStyle = '#f2fbff';
  for (let i = 0; i < 1600; i++) {
    const [x, y] = rim(i);
    const inward = random(0, 1) ** 2 * size * 0.9;
    ctx.globalAlpha = random(0.15, 0.75);
    ctx.fillRect(
      x + (x < w / 2 ? inward : -inward) + random(-6, 6),
      y + (y < h / 2 ? inward : -inward) + random(-6, 6),
      random(0.4, 1.4),
      random(0.4, 1.4),
    );
  }
  ctx.globalAlpha = 1;
  // A thin breath of cold where the ice struck.
  for (let i = 0; i < 9; i++) {
    spin(
      ctx,
      sprites.mist,
      impact.x / 4 + random(-0.3, 0.3) * size,
      impact.y / 4 + random(-0.3, 0.3) * size,
      size * random(0.15, 0.4),
      random(0, TAU),
      random(0.12, 0.3),
    );
  }
  return canvas;
}

// One cast's frost: geometry made once, stroked onto its own layer as it grows. A second, small
// layer under it holds the haze and, once grown, a shrunk copy of the lines: a blur for free.
function createGlass(rect, impact, power, unit, sprites) {
  const { width, height } = rect;
  const [canvas, ctx] = layer(width, height);
  const under = hazeLayer(width, height, impact, sprites);
  const underCtx = under.getContext('2d');
  const segments = ferns(seeds(width, height, power, unit), unit)
    .concat(cracks(impact, Math.min(width, height) * 0.17 * power, unit))
    .sort((a, b) => a.born - b.born);
  const longest = segments.reduce((max, segment) => Math.max(max, segment.born), 0);
  // Crystals sparkling on the stems.
  const tips = segments.filter((segment, i) => segment.tier === 0 && i % 13 === 0).slice(0, 32);
  let drawn = 0;
  let settled = 0; // 0..1 of the glow

  ctx.lineCap = 'round';

  // Strokes what has appeared since the last call, one path per tier.
  function reveal(progress) {
    const limit = longest * progress;
    let next = drawn;
    while (next < segments.length && segments[next].born <= limit) next++;
    if (next === drawn) return;
    TIERS.forEach(([lineWidth, color], tier) => {
      ctx.beginPath();
      for (let i = drawn; i < next; i++) {
        const s = segments[i];
        if (s.tier !== tier) continue;
        ctx.moveTo(s.fromX, s.fromY);
        ctx.lineTo(s.toX, s.toY);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth * unit;
      ctx.stroke();
      // A faint wide pass behind gives each line its icy edge.
      if (tier < 2) {
        ctx.globalCompositeOperation = 'destination-over';
        ctx.strokeStyle = 'rgba(105, 185, 240, 0.16)';
        ctx.lineWidth = lineWidth * 3.4 * unit;
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      }
    });
    drawn = next;
  }

  // Lets the glow of the finished frost come up, `share` of the way.
  function settle(share) {
    const step = Math.min(share, 1 - settled);
    if (step <= 0) return;
    settled += step;
    underCtx.globalAlpha = Math.min(1, step);
    underCtx.drawImage(canvas, 0, 0, under.width, under.height);
    underCtx.globalAlpha = 1;
  }

  // Warmth spreads from the middle outwards and eats the frost away.
  function melt(t, dt) {
    const reach = Math.hypot(width, height) * 0.62 * (0.2 + 0.9 * t);
    const bite = Math.min(0.4, dt * 5);
    for (const [target, scale] of [[ctx, 1], [underCtx, under.width / width]]) {
      const x = impact.x * scale;
      const y = impact.y * scale;
      const gradient = target.createRadialGradient(x, y, 0, x, y, reach * scale);
      gradient.addColorStop(0, `rgba(0, 0, 0, ${bite})`);
      gradient.addColorStop(0.6, `rgba(0, 0, 0, ${bite * 0.7})`);
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      target.globalCompositeOperation = 'destination-out';
      target.fillStyle = gradient;
      target.fillRect(0, 0, width * scale, height * scale);
      target.globalCompositeOperation = 'source-over';
    }
  }

  function paint(target, view, alpha, seconds, twinkle) {
    const { x, y } = view;
    target.globalAlpha = alpha;
    target.drawImage(under, x, y, view.width, view.height);
    target.drawImage(canvas, x, y, view.width, view.height);
    target.globalAlpha = 1;
    if (!twinkle) return;
    tips.forEach((tip, i) => {
      const beat = Math.sin(seconds * 5 + i * 2.3);
      if (beat <= 0) return;
      stamp(
        target,
        sprites.glint,
        x + tip.toX * (view.width / width),
        y + tip.toY * (view.height / height),
        (5 + 9 * hash(i)) * unit,
        beat * alpha * twinkle,
      );
    });
  }

  return { reveal, settle, melt, paint };
}

/* ---------- The cast ---------- */

// A ring of cold light racing outwards. Only the band itself is filled.
function shockwave(ctx, x, y, t, reach, unit) {
  if (t <= 0 || t >= 1) return;
  const radius = reach * (0.2 + 0.8 * easeOut(t));
  const half = Math.min(radius, (34 + 60 * t) * unit);
  const gradient = ctx.createRadialGradient(x, y, radius - half, x, y, radius + half);
  gradient.addColorStop(0, 'rgba(60, 160, 255, 0)');
  gradient.addColorStop(0.6, 'rgba(215, 246, 255, 1)');
  gradient.addColorStop(1, 'rgba(60, 160, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.globalAlpha = 0.65 * (1 - t) ** 1.4 * Math.min(1, t * 6);
  ctx.beginPath();
  ctx.arc(x, y, radius + half, 0, TAU);
  ctx.arc(x, y, radius - half, 0, TAU, true);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function speedLines(ctx, x, y, size, seconds, alpha, unit) {
  ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const p = (seconds * (2.6 + hash(i, 1)) + hash(i)) % 1;
    const angle = (i / 26) * TAU + hash(i, 2) * 0.25;
    const from = size * (1.3 + 1.1 * p);
    const to = from + size * (0.3 + 0.5 * hash(i, 4)) * (0.4 + p);
    ctx.strokeStyle = i % 3 ? '#8fdcff' : '#f0fcff';
    ctx.lineWidth = (1.5 + 2.5 * p) * unit;
    ctx.globalAlpha = Math.sin(p * Math.PI) * alpha;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * from, y + Math.sin(angle) * from);
    ctx.lineTo(x + Math.cos(angle) * to, y + Math.sin(angle) * to);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// The orb bursts: splinters, a ring of cold mist and a puff of snow.
function shatter({ particles }, x, y, reach, charge, unit) {
  const power = 0.45 + 0.8 * charge;
  const splinters = Math.round(46 + 34 * charge);
  for (let i = 0; i < splinters; i++) {
    const angle = ((i + random(-0.5, 0.5)) / splinters) * TAU;
    const speed = random(350, 1700) * (0.6 + 0.45 * power) * unit;
    // Born all through the orb, not on one ring, where they would pile into a disc.
    const from = reach * random(0.25, 1.1);
    particles.spawn(
      'splinter',
      x + Math.cos(angle) * from,
      y + Math.sin(angle) * from,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed - 90 * unit,
      random(20, 66) * unit * (0.6 + 0.45 * power),
      random(0.55, 1.25),
      unit,
    );
  }
  for (let i = 0; i < 26; i++) {
    const angle = (i / 26) * TAU + random(-0.1, 0.1);
    const speed = reach * random(3.2, 4.2);
    particles.spawn(
      'mist',
      x + Math.cos(angle) * reach * 0.4,
      y + Math.sin(angle) * reach * 0.4,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed * 0.75,
      reach * random(0.34, 0.55),
      random(0.9, 1.6),
      unit,
    );
  }
  for (let i = 0; i < 26; i++) {
    const angle = random(0, TAU);
    const speed = random(80, 620) * power * unit;
    particles.spawn(
      i % 2 ? 'twinkle' : 'snow',
      x,
      y,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed,
      random(4, 10) * unit,
      random(0.7, 1.5),
      unit,
    );
  }
}

// A few big pieces that come past the viewer, growing as they near.
function chunks({ ctx, sprites }, x, y, t, reach, unit) {
  if (t >= 1) return;
  for (let i = 0; i < 11; i++) {
    const angle = (i / 11) * TAU + hash(i, 5) * 0.5;
    const far = reach * (0.35 + (1.4 + 1.5 * hash(i)) * t ** 1.3);
    const length = (50 + 60 * hash(i, 1)) * unit * (1 + 3 * t * t) * (reach / (200 * unit));
    shard(
      ctx,
      sprites.splinters[i % 3],
      x + Math.cos(angle) * far,
      y + Math.sin(angle) * far,
      length * 0.36,
      length,
      angle + Math.PI / 2 + (hash(i, 3) - 0.5) * 1.2 + t * (hash(i, 2) - 0.5) * 4,
      Math.min(1, (1 - t) * 1.8),
    );
  }
}

// Snow that drifts down over the whole picture while the frost holds.
function snowfall(particles, rect, unit, count) {
  for (let i = 0; i < count; i++) {
    const big = Math.random() < 0.2;
    particles.spawn(
      'snow',
      rect.x + random(0, rect.width),
      rect.y + random(-0.02, 0.5) * rect.height,
      random(-25, 25) * unit,
      random(40, 130) * unit,
      (big ? random(9, 15) : random(3.5, 8)) * unit,
      random(1.2, 2.4),
      unit,
    );
  }
}

// `shot` is {charge, radius}. Returns {emit, draw}, see effects.js.
export function frostCast(scene, point, shot, born, simple) {
  const { charge = 0 } = shot;
  const power = 0.45 + 0.8 * charge;
  const seed = Math.floor(random(0, 1000));
  let glass = null;
  let burstDone = false;
  let owed = 0;
  const make = (rect, unit) =>
    createGlass(rect, { x: point.x - rect.x, y: point.y - rect.y }, power, unit, scene.sprites);
  const reachIn = (rect) => Math.min(rect.width, rect.height) * 0.22 * power;

  if (simple) {
    return {
      draw(now, dt, rect, unit) {
        const left = 1 - (now - born) / SIMPLE_MS;
        if (left <= 0) return false;
        const { ctx } = scene;
        if (!glass) {
          glass = make(rect, unit);
          glass.reveal(1);
          glass.settle(1);
        }
        ctx.globalCompositeOperation = 'source-over';
        glass.paint(ctx, rect, Math.min(1, left * 1.6), 0, 0);
        const size = orbRadius(shot.radius, charge, unit, rect);
        iceOrb(scene, point.x, point.y, size, 1.3, charge, clamp01((left - 0.6) * 2.5), seed);
        ctx.globalCompositeOperation = 'lighter';
        return true;
      },
    };
  }

  // Frost lasts longer the longer the spell was gathered.
  const holdMs = HOLD_MS * (0.6 + 0.8 * charge);
  const end = GROW_MS + holdMs + MELT_MS;

  return {
    emit(now, dt, rect, unit) {
      if (now - born >= GLASS_AFTER_MS) glass ??= make(rect, unit);
      if (burstDone) return;
      burstDone = true;
      shatter(scene, point.x, point.y, reachIn(rect), charge, unit);
    },
    draw(now, dt, rect, unit) {
      const { ctx, sprites, particles } = scene;
      const age = now - born;
      const { x, y } = point;
      const start = orbRadius(shot.radius, charge, unit, rect);
      const reach = reachIn(rect);
      const melting = clamp01((age - GROW_MS - holdMs) / MELT_MS);

      ctx.globalCompositeOperation = 'source-over';
      const grown = clamp01(age / GROW_MS);
      if (glass) {
        if (grown < 1) glass.reveal(1 - (1 - grown) ** 2);
        else if (!melting) {
          glass.reveal(1);
          glass.settle((dt * 1000) / SETTLE_MS);
        } else glass.melt(melting, dt);
        glass.paint(
          ctx,
          rect,
          Math.min(1, age / 180) * (1 - melting ** 1.6),
          now / 1000,
          grown * (1 - melting),
        );
      }
      chunks(scene, x, y, age / CHUNK_MS, reach, unit);
      // The orb is still there for a moment, surging at the viewer as it breaks apart.
      if (age < BREAK_MS) {
        const t = age / BREAK_MS;
        const from = start * (1 + BREAK_SWELL);
        const size = from + Math.max(0, reach * 1.5 - from) * easeOut(t);
        iceOrb(scene, x, y, size, (now / 1000) * 2.5, Math.max(charge, 0.5), 1 - t, seed);
      }
      ctx.globalCompositeOperation = 'lighter';
      if (age < SHOCK_MS / 2) speedLines(ctx, x, y, reach * 0.8, now / 1000, 1 - (2 * age) / SHOCK_MS, unit);

      if (age < FLASH_MS) scene.wash(FLASH_RGB, FLASH_ALPHA * (1 - age / FLASH_MS));
      const left = Math.max(0, 1 - age / 700);
      stamp(ctx, sprites.cyan, x, y, reach * (1.6 + age / 700), 0.5 * left ** 2);
      stamp(ctx, sprites.ice, x, y, reach * 0.9, 0.45 * left ** 4);
      stamp(ctx, sprites.glint, x, y, reach * (1 + age / 250), 0.75 * (1 - age / 260));
      shockwave(ctx, x, y, age / SHOCK_MS, reach * 3.2, unit);

      if (age > 200 && melting < 0.5) {
        owed += SNOW_PER_SECOND * (0.5 + charge) * dt;
        snowfall(particles, rect, unit, Math.floor(owed));
        owed %= 1;
      }
      return age < end;
    },
  };
}
