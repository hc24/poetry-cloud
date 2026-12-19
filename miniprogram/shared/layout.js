// Deterministic galaxy layout shared by the pipeline and the client, so stars.bin only
// stores names, counts, dynasty and flags. Y is up, the disk lies in the XZ plane.
// Rendering does not need bit-exact results across JS engines.

const { POET_FLAG } = require('./constants');
const { encode } = require('./utf8');

// [inner, outer] radius per dynasty code (indexed by code, not by time); 先秦 at the core, then outwards in time order
// 汉魏 唐 五代 宋 元 明 清 (DYNASTY_ORDER). Widths follow the poet counts we ship
// (v2 by code: 11 / 785 / 3551 / 3 / 9887 / 1221 / 8802 / 4461), so no ring is many times denser
// than its neighbours — 清 used to sit in a 6-wide ring with 8,802 poets.
const BANDS = [
  [0, 7],
  [7, 20],
  [20, 45],
  [45, 49],
  [49, 82],
  [82, 90],
  [98, 113],
  [90, 98],
];
const GALAXY_RADIUS = 113;
const ARMS = 4;
// Logarithmic winding: angle grows with ln(1 + r / ARM_SCALE), about one turn across the disk.
const ARM_WIND = 2.3;
const ARM_SCALE = 7;

function fnv1a32(str) {
  const bytes = encode(str);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

function starSize(poemCount, famous) {
  const s = 1.4 + 0.45 * Math.log2(1 + poemCount);
  return Math.min(20, Math.max(1.2, famous ? s * 2 : s));
}

/** @returns {{x:number,y:number,z:number,size:number,seed:number}} */
function layoutStar(hash, dynasty, poemCount, flags) {
  const rand = mulberry32(hash ^ 0x9e3779b9);
  const band = BANDS[dynasty] || BANDS[BANDS.length - 1];
  const brightness = Math.min(1, Math.log2(1 + poemCount) / 13);

  let r = band[0] + (band[1] - band[0]) * Math.sqrt(rand());
  r = Math.max(0.3, r + gauss(rand) * 1.8);

  const arm = Math.floor(rand() * ARMS);
  const onArm = rand() < 0.68 + 0.27 * brightness;
  const base = (arm / ARMS) * Math.PI * 2 + ARM_WIND * Math.log(1 + r / ARM_SCALE);
  // Arms are a roughly constant linear width, so the angular spread shrinks outwards.
  const spread = onArm ? (0.18 + 4.5 / (r + 8)) * (1 - 0.45 * brightness) : Math.PI;
  const theta = base + gauss(rand) * spread;

  const thickness = 1.0 + 5.5 * Math.exp(-r / 14);
  let y = gauss(rand) * thickness * (onArm ? 0.6 : 1);
  if (r < 10) y *= 1.6;

  return {
    x: Math.cos(theta) * r,
    y,
    z: Math.sin(theta) * r,
    size: starSize(poemCount, (flags & POET_FLAG.FAMOUS) !== 0),
    seed: rand(),
  };
}

module.exports = { fnv1a32, layoutStar, starSize, BANDS, GALAXY_RADIUS };
