// Soft glows, flame blobs and flame tongues, drawn once on offscreen canvases and then stamped
// with drawImage.

const SIZE = 96;
const COLORS = {
  white: [255, 255, 245],
  yellow: [255, 208, 80],
  orange: [255, 122, 24],
  red: [205, 38, 8],
  smoke: [62, 46, 40],
  blue: [100, 170, 255],
  violet: [135, 80, 255],
  cyan: [40, 190, 255],
  ice: [185, 238, 255],
};
// How fire cools: white-hot, yellow, orange, red, then grey-brown smoke. Fading is the drawer's job.
const HEAT = [
  [255, 246, 196],
  [255, 200, 56],
  [255, 118, 14],
  [204, 50, 8],
  [88, 46, 34],
  [52, 45, 43],
];
export const HEAT_LEVELS = 12;
export const PUFF_SHAPES = 3;
export const TONGUE_SHAPES = 4;
const PUFF_SIZE = 128;
// [root, tip] colours of each flame tongue.
const TONGUE_COLORS = {
  red: [[255, 84, 8], [158, 18, 4]],
  orange: [[255, 164, 30], [240, 66, 4]],
  yellow: [[255, 238, 140], [255, 140, 16]],
};
const TONGUE_WIDTH = 64;
const TONGUE_HEIGHT = 128;
const TONGUE_BASE = 98; // y of the tongue's root in its sprite
const TONGUE_TIP = 8; // where it has faded away
const CRYSTAL_BASE = 122; // y of a crystal's root in its sprite

function blank(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d')];
}

// Smooth value noise in 0..1, a new field for each seed.
function noiseField(seed) {
  const at = (x, y) => {
    const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return value - Math.floor(value);
  };
  const smooth = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = (x - ix) ** 2 * (3 - 2 * (x - ix));
    const fy = (y - iy) ** 2 * (3 - 2 * (y - iy));
    const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
    const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
    return top + (bottom - top) * fy;
  };
  // Three octaves.
  return (x, y) => 0.57 * smooth(x, y) + 0.29 * smooth(x * 2.1, y * 2.1) + 0.14 * smooth(x * 4.3, y * 4.3);
}

const step = (from, to, value) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

