// Loads the built-in famous-selected pack (pkg-data subpackage) and turns it into the game corpus.
// The pack is already in memory for the poet sheet and search, so the game needs no network and no download.

const fzstd = require('../vendor/fzstd');
const loader = require('../data/loader');
const data = require('../data/index');
const C = require('../shared/constants');
const core = require('./gameCore');
const feihua = require('./feihuaCore');

let corpusPromise = null;
let feihuaCorpusPromise = null;

/** @returns {import('./gameCore').GamePoem[]} */
function poemsFromPack(bytes) {
  const head = loader.decodePackHead(bytes);
  const poems = [];
  for (const hash of head.hashes()) {
    const entry = head.find(hash);
    const frame = loader.decodePoetFrame(fzstd.decompress(bytes.subarray(entry.frameOffset, entry.frameOffset + entry.frameBytes)));
    const dynasty = C.dynastyByCode(frame.d);
    for (const p of frame.poems) {
      poems.push({
        poet: frame.n,
        dynasty: dynasty ? dynasty.name : '',
        title: p.t,
        paragraphs: p.p,
        form: p.f,
        genre: p.g,
        famous: ((p.fl || 0) & C.POEM_FLAG.TANG300) !== 0,
      });
    }
  }
  return poems;
}

function loadCorpus() {
  if (!corpusPromise) {
    corpusPromise = data.getSelectedPack().then((bytes) => core.buildCorpus(poemsFromPack(bytes)));
    corpusPromise.catch(() => (corpusPromise = null));
  }
  return corpusPromise;
}

/** @param {string} dateKey */
function loadDailyQuestions(dateKey) {
  return loadCorpus().then((corpus) => core.makeDailyQuestions(corpus, dateKey));
}

/** Live 令字 pool for custom play: prefer the wider customChars, else the daily chars. */
function liveCustomPool(corpus) {
  if (corpus && corpus.customChars && corpus.customChars.length) return corpus.customChars;
  return (corpus && corpus.chars) || [];
}

/**
 * Builds the 飞花令 corpus from the same selected pack as the daily quiz.
 * Live pools are `chars` (daily) and `customChars` (custom). Do not use CANDIDATE_CHARS.
 * @returns {Promise<ReturnType<typeof feihua.buildFeihuaCorpus>>}
 */
function loadFeihuaCorpus() {
  if (!feihuaCorpusPromise) {
    feihuaCorpusPromise = data.getSelectedPack().then((bytes) => feihua.buildFeihuaCorpus(poemsFromPack(bytes)));
    feihuaCorpusPromise.catch(() => (feihuaCorpusPromise = null));
  }
  return feihuaCorpusPromise;
}

/**
 * Daily 飞花令 session. Omit `customChar` (or pass today's 令字) for the daily challenge.
 * A different live-pool character starts a custom practice session.
 *
 * @param {string} dateKey YYYY-MM-DD
 * @param {string} [customChar]
 * @returns {Promise<{
 *   dateKey: string,
 *   char: string,
 *   dailyChar: string,
 *   custom: boolean,
 *   chars: string[],
 *   customChars: string[],
 *   seed: number,
 *   rounds: Array<{
 *     aiLine: { text: string, poet: string, dynasty: string, title: string, len: number },
 *     options: Array<{ text: string, kind: string, poet: string, dynasty: string, title: string }>,
 *     answerIndex: number,
 *     note: string
 *   }>
 * }>}
 */
function loadDailyFeihua(dateKey, customChar) {
  return loadFeihuaCorpus().then((corpus) => {
    const dailyChar = feihua.pickDailyChar(corpus, dateKey);
    let char = dailyChar;
    let custom = false;
    if (customChar != null && customChar !== '') {
      const pool = liveCustomPool(corpus);
      if (!pool.includes(customChar)) {
        throw new Error(`feihua 令字 ${customChar} is not in the live pool`);
      }
      char = customChar;
      custom = customChar !== dailyChar;
    }
    const seed = feihua.dailyFeihuaSeed(dateKey, char);
    const session = feihua.makeFeihuaSession(corpus, char, seed);
    return {
      dateKey,
      char: session.char,
      dailyChar,
      custom,
      chars: corpus.chars,
      customChars: corpus.customChars,
      seed: session.seed,
      rounds: session.rounds,
    };
  });
}

module.exports = { loadCorpus, loadDailyQuestions, poemsFromPack, loadFeihuaCorpus, loadDailyFeihua };
