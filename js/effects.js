// The effects canvas: live feedback while a spell builds up, and cast effects.
// The animation loop runs only while something is alive.
import { drawCharge, fireballCast, fireFizzle } from './fire.js';
import { drawGather, frostCast } from './ice.js';
import { drawTrail, lightningCast } from './lightning.js';
import { createParticles, random } from './particles.js';
import { createSprites } from './sprites.js';

const SHAKE_MS = 150;
const SHAKE_PX = 4;
const MAX_STEP_MS = 50;
const MAX_SCALE = 1.5; // backing pixels per CSS pixel: the effects are soft, and fill is costly
const STALE_MS = 500; // without a setActive for this long, the frames have stopped
const MAX_WASH_ALPHA = 0.25;
const CHARGING = { fireball: drawCharge, lightning: drawTrail, frost: drawGather };
const FIZZLING = { fireball: fireFizzle };

function fit(canvas, ctx) {
  const scale = Math.min(window.devicePixelRatio || 1, MAX_SCALE);
  const { clientWidth: width, clientHeight: height } = canvas;
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { width, height };
}

export function createEffects(canvas, getViewRect) {
  const ctx = canvas.getContext('2d');
  const sprites = createSprites();
  const particles = createParticles(sprites);
  // The one flash or tint of a frame: casts ask for it, and only the strongest is painted.
  let washRgb = '';
  let washAlpha = 0;
  const wash = (rgb, alpha) => {
    if (alpha <= washAlpha) return;
    washRgb = rgb;
    washAlpha = Math.min(alpha, MAX_WASH_ALPHA);
  };
  const scene = { ctx, sprites, particles, wash };
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const charges = new Map(); // 'spell:hand' → the entry of setActive plus {key, due}
  // Each is {emit?(now, dt, rect, unit), draw(now, dt, rect, unit) → still going}. `emit` spawns
  // particles before any are drawn, so that a burst shows in its very first frame.
  let casts = [];
  // Where the picture was when the effects now alive began. Everything is kept and drawn in those
  // coordinates and mapped onto where the picture is now, so that a resize moves them with it.
  let home = null;
  const atHome = (rect) => {
    home ??= { ...rect };
    const sx = home.width / rect.width;
    const sy = home.height / rect.height;
    return {
      point: ({ x, y }) => ({ x: home.x + (x - rect.x) * sx, y: home.y + (y - rect.y) * sy }),
      length: sy,
    };
  };
  let shakeUntil = 0;
  let previous = 0;
  let activeAt = 0;
  let rafId = 0;

  function loop() {
    rafId = 0;
    const { width, height } = fit(canvas, ctx);
    ctx.clearRect(0, 0, width, height);
    const view = getViewRect();
    if (!view) {
      clear();
      return;
    }
    const rect = (home ??= { ...view });
    const unit = Math.min(Math.max(Math.min(rect.width, rect.height) / 600, 0.6), 1.5);
    const now = performance.now();
    const dt = Math.min(now - previous, MAX_STEP_MS) / 1000;
    previous = now;
    const simple = reducedMotion.matches;
    const sx = view.width / rect.width;
    const sy = view.height / rect.height;
    ctx.translate(view.x - rect.x * sx, view.y - rect.y * sy);
    ctx.scale(sx, sy);

    if (charges.size && now - activeAt > STALE_MS) dropCharges(new Set());
    const sparkling = particles.update(dt);
    washAlpha = 0;
    for (const cast of casts) cast.emit?.(now, dt, rect, unit);
    particles.drawPuffs(ctx);
    ctx.globalCompositeOperation = 'lighter';
    casts = casts.filter((cast) => cast.draw(now, dt, rect, unit));
    scene.rect = rect;
    for (const charge of charges.values()) {
      CHARGING[charge.spell](scene, charge, now, dt, unit, simple);
    }
    particles.drawGlowing(ctx);
    if (washAlpha) {
      ctx.fillStyle = `rgba(${washRgb}, ${washAlpha})`;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    ctx.globalCompositeOperation = 'source-over';
    shake(now);

    if (casts.length || charges.size || sparkling) rafId ||= requestAnimationFrame(loop);
    else {
      home = null;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // Moves this layer only; the video stays still.
  function shake(now) {
    const strength = (SHAKE_PX * Math.max(0, shakeUntil - now)) / SHAKE_MS;
    canvas.style.transform = strength
      ? `translate(${random(-strength, strength)}px, ${random(-strength, strength)}px)`
      : '';
  }

  function wake() {
    if (rafId) return;
    previous = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  // What is building up right now, one entry per hand (or pair) and spell, in canvas pixels.
  function setActive(list) {
    const view = list.length ? getViewRect() : null;
    const map = view && atHome(view);
    const keys = new Set();
    for (const entry of list) {
      const key = `${entry.spell}:${entry.hand}`;
      keys.add(key);
      if (!charges.has(key)) charges.set(key, { key, due: 0 });
      const rest = { frozen: false, stroke: 0, fade: 0, push: 0, ready: false };
      Object.assign(charges.get(key), rest, entry);
      if (!map) continue;
      const charge = charges.get(key);
      charge.point = map.point(entry.point);
      charge.radius = (entry.radius ?? 0) * map.length;
      if (entry.path) charge.path = entry.path.map(map.point);
      if (entry.tips) charge.tips = entry.tips.map(map.point);
    }
    dropCharges(keys);
    activeAt = performance.now();
    if (charges.size) wake();
  }

  function dropCharges(keep) {
    for (const key of charges.keys()) {
      if (keep.has(key)) continue;
      charges.delete(key);
      particles.kill(key);
    }
  }

  function add(effect) {
    casts.push(effect);
    wake();
  }

  // A shot brought into the coordinates the effects are kept in.
  function launch(make, point, shot) {
    const view = getViewRect();
    if (!view) return;
    const map = atHome(view);
    const homeShot = { ...shot, radius: shot.radius * map.length };
    add(make(scene, map.point(point), homeShot, performance.now(), reducedMotion.matches));
  }

  // `shot` is {charge, radius, kind: 'push' | 'spread'}.
  const fireball = (point, shot) => launch(fireballCast, point, shot);
  // `shot` is {charge, radius}.
  const frost = (point, shot) => launch(frostCast, point, shot);

  // `shot` is {radius, lit}.
  const fizzle = (spell, point, shot) => launch(FIZZLING[spell], point, shot);

  // `path` is the drawn corner points, the last of which is `point`, where the pinch opened.
  function lightning(point, path) {
    const view = getViewRect();
    if (!view) return;
    const map = atHome(view);
    const born = performance.now();
    const simple = reducedMotion.matches;
    if (!simple) shakeUntil = born + SHAKE_MS;
    add(lightningCast(scene, [...path.slice(0, -1), point].map(map.point), born, simple));
  }

  function clear() {
    cancelAnimationFrame(rafId);
    rafId = 0;
    casts = [];
    charges.clear();
    particles.clear();
    shakeUntil = 0;
    home = null;
    canvas.style.transform = '';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  return { setActive, fireball, lightning, frost, fizzle, clear };
}