// A white picture whose alpha is alphaAt(x, y), to be coloured afterwards.
function mask(width, height, alphaAt) {
  const [canvas, ctx] = blank(width, height);
  const image = ctx.createImageData(width, height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
      image.data[i + 3] = 255 * Math.min(1, Math.max(0, alphaAt(x, y)));
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function glow([r, g, b]) {
  const [canvas, ctx] = blank(SIZE, SIZE);
  const half = SIZE / 2;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  for (const [at, alpha] of [[0, 1], [0.25, 0.7], [0.6, 0.2], [1, 0]]) {
    gradient.addColorStop(at, `rgba(${r}, ${g}, ${b}, ${alpha})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SIZE, SIZE);
  return canvas;
}

// The heart of an explosion: white, then yellow, then an orange fringe.
function flash() {
  const [canvas, ctx] = blank(PUFF_SIZE, PUFF_SIZE);
  const half = PUFF_SIZE / 2;
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, 'rgba(255, 255, 248, 1)');
  gradient.addColorStop(0.28, 'rgba(255, 244, 180, 0.95)');
  gradient.addColorStop(0.55, 'rgba(255, 170, 40, 0.55)');
  gradient.addColorStop(1, 'rgba(255, 90, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, PUFF_SIZE, PUFF_SIZE);
  return canvas;
}

function heatColor(level) {
  const at = (level / (HEAT_LEVELS - 1)) * (HEAT.length - 1);
  const i = Math.min(HEAT.length - 2, Math.floor(at));
  return HEAT[i].map((value, c) => Math.round(value + (HEAT[i + 1][c] - value) * (at - i)));
}

// A soft round dab of one colour.
function dab(ctx, [r, g, b], x, y, radius, alpha) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
  gradient.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${alpha * 0.7})`);
  gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function filled([r, g, b], shape) {
  const [canvas, ctx] = blank(shape.width, shape.height);
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(shape, 0, 0);
  return [canvas, ctx];
}

// puffs[shape][level]: a ragged, soft-edged tuft of flame per shape, in every colour of the
// cooling ramp, hotter in its veins and cooler between them.
function puffs() {
  return Array.from({ length: PUFF_SHAPES }, (_, shape) => {
    const warp = noiseField(shape * 3 + 1);
    const grain = noiseField(shape * 3 + 2);
    const veins = noiseField(shape * 3 + 3);
    const at = (v) => (v / PUFF_SIZE) * 2 - 1;
    const body = mask(PUFF_SIZE, PUFF_SIZE, (px, py) => {
      const x = at(px);
      const y = at(py);
      const r = Math.hypot(x, y);
      const ragged = r + (warp(x * 2.6 + 9, y * 2.6 + 9) - 0.5) * 1.15;
      return step(0.95, 0.2, ragged) * (0.35 + 1.15 * grain(x * 3.6 + 4, y * 3.6 + 4)) * step(1, 0.72, r);
    });
    const streaks = mask(PUFF_SIZE, PUFF_SIZE, (px, py) =>
      step(0.46, 0.72, veins(at(px) * 3.2 + 7, at(py) * 3.2 + 7)),
    );
    return Array.from({ length: HEAT_LEVELS }, (_, level) => {
      const [canvas, ctx] = filled(heatColor(level), body);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.drawImage(filled(heatColor(Math.max(0, level - 2)), streaks)[0], 0, 0);
      dab(ctx, heatColor(Math.max(0, level - 2)), PUFF_SIZE / 2, PUFF_SIZE / 2, PUFF_SIZE * 0.3, 0.75);
      return canvas;
    });
  });
}

// A tongue of flame: round at the root, narrowing and thinning out to nothing, with no hard point.
function tongue([root, tip], shape) {
  const wobble = noiseField(shape + 40);
  const body = mask(TONGUE_WIDTH, TONGUE_HEIGHT, (x, y) => {
    const up = (TONGUE_BASE - y) / (TONGUE_BASE - TONGUE_TIP); // 0 at the root, 1 at the tip
    if (up > 1) return 0;
    const half = up < 0 ? 19 * Math.sqrt(Math.max(0, 1 - (up / -0.26) ** 2)) : 19 * (1 - up) ** 0.55;
    const lean = [-9, -3, 4, 10][shape] * up * up + Math.sin(up * 4.5 + shape * 2.2) * 5 * up;
    const ragged = (wobble(x / 11, y / 15) - 0.5) * (5 + 16 * Math.max(0, up));
    const off = Math.abs(x - TONGUE_WIDTH / 2 - lean) + ragged;
    const edge = 6 + 5 * Math.max(0, up);
    return step(half + edge * 0.6, half - edge, off) * (1 - step(0.3, 1, up));
  });
  const [canvas, ctx] = filled(tip, body);
  ctx.globalCompositeOperation = 'source-atop';
  const gradient = ctx.createLinearGradient(0, TONGUE_BASE, 0, TONGUE_TIP + 30);
  gradient.addColorStop(0, `rgba(${root}, 1)`);
  gradient.addColorStop(1, `rgba(${root}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, TONGUE_WIDTH, TONGUE_HEIGHT);
  return canvas;
}

function path(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

// A growing ice crystal: a faceted prism with its root at the bottom (CRYSTAL_BASE) and a sharp tip.
function crystal(lean) {
  const [canvas, ctx] = blank(48, 128);
  const tip = [24 + lean, 6];
  const outline = [tip, [37, 42], [33, 112], [24, CRYSTAL_BASE], [15, 112], [11, 48]];
  ctx.shadowColor = 'rgb(60, 190, 255)';
  ctx.shadowBlur = 8;
  const body = ctx.createLinearGradient(0, CRYSTAL_BASE, 0, 6);
  body.addColorStop(0, 'rgba(30, 110, 200, 0.55)');
  body.addColorStop(0.55, 'rgba(95, 200, 245, 0.88)');
  body.addColorStop(1, 'rgba(235, 253, 255, 0.98)');
  ctx.fillStyle = body;
  path(ctx, outline);
  ctx.fill();
  ctx.shadowBlur = 0;
  // One facet catches the light, the other lies in shadow.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  path(ctx, [tip, [11, 48], [15, 112], [24, CRYSTAL_BASE], [22, 46]]);
  ctx.fill();
  ctx.fillStyle = 'rgba(10, 70, 160, 0.3)';
  path(ctx, [tip, [37, 42], [33, 112], [24, CRYSTAL_BASE], [27, 52]]);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 254, 255, 0.95)';
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'bevel';
  path(ctx, outline);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(...tip);
  ctx.lineTo(22, 46);
  ctx.lineTo(24, CRYSTAL_BASE);
  ctx.stroke();
  return canvas;
}

// A flying splinter of ice: a thin triangle with one bright edge.
function splinter(skew) {
  const [canvas, ctx] = blank(48, 128);
  const tip = [24 + skew, 4];
  ctx.shadowColor = 'rgb(70, 195, 255)';
  ctx.shadowBlur = 9;
  const body = ctx.createLinearGradient(10, 0, 40, 0);
  body.addColorStop(0, 'rgba(225, 250, 255, 0.95)');
  body.addColorStop(1, 'rgba(60, 160, 235, 0.75)');
  ctx.fillStyle = body;
  path(ctx, [tip, [37, 108], [13, 96]]);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(13, 96);
  ctx.lineTo(...tip);
  ctx.stroke();
  return canvas;
}

// The heart of the ice orb: a lumpy, translucent ball of ice with facets and cracks inside, deep
// blue in the middle and pale at the rim. Nothing in it is flat white.
function orb(seed) {
  const [canvas, ctx] = blank(256, 256);
  const jitter = noiseField(seed);
  let count = 0;
  const rand = (from, to) => from + (to - from) * ((jitter(++count * 7.31, seed * 3.7) * 9.17) % 1);
  const ring = (points, radius, loose) =>
    Array.from({ length: points }, (_, i) => {
      const angle = ((i + rand(-0.3, 0.3)) / points) * Math.PI * 2;
      const r = radius * rand(1 - loose, 1 + loose);
      return [128 + Math.cos(angle) * r, 128 + Math.sin(angle) * r];
    });
  const outline = ring(17, 108, 0.11);
  ctx.shadowColor = 'rgb(50, 170, 255)';
  ctx.shadowBlur = 16;
  const body = ctx.createRadialGradient(140, 140, 6, 128, 128, 116);
  body.addColorStop(0, 'rgba(70, 170, 240, 0.62)');
  body.addColorStop(0.5, 'rgba(24, 96, 190, 0.58)');
  body.addColorStop(0.82, 'rgba(70, 160, 230, 0.7)');
  body.addColorStop(1, 'rgba(196, 236, 255, 0.92)');
  ctx.fillStyle = body;
  path(ctx, outline);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.save();
  path(ctx, outline);
  ctx.clip();
  // Facets: slivers between the rim and a few points inside.
  const inner = ring(6, 52, 0.45);
  outline.forEach((point, i) => {
    const next = outline[(i + 1) % outline.length];
    const corner = inner[Math.floor((i * inner.length) / outline.length)];
    ctx.fillStyle = ['#d8f4ff55', '#0b4a9a40', '#8fd8ff33', '#ffffff14', '#1c6fc04d'][(i * 3 + seed) % 5];
    path(ctx, [point, next, corner]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(200, 240, 255, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  });
  // Cracks running from the inside out.
  ctx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    let angle = rand(0, Math.PI * 2);
    let x = 128 + rand(-24, 24);
    let y = 128 + rand(-24, 24);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      angle += rand(-0.8, 0.8);
      x += Math.cos(angle) * rand(10, 24);
      y += Math.sin(angle) * rand(10, 24);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = i % 2 ? 'rgba(225, 248, 255, 0.55)' : 'rgba(140, 215, 255, 0.5)';
    ctx.lineWidth = rand(0.8, 2.4);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineJoin = 'bevel';
  ctx.strokeStyle = 'rgba(215, 244, 255, 0.8)';
  ctx.lineWidth = 2.5;
  path(ctx, outline);
  ctx.stroke();
  // Where the light catches it.
  ctx.strokeStyle = 'rgba(230, 250, 255, 0.75)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(128, 128, 82, Math.PI * 1.08, Math.PI * 1.4);
  ctx.stroke();
  return canvas;
}

function snowflake(barb) {
  const [canvas, ctx] = blank(48, 48);
  ctx.translate(24, 24);
  ctx.strokeStyle = '#f4fdff';
  ctx.shadowColor = 'rgb(80, 180, 255)';
  ctx.shadowBlur = 5;
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.6;
  for (let arm = 0; arm < 6; arm++) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -19);
    ctx.moveTo(-6, -barb - 6);
    ctx.lineTo(0, -barb);
    ctx.lineTo(6, -barb - 6);
    ctx.stroke();
    ctx.rotate(Math.PI / 3);
  }
  return canvas;
}

// A four-pointed glint.
function glint() {
  const [canvas, ctx] = blank(48, 48);
  ctx.shadowColor = 'rgb(110, 210, 255)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fff';
  path(ctx, [[24, 2], [27, 21], [46, 24], [27, 27], [24, 46], [21, 27], [2, 24], [21, 21]]);
  ctx.fill();
  return canvas;
}

// A lumpy cloud of cold vapour.
function mist() {
  const [canvas, ctx] = blank(SIZE, SIZE);
  for (let i = 0; i < 14; i++) {
    const angle = i * 2.4;
    const out = 6 + (i % 5) * 5;
    const x = SIZE / 2 + Math.cos(angle) * out;
    const y = SIZE / 2 + Math.sin(angle) * out;
    dab(ctx, i % 3 ? [185, 228, 255] : [238, 251, 255], x, y, Math.min(46 - out, 24), 0.3);
  }
  return canvas;
}

export const createSprites = () => ({
  crystals: [-4, 2, 6].map(crystal),
  splinters: [-8, 1, 9].map(splinter),
  flakes: [8, 12].map(snowflake),
  glint: glint(),
  mist: mist(),
  flash: flash(),
  orbs: [3, 11].map(orb),
  ...Object.fromEntries(Object.entries(COLORS).map(([name, color]) => [name, glow(color)])),
  puffs: puffs(),
  tongues: Object.fromEntries(
    Object.entries(TONGUE_COLORS).map(([name, color]) => [
      name,
      Array.from({ length: TONGUE_SHAPES }, (_, shape) => tongue(color, shape)),
    ]),
  ),
});

export function stamp(ctx, sprite, x, y, radius, alpha) {
  if (radius <= 0 || alpha <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}

// A stamp turned by `angle`.
export function spin(ctx, sprite, x, y, radius, angle, alpha) {
  if (radius <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  stamp(ctx, sprite, 0, 0, radius, alpha);
  ctx.restore();
}

// A tongue of flame with its root at (x, y), pointing up when `angle` is 0. `width` and `height`
// are those of the flame itself; the sprite is larger by its soft margin.
export function lick(ctx, sprite, x, y, width, height, angle, alpha) {
  if (width <= 0 || height <= 0 || alpha <= 0) return;
  const w = (width * TONGUE_WIDTH) / 38;
  // `height` reaches to where the flame has faded out.
  const h = (height * TONGUE_HEIGHT) / (TONGUE_BASE - TONGUE_TIP);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, -w / 2, (-h * TONGUE_BASE) / TONGUE_HEIGHT, w, h);
  ctx.restore();
}

// A crystal rooted at (x, y), pointing up when `angle` is 0. A splinter is drawn the same way.
export function shard(ctx, sprite, x, y, width, length, angle, alpha) {
  if (width <= 0 || length <= 0 || alpha <= 0) return;
  const w = (width * 48) / 26;
  const h = (length * 128) / (CRYSTAL_BASE - 6);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, -w / 2, (-h * CRYSTAL_BASE) / 128, w, h);
  ctx.restore();
}
