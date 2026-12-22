/**
 * The voice line drawn as falling water: a thin light along the top, water falling from it, spray and mist at the foot.
 * Loud speech makes the fall brighter, faster and thicker where its bar is high; silence leaves a slow trickle.
 *
 * Pure drawing on a 2D canvas context, with no page and no clock of its own: the caller steps it.
 *
 * @module voice/waterfall
 */

/** Level px of a bar at rest and at full voice, as realtimeInput.js publishes them. */
const REST_PX = 5;
const FULL_PX = 34;

/** A sound rises fast and dies away slowly, so single syllables stay visible. */
const ATTACK_S = 0.04;
const RELEASE_S = 0.28;

const STRAND_GAP = 3.2; // px between two strands of water
const DROPS_PER_STRAND = 3;
const MAX_SPRAY = 140;

/** 0..1 loudness of each published bar; a bar at rest (or no bars) is 0. */
export function barLevels(bars, count) {
  return Array.from({ length: count }, (_, i) => {
    const px = Number.parseFloat(bars?.[i]?.level);
    if (!Number.isFinite(px)) return 0;
    return Math.min(1, Math.max(0, (px - REST_PX) / (FULL_PX - REST_PX)));
  });
}

/** Loudness at position u (0 = left, 1 = right), blended between neighbouring bars. */
export function levelAt(levels, u) {
  if (!levels.length) return 0;
  const at = Math.min(1, Math.max(0, u)) * (levels.length - 1);
  const i = Math.floor(at);
  const j = Math.min(levels.length - 1, i + 1);
  return levels[i] + (levels[j] - levels[i]) * (at - i);
}

