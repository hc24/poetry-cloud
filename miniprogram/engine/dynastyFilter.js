// Dynasty filter state for the star layer: which dynasties are shown, with a soft per-dynasty fade.
// Pure (no GL): the engine uploads `show` as one uniform array per frame, so switching the filter never
// rebuilds a buffer. Slot 7 belongs to the dust and is always 1.

const ALL_MASK = 0x7f;
const DYNASTY_COUNT = 7;
// Time constant of the exponential ease: about 95% of the way after three of these.
const FADE_TAU_MS = 170;
const SNAP = 0.004;
// A star can be picked once its dynasty is on and mostly faded in.
const PICKABLE_AT = 0.35;

function normalizeMask(mask) {
  const m = (mask | 0) & ALL_MASK;
  return m === 0 ? ALL_MASK : m;
}

function createDynastyFilter() {
  const show = new Float32Array(8).fill(1);
  const target = new Float32Array(8).fill(1);
  let mask = ALL_MASK;
  let suspended = false;

  function retarget() {
    const effective = suspended ? ALL_MASK : mask;
    for (let d = 0; d < DYNASTY_COUNT; d++) target[d] = effective & (1 << d) ? 1 : 0;
  }

  return {
    /** Per-dynasty opacity 0..1 (index 7 = dust, always 1). Uploaded as a uniform each frame. */
    show,
    /** Sets the wanted dynasties (bit i = dynasty i). 0 means all, so the sky is never empty. */
    setMask(next, immediate) {
      mask = normalizeMask(next);
      retarget();
      if (immediate) for (let d = 0; d < DYNASTY_COUNT; d++) show[d] = target[d];
    },
    getMask: () => mask,
    /** While suspended (诗云模式) every dynasty is shown; the chosen mask comes back afterwards. */
    setSuspended(on) {
      suspended = !!on;
      retarget();
    },
    /** Advances the fades. Returns true while anything is still moving. */
    step(dtMs) {
      let moving = false;
      const k = 1 - Math.exp(-Math.max(0, dtMs) / FADE_TAU_MS);
      for (let d = 0; d < DYNASTY_COUNT; d++) {
        const diff = target[d] - show[d];
        if (diff === 0) continue;
        if (Math.abs(diff) < SNAP) show[d] = target[d];
        else {
          show[d] += diff * k;
          moving = true;
        }
      }
      return moving;
    },
    /** True while a fade is running (the engine keeps rendering). */
    busy() {
      for (let d = 0; d < DYNASTY_COUNT; d++) if (show[d] !== target[d]) return true;
      return false;
    },
    /** Whether a dynasty counts as shown right now: on, and not still mostly faded out. */
    pickable(dynasty) {
      return dynasty >= DYNASTY_COUNT || (target[dynasty] === 1 && show[dynasty] >= PICKABLE_AT);
    },
    /** Opacity of one dynasty right now (what the shader draws). */
    opacity(dynasty) {
      return dynasty >= 0 && dynasty < 8 ? show[dynasty] : 1;
    },
  };
}

/**
 * Centre and extent of the stars of the chosen dynasties, for framing the camera. The radius is the 96th
 * percentile of the distance from the centroid, so a few outliers do not zoom the view out.
 * @param {{count: number, positions: Float32Array, dynasty: Uint8Array}} stars
 * @returns {{target: [number, number, number], radius: number, count: number}}
 */
function frameOfDynasties(stars, mask) {
  const m = normalizeMask(mask);
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < stars.count; i++) {
    if (!(m & (1 << stars.dynasty[i]))) continue;
    sx += stars.positions[i * 3];
    sy += stars.positions[i * 3 + 1];
    sz += stars.positions[i * 3 + 2];
    n++;
  }
  if (!n) return { target: [0, -6, 0], radius: 0, count: 0 };
  const cx = sx / n;
  const cy = sy / n;
  const cz = sz / n;
  const dist = new Float32Array(n);
  let k = 0;
  for (let i = 0; i < stars.count; i++) {
    if (!(m & (1 << stars.dynasty[i]))) continue;
    dist[k++] = Math.hypot(stars.positions[i * 3] - cx, stars.positions[i * 3 + 1] - cy, stars.positions[i * 3 + 2] - cz);
  }
  dist.sort();
  const radius = dist[Math.min(n - 1, Math.floor(n * 0.96))];
  return { target: [cx, cy, cz], radius, count: n };
}

/**
 * Camera distance that frames `radius` across the narrower side of the view (a little tighter than edge to
 * edge: the outer arms may touch the screen edge), clamped to a range that stays calm.
 */
function distanceForRadius(radius, aspect, fovRad) {
  const tanV = Math.tan(fovRad / 2);
  const tanH = tanV * Math.max(0.2, aspect);
  return Math.min(280, Math.max(42, (radius * 0.78) / Math.min(tanV, tanH)));
}

module.exports = { ALL_MASK, DYNASTY_COUNT, FADE_TAU_MS, normalizeMask, createDynastyFilter, frameOfDynasties, distanceForRadius };
