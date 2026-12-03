// Poet relation index. The decoder and the data live in the pkg-data subpackage; this resolves to the index,
// or to null when the data is missing or was built for a different star list (callers then skip relations).
const fzstd = require('../vendor/fzstd');
const data = require('../data/index');

let promise = null;
let index = null;

function loadRelations() {
  if (!promise) {
    const lib = typeof require.async === 'function' ? require.async('../pkg-data/relations-lib.js') : new Promise((resolve) => resolve(require('../pkg-data/relations-lib.js')));
    promise = lib
      .then((m) => {
        const loaded = m.loadIndex(data.base64ToBytes, fzstd.decompress);
        return loaded.poetCount === data.getStars().count ? (index = loaded) : null;
      })
      .catch(() => null);
  }
  return promise;
}

/** The index once loaded, else null (never blocks). */
const peekRelations = () => index;

module.exports = { loadRelations, peekRelations };
