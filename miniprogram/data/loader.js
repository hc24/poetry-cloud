// Pure decoders for every data format (no file system, no network).
// Inputs are bytes (Uint8Array or ArrayBuffer); zstd frames must be decompressed first.
// Layouts: miniprogram/shared/formats.js, prose: docs/contracts.md.

const F = require('../shared/formats');
const { DATA_VERSION } = require('../shared/constants');
const { layoutStar, fnv1a32 } = require('../shared/layout');
const utf8 = require('../shared/utf8');

function bytesOf(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && input.buffer instanceof ArrayBuffer) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('expected Uint8Array or ArrayBuffer');
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function corrupt(message) {
  const err = new Error(message);
  err.code = 'CORRUPT';
  return err;
}

function checkMagic(bytes, magic) {
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) throw corrupt(`bad magic, expected ${magic}`);
  }
}

function checkVersion(dataVersion, expected = DATA_VERSION) {
  if (dataVersion !== expected) {
    const err = new Error(`dataVersion ${dataVersion} != ${expected}`);
    err.code = 'VERSION';
    throw err;
  }
}

/**
 * @param {Uint8Array} input
 * @param {{ expectedVersion?: number }} [options] - only the pipeline passes a version, to
 *   read an older build when comparing snapshots; the app always expects the shipped one.
 * @returns {import('../types/contracts').StarsData}
 */
function parseStars(input, { expectedVersion = DATA_VERSION } = {}) {
  const bytes = bytesOf(input);
  const view = viewOf(bytes);
  checkMagic(bytes, F.MAGIC.STARS);
  if (view.getUint16(4, true) !== F.FORMAT_VERSION.STARS) throw corrupt('unsupported stars format');
  const N = view.getUint32(8, true);
  const dataVersion = view.getUint32(12, true);
  checkVersion(dataVersion, expectedVersion);
  const namesBytes = view.getUint32(16, true);
  const overrideCount = view.getUint32(20, true);
  const L = F.starsLayout(N, overrideCount);

  const poemCounts = new Uint32Array(N);
  const dynasty = new Uint8Array(N);
  const flags = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    poemCounts[i] = view.getUint32(L.poemCounts + i * 4, true);
    dynasty[i] = bytes[L.dynasty + i];
    flags[i] = bytes[L.flags + i];
  }
  const names = utf8.decode(bytes, L.names, L.names + namesBytes).split('\n');
  if (names.length !== N) throw corrupt('name count mismatch');

  const poetIdHash = new Uint32Array(N);
  for (let i = 0; i < N; i++) poetIdHash[i] = fnv1a32(names[i]);
  for (let k = 0; k < overrideCount; k++) {
    poetIdHash[view.getUint32(L.overrides + k * 8, true)] = view.getUint32(L.overrides + k * 8 + 4, true);
  }

  const positions = new Float32Array(N * 3);
  const sizes = new Float32Array(N);
  const seeds = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = layoutStar(poetIdHash[i], dynasty[i], poemCounts[i], flags[i]);
    positions[i * 3] = s.x;
    positions[i * 3 + 1] = s.y;
    positions[i * 3 + 2] = s.z;
    sizes[i] = s.size;
    seeds[i] = s.seed;
  }

  let byHash = null;
  return {
    count: N,
    dataVersion,
    positions,
    sizes,
    seeds,
    poemCounts,
    poetIdHash,
    dynasty,
    flags,
    nameAt: (i) => names[i],
    poetIdAt: (i) => F.poetIdFromHash(poetIdHash[i]),
    indexOfPoetId(id) {
      if (!byHash) {
        byHash = new Map();
        for (let i = 0; i < N; i++) byHash.set(poetIdHash[i], i);
      }
      const i = byHash.get(F.hashFromPoetId(id));
      return i === undefined ? -1 : i;
    },
  };
}

/** @returns {import('../types/contracts').BiosData} */
function parseBios(input) {
  const bytes = bytesOf(input);
  const view = viewOf(bytes);
  checkMagic(bytes, F.MAGIC.BIOS);
  const N = view.getUint32(8, true);
  checkVersion(view.getUint32(12, true));
  const L = F.biosLayout(N);
  return {
    count: N,
    bioAt(i) {
      if (i < 0 || i >= N) return '';
      const a = view.getUint32(L.offsets + i * 4, true);
      const b = view.getUint32(L.offsets + (i + 1) * 4, true);
      return a === b ? '' : utf8.decode(bytes, L.blob + a, L.blob + b);
    },
  };
}

/** @returns {import('../types/contracts').SearchMeta} */
function parseSearchMeta(input) {
  const meta = JSON.parse(utf8.decode(bytesOf(input)));
  checkVersion(meta.dataVersion);
  return meta;
}

