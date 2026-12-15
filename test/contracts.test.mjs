// Contract self-checks. Every lane must keep these green.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const require = createRequire(import.meta.url);
const C = require('../miniprogram/shared/constants.js');
const F = require('../miniprogram/shared/formats.js');

const readJson = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

test('dynasty codes are contiguous and slugs unique', () => {
  C.DYNASTIES.forEach((d, i) => assert.equal(d.code, i));
  assert.equal(new Set(C.DYNASTIES.map((d) => d.slug)).size, C.DYNASTIES.length);
  for (const d of C.DYNASTIES) {
    assert.equal(C.dynastyBySlug(d.slug), d);
    assert.match(d.color, /^#[0-9a-f]{6}$/);
  }
});

test('genre and form codes fit in a nibble', () => {
  for (const v of Object.values(C.GENRE)) assert.ok(v >= 0 && v < 16);
  for (const v of Object.values(C.FORM)) assert.ok(v >= 0 && v < 16);
  for (const g of Object.values(C.GENRE)) {
    for (const f of Object.values(C.FORM)) {
      assert.deepEqual(F.unpackGenreForm(F.packGenreForm(g, f)), { genre: g, form: f });
    }
  }
  assert.equal(Object.keys(C.FORM_NAMES).length, Object.keys(C.FORM).length);
  assert.equal(Object.keys(C.GENRE_NAMES).length, Object.keys(C.GENRE).length);
});

test('flag bits fit in a byte and do not overlap', () => {
  for (const flags of [C.POET_FLAG, C.POEM_FLAG]) {
    const values = Object.values(flags);
    assert.equal(values.reduce((a, b) => a | b, 0), values.reduce((a, b) => a + b, 0));
    for (const v of values) assert.ok(v > 0 && v < 256);
  }
});

test('stars layout: sections in order and 4-byte aligned', () => {
  for (const n of [1, 2, 3, 13441, 65535]) {
    for (const overrides of [0, 3]) {
      const L = F.starsLayout(n, overrides);
      const order = ['poemCounts', 'dynasty', 'flags', 'overrides', 'names'];
      let prev = F.STARS_HEADER_BYTES - 1;
      for (const key of order) {
        assert.equal(L[key] % 4, 0, `${key} aligned for n=${n}`);
        assert.ok(L[key] >= prev, `${key} after previous for n=${n}`);
        prev = L[key];
      }
      assert.equal(L.poemCounts, F.STARS_HEADER_BYTES);
      assert.equal(L.dynasty - L.poemCounts, n * 4);
      assert.ok(L.flags - L.dynasty >= n);
      assert.equal(L.names - L.overrides, overrides * 8);
    }
  }
});

test('shared layout is deterministic and inside the galaxy', () => {
  const Lay = require('../miniprogram/shared/layout.js');
  assert.equal(Lay.fnv1a32(''), 0x811c9dc5);
  assert.equal(Lay.fnv1a32('a'), 0xe40c292c);
  const a = Lay.layoutStar(Lay.fnv1a32('李白'), 2, 1207, C.POET_FLAG.FAMOUS);
  const b = Lay.layoutStar(Lay.fnv1a32('李白'), 2, 1207, C.POET_FLAG.FAMOUS);
  assert.deepEqual(a, b);
  for (let d = 0; d < C.DYNASTIES.length; d++) {
    for (let k = 0; k < 200; k++) {
      const s = Lay.layoutStar(Lay.fnv1a32(`p${d}-${k}`), d, k, 0);
      assert.ok(Math.hypot(s.x, s.z) < Lay.GALAXY_RADIUS + 10);
      assert.ok(s.size >= 1.2 && s.size <= 20 && s.seed >= 0 && s.seed < 1);
    }
  }
  assert.equal(Lay.starSize(0, false), 1.4);
  assert.ok(Math.abs(Lay.starSize(9416, false) - 7.34) < 0.01);
});

test('utf8 round trip', () => {
  const U = require('../miniprogram/shared/utf8.js');
  for (const s of ['', 'abc', '诗云宇宙', '𠀀𪚥 mixed 字', '床前明月光，疑是地上霜。']) {
    const bytes = U.encode(s);
    assert.deepEqual(Buffer.from(bytes), Buffer.from(s, 'utf8'));
    assert.equal(U.decode(bytes), s);
  }
});

test('bios, pack and catalog layouts', () => {
  assert.deepEqual(F.biosLayout(10), { offsets: 16, blob: 16 + 11 * 4 });
  assert.equal(F.packIndexEntryOffset(0), 32);
  assert.equal(F.packIndexEntryOffset(3), 32 + 48);
  assert.deepEqual(F.catalogLayout(5), { refs: 16, titles: 16 + 60 });
  for (const m of Object.values(F.MAGIC)) assert.equal(Buffer.byteLength(m), 4);
});

test('poetId <-> hash round trip and path building', () => {
  for (const h of [0, 1, 36, 0x7fffffff, 0xffffffff]) {
    const id = F.poetIdFromHash(h);
    assert.match(id, /^[0-9a-z]{7}$/);
    assert.equal(F.hashFromPoetId(id), h >>> 0);
  }
  assert.equal(F.singlePoetPath(2, '0000abc'), 'poets/tang/0000abc.zst');
  assert.throws(() => F.singlePoetPath(9, '0000abc'));
  assert.equal(F.dataBaseUrl('https://x.cn/poetry/', 1), 'https://x.cn/poetry/v1/');
});

test('example manifest matches the schema and the constants', () => {
  const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
  addFormats(ajv);
  const validate = ajv.compile(readJson('../pipeline/schema/manifest.schema.json'));
  const manifest = readJson('../docs/examples/manifest.example.json');
  assert.ok(validate(manifest), JSON.stringify(validate.errors, null, 2));
  assert.equal(manifest.dataVersion, C.DATA_VERSION);
  for (const p of manifest.packs) {
    if (p.kind === 'dynasty') {
      const d = C.dynastyByCode(p.dynasty);
      assert.equal(p.id, C.PACK_IDS.dynasty(d.slug));
      assert.equal(p.path, `packs/dynasty/${d.slug}.bin`);
    }
  }
  const bad = { ...manifest, packs: [{ ...manifest.packs[0], complete: true }] };
  assert.equal(validate(bad), false, 'selected pack must be incomplete');
});

test('source lock pins a full commit sha', () => {
  const lock = readJson('../pipeline/source.lock.json');
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.ok(lock.rawBase.includes(lock.commit));
});

test('repository contains no poem data or large files', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const forbidden = files.filter((f) => /\.(bin|zst)$/.test(f) || f.startsWith('dist/') || f.includes('/.cache/'));
  assert.deepEqual(forbidden, [], 'data files must not be committed');
  const big = execFileSync('git', ['ls-files', '-s', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split('\t');
      const size = Number(execFileSync('git', ['cat-file', '-s', meta.split(' ')[1]], { encoding: 'utf8' }));
      return { path, size };
    })
    // brand/ holds the mini program avatar (up to 2MB as required by the WeChat console); it is outside miniprogram/ and never ships in the package.
    .filter((f) => f.size > 512 * 1024 && !f.path.startsWith('brand/'));
  assert.deepEqual(big, [], 'no tracked file may exceed 512KB');
});
