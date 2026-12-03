// ESM bridge to the relation library of the pkg-data subpackage (types, decoder, lookup index) plus the encoder, which only the pipeline needs.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const shared = require('../../../miniprogram/pkg-data/relations-lib.js');

export const { REL, REL_ORDER, REL_CHIPS, FORMAT_VERSION, HEADER_BYTES, EDGE_BYTES, decodeEdges, createIndex, chipText, primaryType, dataHash } = shared;

// Names used in the curated file and in reports.
export const REL_NAMES = { [REL.TEACH]: '师承', [REL.FRIEND]: '友', [REL.CHANT]: '唱和', [REL.KIN]: '亲属', [REL.COLLEAGUE]: '同僚', [REL.RIVAL]: '对手' };
export const REL_BY_NAME = Object.fromEntries(Object.entries(REL_NAMES).map(([bit, name]) => [name, Number(bit)]));
export const typeNames = (mask) => REL_ORDER.filter((bit) => mask & bit).map((bit) => REL_NAMES[bit]);

/** @param {{ a: number, b: number, mask: number, weight: number }[]} edges a < b, unique pairs */
export function encodeEdges(edges, poetCount) {
  if (poetCount > 0xffff || edges.length > 0xffff) throw new Error('relations: poetCount and edge count must fit in u16');
  const sorted = edges.slice().sort((x, y) => x.a - y.a || x.b - y.b);
  const buf = new Uint8Array(HEADER_BYTES + sorted.length * EDGE_BYTES);
  const dv = new DataView(buf.buffer);
  dv.setUint8(0, FORMAT_VERSION);
  dv.setUint16(2, poetCount, true);
  dv.setUint16(4, sorted.length, true);
  let o = HEADER_BYTES;
  let prev = '';
  for (const e of sorted) {
    if (!(e.a < e.b) || e.b >= poetCount) throw new Error(`relations: bad edge ${e.a}-${e.b}`);
    if (`${e.a}-${e.b}` === prev) throw new Error(`relations: duplicate edge ${prev}`);
    if (!e.mask || e.mask > 63) throw new Error(`relations: bad type mask on ${e.a}-${e.b}`);
    prev = `${e.a}-${e.b}`;
    dv.setUint16(o, e.a, true);
    dv.setUint16(o + 2, e.b, true);
    dv.setUint8(o + 4, e.mask);
    dv.setUint8(o + 5, Math.max(1, Math.min(100, Math.round(e.weight))));
    o += EDGE_BYTES;
  }
  return buf;
}
