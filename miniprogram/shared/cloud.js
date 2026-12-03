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

module.exports = { LEVELS, TRANSITION_MS, SLOW_FPS, mulberry32, buildParticles, createCloudController, nextLevel, startLevel };
