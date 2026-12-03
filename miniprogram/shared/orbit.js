// Layout of the streak orbit: one faint dot per active day on up to three concentric rings
// (30 days per ring). The newest day is the brightest; older ones fade.

const PER_RING = 30;
const MAX_DAYS = 90;
const RING_RADII = [0.34, 0.42, 0.5];

/** @returns {{ring: number, angle: number, radius: number, opacity: number, delay: number}[]} */
function orbitDots(days) {
  const n = Math.max(0, Math.min(MAX_DAYS, Math.floor(days) || 0));
  const dots = [];
  for (let i = 0; i < n; i++) {
    const ring = Math.floor(i / PER_RING);
    const slot = i % PER_RING;
    const age = n - 1 - i;
    dots.push({
      ring,
      // Each ring starts at a different phase so rings do not line up like a clock face.
      angle: (slot / PER_RING) * 360 + ring * 47,
      radius: RING_RADII[ring],
      opacity: Math.max(0.22, 1 - age * 0.035),
      delay: i * 0.035,
    });
  }
  return dots;
}

function ringCount(days) {
  return Math.min(RING_RADII.length, Math.ceil(Math.min(MAX_DAYS, Math.max(0, days)) / PER_RING));
}

module.exports = { PER_RING, MAX_DAYS, RING_RADII, orbitDots, ringCount };
