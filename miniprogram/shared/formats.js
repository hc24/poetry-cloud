// Binary layouts for every data file. Writers (pipeline) and readers (mini program)
// must compute offsets with these functions only. All integers are little-endian,
// all text is UTF-8, every typed-array section starts on a 4-byte boundary.
// Prose version: docs/contracts.md sections 2-5.

const { dynastyByCode } = require('./constants');

const MAGIC = {
  STARS: 'SYXT',
  BIOS: 'SYBI',
  PACK: 'SYPK',
  CATALOG: 'SYML',
};

const FORMAT_VERSION = {
  STARS: 1,
  BIOS: 1,
  PACK: 1,
  CATALOG: 1,
  POET_FRAME: 1,
  SEARCH_META: 1,
};

const STARS_HEADER_BYTES = 32;
const BIOS_HEADER_BYTES = 16;
const PACK_HEADER_BYTES = 32;
const PACK_INDEX_ENTRY_BYTES = 16;
const CATALOG_HEADER_BYTES = 16;
const CATALOG_REF_BYTES = 12;

const PACK_FLAG = {
  HAS_CATALOG: 1 << 0,
  COMPLETE: 1 << 1, // every frame lists all poems of its poet
};

function align4(n) {
  return (n + 3) & ~3;
}

// stars.bin (after zstd decompression). Columns in this exact order.
// count = N poets, sorted by poemCount desc, then dynasty asc, then name by code point.
function starsLayout(count) {
  const N = count;
  let o = STARS_HEADER_BYTES;
  const take = (bytes) => {
    const at = o;
    o = align4(o + bytes);
    return at;
  };
  const layout = {
    positions: take(N * 3 * 4), // Float32 x,y,z world units, Y up, disk in XZ plane
    sizes: take(N * 4), // Float32 relative magnitude
    seeds: take(N * 4), // Float32 in [0,1)
    poemCounts: take(N * 4), // Uint32
    poetIdHash: take(N * 4), // Uint32, see poetIdFromHash
    frameBytes: take(N * 4), // Uint32 compressed size of the poet frame (single file size)
    dynasty: take(N), // Uint8 dynasty code
    flags: take(N), // Uint8 POET_FLAG bits
    nameOffsets: take((N + 1) * 4), // Uint32 offsets into names blob, relative to names start
  };
  layout.names = o; // UTF-8 blob, length = nameOffsets[N]
  return layout;
}

// stars.bin header (32 bytes):
//  0 magic[4] 'SYXT' | 4 u16 formatVersion | 6 u16 reserved
//  8 u32 count | 12 u32 dataVersion | 16 u32 namesBytes | 20..31 reserved (0)

// bios.bin (after zstd decompression):
//  header 16 bytes: 0 magic 'SYBI' | 4 u16 formatVersion | 6 u16 reserved | 8 u32 count | 12 u32 dataVersion
//  then Uint32 offsets[count + 1] relative to blob start, then UTF-8 blob.
//  Poet i has no bio when offsets[i] === offsets[i + 1]. count equals the stars count, same order.
function biosLayout(count) {
  const offsets = BIOS_HEADER_BYTES;
  return { offsets, blob: offsets + (count + 1) * 4 };
}

// Pack file (.bin, NOT compressed as a whole):
//  header 32 bytes:
//   0 magic 'SYPK' | 4 u16 formatVersion | 6 u16 PACK_FLAG bits
//   8 u32 poetCount | 12 u32 dataVersion | 16 u32 indexOffset (= 32)
//   20 u32 catalogOffset (0 if none) | 24 u32 catalogBytes | 28 u32 poemCount
//  index: poetCount entries x 16 bytes, sorted by poetIdHash asc (binary-searchable):
//   u32 poetIdHash | u32 frameOffset (absolute in file) | u32 frameBytes | u32 rawBytes
//  frames: one independent zstd frame per poet (content = PoetFrame JSON, UTF-8)
//  catalog: one zstd frame (content = catalog binary, below), at catalogOffset
function packIndexEntryOffset(i) {
  return PACK_HEADER_BYTES + i * PACK_INDEX_ENTRY_BYTES;
}

// Catalog (after zstd decompression):
//  header 16 bytes: 0 magic 'SYML' | 4 u16 formatVersion | 6 u16 reserved | 8 u32 refCount | 12 u32 titlesBytes
//  refs: refCount x 12 bytes, sorted by (poetIndex, poemIndex):
//   0 u16 poetIndex | 2 u16 poemIndex | 4 u16 cipaiId (NO_CIPAI if none)
//   6 u8 (genre << 4) | form | 7 u8 POEM_FLAG bits | 8 u32 titleOffset (relative to titles start)
//  titles: UTF-8 blob; title k spans [titleOffset_k, titleOffset_{k+1}) and the last one ends at titlesBytes.
function catalogLayout(refCount) {
  const refs = CATALOG_HEADER_BYTES;
  return { refs, titles: refs + refCount * CATALOG_REF_BYTES };
}

function packGenreForm(genre, form) {
  return ((genre & 0x0f) << 4) | (form & 0x0f);
}

function unpackGenreForm(byte) {
  return { genre: (byte >> 4) & 0x0f, form: byte & 0x0f };
}

// poetId is the opaque, URL-safe, version-stable id of a poet: base36 of a u32 hash,
// left-padded to 7 chars. The hash is computed by the pipeline (FNV-1a 32 over the
// poet identity key); clients only convert between the two representations.
function poetIdFromHash(hash) {
  return (hash >>> 0).toString(36).padStart(7, '0');
}

function hashFromPoetId(poetId) {
  return parseInt(poetId, 36) >>> 0;
}

// Relative to `${POETRY_BASE_URL}/v${dataVersion}/`.
function singlePoetPath(dynastyCode, poetId) {
  const d = dynastyByCode(dynastyCode);
  if (!d) throw new Error(`unknown dynasty code ${dynastyCode}`);
  return `poets/${d.slug}/${poetId}.zst`;
}

function dataBaseUrl(baseUrl, dataVersion) {
  return `${baseUrl.replace(/\/+$/, '')}/v${dataVersion}/`;
}

module.exports = {
  MAGIC,
  FORMAT_VERSION,
  STARS_HEADER_BYTES,
  BIOS_HEADER_BYTES,
  PACK_HEADER_BYTES,
  PACK_INDEX_ENTRY_BYTES,
  CATALOG_HEADER_BYTES,
  CATALOG_REF_BYTES,
  PACK_FLAG,
  align4,
  starsLayout,
  biosLayout,
  packIndexEntryOffset,
  catalogLayout,
  packGenreForm,
  unpackGenreForm,
  poetIdFromHash,
  hashFromPoetId,
  singlePoetPath,
  dataBaseUrl,
};
