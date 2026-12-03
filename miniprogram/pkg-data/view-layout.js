// Dynasty views (subpackage, loaded with require.async): a complete galaxy laid out from only the chosen
// dynasties' poets, so one dynasty fills the whole sky like a small universe of its own. Deterministic
// (seeded by poetIdHash), nothing is stored. The data has no sub-periods (初盛中晚 ...), so spiral arms are
// assigned by hash; poets are ranked by poem count (the star order), so the best-known sit at the core and
// the long tail spreads outwards. Contract: docs/contracts.md section 11.

const BASE_RADIUS = 106; // radius of the default layout (shared/layout.js GALAXY_RADIUS)
const ARM_WIND = 2.3;
const ARM_SCALE = 7;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Galaxy radius for n poets: a few poets get a small, close-up galaxy; thousands fill the default size. */
const viewRadius = (n) => 100 * Math.min(1, 0.5 + 0.5 * Math.sqrt(n / 3000));

/** Camera distance that frames a view of this radius (250 frames the default layout). */
const viewDistance = (radius) => Math.min(250, Math.max(130, radius * 2.5));

/**
 * @param {{count: number, positions: Float32Array, dynasty: Uint8Array, poemCounts: Uint32Array, poetIdHash: Uint32Array}} stars
 * @param {number} mask bit i = dynasty i
 * @returns {{positions: Float32Array, radius: number, distance: number, count: number, starScale: number}} positions for every star (poets outside the mask keep their default spot)
 */
function layoutView(stars, mask) {
  const members = [];
  for (let i = 0; i < stars.count; i++) if (mask & (1 << stars.dynasty[i])) members.push(i);
  const n = members.length;
  const radius = viewRadius(n);
  const scale = radius / BASE_RADIUS;
  const arms = n >= 300 ? 4 : n >= 40 ? 3 : 2;
  const positions = new Float32Array(stars.positions);
  members.forEach((i, rank) => {
    const rand = mulberry32(stars.poetIdHash[i] ^ 0x85ebca6b);
    const b = Math.min(1, Math.log2(1 + stars.poemCounts[i]) / 13);
    // Rank decides the radius (sqrt = even density over the disc), blurred so the famous scatter around the core instead of piling up.
    const u = n === 1 ? 0 : Math.min(1, Math.max(0, (rank + 0.5) / n + gauss(rand) * 0.1));
    const r = Math.max(0.4, BASE_RADIUS * (0.05 + 0.95 * Math.sqrt(u)) + gauss(rand) * 1.8);
    const onArm = rand() < 0.68 + 0.27 * b;
    const base = (Math.floor(rand() * arms) / arms) * Math.PI * 2 + ARM_WIND * Math.log(1 + r / ARM_SCALE);
    const theta = base + gauss(rand) * (onArm ? (0.18 + 4.5 / (r + 8)) * (1 - 0.45 * b) : Math.PI);
    const y = gauss(rand) * (1 + 5.5 * Math.exp(-r / 14)) * (onArm ? 0.6 : 1) * (r < 10 ? 1.6 : 1);
    positions[i * 3] = Math.cos(theta) * r * scale;
    positions[i * 3 + 1] = y * Math.max(0.6, scale);
    positions[i * 3 + 2] = Math.sin(theta) * r * scale;
  });
  // Fewer stars than the whole sky: small stars grow a little so the galaxy still looks full.
  const starScale = Math.min(n < 100 ? 1.8 : 2.2, Math.max(1, Math.sqrt(stars.count / Math.max(1, n))));
  return { positions, radius, distance: viewDistance(radius), count: n, starScale };
}

module.exports = { layoutView, viewRadius, viewDistance };
