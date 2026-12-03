// Sizes for the progress panel so that everything (rings, legend, orbit, skin picker) fits one screen
// on a typical phone. Sizes shrink smoothly with the available height; the panel only scrolls when
// even the smallest layout does not fit (very small screens). All sizes are rpx.

const FIXED_REST = 78 + 128 + 30 + 36 + 98 + 56; // kickers, legend rows, milestones, hint line, skin labels, favorites row
const GAPS = 9;
const RANGE = {
  ring: [236, 400],
  orbit: [168, 320],
  swatch: [54, 72],
  gap: [16, 44],
};
const BOTTOM_RPX = 40;
const TOP_EXTRA_PX = 56; // clearance below the capsule row for the close button

const lerp = (r, t) => Math.round(r[0] + (r[1] - r[0]) * t);

/**
 * @param {{windowWidth: number, windowHeight: number, topPx: number, safeBottomPx?: number}} win topPx = top of the capsule row
 */
function panelMetrics(win) {
  const rpxPerPx = 750 / win.windowWidth;
  const topRpx = (win.topPx + TOP_EXTRA_PX) * rpxPerPx;
  const safeRpx = (win.safeBottomPx || 0) * rpxPerPx;
  const available = win.windowHeight * rpxPerPx - topRpx - BOTTOM_RPX - safeRpx;
  const min = FIXED_REST + RANGE.ring[0] + RANGE.orbit[0] + RANGE.swatch[0] + GAPS * RANGE.gap[0];
  const max = FIXED_REST + RANGE.ring[1] + RANGE.orbit[1] + RANGE.swatch[1] + GAPS * RANGE.gap[1];
  const t = Math.min(1, Math.max(0, (available - min) / (max - min)));
  const ring = lerp(RANGE.ring, t);
  const step = Math.round((ring * 0.58) / 6);
  const m = {
    available: Math.round(available),
    ring,
    ringStep: step,
    ringWidth: Math.max(5, Math.round(step * 0.34)),
    bigFont: Math.round(ring * 0.16),
    orbit: lerp(RANGE.orbit, t),
    swatch: lerp(RANGE.swatch, t),
    gap: lerp(RANGE.gap, t),
  };
  m.total = FIXED_REST + m.ring + m.orbit + m.swatch + GAPS * m.gap;
  // Rounding can leave a few rpx over; scrolling is only the fallback for screens too small for the smallest layout.
  m.scroll = available < min || m.total > available + 12;
  return m;
}

module.exports = { FIXED_REST, GAPS, RANGE, panelMetrics };
