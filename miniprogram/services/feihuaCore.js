// Pure logic for 飞花令: 令字 corpus indexing, the date-seeded daily character,
// a full 人机接龙 session, and scoring. No wx, no data loading: everything here runs in Node.
//
// Playable lines reuse gameCore.buildCorpus (五/七言 绝句/律诗, rare-character filter, haystack of
// every real sentence). Cloud-line distractors reuse gameCore.makeCloudLine, then force the 令字
// into the assembled line so a player cannot win by looking only for the character.

const { fnv1a32 } = require('../shared/layout');
const gameCore = require('./gameCore');

const ROUNDS_PER_DAY = 7;
const OPTIONS_PER_ROUND = 3;
const LINE_LENGTHS = [5, 7];
const MIN_LINES_PER_CHAR = 16;
const MAX_ATTEMPTS = 80;
const CLOUD_INJECT_ATTEMPTS = 40;
const ANONYMOUS_POETS = ['不详', '佚名', '无名氏', '失名'];

/** High-frequency imagery characters; each must still pass the per-corpus line-count check. */
const CANDIDATE_CHARS = ['月', '花', '风', '春', '酒', '山', '水', '云', '夜', '秋', '雪', '江', '心', '梦', '归'];

const HAN_CHAR = /^[\u4e00-\u9fff]$/;

function randInt(rng, n) {
  return Math.floor(rng() * n);
}

function shuffle(rng, items) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

function poemKey(line) {
  return `${line.poet}\t${line.title}`;
}

function attribution(line) {
  if (!line || !line.poet) return '';
  return `${line.dynasty ? `${line.dynasty} · ` : ''}${line.poet}《${line.title}》`;
}

function seedToUint32(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  return fnv1a32(String(seed == null ? '' : seed));
}

function maxRepeat(text) {
  const counts = {};
  let max = 0;
  for (const ch of text) {
    counts[ch] = (counts[ch] || 0) + 1;
    if (counts[ch] > max) max = counts[ch];
  }
  return max;
}

/**
 * Daily seed for a 飞花令 session. Same date and 令字 always give the same seed.
 * @param {string} dateKey YYYY-MM-DD
 * @param {string} char
 */
function dailyFeihuaSeed(dateKey, char) {
  return fnv1a32(`shiyun-feihua:${dateKey}:${char}`);
}

/**
 * Indexes poems for 飞花令. Playable lines are the readable 五/七言 lines from gameCore;
 * `byChar` is the inverted index of those lines, and `chars` is the daily 令字 pool.
 * @param {import('./gameCore').GamePoem[]} poems
 */
function buildFeihuaCorpus(poems) {
  const base = gameCore.buildCorpus(poems || []);
  const playable = base.lines.filter((l) => !ANONYMOUS_POETS.includes(l.poet) && l.poet && l.title);
  const byLen = {};
  for (const len of LINE_LENGTHS) byLen[len] = playable.filter((l) => l.len === len);

  /** @type {Record<string, typeof playable>} */
  const byChar = {};
  for (const line of playable) {
    const seen = new Set();
    for (const ch of line.text) {
      if (seen.has(ch)) continue;
      seen.add(ch);
      if (!byChar[ch]) byChar[ch] = [];
      byChar[ch].push(line);
    }
  }

  const chars = CANDIDATE_CHARS.filter((ch) => (byChar[ch] || []).length >= MIN_LINES_PER_CHAR);
  const customChars = Object.keys(byChar)
    .filter((ch) => byChar[ch].length >= MIN_LINES_PER_CHAR)
    .sort();

  return {
    lines: playable,
    byLen,
    haystack: base.haystack,
    byChar,
    chars,
    customChars,
    minLines: MIN_LINES_PER_CHAR,
  };
}

/**
 * Today's 令字. Same dateKey and corpus always pick the same character.
 * @param {ReturnType<typeof buildFeihuaCorpus>} corpus
 * @param {string} dateKey
 * @returns {string}
 */
function pickDailyChar(corpus, dateKey) {
  const pool = corpus && corpus.chars && corpus.chars.length ? corpus.chars : corpus && corpus.customChars;
  if (!pool || !pool.length) throw new Error('feihua corpus has no 令字 with enough lines');
  return pool[fnv1a32(`shiyun-feihua:${dateKey}`) % pool.length];
}

