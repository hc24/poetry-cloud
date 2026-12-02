// Writers for every binary format in docs/contracts.md. Offsets come from shared/formats.js.
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { constants, formats } from './contracts.mjs';
import { firstClause } from './classify.mjs';

const { GENRE, NO_CIPAI, DATA_VERSION } = constants;
const F = formats;

export const ZSTD_LEVEL = 19;

export function zstd(buf) {
  return zlib.zstdCompressSync(buf, {
    params: {
      [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL,
      [zlib.constants.ZSTD_c_contentSizeFlag]: 1,
      [zlib.constants.ZSTD_c_checksumFlag]: 0,
    },
    pledgedSrcSize: buf.length,
  });
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function writeMagic(view, offset, magic) {
  for (let i = 0; i < 4; i++) view.setUint8(offset + i, magic.charCodeAt(i));
}

export function encodeStars(poets) {
  const N = poets.length;
  for (const p of poets) if (p.name.includes('\n')) throw new Error(`newline in poet name ${JSON.stringify(p.name)}`);
  const names = Buffer.from(poets.map((p) => p.name).join('\n'), 'utf8');
  const overrides = poets.filter((p) => p.hashOverridden);
  const L = F.starsLayout(N, overrides.length);
  const buf = Buffer.alloc(L.names + names.length);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  writeMagic(view, 0, F.MAGIC.STARS);
  view.setUint16(4, F.FORMAT_VERSION.STARS, true);
  view.setUint32(8, N, true);
  view.setUint32(12, DATA_VERSION, true);
  view.setUint32(16, names.length, true);
  view.setUint32(20, overrides.length, true);
  for (let i = 0; i < N; i++) {
    const p = poets[i];
    view.setUint32(L.poemCounts + i * 4, p.poems.length, true);
    view.setUint8(L.dynasty + i, p.dynasty);
    view.setUint8(L.flags + i, p.flags);
  }
  overrides.forEach((p, k) => {
    view.setUint32(L.overrides + k * 8, p.index, true);
    view.setUint32(L.overrides + k * 8 + 4, p.hash, true);
  });
  names.copy(buf, L.names);
  return buf;
}

export function encodeBios(poets) {
  const N = poets.length;
  const bios = poets.map((p) => Buffer.from(p.bio || '', 'utf8'));
  const total = bios.reduce((s, b) => s + b.length, 0);
  const L = F.biosLayout(N);
  const buf = Buffer.alloc(L.blob + total);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  writeMagic(view, 0, F.MAGIC.BIOS);
  view.setUint16(4, F.FORMAT_VERSION.BIOS, true);
  view.setUint32(8, N, true);
  view.setUint32(12, DATA_VERSION, true);
  let o = 0;
  for (let i = 0; i < N; i++) {
    view.setUint32(L.offsets + i * 4, o, true);
    bios[i].copy(buf, L.blob + o);
    o += bios[i].length;
  }
  view.setUint32(L.offsets + N * 4, o, true);
  return buf;
}

function poemJson(p) {
  const o = { i: p.index, t: p.title, p: p.paragraphs, g: p.genre, f: p.form };
  if (p.genre === GENRE.CI && p.cipai) o.r = p.cipai;
  if (p.prologue) o.pr = p.prologue;
  if (p.flags) o.fl = p.flags;
  return o;
}

export function encodeFrame(poet, poems, complete) {
  const json = JSON.stringify({
    v: F.FORMAT_VERSION.POET_FRAME,
    id: F.poetIdFromHash(poet.hash),
    n: poet.name,
    d: poet.dynasty,
    complete,
    poems: poems.map(poemJson),
  });
  const raw = Buffer.from(json, 'utf8');
  return { raw, compressed: zstd(raw) };
}

export function catalogTitle(p) {
  if (p.genre === GENRE.CI && p.cipai) {
    const head = firstClause(p.paragraphs);
    return head ? `${p.cipai}·${head}` : p.cipai;
  }
  return p.title;
}

// refs: [{ poetIndex, poemIndex, cipaiId, genre, form, flags, title }]
export function encodeCatalog(refs) {
  refs = refs.slice().sort((a, b) => a.poetIndex - b.poetIndex || a.poemIndex - b.poemIndex);
  const titles = refs.map((r) => Buffer.from(r.title, 'utf8'));
  const titlesBytes = titles.reduce((s, b) => s + b.length, 0);
  const L = F.catalogLayout(refs.length);
  const buf = Buffer.alloc(L.titles + titlesBytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  writeMagic(view, 0, F.MAGIC.CATALOG);
  view.setUint16(4, F.FORMAT_VERSION.CATALOG, true);
  view.setUint32(8, refs.length, true);
  view.setUint32(12, titlesBytes, true);
  let o = 0;
  refs.forEach((r, k) => {
    const at = L.refs + k * F.CATALOG_REF_BYTES;
    view.setUint16(at, r.poetIndex, true);
    view.setUint16(at + 2, r.poemIndex, true);
    view.setUint16(at + 4, r.cipaiId, true);
    view.setUint8(at + 6, F.packGenreForm(r.genre, r.form));
    view.setUint8(at + 7, r.flags);
    view.setUint32(at + 8, o, true);
    titles[k].copy(buf, L.titles + o);
    o += titles[k].length;
  });
  return buf;
}

// entries: [{ hash, frame: { raw, compressed } }] in the order frames are laid out.
export function encodePack(entries, { complete, catalog, poemCount }) {
  const count = entries.length;
  const indexBytes = count * F.PACK_INDEX_ENTRY_BYTES;
  const framesBytes = entries.reduce((s, e) => s + e.frame.compressed.length, 0);
  const catalogZ = catalog ? zstd(catalog) : null;
  const total = F.PACK_HEADER_BYTES + indexBytes + framesBytes + (catalogZ ? catalogZ.length : 0);
  const buf = Buffer.alloc(total);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  writeMagic(view, 0, F.MAGIC.PACK);
  view.setUint16(4, F.FORMAT_VERSION.PACK, true);
  view.setUint16(6, (catalogZ ? F.PACK_FLAG.HAS_CATALOG : 0) | (complete ? F.PACK_FLAG.COMPLETE : 0), true);
  view.setUint32(8, count, true);
  view.setUint32(12, DATA_VERSION, true);
  view.setUint32(16, F.PACK_HEADER_BYTES, true);
  view.setUint32(28, poemCount, true);

  let o = F.PACK_HEADER_BYTES + indexBytes;
  const index = [];
  for (const e of entries) {
    e.frame.compressed.copy(buf, o);
    index.push({ hash: e.hash, offset: o, bytes: e.frame.compressed.length, raw: e.frame.raw.length });
    o += e.frame.compressed.length;
  }
  index.sort((a, b) => a.hash - b.hash);
  index.forEach((it, i) => {
    const at = F.packIndexEntryOffset(i);
    view.setUint32(at, it.hash, true);
    view.setUint32(at + 4, it.offset, true);
    view.setUint32(at + 8, it.bytes, true);
    view.setUint32(at + 12, it.raw, true);
  });
  if (catalogZ) {
    view.setUint32(20, o, true);
    view.setUint32(24, catalogZ.length, true);
    catalogZ.copy(buf, o);
  }
  return buf;
}

export function refFor(poet, poem, cipaiIds) {
  return {
    poetIndex: poet.index,
    poemIndex: poem.index,
    cipaiId: poem.genre === GENRE.CI && poem.cipai ? cipaiIds.get(poem.cipai) : NO_CIPAI,
    genre: poem.genre,
    form: poem.form,
    flags: poem.flags,
    title: catalogTitle(poem),
  };
}

// Embedded files ship as JS modules holding base64, because the WeChat package
// uploader silently drops unknown suffixes such as .bin / .zst.
export function toJsModule(buf) {
  return `module.exports=${JSON.stringify(buf.toString('base64'))};\n`;
}
