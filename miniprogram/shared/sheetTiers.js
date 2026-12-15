// Heights of the poet sheet (收起 / 半屏 / 全屏) and the part of the screen left for the star map above it.

const TIER_FRACTIONS = [0.32, 0.46, 0.85];
const DEFAULT_TIER = 1;
const MARGIN = 14;

/**
 * @returns {{fullH: number, visible: number[], snaps: number[]}} `visible` = px of sheet showing per tier;
 *   `snaps` = translateY per tier (the full tier is 0) and, last, the closed position.
 */
function sheetTiers(windowHeight) {
  const visible = TIER_FRACTIONS.map((f) => Math.round(windowHeight * f));
  const fullH = visible[2];
  return { fullH, visible, snaps: [fullH - visible[0], fullH - visible[1], 0, fullH + 40] };
}

/** The strip of screen above the sheet and below the top bar, in CSS px, where the selected star and its 诗友 must fit. */
function mapRect(o) {
  return { left: MARGIN, right: o.width - MARGIN, top: o.barBottom + MARGIN, bottom: o.height - o.sheetVisible - MARGIN };
}

module.exports = { TIER_FRACTIONS, DEFAULT_TIER, sheetTiers, mapRect };
