// Loads pkg-data/collections-lib.js on demand; null = unavailable (retried next time).
// The path must stay a string literal inside require.async: the bundler resolves it statically.
let pending;

function loadCollections() {
  pending = pending || (typeof require.async === 'function' ? require.async('../pkg-data/collections-lib.js') : Promise.resolve().then(() => require('../pkg-data/collections-lib.js')))
    .then((l) => l.load())
    .catch((err) => (console.warn('[collections] not ready:', err && err.message), (pending = 0), null));
  return pending;
}

module.exports = { loadCollections };