function linesForChar(corpus, char) {
  return (corpus.byChar && corpus.byChar[char]) || [];
}

function pickUnusedLine(rng, pool, usedTexts, usedPoems) {
  let candidates = pool.filter((l) => !usedTexts.has(l.text) && !usedPoems.has(poemKey(l)));
  if (!candidates.length) candidates = pool.filter((l) => !usedTexts.has(l.text));
  if (!candidates.length) return null;
  return candidates[randInt(rng, candidates.length)];
}

function markUsed(line, usedTexts, usedPoems) {
  usedTexts.add(line.text);
  usedPoems.add(poemKey(line));
}

/**
 * Cloud line that contains `char` and is not a real corpus sentence.
 * @param {ReturnType<typeof buildFeihuaCorpus>} corpus
 * @param {string} char
 * @param {number} len
 * @param {number} parity
 * @param {() => number} rng
 * @param {{poem?: string}|null} avoid
 * @param {Set<string>} usedTexts
 */
function makeCharCloudLine(corpus, char, len, parity, rng, avoid, usedTexts) {
  let last = '';
  for (let attempt = 0; attempt < CLOUD_INJECT_ATTEMPTS; attempt++) {
    let text = gameCore.makeCloudLine(corpus, len, parity, rng, avoid);
    if (!text.includes(char)) {
      const at = randInt(rng, text.length);
      text = text.slice(0, at) + char + text.slice(at + 1);
    }
    last = text;
    if (!text.includes(char)) continue;
    if (maxRepeat(text) >= 3) continue;
    if (gameCore.isRealText(corpus, text)) continue;
    if (usedTexts.has(text)) continue;
    return text;
  }
  // Last resort: keep injecting until the line is unused and unreal, or return the last try.
  let text = last.includes(char) ? last : char + last.slice(1);
  for (let i = 0; i < text.length && (gameCore.isRealText(corpus, text) || usedTexts.has(text) || !text.includes(char)); i++) {
    const donor = (corpus.byLen[len] && corpus.byLen[len][0] && corpus.byLen[len][0].text) || text;
    text = text.slice(0, i) + (i === 0 ? char : donor[i] || char) + text.slice(i + 1);
    if (!text.includes(char)) text = char + text.slice(1);
  }
  return text;
}

function replacementChars(corpus, char) {
  const freq = {};
  for (const line of corpus.lines) {
    for (const ch of line.text) {
      if (ch !== char) freq[ch] = (freq[ch] || 0) + 1;
    }
  }
  return Object.keys(freq).sort((a, b) => freq[b] - freq[a] || (a < b ? -1 : 1)).slice(0, 24);
}

/**
 * Real line with every 令字 swapped out, so the variant no longer contains `char`.
 * Returns null when no unused unreal variant can be built.
 */
function makeVariantLine(corpus, source, char, rng, usedTexts, alphabet) {
  if (!alphabet.length) return null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const next = alphabet[randInt(rng, alphabet.length)];
    const text = source.text.split(char).join(next);
    if (!text || text.includes(char)) continue;
    if (text === source.text) continue;
    if (gameCore.isRealText(corpus, text)) continue;
    if (usedTexts.has(text)) continue;
    return text;
  }
  return null;
}

function realOption(line) {
  return { text: line.text, kind: 'real', poet: line.poet, dynasty: line.dynasty, title: line.title };
}

function cloudOption(text) {
  return { text, kind: 'cloud', poet: '', dynasty: '', title: '' };
}

function offcharOption(line) {
  return { text: line.text, kind: 'offchar', poet: line.poet, dynasty: line.dynasty, title: line.title };
}

function variantOption(text) {
  // A variant is not a real line, so it carries no attribution.
  return { text, kind: 'variant', poet: '', dynasty: '', title: '' };
}

/**
 * One full 飞花令 session. Same corpus, char, seed and rounds always give the same rounds.
 * Each round: 诗云 `aiLine`, three `options`, `answerIndex` of the real line that contains `char`,
 * and `note` (attribution of that answer). Lines and poem titles do not repeat inside the session.
 *
 * @param {ReturnType<typeof buildFeihuaCorpus>} corpus
 * @param {string} char
 * @param {number|string} seed
 * @param {number} [rounds]
 */
