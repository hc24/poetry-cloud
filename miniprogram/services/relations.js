// Poet relation index from the pkg-data subpackage (loaded asynchronously on a phone): failures are retried, logged, never cached.
const fzstd = require('../vendor/fzstd');
const data = require('../data/index');

const RETRY_MS = [1200, 3000, 6000];

function createRelationsLoader({ loadLib, decode, starCount, delay = (ms) => new Promise((r) => setTimeout(r, ms)), warn = (m) => console.warn(m) }) {
  let index = null;
  let running = null;
  let mismatch = false;
  let lastError = '';

  async function run() {
    for (let n = 0; ; n++) {
      try {
        const loaded = decode(await loadLib());
        if (loaded.poetCount !== starCount()) {
          mismatch = true;
          warn(`[relations] data is for ${loaded.poetCount} poets, star list has ${starCount()}: off (rebuild)`);
          return null;
        }
        index = loaded;
        lastError = '';
        return index;
      } catch (err) {
        lastError = String(err && err.message ? err.message : err);
        warn(`[relations] subpackage not ready (${n + 1}/${RETRY_MS.length + 1}): ${err && err.message ? err.message : err}`);
        if (n >= RETRY_MS.length) return null;
        await delay(RETRY_MS[n]);
      }
    }
  }

  return {
    load() {
      if (index) return Promise.resolve(index);
      if (mismatch) return Promise.resolve(null);
      if (!running) running = run().then((r) => ((running = null), r));
      return running;
    },
    peek: () => index,
    /** The message of the last failed load (empty after a success), e.g. which module was missing. */
    lastError: () => lastError,
  };
}

const loader = createRelationsLoader({
  loadLib: () => (typeof require.async === 'function' ? require.async('../pkg-data/relations-lib.js') : new Promise((resolve) => resolve(require('../pkg-data/relations-lib.js')))),
  decode: (lib) => lib.loadIndex(data.base64ToBytes, fzstd.decompress),
  starCount: () => data.getStars().count,
});

module.exports = { createRelationsLoader, loadRelations: loader.load, peekRelations: loader.peek, relationsLoadError: loader.lastError };
