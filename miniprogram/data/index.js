// Loads the embedded data modules (base64 strings produced by the pipeline), decompresses
// and parses them once. Main package: search-meta. Subpackage pkg-data: stars, bios and the
// built-in famous-selected pack, fetched with require.async (preloaded on the galaxy page)
// so they do not block launch.

const fzstd = require('../vendor/fzstd');
const loader = require('./loader');
const C = require('../shared/constants');
const F = require('../shared/formats');

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
let lookup = null;

function base64ToBytes(str) {
  if (typeof wx !== 'undefined' && typeof wx.base64ToArrayBuffer === 'function') {
    return new Uint8Array(wx.base64ToArrayBuffer(str));
  }
  if (!lookup) {
    lookup = new Uint8Array(256);
    for (let i = 0; i < B64.length; i++) lookup[B64.charCodeAt(i)] = i;
  }
  let len = str.length;
  while (len > 0 && str.charCodeAt(len - 1) === 61) len--;
  const out = new Uint8Array((len * 3) >> 2);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const a = lookup[str.charCodeAt(i)];
    const b = lookup[str.charCodeAt(i + 1)];
    const c = i + 2 < len ? lookup[str.charCodeAt(i + 2)] : 0;
    const d = i + 3 < len ? lookup[str.charCodeAt(i + 3)] : 0;
    out[o++] = (a << 2) | (b >> 4);
    if (o < out.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (o < out.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}

function requireAsync(load) {
  return new Promise((resolve, reject) => {
    try {
      resolve(load());
    } catch (err) {
      reject(err);
    }
  });
}

let stars = null;
let starsPromise = null;
let searchMeta = null;
let biosPromise = null;
let selectedPromise = null;

/**
 * Loads the stars table from the data subpackage. It used to be in the main package; the
 * expansion doubled its size, so it moved to pkg-data and is preloaded (app.json
 * preloadRule) while the page shows its loading state.
 * @returns {Promise<import('../types/contracts').StarsData>}
 */
function requireAsyncStars() {
  if (typeof require.async === 'function') return require.async('../pkg-data/stars.js');
  return requireAsync(() => require('../pkg-data/stars.js'));
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Last resort: the same bytes from the immutable server directory. A device that cannot
 * load pkg-data (preload blocked, stale upload, require.async stuck) still gets a galaxy.
 */
function starsFromServer() {
  if (typeof wx === 'undefined' || !wx.request) return Promise.reject(new Error('no wx.request available'));
  const config = require('../config');
  const url = F.dataBaseUrl(config.POETRY_BASE_URL, C.DATA_VERSION) + 'embedded/stars.bin.zst';
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      responseType: 'arraybuffer',
      success: (res) => {
        if (res.statusCode !== 200 || !res.data) return reject(new Error(`stars HTTP ${res.statusCode}`));
        try {
          resolve(loader.parseStars(fzstd.decompress(new Uint8Array(res.data))));
        } catch (err) {
          reject(err);
        }
      },
      fail: (err) => reject(new Error(err.errMsg || 'stars request failed')),
    });
  });
}

function loadStars() {
  if (starsPromise) return starsPromise;
  starsPromise = (async () => {
    let b64;
    try {
      // On a phone require.async can stay pending if the subpackage is not ready yet;
      // never leave the galaxy on its loading spinner forever.
      b64 = await withTimeout(requireAsyncStars(), 8000, 'pkg-data/stars.js');
    } catch (err) {
      console.warn('[stars] subpackage failed, trying the server:', (err && err.message) || err);
      return starsFromServer();
    }
    if (typeof b64 !== 'string') throw new Error('pkg-data/stars.js did not export base64');
    return loader.parseStars(fzstd.decompress(base64ToBytes(b64)));
  })().then((parsed) => (stars = parsed));
  starsPromise.catch(() => (starsPromise = null));
  return starsPromise;
}

/** The loaded stars table, or null before {@link loadStars} resolves. */
function getStars() {
  if (!stars && typeof require.async !== 'function') {
    // Node tools have no require.async, so a synchronous read is safe and keeps fresh
    // module instances (tests reload components) from losing the preloaded table.
    stars = loader.parseStars(fzstd.decompress(base64ToBytes(require('../pkg-data/stars.js'))));
  }
  return stars;
}

/** @returns {import('../types/contracts').SearchMeta} */
function getSearchMeta() {
  if (!searchMeta) searchMeta = loader.parseSearchMeta(fzstd.decompress(base64ToBytes(require('./search-meta.js'))));
  return searchMeta;
}

/** @returns {Promise<import('../types/contracts').BiosData>} */
function getBios() {
  if (!biosPromise) {
    const load = typeof require.async === 'function' ? require.async('../pkg-data/bios.js') : requireAsync(() => require('../pkg-data/bios.js'));
    biosPromise = load.then((b64) => loader.parseBios(fzstd.decompress(base64ToBytes(b64))));
    biosPromise.catch(() => (biosPromise = null));
  }
  return biosPromise;
}

/** Built-in famous-selected pack bytes (an ordinary pack file, kept in memory). */
function getSelectedPack() {
  if (!selectedPromise) {
    const load = typeof require.async === 'function' ? require.async('../pkg-data/famous-selected.js') : requireAsync(() => require('../pkg-data/famous-selected.js'));
    selectedPromise = load.then((b64) => base64ToBytes(b64));
    selectedPromise.catch(() => (selectedPromise = null));
  }
  return selectedPromise;
}

module.exports = { loadStars, getStars, getSearchMeta, getBios, getSelectedPack, base64ToBytes };
