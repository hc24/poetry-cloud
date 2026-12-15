// Poet facts from the pkg-data subpackage. A failed load is never cached (the next call tries again); null = no data.
const fzstd = require('../vendor/fzstd');
const utf8 = require('../shared/utf8');
const data = require('../data/index');

let facts = null;
let pending = null;

function loadFacts() {
  if (facts) return Promise.resolve(facts);
  if (!pending) {
    const lib = typeof require.async === 'function' ? require.async('../pkg-data/poet-facts-lib.js') : Promise.resolve().then(() => require('../pkg-data/poet-facts-lib.js'));
    pending = lib
      .then((l) => l.createFacts(JSON.parse(utf8.decode(fzstd.decompress(data.base64ToBytes(l.loadPayload()))))))
      .then((f) => (f.poetCount === data.getStars().count ? (facts = f) : (console.warn('[poet-facts] star list differs: rebuild'), null)))
      .catch((err) => (console.warn(`[poet-facts] subpackage not ready: ${err && err.message ? err.message : err}`), null))
      .then((f) => ((pending = null), f));
  }
  return pending;
}

module.exports = { loadFacts, peekFacts: () => facts };