function makeFeihuaSession(corpus, char, seed, rounds) {
  if (!HAN_CHAR.test(char)) throw new Error('feihua 令字 must be a single Han character');
  const total = rounds == null ? ROUNDS_PER_DAY : rounds;
  if (!Number.isInteger(total) || total < 1) throw new Error('feihua rounds must be a positive integer');

  const charLines = linesForChar(corpus, char);
  if (charLines.length < total * 2) {
    throw new Error(`feihua 令字 ${char} needs at least ${total * 2} lines, has ${charLines.length}`);
  }

  const rng = gameCore.createRng(seedToUint32(seed));
  const usedTexts = new Set();
  const usedPoems = new Set();
  const alphabet = replacementChars(corpus, char);
  const offCharPool = corpus.lines.filter((l) => !l.text.includes(char));
  const sessionRounds = [];

  for (let i = 0; i < total; i++) {
    const ai = pickUnusedLine(rng, charLines, usedTexts, usedPoems);
    if (!ai) throw new Error('feihua corpus ran out of unused 令字 lines for 诗云');
    markUsed(ai, usedTexts, usedPoems);

    const answer = pickUnusedLine(rng, charLines, usedTexts, usedPoems);
    if (!answer) throw new Error('feihua corpus ran out of unused 令字 lines for the player');
    markUsed(answer, usedTexts, usedPoems);

    const avoid = { poem: answer.title };
    const cloudA = makeCharCloudLine(corpus, char, answer.len, answer.parity, rng, avoid, usedTexts);
    usedTexts.add(cloudA);

    // Second distractor: usually another 令字 cloud line; occasionally an off-char real line or a 令字 variant.
    const roll = rng();
    let distractorB;
    if (roll < 0.18 && offCharPool.length) {
      const off = pickUnusedLine(rng, offCharPool, usedTexts, usedPoems);
      if (off) {
        markUsed(off, usedTexts, usedPoems);
        distractorB = offcharOption(off);
      }
    } else if (roll < 0.32) {
      const variant = makeVariantLine(corpus, answer, char, rng, usedTexts, alphabet);
      if (variant) {
        usedTexts.add(variant);
        distractorB = variantOption(variant);
      }
    }
    if (!distractorB) {
      const cloudB = makeCharCloudLine(corpus, char, answer.len, answer.parity, rng, avoid, usedTexts);
      usedTexts.add(cloudB);
      distractorB = cloudOption(cloudB);
    }

    const options = shuffle(rng, [realOption(answer), cloudOption(cloudA), distractorB]);
    const answerIndex = options.findIndex((o) => o.kind === 'real' && o.text === answer.text);
    sessionRounds.push({
      aiLine: { text: ai.text, poet: ai.poet, dynasty: ai.dynasty, title: ai.title, len: ai.len },
      options,
      answerIndex,
      note: attribution(answer),
    });
  }

  return { char, seed: seedToUint32(seed), rounds: sessionRounds };
}

const TIERS = [
  { min: 7, name: '诗云谪仙', line: '令字如月，你已在花间走了一遭。' },
  { min: 5, name: '飞花妙手', line: '接得住云，也认得真句。' },
  { min: 3, name: '踏月寻诗', line: '月色还浅，句子已经近了。' },
  { min: 0, name: '花间过客', line: '花开过一次，明日再来寻。' },
];

/**
 * Title and comment for a finished session. Thresholds scale with `total` so a 7-round
 * daily challenge and a shorter practice run share the same four ranks.
 * @returns {{name: string, line: string}}
 */
function scoreFeihua(correct, total) {
  const scaled = total > 0 ? Math.round((Math.max(0, correct) / total) * ROUNDS_PER_DAY) : 0;
  const tier = TIERS.find((t) => scaled >= t.min) || TIERS[TIERS.length - 1];
  return { name: tier.name, line: tier.line };
}

module.exports = {
  ROUNDS_PER_DAY,
  OPTIONS_PER_ROUND,
  MIN_LINES_PER_CHAR,
  CANDIDATE_CHARS,
  dailyFeihuaSeed,
  buildFeihuaCorpus,
  pickDailyChar,
  makeFeihuaSession,
  scoreFeihua,
};
