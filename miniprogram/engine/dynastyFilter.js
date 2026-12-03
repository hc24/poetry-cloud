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

module.exports = { ALL_MASK, DYNASTY_COUNT, FADE_TAU_MS, normalizeMask, createDynastyFilter };
