// Pure rendering of a tracker frame onto a canvas.

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], // thumb
  [5, 6], [6, 7], [7, 8], // index
  [9, 10], [10, 11], [11, 12], // middle
  [13, 14], [14, 15], [15, 16], // ring
  [17, 18], [18, 19], [19, 20], // pinky
  [0, 5], [5, 9], [9, 13], [13, 17], [0, 17], // palm
];
const FINGERTIPS = new Set([4, 8, 12, 16, 20]);
const COLORS = { Left: '#4fd8ff', Right: '#ffb347' };

// Matches the canvas backing store to its displayed size and returns that size in CSS pixels.
export function fitCanvas(canvas, ctx) {
  const dpr = window.devicePixelRatio || 1;
  const { clientWidth: width, clientHeight: height } = canvas;
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height };
}

// The area the picture occupies inside the canvas; same maths as CSS `object-fit: contain`.
function containRect(width, height, sourceWidth, sourceHeight) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const w = sourceWidth * scale;
  const h = sourceHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

// Where the picture sits inside a canvas, in CSS pixels; null while the size of the source is unknown.
export function viewRect(canvas, sourceWidth, sourceHeight) {
  if (!sourceWidth || !sourceHeight) return null;
  return containRect(canvas.clientWidth, canvas.clientHeight, sourceWidth, sourceHeight);
}

// Normalized image coordinates to canvas pixels, mirrored like the selfie view.
export function toCanvasPoint(rect, { x, y }) {
  return { x: rect.x + (1 - x) * rect.width, y: rect.y + y * rect.height };
}

function dot(ctx, { x, y }, radius) {
  ctx.moveTo(x + radius, y);
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function drawHand(ctx, points, handedness, unit, showIndices) {
  const color = COLORS[handedness];
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.shadowColor = color;

  ctx.shadowBlur = 12;
  ctx.lineWidth = 3 * unit;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [from, to] of CONNECTIONS) {
    ctx.moveTo(points[from].x, points[from].y);
    ctx.lineTo(points[to].x, points[to].y);
  }
  ctx.stroke();

  ctx.beginPath();
  points.forEach((point, i) => {
    if (i !== 0 && !FINGERTIPS.has(i)) dot(ctx, point, 4 * unit);
  });
  ctx.fill();

  ctx.fillStyle = '#fff';
  ctx.lineWidth = 2.5 * unit;
  ctx.beginPath();
  for (const i of FINGERTIPS) dot(ctx, points[i], 7 * unit);
  ctx.fill();
  ctx.stroke();

  // Wrist: a ring around a small core.
  const wrist = points[0];
  ctx.beginPath();
  dot(ctx, wrist, 11 * unit);
  ctx.stroke();
  ctx.beginPath();
  dot(ctx, wrist, 4 * unit);
  ctx.fill();

  ctx.shadowColor = '#000';
  ctx.shadowBlur = 4;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText(handedness, wrist.x, wrist.y + 16 * unit);

  if (showIndices) {
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = '11px system-ui, sans-serif';
    points.forEach((point, i) => ctx.fillText(i, point.x + 6 * unit, point.y - 4 * unit));
  }
  ctx.shadowBlur = 0;
}

// Draws the frame mirrored (selfie view). Coordinates are mirrored here rather than
// with a CSS transform on the canvas, so that text stays readable.
export function drawFrame(canvas, frame, { sourceWidth, sourceHeight, showIndices }) {
  const ctx = canvas.getContext('2d');
  const { width, height } = fitCanvas(canvas, ctx);
  ctx.clearRect(0, 0, width, height);
  const rect = viewRect(canvas, sourceWidth, sourceHeight);
  if (!frame || !rect) return;

  const unit = Math.min(Math.max(Math.min(rect.width, rect.height) / 600, 0.6), 1.5);
  for (const { landmarks, handedness } of frame.hands) {
    const points = landmarks.map((landmark) => toCanvasPoint(rect, landmark));
    drawHand(ctx, points, handedness, unit, showIndices);
  }
}
