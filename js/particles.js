// A fixed pool of particles, so that the total is capped and nothing is allocated while animating.
import { HEAT_LEVELS, PUFF_SHAPES, shard, spin, stamp } from './sprites.js';

export const MAX_PARTICLES = 250;

// gravity and curl are in px/s² before scaling; streak is in seconds of travel drawn as a line.
const KINDS = {
  ember: { gravity: 520, drag: 1.7, curl: 130, streak: 0.034 },
  puff: { gravity: -150, drag: 3.6, curl: 240 },
  smoke: { gravity: -55, drag: 2.4, curl: 70 },
  charge: { gravity: 0, drag: 0, curl: 110, streak: 0.028 },
  spark: { gravity: 760, drag: 1.4, curl: 0, streak: 0.028 },
  // Frost: these are drawn as sprites over the picture, not as additive streaks.
  mist: { gravity: -12, drag: 2.6, curl: 40 },
  splinter: { gravity: 420, drag: 1.7, curl: 0 },
  snow: { gravity: 22, drag: 0.7, curl: 45 },
  twinkle: { gravity: 0, drag: 0, curl: 30 },
};
const SOFT = new Set(['smoke', 'puff', 'mist']); // drawn under everything else
// Line colour and glow over the particle's life.
const STREAKS = {
  ember: [['#ffdc70', 'yellow'], ['#ffb030', 'orange'], ['#ff7a18', 'orange'], ['#d83408', 'red']],
  charge: [['#c83008', 'red'], ['#ff7a18', 'orange'], ['#ff9a28', 'orange'], ['#ffd060', 'yellow']],
  spark: [['#cfe4ff', 'white'], ['#cfe4ff', 'blue'], ['#cfe4ff', 'violet']],
};

export const random = (min, max) => min + Math.random() * (max - min);

