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

/** Poets and poems per dynasty code, from the star data (the same figures as the dynasty packs in the manifest). */
function statsByDynasty(stars) {
  const poets = new Array(DYNASTIES.length).fill(0);
  const poems = new Array(DYNASTIES.length).fill(0);
  for (let i = 0; i < stars.count; i++) {
    poets[stars.dynasty[i]] += 1;
    poems[stars.dynasty[i]] += stars.poemCounts[i];
  }
  return { poets, poems };
}

/** Poets and poems of the chosen dynasties together (all dynasties: the whole library). */
function totalsOf(mask, stats) {
  const codes = codesOf(mask);
  return { poets: codes.reduce((n, c) => n + stats.poets[c], 0), poems: codes.reduce((n, c) => n + stats.poems[c], 0) };
}

/** One entry per dynasty for the strip and the panel legend. */
function chipsOf(mask, stats) {
  const active = !isAll(mask);
  return DYNASTIES.map((d) => {
    const on = hasDynasty(mask, d.code);
    return {
      code: d.code,
      name: d.name,
      color: d.color,
      on,
      count: stats.poets[d.code] || 0,
      // The border and glow only appear while a view is chosen: the default (all on) stays quiet.
      style: on && active ? `border-color: ${d.color}99; box-shadow: 0 0 16rpx ${d.color}40;` : '',
      dotStyle: `background: ${d.color}; color: ${d.color};`,
    };
  });
}

/** Names the view: "唐星图", "唐、宋星图", "4 个朝代星图"; '' when everything is shown. */
function summaryOf(mask) {
  if (isAll(mask)) return '';
  const codes = codesOf(mask);
  return `${codes.length <= MAX_NAMED ? codes.map((c) => DYNASTIES[c].name).join('、') : `${codes.length} 个朝代`}星图`;
}

/** The view with its totals, for places where the top counters are not visible: "唐星图 · 3,551 位诗人 · 56,946 首". */
function detailOf(mask, stats) {
  const t = totalsOf(mask, stats);
  return `${summaryOf(mask)} · ${formatInt(t.poets)} 位诗人 · ${formatInt(t.poems)} 首`;
}

module.exports = { ALL_MASK, normalize, hasDynasty, isAll, codesOf, toggleMask, withDynasty, statsByDynasty, totalsOf, chipsOf, summaryOf, detailOf };
