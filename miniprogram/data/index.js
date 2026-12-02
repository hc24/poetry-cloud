// Loads the embedded data modules (base64 strings produced by the pipeline), decompresses
// and parses them once. Main package: stars, search-meta. Subpackage pkg-data: bios and the
// built-in famous-selected pack, fetched with require.async so they do not block launch.

const fzstd = require('../vendor/fzstd');
const loader = require('./loader');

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
let searchMeta = null;
let biosPromise = null;
let selectedPromise = null;

/** @returns {import('../types/contracts').StarsData} */
function getStars() {
  if (!stars) stars = loader.parseStars(fzstd.decompress(base64ToBytes(require('./stars.js'))));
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

module.exports = { getStars, getSearchMeta, getBios, getSelectedPack, base64ToBytes };
