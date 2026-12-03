// Dynasty selection for the star map: the mask rules, the chip rows and the status line. Pure, no wx.
// One state (a 7-bit mask, bit i = dynasty code i) drives the strip on the galaxy page, the legend in the
// progress panel and the engine's filter. Never empty: the empty set means all.

const { DYNASTIES } = require('./constants');
const { formatInt } = require('./countup');

const ALL_MASK = 0x7f;
const MAX_NAMED = 3;

function normalize(mask) {
  const m = (Number(mask) | 0) & ALL_MASK;
  return m === 0 ? ALL_MASK : m;
}

const hasDynasty = (mask, code) => (normalize(mask) & (1 << code)) !== 0;
const isAll = (mask) => normalize(mask) === ALL_MASK;
const codesOf = (mask) => DYNASTIES.filter((d) => hasDynasty(mask, d.code)).map((d) => d.code);

/**
 * Tapping a dynasty: from "all" it picks that dynasty alone, afterwards it adds or removes it, and removing
 * the last one goes back to all.
 */
function toggleMask(mask, code) {
  const m = normalize(mask);
  const bit = 1 << code;
  if (m === ALL_MASK) return bit;
  return normalize(m ^ bit);
}

/** The mask with a dynasty added (used when a poet from a hidden dynasty is opened). */
function withDynasty(mask, code) {
  return normalize(normalize(mask) | (1 << code));
}

/** Poets per dynasty code, from the star data. */
function countsByDynasty(stars) {
  const counts = new Array(DYNASTIES.length).fill(0);
  for (let i = 0; i < stars.count; i++) counts[stars.dynasty[i]] += 1;
  return counts;
}

function poetTotal(mask, counts) {
  return codesOf(mask).reduce((sum, code) => sum + (counts[code] || 0), 0);
}

/** One entry per dynasty for the strip and the panel legend. */
function chipsOf(mask, counts) {
  const active = !isAll(mask);
  return DYNASTIES.map((d) => {
    const on = hasDynasty(mask, d.code);
    return {
      code: d.code,
      name: d.name,
      color: d.color,
      on,
      count: counts[d.code] || 0,
      // The border and glow only appear while filtering: the default (all on) stays quiet.
      style: on && active ? `border-color: ${d.color}99; box-shadow: 0 0 16rpx ${d.color}40;` : '',
      dotStyle: `background: ${d.color}; color: ${d.color};`,
    };
  });
}

/** "只看 唐、宋 · 13,192 位诗人" while filtering, '' when everything is shown. */
function summaryOf(mask, counts) {
  if (isAll(mask)) return '';
  const codes = codesOf(mask);
  const names = codes.length <= MAX_NAMED ? codes.map((c) => DYNASTIES[c].name).join('、') : `${codes.length} 个朝代`;
  return `只看 ${names} · ${formatInt(poetTotal(mask, counts))} 位诗人`;
}

module.exports = { ALL_MASK, normalize, hasDynasty, isAll, codesOf, toggleMask, withDynasty, countsByDynasty, poetTotal, chipsOf, summaryOf };
