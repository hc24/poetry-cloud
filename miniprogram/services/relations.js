// Poet relation index from the pkg-data subpackage, which a phone loads asynchronously: a failed or early
// load is retried and logged, never cached.
const fzstd = require('../vendor/fzstd');
const data = require('../data/index');

const RETRY_MS = [1200, 3000, 6000];

function createRelationsLoader({ loadLib, decode, starCount, delay = (ms) => new Promise((r) => setTimeout(r, ms)), warn = (m) => console.warn(m) }) {
  let index = null;
  let running = null;
  let mismatch = false;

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
        return index;
      } catch (err) {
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
  };
}

const loader = createRelationsLoader({
  loadLib: () => (typeof require.async === 'function' ? require.async('../pkg-data/relations-lib.js') : new Promise((resolve) => resolve(require('../pkg-data/relations-lib.js')))),
  decode: (lib) => lib.loadIndex(data.base64ToBytes, fzstd.decompress),
  starCount: () => data.getStars().count,
});

module.exports = { createRelationsLoader, loadRelations: loader.load, peekRelations: loader.peek };
