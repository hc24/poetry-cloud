// Poster constants shared with the main package. The drawing code itself is in pkg-data/poster-draw.js
// (loaded on demand), so it does not count against the main package size.

const POSTER_WIDTH = 750;
const POSTER_HEIGHT = 1100;

/** 2026-12-03 -> "2026 · 12 · 03" */
function dateLabel(dateKey) {
  return dateKey.split('-').join(' · ');
}

module.exports = { POSTER_WIDTH, POSTER_HEIGHT, dateLabel };
