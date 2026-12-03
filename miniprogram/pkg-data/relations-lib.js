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
 * `chip` is the word for the sheet, `rgb` the line colour; `links(i, stars)` is the line geometry (buildLinks).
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
  return { poetCount: edges.poetCount, edgeCount: edges.count, neighbors: (i) => lists.get(i) || none, links: (i, stars) => buildLinks(i, lists.get(i) || none, stars) };
}

// Line geometry (kept here, not in the main package): soft ribbons, SEGMENTS quads per arc, STRIDE floats per vertex:
// pos 3, other end of the segment 3, rgb 3, (t along the arc, weight) 2, (dynasty of both ends) 2, (side, along) 2.
const MAX_LINKS = 24;
const SEGMENTS = 12;
const VERTS_PER_SEGMENT = 6;
const STRIDE = 15;
const DEFAULT_RGB = [0.8, 0.85, 1];

/** Writes one arc at `o`; points are [x, y, z, dynasty]. Returns the new offset. */
function writeArc(out, o, from, to, rgb, weight, side) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, to[1] - from[1], dz) || 1;
  const pl = Math.hypot(dx, dz) || 1;
  // Control point: sideways in the galaxy plane and a little up, so arcs never lie on the straight line.
  const bend = len * 0.1 * side;
  const c = [(from[0] + to[0]) / 2 - (dz / pl) * bend, (from[1] + to[1]) / 2 + len * 0.05, (from[2] + to[2]) / 2 + (dx / pl) * bend];
  const point = (s) => {
    const t = s / SEGMENTS;
    const u = 1 - t;
    return [0, 1, 2].map((k) => u * u * from[k] + 2 * u * t * c[k] + t * t * to[k]).concat(t);
  };
  const put = (p, other, sideSign, along) => {
    out.set([p[0], p[1], p[2], other[0], other[1], other[2], rgb[0], rgb[1], rgb[2], p[3], weight, from[3], to[3], sideSign, along], o);
    o += STRIDE;
  };
  let prev = point(0);
  for (let s = 1; s <= SEGMENTS; s++) {
    const cur = point(s);
    // Two triangles per segment: (start, -1) (start, +1) (end, -1) and (end, -1) (start, +1) (end, +1).
    put(prev, cur, -1, 1);
    put(prev, cur, 1, 1);
    put(cur, prev, -1, -1);
    put(cur, prev, -1, -1);
    put(prev, cur, 1, 1);
    put(cur, prev, 1, -1);
    prev = cur;
  }
  return o;
}

/**
 * Vertices of the arcs from star `from` to its strongest neighbours, plus the star indices to halo.
 * @param {{ to: number, rgb?: number[], weight: number }[]} list  from index.neighbors(from)
 * @param {{ count: number, positions: Float32Array, dynasty: Uint8Array }} stars
 * @returns {{ vertices: Float32Array, halo: number[] } | null}
 */
function buildLinks(from, list, stars) {
  const shown = list.filter((l) => l.to >= 0 && l.to < stars.count && l.to !== from).slice(0, MAX_LINKS);
  if (!shown.length || from < 0 || from >= stars.count) return null;
  const at = (i) => [stars.positions[i * 3], stars.positions[i * 3 + 1], stars.positions[i * 3 + 2], stars.dynasty[i]];
  const maxW = Math.max(...shown.map((l) => l.weight || 1));
  const vertices = new Float32Array(shown.length * SEGMENTS * VERTS_PER_SEGMENT * STRIDE);
  let o = 0;
  shown.forEach((l, k) => {
    o = writeArc(vertices, o, at(from), at(l.to), l.rgb || DEFAULT_RGB, Math.max(0.15, (l.weight || 1) / maxW), (k + from + l.to) % 2 ? 1 : -1);
  });
  return { vertices, halo: shown.map((l) => l.to) };
}

/** Short fingerprint of the decoded data (FNV-1a, 6 hex digits): the same edges give the same text on every machine. */
function dataHash(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return `00000000${h.toString(16)}`.slice(-8, -2);
}

/** The index for `relations.js` (committed, base64 of zstd); `base64ToBytes` and `decompress` come from the main package. */
function loadIndex(base64ToBytes, decompress) {
  const bytes = decompress(base64ToBytes(require('./relations.js')));
  return Object.assign(createIndex(decodeEdges(bytes)), { hash: dataHash(bytes) });
}

module.exports = { MAX_LINKS, SEGMENTS, VERTS_PER_SEGMENT, STRIDE, buildLinks, FORMAT_VERSION, HEADER_BYTES, EDGE_BYTES, REL, REL_ORDER, REL_CHIPS, REL_COLORS, primaryType, chipText, decodeEdges, createIndex, loadIndex, dataHash };
