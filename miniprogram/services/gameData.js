// Loads the built-in famous-selected pack (pkg-data subpackage) and turns it into the game corpus.
// The pack is already in memory for the poet sheet and search, so the game needs no network and no download.

const fzstd = require('../vendor/fzstd');
const loader = require('../data/loader');
const data = require('../data/index');
const C = require('../shared/constants');
const core = require('./gameCore');

let corpusPromise = null;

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

module.exports = { loadCorpus, loadDailyQuestions, poemsFromPack };
