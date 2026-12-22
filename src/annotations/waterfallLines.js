/**
 * A drawn line on the map as falling water: a thin light runs a little above the line, water falls from it onto the
 * line, the line itself is the foam where it lands. Ripples open at the far end, so the direction stays readable
 * without an arrowhead.
 *
 * Screen space: the screen annotation renderer projects the line and hands over window points each frame; "above" is
 * always up on the screen, so water always falls downwards, at any heading and camera angle.
 *
 * @module annotations/waterfallLines
 */

/** How far the water falls, light to line, px. */
export const DROP_PX = 34;
// Where the line runs up and down the screen, a straight fall would lie on the line itself and vanish; the water
// pours in from the left there instead, by this share of the drop.
const LEAN = 0.9;
const STEP_PX = 3; // one strand of water every few pixels
const MAX_SAMPLES = 700; // per line; a longer line spaces its strands wider
const TAPER_PX = 22; // the curtain closes over this length at both ends
const REVEAL_MS = 1100; // a new line pours in from its start
const RELEASE_MS = 320; // a removed line drains away
const MARGIN_PX = 40; // strands this far outside the view are not drawn
const WHITE = [255, 255, 255];

/** `#rrggbb` as [r, g, b]; anything else is the board's primary cyan. */
export function rgbOf(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? ''));
  const n = m ? parseInt(m[1], 16) : 0x8be9ff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgba = ([r, g, b], a) =>
  `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** A steady number in 0..1 for strand i, so the water looks the same from frame to frame. */
const hash = (i, salt) => {
  const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const smooth = (t) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

/** Length of a polyline of {x, y} points. */
export function lengthOf(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++)
    total += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y,
    );
  return total;
}

/** Points every `step` px along a polyline, each with its distance `s` from the start. The end point is kept. */
export function resample(points, step, from = 0) {
  if (points.length < 2) return [];
  const out = [];
  let travelled = 0;
  let next = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) continue;
    while (next <= travelled + len) {
      const t = (next - travelled) / len;
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        s: from + next,
      });
      next += step;
    }
    travelled += len;
  }
  const last = points.at(-1);
  if (out.length && from + travelled - out.at(-1).s > 0.5)
    out.push({ x: last.x, y: last.y, s: from + travelled });
  return out;
}

/**
 * Draw one line. `segments` are the parts of the line in view (a line behind the globe is cut), `time` is in seconds,
 * `reveal` 0..1 is how far the water has poured in.
 */
export function drawWaterLine(
  ctx,
  { segments, color, alpha = 1, time = 0, reveal = 1, width, height },
) {
  const total = segments.reduce((sum, seg) => sum + lengthOf(seg), 0);
  if (!(total > 0) || !(alpha > 0)) return;
  const step = Math.max(STEP_PX, total / MAX_SAMPLES);
  const water = rgbOf(color);
  const foam = mix(water, WHITE, 0.55);
  const light = mix(water, WHITE, 0.9);
  const shownTo = total * Math.max(0, Math.min(1, reveal));
  const inView = (p) =>
    p.x >= -MARGIN_PX &&
    p.x <= width + MARGIN_PX &&
    p.y >= -MARGIN_PX &&
    p.y <= height + MARGIN_PX + DROP_PX;

  // Each segment as strands: the foot on the line, the lip of the light above it.
  const parts = [];
  let before = 0;
  for (const segment of segments) {
    const all = resample(segment, step, before);
    const samples = all
      .filter((p) => p.s <= shownTo)
      .map((p, i) => {
        // The line's steepness here, over a few strands, so the lean turns gently.
        const a = all[Math.max(0, i - 6)];
        const b = all[Math.min(all.length - 1, i + 6)];
        const steep = smooth(
          (Math.abs(b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1) -
            0.35) /
            0.6,
        );
        const taper = smooth(p.s / TAPER_PX) * smooth((total - p.s) / TAPER_PX);
        const ripple =
          Math.sin(p.s * 0.085 - time * 3.1) * 1.3 +
          Math.sin(p.s * 0.21 - time * 5.3) * 0.6;
        const drop = DROP_PX * taper;
        return {
          x: p.x,
          y: p.y,
          s: p.s,
          drop,
          top: p.y - drop + ripple * taper,
          lx: p.x - drop * LEAN * steep, // where the light stands over this strand
        };
      });
    before += lengthOf(segment);
    if (samples.length > 1) parts.push(samples);
  }
  if (!parts.length) return;

  const foot = (p) => [p.x, p.y];
  const lip = (p) => [p.lx, p.top];
  const trace = (samples, at) => {
    ctx.beginPath();
    samples.forEach((p, i) =>
      i ? ctx.lineTo(...at(p)) : ctx.moveTo(...at(p)),
    );
  };
  const stroke = (samples, at, lineWidth, style) => {
    trace(samples, at);
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = style;
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. The sheet of water behind the drops.
  ctx.fillStyle = rgba(water, 0.16 * alpha);
  for (const samples of parts) {
    trace(samples, lip);
    for (let i = samples.length - 1; i >= 0; i--)
      ctx.lineTo(samples[i].x, samples[i].y);
    ctx.closePath();
    ctx.fill();
  }

  // 2. The falling drops: faint long tails first, bright heads over them. A drop speeds up as it falls.
  const tails = [[], [], []];
  const heads = [[], [], []];
  let index = 0;
  for (const samples of parts) {
    for (const p of samples) {
      index++;
      if (p.drop < 4 || !inView(p)) continue;
      for (let k = 0; k < 2; k++) {
        const phase =
          (time * (1.05 + hash(index, k) * 0.75) + hash(index, k + 2)) % 1;
        const fallen = phase * (0.4 + 0.6 * phase);
        const fall = p.y - p.top;
        // A drop's place on its strand: 0 at the light, 1 on the line.
        const tail = Math.max(0, fallen - (4 + phase * 15) / fall);
        const jitter = (hash(index, 5) - 0.5) * step;
        const on = (at) => [
          p.lx + (p.x - p.lx) * at + jitter,
          p.top + fall * at,
        ];
        const bucket = phase < 0.33 ? 0 : phase < 0.7 ? 1 : 2;
        tails[bucket].push([on(tail), on(fallen)]);
        heads[bucket].push([
          on(Math.max(tail, fallen - 3.2 / fall)),
          on(fallen),
        ]);
      }
    }
  }
  const batch = (lines, lineWidth, style) => {
    if (!lines.length) return;
    ctx.beginPath();
    for (const [from, to] of lines) {
      ctx.moveTo(...from);
      ctx.lineTo(...to);
    }
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = style;
    ctx.stroke();
  };
  [0.34, 0.27, 0.18].forEach((a, i) =>
    batch(tails[i], 1.2, rgba(water, a * 1.3 * alpha)),
  );
  [0.95, 0.8, 0.55].forEach((a, i) =>
    batch(heads[i], 1.8, rgba(foam, a * alpha)),
  );

  // 3. The line itself: a dark bed for contrast on bright ground, then foam and splashes where the water lands.
  for (const samples of parts) {
    stroke(samples, foot, 13, rgba(foam, 0.1 * alpha)); // mist
    stroke(samples, foot, 8, rgba([2, 14, 24], 0.35 * alpha));
    stroke(samples, foot, 5.5, rgba(water, 0.38 * alpha));
    stroke(samples, foot, 2, rgba(foam, 0.85 * alpha));
  }
  ctx.fillStyle = rgba(light, 0.85 * alpha);
  index = 0;
  for (const samples of parts) {
    for (const p of samples) {
      index++;
      if (index % 3 || p.drop < 8 || !inView(p)) continue;
      const phase = (time * (1.3 + hash(index, 7)) + hash(index, 8)) % 1;
      if (phase > 0.4) continue;
      const hop = Math.sin((phase / 0.4) * Math.PI);
      ctx.beginPath();
      ctx.arc(
        p.x + (hash(index, 9) - 0.5) * 9 * (phase / 0.4),
        p.y - hop * (3 + hash(index, 10) * 4),
        0.9,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  // 4. The light above the water: soft halo, coloured glow, thin white core.
  for (const samples of parts) {
    stroke(samples, lip, 11, rgba(water, 0.16 * alpha));
    stroke(samples, lip, 4.5, rgba(water, 0.45 * alpha));
    stroke(samples, lip, 1.6, rgba(light, alpha));
  }

  // 5. A glint that travels along the light from start to end.
  const glintAt = ((time * 0.24) % 1) * total;
  for (const samples of parts) {
    const p = samples.find((q) => q.s >= glintAt);
    if (!p || glintAt < samples[0].s || !inView(p)) continue;
    const glow = ctx.createRadialGradient(p.lx, p.top, 0, p.lx, p.top, 14);
    glow.addColorStop(0, rgba(WHITE, 0.95 * alpha));
    glow.addColorStop(0.35, rgba(foam, 0.5 * alpha));
    glow.addColorStop(1, rgba(water, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.lx, p.top, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Ripples where the line ends.
  const end = segments.at(-1).at(-1);
  if (reveal >= 1 && inView(end)) {
    for (let k = 0; k < 3; k++) {
      const phase = (time * 0.7 + k / 3) % 1;
      const radius = 4 + phase * 22;
      ctx.beginPath();
      ctx.ellipse(end.x, end.y, radius, radius * 0.45, 0, 0, Math.PI * 2);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = rgba(foam, (1 - phase) * 0.9 * alpha);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * The canvas the water is drawn on, laid over the globe's own canvas. It animates only while it holds a line.
 * Returns null where nothing can be drawn (no page, no 2D context); the caller then keeps its plain strokes.
 */
export function createWaterCanvas(
  sceneCanvas,
  {
    doc = globalThis.document,
    requestFrame = (cb) => globalThis.requestAnimationFrame?.(cb),
    cancelFrame = (id) => globalThis.cancelAnimationFrame?.(id),
    now = () => globalThis.performance.now(),
    stillMotion = () =>
      globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ===
      true,
  } = {},
) {
  const host = sceneCanvas?.parentElement;
  if (!host || !doc?.createElement) return null;
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  canvas.className = 'gev-water-lines';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'absolute', pointerEvents: 'none' });
  host.insertBefore(canvas, sceneCanvas.nextSibling);

  const lines = new Map(); // key -> { segments, color, alpha, born, released }
  let frame = null;
  let destroyed = false;

  function paint() {
    const width = sceneCanvas.clientWidth;
    const height = sceneCanvas.clientHeight;
    const ratio = globalThis.devicePixelRatio || 1;
    if (
      canvas.width !== Math.round(width * ratio) ||
      canvas.height !== Math.round(height * ratio)
    ) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    Object.assign(canvas.style, {
      left: `${sceneCanvas.offsetLeft || 0}px`,
      top: `${sceneCanvas.offsetTop || 0}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const at = now();
    const still = stillMotion();
    for (const [key, line] of lines) {
      let fade = 1;
      if (line.released !== null) {
        fade = 1 - (at - line.released) / RELEASE_MS;
        if (fade <= 0 || still) {
          lines.delete(key);
          continue;
        }
      }
      drawWaterLine(ctx, {
        segments: line.segments,
        color: line.color,
        alpha: line.alpha * fade,
        time: still ? 0 : at / 1000,
        reveal: still ? 1 : smooth((at - line.born) / REVEAL_MS),
        width,
        height,
      });
    }
  }

  const moving = () =>
    !stillMotion() &&
    [...lines.values()].some(
      (l) => l.released !== null || (l.alpha > 0 && l.segments.length),
    );

  function tick() {
    frame = null;
    if (destroyed) return;
    paint();
    if (moving()) frame = requestFrame(tick) ?? null;
  }

  /** Draw now, so the water moves with the camera in the same frame, and keep it flowing. */
  function refresh() {
    if (destroyed) return;
    paint();
    if (frame === null && moving()) frame = requestFrame(tick) ?? null;
  }

  return {
    /** Put or move a line; an empty `segments` keeps it, unseen, so it does not pour in again when it returns. */
    set(key, { segments, color, alpha = 1 }) {
      const line = lines.get(key);
      if (line) Object.assign(line, { segments, color, alpha, released: null });
      else if (segments.length)
        lines.set(key, { segments, color, alpha, born: now(), released: null });
    },
    release(key) {
      const line = lines.get(key);
      if (line && line.released === null) line.released = now();
      refresh();
    },
    refresh,
    get size() {
      return lines.size;
    },
    destroy() {
      destroyed = true;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      lines.clear();
      canvas.remove();
    },
  };
}
