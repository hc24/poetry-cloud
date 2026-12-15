// Rank by poem count over the star table and inside the poet's dynasty; ties share a rank (1, 2, 2, 4). 佚名 does not rank or count.
const { POET_FLAG, DYNASTIES } = require('./constants');

function poetRank(stars, i) {
  if (!stars || i < 0 || i >= stars.count || stars.flags[i] & POET_FLAG.ANONYMOUS) return null;
  const n = stars.poemCounts[i];
  const d = stars.dynasty[i];
  let all = 1;
  let inDynasty = 1;
  for (let k = 0; k < stars.count; k++) {
    if (stars.poemCounts[k] <= n || stars.flags[k] & POET_FLAG.ANONYMOUS) continue;
    all++;
    if (stars.dynasty[k] === d) inDynasty++;
  }
  return { all, dynasty: inDynasty, dynastyName: DYNASTIES[d].name };
}

/** 「全库第 12 位 · 宋代第 5 位」; 先秦, 汉魏 and 五代 take no 「代」. */
function rankText(r) {
  return r ? `全库第 ${r.all} 位 · ${/^(先秦|汉魏|五代)$/.test(r.dynastyName) ? r.dynastyName : `${r.dynastyName}代`}第 ${r.dynasty} 位` : '';
}

module.exports = { poetRank, rankText };