/** Decodes the fixed 32-byte pack header. `expectedVersion` is for the pipeline only. */
function decodePackHeader(input, { expectedVersion = DATA_VERSION } = {}) {
  const bytes = bytesOf(input);
  if (bytes.length < F.PACK_HEADER_BYTES) throw corrupt('pack header truncated');
  const view = viewOf(bytes);
  checkMagic(bytes, F.MAGIC.PACK);
  if (view.getUint16(4, true) !== F.FORMAT_VERSION.PACK) throw corrupt('unsupported pack format');
  const flags = view.getUint16(6, true);
  const header = {
    formatVersion: view.getUint16(4, true),
    flags,
    complete: (flags & F.PACK_FLAG.COMPLETE) !== 0,
    hasCatalog: (flags & F.PACK_FLAG.HAS_CATALOG) !== 0,
    poetCount: view.getUint32(8, true),
    dataVersion: view.getUint32(12, true),
    indexOffset: view.getUint32(16, true),
    catalogOffset: view.getUint32(20, true),
    catalogBytes: view.getUint32(24, true),
    poemCount: view.getUint32(28, true),
  };
  checkVersion(header.dataVersion, expectedVersion);
  header.headBytes = header.indexOffset + header.poetCount * F.PACK_INDEX_ENTRY_BYTES;
  return header;
}

/** Header plus binary-searchable index. Pass at least header.headBytes bytes from the file start. */
function decodePackHead(input, options) {
  const bytes = bytesOf(input);
  const header = decodePackHeader(bytes, options);
  if (bytes.length < header.headBytes) throw corrupt('pack index truncated');
  const view = viewOf(bytes);
  const n = header.poetCount;
  const at = (i, field) => view.getUint32(header.indexOffset + i * F.PACK_INDEX_ENTRY_BYTES + field * 4, true);
  header.find = function (poetIdHash) {
    let lo = 0;
    let hi = n - 1;
    const target = poetIdHash >>> 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const h = at(mid, 0);
      if (h === target) return { frameOffset: at(mid, 1), frameBytes: at(mid, 2), rawBytes: at(mid, 3) };
      if (h < target) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  };
  header.hashes = function () {
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = at(i, 0);
    return out;
  };
  return header;
}

/**
 * Columnar catalog. `text` is all titles concatenated; title k is
 * text.slice(textOffsets[k], textOffsets[k + 1]) (UTF-16 offsets), so a whole-catalog
 * substring search is one indexOf loop plus a binary search back to k.
 */
function decodeCatalog(input) {
  const bytes = bytesOf(input);
  const view = viewOf(bytes);
  checkMagic(bytes, F.MAGIC.CATALOG);
  const count = view.getUint32(8, true);
  const titlesBytes = view.getUint32(12, true);
  const L = F.catalogLayout(count);
  const poetIndex = new Uint16Array(count);
  const poemIndex = new Uint16Array(count);
  const cipaiId = new Uint16Array(count);
  const genreForm = new Uint8Array(count);
  const flags = new Uint8Array(count);
  const byteOffsets = new Uint32Array(count + 1);
  for (let k = 0; k < count; k++) {
    const at = L.refs + k * F.CATALOG_REF_BYTES;
    poetIndex[k] = view.getUint16(at, true);
    poemIndex[k] = view.getUint16(at + 2, true);
    cipaiId[k] = view.getUint16(at + 4, true);
    genreForm[k] = bytes[at + 6];
    flags[k] = bytes[at + 7];
    byteOffsets[k] = view.getUint32(at + 8, true);
  }
  byteOffsets[count] = titlesBytes;

  const textOffsets = new Uint32Array(count + 1);
  let text = '';
  const parts = [];
  let chars = 0;
  for (let k = 0; k < count; k++) {
    const s = utf8.decode(bytes, L.titles + byteOffsets[k], L.titles + byteOffsets[k + 1]);
    textOffsets[k] = chars;
    chars += s.length;
    parts.push(s);
    if (parts.length >= 4096) {
      text += parts.join('');
      parts.length = 0;
    }
  }
  text += parts.join('');
  textOffsets[count] = chars;

  function titleAt(k) {
    return text.slice(textOffsets[k], textOffsets[k + 1]);
  }
  function refAt(k) {
    const gf = F.unpackGenreForm(genreForm[k]);
    return {
      poetIndex: poetIndex[k],
      poemIndex: poemIndex[k],
      cipaiId: cipaiId[k],
      genre: gf.genre,
      form: gf.form,
      flags: flags[k],
      title: titleAt(k),
    };
  }
  function refIndexAtChar(pos) {
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (textOffsets[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  return { count, poetIndex, poemIndex, cipaiId, genreForm, flags, text, textOffsets, titleAt, refAt, refIndexAtChar };
}

/** @returns {import('../types/contracts').PoetFrame} */
function decodePoetFrame(input) {
  const frame = JSON.parse(utf8.decode(bytesOf(input)));
  if (frame.v !== F.FORMAT_VERSION.POET_FRAME || !Array.isArray(frame.poems)) throw corrupt('bad poet frame');
  return frame;
}

module.exports = {
  parseStars,
  parseBios,
  parseSearchMeta,
  decodePackHeader,
  decodePackHead,
  decodeCatalog,
  decodePoetFrame,
};
