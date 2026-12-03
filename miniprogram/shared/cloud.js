// 诗云模式 (the drifting character cloud): pure logic shared by the engine and the page.
// Particle layout, the mode transition controller and the adaptive particle budget. No GL here.

/** Particle budget steps: full, reduced, minimal. The engine drops a step when frames get slow. */
const LEVELS = [4000, 2500, 1200];
const TRANSITION_MS = 2600;
const SLOW_FPS = 42;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic particle attributes. Particles are in random order, so drawing any prefix of
 * them is an even thinning of the cloud (that is how the budget steps work).
 * @param {{count: number, starCount: number, positions: ArrayLike<number>, colors: ArrayLike<number>, glyphCount: number, seed?: number}} o
 */
function buildParticles(o) {
  const n = o.count;
  const rand = mulberry32(o.seed === undefined ? 0xc10d : o.seed);
  const orbit = new Float32Array(n * 3);
  const start = new Float32Array(n * 3);
  const color = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  const size = new Float32Array(n);
  const glyph = new Float32Array(n);
  const glyphCount = Math.max(1, o.glyphCount);
  for (let i = 0; i < n; i++) {
    orbit[i * 3] = Math.sqrt(rand());
    orbit[i * 3 + 1] = rand() * Math.PI * 2;
    orbit[i * 3 + 2] = rand() * 2 - 1;
    const s = Math.floor(rand() * o.starCount);
    for (let c = 0; c < 3; c++) {
      start[i * 3 + c] = o.positions[s * 3 + c];
      // Pull the star colour towards warm white so characters read as light, not as dust.
      color[i * 3 + c] = o.colors[s * 3 + c] * 0.7 + [1, 0.95, 0.85][c] * 0.3;
    }
    seed[i] = rand();
    size[i] = 3 + 9 * Math.pow(rand(), 3);
    // Frequent characters appear more often: a skewed pick over the frequency-ordered atlas.
    glyph[i] = Math.min(glyphCount - 1, Math.floor(Math.pow(rand(), 1.5) * glyphCount));
  }
  return { count: n, orbit, start, color, seed, size, glyph };
}

/**
 * Mode transition: progress runs 0 (star map) .. 1 (cloud) linearly in time; easing and
 * per-particle staggering happen in the shader.
 */
function createCloudController(duration) {
  const total = duration || TRANSITION_MS;
  let target = 0;
  let from = 0;
  let t0 = 0;
  let last = 0;

  function progressAt(now) {
    if (from === target) return target;
    const k = Math.min(1, Math.max(0, (now - t0) / (total * Math.abs(target - from))));
    return from + (target - from) * k;
  }

  return {
    progressAt,
    /** Start moving towards cloud (true) or star map (false), from wherever the transition is now. */
    setTarget(on, now) {
      const next = on ? 1 : 0;
      if (next === target) return;
      from = progressAt(now);
      target = next;
      t0 = now;
    },
    target: () => target,
    /** True while the cloud layer has anything to draw. */
    active(now) {
      last = progressAt(now);
      return last > 0 || target === 1;
    },
    settled: (now) => progressAt(now) === target,
  };
}

/** Next budget step: drop one level when the cloud is fully formed and frames are slow. Never climbs back. */
function nextLevel(level, fps, progress) {
  if (progress < 0.9 || !(fps > 0) || fps >= SLOW_FPS) return level;
  return Math.min(LEVELS.length - 1, level + 1);
}

/** Initial budget step for a quality mode. */
function startLevel(quality) {
  return quality === 'low' ? LEVELS.length - 1 : 0;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * World position of particle i, mirroring the cloud vertex shader (without the local "parting" push), so
 * CPU picking agrees with what is on screen. Writes into `out` and returns the particle's own progress k (0..1).
 * @param {number[]|Float32Array} out
 * @param {{orbit: Float32Array, start: Float32Array, seed: Float32Array}} p
 */
function particlePosition(out, p, i, cloudTime, progress, radius, center) {
  const seed = p.seed[i];
  const ox = p.orbit[i * 3];
  const oy = p.orbit[i * 3 + 1];
  const oz = p.orbit[i * 3 + 2];
  let k = clamp01((progress - seed * 0.45) / 0.55);
  k = k * k * (3 - 2 * k);
  const r = radius * (0.28 + 0.72 * ox);
  const ang = oy + (cloudTime * 0.045 * (0.55 + seed)) / (0.35 + ox);
  const h = oz * radius * 0.5 + Math.sin(cloudTime * 0.23 + seed * 6.2832) * radius * 0.025;
  const cx = Math.cos(ang) * r;
  const cy = h;
  const cz = Math.sin(ang) * r;
  const t = (seed - 0.5) * 0.9;
  const ct = Math.cos(t);
  const st = Math.sin(t);
  const wx = center[0] + (cx * ct - cy * st);
  const wy = center[1] + (cx * st + cy * ct);
  const wz = center[2] + cz;
  out[0] = p.start[i * 3] + (wx - p.start[i * 3]) * k;
  out[1] = p.start[i * 3 + 1] + (wy - p.start[i * 3 + 1]) * k;
  out[2] = p.start[i * 3 + 2] + (wz - p.start[i * 3 + 2]) * k;
  return k;
}

/**
 * Nearest cloud particle to a tap, in CSS pixels. Same projection as star picking. Particles that have
 * barely left the star map (k < minK), sit behind the camera, or are far off screen are skipped.
 * Larger and nearer particles win ties, so the character you most plausibly aimed at is chosen.
 * @param {{count: number, particles: any, cloudTime: number, progress: number, radius: number, center: number[], viewProj: ArrayLike<number>, view: ArrayLike<number>, width: number, height: number, x: number, y: number, radiusPx: number, apparentRadius: (i: number, viewZ: number) => number, minK?: number}} o
 * @returns {{index: number, distance: number}}
 */
function pickParticle(o) {
  const vp = o.viewProj;
  const v = o.view;
  const minK = o.minK === undefined ? 0.5 : o.minK;
  const pos = [0, 0, 0];
  let best = -1;
  let bestScore = Infinity;
  let bestDistance = Infinity;
  for (let i = 0; i < o.count; i++) {
    const k = particlePosition(pos, o.particles, i, o.cloudTime, o.progress, o.radius, o.center);
    if (k < minK) continue;
    const w = vp[3] * pos[0] + vp[7] * pos[1] + vp[11] * pos[2] + vp[15];
    if (w <= 0.1) continue;
    const sx = (((vp[0] * pos[0] + vp[4] * pos[1] + vp[8] * pos[2] + vp[12]) / w) * 0.5 + 0.5) * o.width;
    const sy = (0.5 - ((vp[1] * pos[0] + vp[5] * pos[1] + vp[9] * pos[2] + vp[13]) / w) * 0.5) * o.height;
    const dx = sx - o.x;
    const dy = sy - o.y;
    if (Math.abs(dx) > 80 || Math.abs(dy) > 80) continue;
    const viewZ = -(v[2] * pos[0] + v[6] * pos[1] + v[10] * pos[2] + v[14]);
    if (viewZ < 3) continue;
    const d = Math.hypot(dx, dy);
    const r = o.apparentRadius(i, viewZ);
    if (d > Math.max(o.radiusPx, r)) continue;
    const score = d - r * 0.6 + viewZ * 0.01;
    if (score < bestScore) {
      bestScore = score;
      best = i;
      bestDistance = d;
    }
  }
  return { index: best, distance: bestDistance };
}

module.exports = { particlePosition, pickParticle, LEVELS, TRANSITION_MS, SLOW_FPS, mulberry32, buildParticles, createCloudController, nextLevel, startLevel };
