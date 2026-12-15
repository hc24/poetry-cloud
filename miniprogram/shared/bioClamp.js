// Poet biography clamp: three lines when collapsed, and a toggle only when the text really needs it.
// Sizes are measured in the component (a hidden unclamped copy); this holds the pure decisions.

const BIO_LINES = 3;
const BIO_FONT_RPX = 26;
const BIO_LINE_HEIGHT = 1.8;
// Measuring noise: a text that is within this many px of three lines still counts as fitting.
const TOLERANCE_PX = 2;

const pxPerRpx = (windowWidth) => windowWidth / 750;

/** Height of `lines` lines of biography text, in px. */
function linesHeightPx(windowWidth, lines) {
  return BIO_FONT_RPX * BIO_LINE_HEIGHT * (lines === undefined ? BIO_LINES : lines) * pxPerRpx(windowWidth);
}

/** Rough line count from the character count, used only when the measurement is unavailable. */
function estimateLines(textLength, containerPx, windowWidth) {
  const fontPx = BIO_FONT_RPX * pxPerRpx(windowWidth);
  const perLine = Math.max(1, Math.floor(containerPx / fontPx));
  return Math.ceil(textLength / perLine);
}

/**
 * @param {{fullHeightPx: number, windowWidth: number}} m measured natural height of the whole text
 * @returns {{long: boolean, collapsedPx: number, fullPx: number}}
 */
function bioLayout(m) {
  const collapsedPx = linesHeightPx(m.windowWidth);
  return { long: m.fullHeightPx > collapsedPx + TOLERANCE_PX, collapsedPx, fullPx: Math.ceil(m.fullHeightPx) };
}

module.exports = { BIO_LINES, BIO_FONT_RPX, BIO_LINE_HEIGHT, linesHeightPx, estimateLines, bioLayout };
