// Pure logic for the daily game "真诗还是云诗": corpus indexing, the date-seeded question set,
// cloud-line assembly and scoring. No wx, no data loading: everything here runs in Node tests.
//
// A "cloud line" is assembled from segments of real lines of the same length. Segment borders follow the
// usual reading rhythm (5 chars: 2+3, 7 chars: 4+3 or 2+2+3) and every segment keeps the position it had in
// its donor line, so per-position character habits survive. There is no tone dictionary in the package;
// the ending character is taken from a donor line at the same place in a couplet (first line or rhyming
// second line), which is the closest tonal signal the corpus itself offers.

const { fnv1a32 } = require('../shared/layout');

const QUESTIONS_PER_DAY = 5;
const LINE_LENGTHS = [5, 7];
const MAX_ATTEMPTS = 80;
const RARE_CHAR_MIN = 3;
const ANONYMOUS_POETS = ['不详', '佚名', '无名氏', '失名'];

const PUNCT = /[，。！？；：、,.!?;:]/;
const HAN_ONLY = /^[\u4e00-\u9fff]+$/;
const FORM_UNIFORM = [1, 2, 3, 4];

/** Mulberry32: tiny seeded generator, returns floats in [0, 1). */
function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everyone on the same local date gets the same seed. */
function dailySeed(dateKey) {
  return fnv1a32(`shiyun-game:${dateKey}`);
}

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

/**
 * Splits a poem's paragraphs into sentences, keeping only clean Han-character ones.
 * @param {string[]} paragraphs
 * @returns {{text: string, pos: number}[]} pos is the sentence's index inside the poem
 */
function splitSentences(paragraphs) {
  const out = [];
  let pos = 0;
  for (const para of paragraphs || []) {
    for (const part of String(para).split(PUNCT)) {
      const text = part.trim();
      if (!text) continue;
      out.push({ text: HAN_ONLY.test(text) ? text : '', pos });
      pos++;
    }
  }
  return out;
}

/**
 * @typedef {{poet: string, dynasty: string, title: string, paragraphs: string[], form: number, genre: number, famous: boolean}} GamePoem
 * @typedef {{text: string, len: number, parity: number, poet: string, dynasty: string, title: string, famous: boolean}} GameLine
 */

/**
 * Indexes poems for the game. Only 五/七言 绝句 and 律诗 give lines of one uniform length;
 * every sentence of every poem (any length, including 词) still goes into the lookup used to
 * guarantee that a cloud line is not a real one.
 * @param {GamePoem[]} poems
 */
function buildCorpus(poems) {
  const lines = [];
  const pieces = [];
  for (const poem of poems) {
    const sentences = splitSentences(poem.paragraphs);
    for (const s of sentences) if (s.text) pieces.push(s.text);
    const uniform = poem.genre === 1 && FORM_UNIFORM.includes(poem.form);
    if (!uniform) continue;
    for (const s of sentences) {
      const len = s.text.length;
      if (!s.text || !LINE_LENGTHS.includes(len)) continue;
      lines.push({ text: s.text, len, parity: s.pos % 2, poet: poem.poet, dynasty: poem.dynasty, title: poem.title, famous: !!poem.famous });
    }
  }
  // Sorting by text makes the daily set independent of how the data pack happened to be ordered.
  lines.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  const unique = [];
  const seen = new Set();
  for (const l of lines) {
    if (seen.has(l.text)) continue;
    seen.add(l.text);
    unique.push(l);
  }
  // Lines with characters that are rare in the corpus (variant forms, obscure words) are neither shown as
  // real lines nor used as donors: they are hard to read and would give the cloud line away.
  const freq = {};
  for (const l of unique) for (const ch of l.text) freq[ch] = (freq[ch] || 0) + 1;
  const readable = unique.filter((l) => Array.from(l.text).every((ch) => freq[ch] >= RARE_CHAR_MIN));
  const byLen = {};
  for (const len of LINE_LENGTHS) byLen[len] = readable.filter((l) => l.len === len);
  return { lines: readable, byLen, haystack: `\n${pieces.join('\n')}\n` };
}

/** True when `text` equals, or sits inside, any real sentence of the corpus. */
function isRealText(corpus, text) {
  return corpus.haystack.includes(text);
}

function rhythmFor(rng, len) {
  if (len === 5) return [2, 3];
  return rng() < 0.5 ? [4, 3] : [2, 2, 3];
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
 * Assembles a plausible but unreal line.
 * @param {ReturnType<typeof buildCorpus>} corpus
 * @param {number} len 5 or 7
 * @param {number} parity 0 for a first line of a couplet, 1 for the rhyming second line
 * @param {() => number} rng
 * @param {{poem?: string, poet?: string}} [avoid] donors from this poem are not used
 * @returns {string}
 */
function makeCloudLine(corpus, len, parity, rng, avoid) {
  const pool = corpus.byLen[len];
  const endings = pool.filter((l) => l.parity === parity);
  const candidates = (avoid && avoid.poem ? pool.filter((l) => l.title !== avoid.poem) : pool);
  const endPool = (avoid && avoid.poem ? endings.filter((l) => l.title !== avoid.poem) : endings);
  if (!candidates.length || !endPool.length) throw new Error('corpus too small for cloud lines');
  let last = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rhythm = rhythmFor(rng, len);
    const donors = [];
    let text = '';
    let at = 0;
    rhythm.forEach((size, idx) => {
      const source = idx === rhythm.length - 1 ? endPool : candidates;
      let donor = source[randInt(rng, source.length)];
      for (let tries = 0; tries < 6 && donors.includes(donor); tries++) donor = source[randInt(rng, source.length)];
      donors.push(donor);
      text += donor.text.slice(at, at + size);
      at += size;
    });
    last = text;
    if (maxRepeat(text) >= 3) continue;
    if (isRealText(corpus, text)) continue;
    return text;
  }
  // Practically unreachable: shift one character until the line is no longer real.
  let text = last;
  const donor = candidates[randInt(rng, candidates.length)].text;
  for (let i = 0; i < len && isRealText(corpus, text); i++) text = text.slice(0, i) + donor[i] + text.slice(i + 1);
  return text;
}

