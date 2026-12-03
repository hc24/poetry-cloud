// Poet relation edges (subpackage, loaded with require.async): binary layout, decoder and lookup.
// The pipeline writes the data (pipeline/src/relations/runtime.mjs); contract: docs/contracts.md section 13.
//   header 8 bytes: u8 version, u8 reserved, u16 poetCount, u16 edgeCount, u16 reserved   (little endian)
//   edgeCount x 6 bytes: u16 a, u16 b (a < b, poetIndex), u8 typeMask, u8 weight 1..100; sorted by (a, b)

const FORMAT_VERSION = 1;
const HEADER_BYTES = 8;
const EDGE_BYTES = 6;

// Type bits; REL_ORDER is the display priority of a pair that has several types.
const REL = { TEACH: 1, FRIEND: 2, CHANT: 4, KIN: 8, COLLEAGUE: 16, RIVAL: 32 };
const REL_ORDER = [REL.TEACH, REL.KIN, REL.CHANT, REL.FRIEND, REL.COLLEAGUE, REL.RIVAL];
// Chip text on the poet sheet: 师承 友 唱和 亲属 同僚 对手.
const REL_CHIPS = { 1: '师', 2: '友', 4: '唱和', 8: '亲', 16: '僚', 32: '敌' };
// Soft pastel line colours (rgb 0..1) so lines never outshine the stars.
const REL_COLORS = { 1: [1, 0.82, 0.55], 2: [0.62, 0.8, 1], 4: [0.8, 0.7, 1], 8: [1, 0.7, 0.78], 16: [0.62, 0.92, 0.82], 32: [0.95, 0.62, 0.55] };

const primaryType = (mask) => REL_ORDER.find((bit) => mask & bit) || 0;
const chipText = (mask) => REL_CHIPS[primaryType(mask)] || '';

function decodeEdges(bytes) {
  if (bytes.length < HEADER_BYTES) throw new Error('relations: truncated header');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint8(0) !== FORMAT_VERSION) throw new Error(`relations: unsupported version ${dv.getUint8(0)}`);
  const count = dv.getUint16(4, true);
  if (bytes.length !== HEADER_BYTES + count * EDGE_BYTES) throw new Error('relations: size does not match edge count');
  const out = { poetCount: dv.getUint16(2, true), count, a: new Uint16Array(count), b: new Uint16Array(count), mask: new Uint8Array(count), weight: new Uint8Array(count) };
  for (let i = 0, o = HEADER_BYTES; i < count; i++, o += EDGE_BYTES) {
    out.a[i] = dv.getUint16(o, true);
    out.b[i] = dv.getUint16(o + 2, true);
    out.mask[i] = dv.getUint8(o + 4);
    out.weight[i] = dv.getUint8(o + 5);
  }
  return out;
}

/**
 * Adjacency over decoded edges. `neighbors(i)` is `{ to, mask, weight, chip, rgb }[]`, strongest first:
 * `chip` is the word for the sheet, `rgb` the line colour.
 */
function createIndex(edges) {
  const lists = new Map();
  const push = (from, to, mask, weight) => {
    if (!lists.has(from)) lists.set(from, []);
    lists.get(from).push({ to, mask, weight, chip: chipText(mask), rgb: REL_COLORS[primaryType(mask)] });
  };
  for (let k = 0; k < edges.count; k++) {
    push(edges.a[k], edges.b[k], edges.mask[k], edges.weight[k]);
    push(edges.b[k], edges.a[k], edges.mask[k], edges.weight[k]);
  }
  for (const list of lists.values()) list.sort((x, y) => y.weight - x.weight || x.to - y.to);
  const none = [];
  return { poetCount: edges.poetCount, edgeCount: edges.count, neighbors: (i) => lists.get(i) || none };
}

/** The index for the built data (`relations.js`, base64 of zstd); `decode` turns base64 into bytes and `decompress` undoes zstd. */
function loadIndex(base64ToBytes, decompress) {
  return createIndex(decodeEdges(decompress(base64ToBytes(require('./relations.js')))));
}

module.exports = { FORMAT_VERSION, HEADER_BYTES, EDGE_BYTES, REL, REL_ORDER, REL_CHIPS, REL_COLORS, primaryType, chipText, decodeEdges, createIndex, loadIndex };