/** A small repeatable random source, so a test (and a redraw) sees the same water. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWaterfall({ bars = 15, seed = 7 } = {}) {
  const random = seeded(seed);
  const levels = new Array(bars).fill(0);
  let strands = [];
  let spray = [];
  let width = 0;
  let height = 0;
  let time = 0;

  /** The light: where the water starts at x. Still water is almost flat; voice makes the lip ripple. */
  function lipY(x) {
    const u = width ? x / width : 0;
    const loud = levelAt(levels, u);
    const lip = height * 0.2;
    return (
      lip +
      Math.sin(u * 17 - time * 2.6) * (0.5 + loud * 2.6) +
      Math.sin(u * 39 + time * 4.1) * (0.25 + loud * 1.3)
    );
  }

  function resize(w, h) {
    if (w === width && h === height) return;
    width = w;
    height = h;
    spray = [];
    const count = Math.max(1, Math.floor(w / STRAND_GAP));
    strands = Array.from({ length: count }, (_, i) => ({
      x: ((i + 0.5) / count) * w + (random() - 0.5) * STRAND_GAP * 0.8,
      thickness: 0.6 + random() * 1.1,
      pace: 0.75 + random() * 0.5,
      shine: 0.55 + random() * 0.45,
      sway: random() * Math.PI * 2,
      drops: Array.from(
        { length: DROPS_PER_STRAND },
        (_, k) => (k + random() * 0.7) / DROPS_PER_STRAND,
      ),
    }));
  }

  /** Move the water on by dt seconds towards the loudness of `next` (the published bars, or null at rest). */
  function step(dt, next) {
    const d = Math.min(0.05, Math.max(0, dt)); // a background tab must not teleport the water
    time += d;
    barLevels(next, levels.length).forEach((target, i) => {
      const tau = target > levels[i] ? ATTACK_S : RELEASE_S;
      levels[i] += (target - levels[i]) * (1 - Math.exp(-d / tau));
    });
    const foot = height - 2;
    for (const strand of strands) {
      const loud = levelAt(levels, strand.x / width);
      const rate = (0.55 + loud * 1.25) * strand.pace; // falls per second
      strand.drops = strand.drops.map((phase) => {
        const moved = phase + d * rate;
        if (moved < 1) return moved;
        // A drop reached the foot: loud water throws spray back up.
        if (spray.length < MAX_SPRAY && random() < loud * 0.7)
          spray.push({
            x: strand.x,
            y: foot,
            vx: (random() - 0.5) * 34,
            vy: -(14 + random() * 46 * loud),
            life: 1,
          });
        return moved % 1;
      });
    }
    spray = spray.filter((p) => {
      p.life -= d * 2.2;
      p.vy += 150 * d; // gravity
      p.x += p.vx * d;
      p.y += p.vy * d;
      return p.life > 0 && p.y <= height;
    });
  }

  function draw(ctx) {
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);
    const foot = height - 2;
    const overall = levels.reduce((a, b) => a + b, 0) / levels.length;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // 1. The light shining down from above the fall.
    const beam = ctx.createLinearGradient(0, 0, 0, height);
    beam.addColorStop(0, `rgba(190,245,255,${0.04 + overall * 0.12})`);
    beam.addColorStop(0.24, `rgba(95,230,255,${0.12 + overall * 0.2})`);
    beam.addColorStop(1, 'rgba(54,160,255,0)');
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);

    // 2. The water. Each drop speeds up as it falls, so it is short and bright at the lip and long and thin below.
    for (const strand of strands) {
      const loud = levelAt(levels, strand.x / width);
      const top = lipY(strand.x);
      const fall = foot - top;
      for (const phase of strand.drops) {
        const head = top + fall * phase * phase * 0.55 + fall * phase * 0.45;
        const length = 3 + phase * (8 + loud * 12);
        const tail = Math.max(top, head - length);
        if (head - tail < 0.5) continue;
        const x =
          strand.x +
          Math.sin(time * 1.7 + strand.sway + phase * 4) * phase * 1.4;
        const alpha =
          strand.shine * (0.28 + loud * 0.62) * (1 - phase * phase * 0.7);
        const water = ctx.createLinearGradient(0, tail, 0, head);
        water.addColorStop(0, 'rgba(54,180,255,0)');
        water.addColorStop(
          1,
          `rgba(${Math.round(120 + loud * 110)},235,255,${alpha.toFixed(3)})`,
        );
        ctx.strokeStyle = water;
        ctx.lineWidth = strand.thickness * (1 + loud * 0.5);
        ctx.beginPath();
        ctx.moveTo(x, tail);
        ctx.lineTo(x, head);
        ctx.stroke();
      }
    }

    // 3. Mist where the water lands.
    const mistTop = foot - 6 - overall * 12;
    const mist = ctx.createLinearGradient(0, mistTop, 0, height);
    mist.addColorStop(0, 'rgba(160,230,255,0)');
    mist.addColorStop(1, `rgba(170,235,255,${0.12 + overall * 0.3})`);
    ctx.fillStyle = mist;
    ctx.fillRect(0, mistTop, width, height - mistTop);

    // 4. Spray.
    for (const p of spray) {
      ctx.fillStyle = `rgba(215,250,255,${(p.life * 0.75).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.5 + p.life * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. The light line on top: a wide soft glow, then a thin white core.
    const path = () => {
      ctx.beginPath();
      for (let x = 0; x <= width; x += 3) {
        if (x === 0) ctx.moveTo(x, lipY(x));
        else ctx.lineTo(x, lipY(x));
      }
    };
    for (const [lineWidth, color] of [
      [7, `rgba(54,220,255,${0.1 + overall * 0.18})`],
      [3.2, `rgba(95,230,255,${0.3 + overall * 0.3})`],
      [1.2, `rgba(238,253,255,${0.85 + overall * 0.15})`],
    ]) {
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = color;
      path();
      ctx.stroke();
    }

    // 6. A glint that travels along the light, so it stays alive in silence.
    const glintX = ((time * 0.22) % 1.3) * width - width * 0.15;
    const glintY = lipY(glintX);
    const glint = ctx.createRadialGradient(
      glintX,
      glintY,
      0,
      glintX,
      glintY,
      16 + overall * 14,
    );
    glint.addColorStop(0, `rgba(255,255,255,${0.55 + overall * 0.35})`);
    glint.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = glint;
    ctx.fillRect(glintX - 32, glintY - 32, 64, 64);
    ctx.restore();
  }

  return {
    resize,
    step,
    draw,
    /** For tests: what the water is doing now. */
    get state() {
      return {
        levels: [...levels],
        strands: strands.length,
        spray: spray.length,
      };
    },
  };
}