/**
 * Today's questions. Same date and corpus always give the same set.
 * @param {ReturnType<typeof buildCorpus>} corpus
 * @param {string} dateKey local date, YYYY-MM-DD
 * @param {number} [count]
 */
function makeDailyQuestions(corpus, dateKey, count) {
  const total = count || QUESTIONS_PER_DAY;
  const rng = createRng(dailySeed(dateKey));
  const fiveCount = Math.floor(total / 2) + (rng() < 0.5 ? 1 : 0);
  const lengths = shuffle(rng, Array.from({ length: total }, (_, i) => (i < fiveCount ? 5 : 7)));
  const usedPoems = new Set();
  const usedPoets = new Set();
  const questions = [];
  lengths.forEach((len, i) => {
    const all = corpus.byLen[len].filter((l) => !ANONYMOUS_POETS.includes(l.poet));
    const famous = all.filter((l) => l.famous);
    const base = famous.length >= total * 4 ? famous : all;
    // Fresh poems and, while possible, fresh poets keep a day's five questions varied.
    let pool = base.filter((l) => !usedPoems.has(l.title + l.poet) && !usedPoets.has(l.poet));
    if (!pool.length) pool = base.filter((l) => !usedPoems.has(l.title + l.poet));
    if (!pool.length) pool = base;
    const real = pool[randInt(rng, pool.length)];
    usedPoems.add(real.title + real.poet);
    usedPoets.add(real.poet);
    const cloud = makeCloudLine(corpus, len, real.parity, rng, { poem: real.title });
    questions.push({
      id: `${dateKey}#${i}`,
      len,
      real: { text: real.text, poet: real.poet, dynasty: real.dynasty, title: real.title },
      cloud: { text: cloud },
      realSide: rng() < 0.5 ? 'a' : 'b',
    });
  });
  return questions;
}

/** @param {{realSide: 'a'|'b'}} question @param {'a'|'b'} pick */
function isCorrect(question, pick) {
  return pick === question.realSide;
}

const TIERS = [
  { min: 5, name: '星河知己', line: '你比神更懂诗。' },
  { min: 4, name: '拾光人', line: '云再深，也遮不住你眼里的星光。' },
  { min: 3, name: '行吟者', line: '半是清辉，半是云影，已经很近了。' },
  { min: 2, name: '云中客', line: '诗与云，只隔着一层薄雾。' },
  { min: 1, name: '初入星海', line: '云很温柔，它骗过了你，也留下了一颗星。' },
  { min: 0, name: '与云同行', line: '今夜，你与云同行，明天再来拨开它。' },
];

/** @returns {{name: string, line: string}} */
function scoreTier(correct, total) {
  const scaled = total > 0 ? Math.round((correct / total) * QUESTIONS_PER_DAY) : 0;
  const tier = TIERS.find((t) => scaled >= t.min) || TIERS[TIERS.length - 1];
  return { name: tier.name, line: tier.line };
}

function percent(correct, total) {
  return total > 0 ? Math.round((correct / total) * 100) : 0;
}

/** Overall accuracy text for the history line, from progress.getSummary().game. */
function describeHistory(game) {
  if (!game || !game.plays) return { empty: true, plays: 0, rate: 0, best: 0, text: '这是你的第一次远行' };
  const rate = percent(game.correct, game.total);
  const best = Math.round((game.bestRate || 0) * 100);
  return { empty: false, plays: game.plays, rate, best, text: `已走过 ${game.plays} 夜 · 平均 ${rate}% · 最好 ${best}%` };
}

function shareTitle(correct, total) {
  return `我在诗云里找到了 ${correct}/${total} 首真诗，你能分辨吗？`;
}

const SHARE_TITLE_IDLE = '哪一句是人写的，哪一句是云造的？每天五道题';

/** Deterministic drift for the dissolving cloud line, so reveal needs no random calls or per-frame work. */
function driftFor(text) {
  const rng = createRng(fnv1a32(text));
  return Array.from(text).map((ch, i) => ({
    ch,
    dx: Math.round((rng() - 0.5) * 220),
    dy: Math.round(-60 - rng() * 150),
    rot: Math.round((rng() - 0.5) * 50),
    delay: Math.round(i * 90 + rng() * 160),
  }));
}

module.exports = {
  QUESTIONS_PER_DAY,
  createRng,
  dailySeed,
  splitSentences,
  buildCorpus,
  isRealText,
  makeCloudLine,
  makeDailyQuestions,
  isCorrect,
  scoreTier,
  percent,
  describeHistory,
  shareTitle,
  SHARE_TITLE_IDLE,
  driftFor,
};
