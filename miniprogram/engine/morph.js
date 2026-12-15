// CPU side of the layout morph: which positions the stars are heading to and how far along they are.
// The vertex shader flies each star from aPos to aPosTo by uMorph with the same staggered curve (see `shown`).

const STAGGER = 0.4;

/** Eased progress of one star: stars with a larger seed start a little later. */
function shown(progress, seed) {
  const k = Math.min(1, Math.max(0, (progress - seed * STAGGER) / (1 - STAGGER)));
  return k * k * (3 - 2 * k);
}

function createMorph(base, seeds) {
  let from = base;
  let to = base;
  let t = 1;
  let duration = 1;
  return {
    /** Where the stars are heading (and rest once settled); picking, labels and flights use these. */
    pos: () => to,
    progress: () => t,
    moving: () => t < 1,
    step(dtMs) {
      if (t < 1) t = Math.min(1, t + dtMs / duration);
    },
    /** Starts heading for `next` from wherever the stars are drawn now. Returns the arrays to upload. */
    retarget(next, durationMs) {
      let cur = to;
      if (t < 1) {
        cur = new Float32Array(to.length);
        for (let i = 0; i < seeds.length; i++) {
          const k = shown(t, seeds[i]);
          for (let c = 0; c < 3; c++) cur[i * 3 + c] = from[i * 3 + c] + (to[i * 3 + c] - from[i * 3 + c]) * k;
        }
      }
      from = durationMs > 0 ? cur : next;
      to = next;
      duration = Math.max(1, durationMs);
      t = durationMs > 0 ? 0 : 1;
      return { from, to };
    },
  };
}

module.exports = { createMorph, shown };