export function createParticles(sprites) {
  const pool = Array.from({ length: MAX_PARTICLES }, () => ({ life: 0, age: 0 }));
  let next = 0;

  // life is in seconds. When the pool is full the oldest slot is reused.
  function spawn(kind, x, y, vx, vy, size, life, unit, owner = '') {
    const particle = pool[next];
    next = (next + 1) % MAX_PARTICLES;
    particle.kind = kind;
    particle.x = x;
    particle.y = y;
    particle.vx = vx;
    particle.vy = vy;
    particle.ax = 0;
    particle.ay = KINDS[kind].gravity * unit;
    particle.size = size;
    particle.life = life;
    particle.age = 0;
    particle.unit = unit;
    particle.owner = owner;
    particle.seed = Math.random() * 7;
    particle.turn = random(-6, 6); // rad/s, for the kinds that tumble
    particle.shape = next % PUFF_SHAPES;
    particle.heat = 0; // where on the cooling ramp a puff starts, 0 white-hot
    particle.cool = 1; // and where it ends, 1 grey smoke
    particle.stretch = 1; // a flame puff is longer than wide along `angle`
    particle.angle = particle.seed;
    particle.peak = 0.4; // how thick smoke gets
    return particle;
  }

  // Returns whether any are still alive.
  function update(dt) {
    let alive = false;
    for (const p of pool) {
      if (p.age >= p.life) continue;
      p.age += dt;
      if (p.age >= p.life) continue;
      alive = true;
      const { drag, curl } = KINDS[p.kind];
      const slow = Math.exp(-drag * dt);
      p.vx = (p.vx + (p.ax + Math.sin(p.age * 9 + p.seed) * curl * p.unit) * dt) * slow;
      p.vy = (p.vy + (p.ay + Math.cos(p.age * 7 + p.seed * 1.7) * curl * p.unit) * dt) * slow;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    return alive;
  }

  // One flame tuft or smoke cloud, longer than wide along its angle.
  function tuft(ctx, sprite, p, radius, alpha) {
    if (radius <= 0 || alpha <= 0.004) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle + p.turn * p.age * 0.12);
    ctx.scale(p.stretch, 1);
    stamp(ctx, sprite, 0, 0, radius, alpha);
    ctx.restore();
  }

  const heatOf = (p, t) => p.heat + (p.cool - p.heat) * Math.min(1, t * 1.35);
  const sizeOf = (p, t) => p.size * (0.72 + 0.62 * (1 - (1 - t) ** 2));
  const puffSprite = (p, heat) =>
    sprites.puffs[p.shape][Math.min(HEAT_LEVELS - 1, Math.floor(heat * HEAT_LEVELS))];

  // Flame covers what is behind it, so that its reds and smoke keep their colour over a bright
  // picture; while it is hot a second, additive pass makes it glow. Drawn before the other glows.
  function drawPuffs(ctx) {
    const previous = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'source-over';
    // Smoke first, behind the flames.
    for (const p of pool) {
      if (p.age >= p.life || p.kind !== 'smoke') continue;
      const t = p.age / p.life;
      tuft(ctx, puffSprite(p, 0.93), p, sizeOf(p, t), p.peak * Math.min(1, t * 4) * (1 - t) ** 1.2);
    }
    for (const p of pool) {
      if (p.age >= p.life || (p.kind !== 'puff' && p.kind !== 'mist')) continue;
      const t = p.age / p.life;
      if (p.kind === 'mist') {
        // Vapour only ever spreads and thins.
        const alpha = 0.75 * Math.min(1, 0.2 + t * 7) * (1 - t) ** 1.3;
        spin(ctx, sprites.mist, p.x, p.y, p.size * (0.6 + 0.9 * t), p.seed + p.turn * p.age * 0.12, alpha);
        continue;
      }
      const heat = heatOf(p, t);
      // Thins as it cools: what is left of it at the end is a haze.
      tuft(ctx, puffSprite(p, heat), p, sizeOf(p, t), 0.95 * (1 - t) ** 0.9 * (1 - 0.45 * heat));
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const p of pool) {
      if (p.age >= p.life || p.kind !== 'puff') continue;
      const t = p.age / p.life;
      const heat = heatOf(p, t);
      if (heat >= 0.45) continue;
      tuft(ctx, puffSprite(p, heat), p, sizeOf(p, t) * 0.65, 0.3 * (1 - heat / 0.45) * (1 - t));
    }
    ctx.globalCompositeOperation = previous;
  }

  // Ice keeps its colour over a bright picture only if it covers it.
  function drawIce(ctx, p, t) {
    const glow = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'source-over';
    if (p.kind === 'splinter') {
      // Points along its flight at first, then tumbles.
      const angle = Math.atan2(p.vx, -p.vy) + p.turn * p.age * p.age * 0.8;
      const length = p.size * (1 - 0.25 * t);
      shard(ctx, sprites.splinters[p.shape], p.x, p.y, length * 0.3, length, angle, Math.min(1, (1 - t) * 2.2));
    } else if (p.kind === 'snow') {
      const alpha = Math.min(1, t * 6, (1 - t) * 2.5);
      spin(ctx, sprites.flakes[p.shape % 2], p.x, p.y, p.size, p.seed + p.turn * p.age * 0.3, alpha);
    } else {
      const beat = 0.55 + 0.45 * Math.sin(p.age * 24 + p.seed * 3);
      stamp(ctx, sprites.glint, p.x, p.y, p.size * (0.5 + 0.7 * beat), Math.min(1, t * 5, (1 - t) * 3));
    }
    ctx.globalCompositeOperation = glow;
  }

  function drawGlowing(ctx) {
    ctx.lineCap = 'round';
    for (const p of pool) {
      if (p.age >= p.life || SOFT.has(p.kind)) continue;
      const t = p.age / p.life;
      if (!STREAKS[p.kind]) {
        drawIce(ctx, p, t);
        continue;
      }
      const stages = STREAKS[p.kind];
      const [color, glow] = stages[Math.floor(t * stages.length)];
      const size = p.size * (p.kind === 'charge' ? 0.6 + 0.4 * t : 1 - 0.55 * t);
      const alpha = p.kind === 'charge' ? Math.min(1, t * 4) : 1 - t * t;
      const { streak } = KINDS[p.kind];
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = size * 0.7;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * streak, p.y - p.vy * streak);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      stamp(ctx, sprites[glow], p.x, p.y, size * 2.2, alpha * 0.8);
    }
  }

  function kill(owner) {
    for (const p of pool) if (p.owner === owner) p.life = 0;
  }

  function clear() {
    for (const p of pool) p.life = 0;
  }

  return { spawn, update, drawPuffs, drawGlowing, kill, clear };
}
