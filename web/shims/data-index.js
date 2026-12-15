// Browser stand-in for miniprogram/data/index.js.
//
// The H5 site reads its data over HTTP (poetry/vN/ next to index.html), so the embedded base64
// modules that data/index.js imports (pkg-data/stars.js, bios.js, famous-selected.js) must never be
// pulled into the browser bundle: they are build products and are not in git.
// web/build.mjs and web/serve.mjs alias every import of miniprogram/data/index to this file, and the
// shared subpackage libraries only use base64ToBytes (for pkg-data/collections.js) and getStars.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
let lookup = null;
let stars = null;

function base64ToBytes(str) {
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

/** The star table loaded from the server by web/main.js (pkg-data/collections-lib.js asks for it). */
function getStars() {
  if (!stars) throw new Error('stars not loaded yet');
  return stars;
}

function setStars(next) {
  stars = next;
}

function unavailable(name) {
  return () => {
    throw new Error(`${name} is not available in the H5 build`);
  };
}

module.exports = {
  base64ToBytes,
  getStars,
  setStars,
  loadStars: unavailable('loadStars'),
  getSearchMeta: unavailable('getSearchMeta'),
  getBios: unavailable('getBios'),
  getSelectedPack: unavailable('getSelectedPack'),
};
