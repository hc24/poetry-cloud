// End-to-end tests of miniprogram/services against the real build output in dist/,
// served over HTTP with Range support. Skipped when `npm run build:data` has not run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createStaticServer } from '../preview/static-server.mjs';
import { createWxMock } from './support/wx-mock.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist', 'poetry');
const HAS_DATA = existsSync(join(DIST, `v${require('../miniprogram/shared/constants.js').DATA_VERSION}`, 'manifest.json'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const C = require('../miniprogram/shared/constants.js');
const loader = require('../miniprogram/data/loader.js');
const fzstd = require('../miniprogram/vendor/fzstd.js');
const { createOfflineStore } = require('../miniprogram/services/offlineStore.js');
const { createSearch } = require('../miniprogram/services/search.js');

let server;
let noRangeServer;
let baseUrl;
let noRangeUrl;
let stars;
let meta;
let selectedPack;
const tmpDirs = [];

function listen(srv) {
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${srv.address().port}/poetry`)));
}

function makeStore({ url = baseUrl, storage = new Map(), dir, chunk = 1024 * 1024, onRequest } = {}) {
  const userDataPath = dir || mkdtempSync(join(tmpdir(), 'syu-'));
  if (!dir) tmpDirs.push(userDataPath);
  const wx = createWxMock({ userDataPath, storage, onRequest });
  const store = createOfflineStore({
    wx,
    config: { POETRY_BASE_URL: url, DATA_VERSION: C.DATA_VERSION, SMALL_PACK_MAX_BYTES: 5 * 1024 * 1024, RANGE_CHUNK_BYTES: chunk, SINGLE_CACHE_LIMIT_BYTES: 30 * 1024 * 1024 },
    getStars: () => stars,
    getSelectedPack: async () => selectedPack,
    fzstd,
  });
  return { store, storage, userDataPath };
}

const indexOf = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);

before(async () => {
  if (!HAS_DATA) return;
  stars = loader.parseStars(fzstd.decompress(readFileSync(join(DIST, `v${C.DATA_VERSION}/embedded/stars.bin.zst`))));
  meta = loader.parseSearchMeta(fzstd.decompress(readFileSync(join(DIST, `v${C.DATA_VERSION}/embedded/search-meta.json.zst`))));
  selectedPack = new Uint8Array(readFileSync(join(DIST, `v${C.DATA_VERSION}/packs/famous-selected.bin`)));
  server = createStaticServer({ mounts: { '/poetry/': DIST } });
  noRangeServer = createStaticServer({ mounts: { '/poetry/': DIST }, ranges: false });
  baseUrl = await listen(server);
  noRangeUrl = await listen(noRangeServer);
});

after(() => {
  server && server.close();
  noRangeServer && noRangeServer.close();
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

test('no server: only the built-in selected pack, poets fall back to it', { skip }, async () => {
  const { store } = makeStore({ url: '' });
  await store.init();
  const packs = store.listPacks();
  assert.deepEqual(packs.map((p) => [p.id, p.status, p.builtin]), [['famous-selected', 'ready', true]]);
  await assert.rejects(store.getManifest(), { code: 'NO_SERVER' });
  const li = await store.getPoetPoems(indexOf('李白'));
  assert.equal(li.source, 'selected');
  assert.equal(li.complete, false);
  assert.ok(li.poems.some((p) => p.t === '静夜思'));
  const obscure = stars.count - 1;
  await assert.rejects(store.getPoetPoems(obscure), { code: 'NO_SERVER' });
});

test('downloads small (downloadFile) and large (Range) packs, verifies, reads by offset', { skip }, async () => {
  const requests = [];
  const { store } = makeStore({ onRequest: (o) => requests.push(o) });
  await store.init();
  const m = await store.getManifest();
  assert.equal(m.dataVersion, C.DATA_VERSION);
  const masks = [];
  store.on('dynastymask', (e) => masks.push(e.mask));

  await store.download('dynasty-wudai');
  await store.download('dynasty-tang');
  const tang = m.packs.find((p) => p.id === 'dynasty-tang');
  const ranged = requests.filter((r) => r.header && r.header.Range && r.url.endsWith('tang.bin'));
  assert.equal(ranged.length, Math.ceil(tang.bytes / (1024 * 1024)), 'tang fetched in 1MB Range chunks');
  assert.ok(requests.some((r) => r.filePath && r.url.endsWith('wudai.bin')), 'wudai fetched with downloadFile');

  const mask = store.readyDynastyMask();
  assert.equal(mask, (1 << 2) | (1 << 3));
  assert.equal(masks[masks.length - 1], mask);
  const li = await store.getPoetPoems(indexOf('李白'), { allowNetwork: false });
  assert.equal(li.source, 'pack');
  assert.equal(li.poems.length, stars.poemCounts[indexOf('李白')]);

  const usage = await store.storageUsage();
  assert.ok(usage.usedBytes >= tang.bytes && usage.quotaBytes === 200 * 1024 * 1024);

  await store.remove('dynasty-tang');
  assert.equal(store.listPacks().find((p) => p.id === 'dynasty-tang').status, 'none');
  assert.equal(store.readyDynastyMask(), 1 << 3);
});

test('single poet files: fetched on demand, cached, then served offline', { skip }, async () => {
  const requests = [];
  const { store } = makeStore({ onRequest: (o) => requests.push(o.url) });
  await store.init();
  const su = indexOf('苏轼');
  const first = await store.getPoetPoems(su);
  assert.equal(first.source, 'single');
  assert.equal(first.poems.length, stars.poemCounts[su]);
  const before = requests.length;
  const again = await store.getPoetPoems(su, { allowNetwork: false });
  assert.equal(again.source, 'single');
  assert.equal(requests.length, before, 'second read is local');

  const obscure = stars.count - 1;
  await assert.rejects(store.getPoetPoems(obscure, { allowNetwork: false }), { code: 'NETWORK' });
});

test('pause and resume a Range download across a restart', { skip }, async () => {
  const storage = new Map();
  const dir = mkdtempSync(join(tmpdir(), 'syu-'));
  tmpDirs.push(dir);
  let chunks = 0;
  let paused = false;
  const first = makeStore({
    storage,
    dir,
    onRequest: (o) => {
      if (o.header && o.header.Range) chunks++;
    },
  });
  await first.store.init();
  await first.store.getManifest();
  first.store.on('statechange', (s) => {
    if (s.id === 'dynasty-tang' && s.status === 'downloading' && s.bytesDone >= 2 * 1024 * 1024 && !paused) {
      paused = true;
      first.store.pause('dynasty-tang');
    }
  });
  await first.store.download('dynasty-tang');
  const state = first.store.listPacks().find((p) => p.id === 'dynasty-tang');
  assert.equal(state.status, 'paused');
  assert.ok(state.bytesDone > 0 && state.bytesDone < state.bytesTotal);

  const ranges = [];
  const second = makeStore({ storage, dir, onRequest: (o) => o.header && o.header.Range && ranges.push(o.header.Range) });
  await second.store.init();
  assert.equal(second.store.listPacks().find((p) => p.id === 'dynasty-tang').status, 'paused');
  await second.store.download('dynasty-tang');
  assert.equal(second.store.listPacks().find((p) => p.id === 'dynasty-tang').status, 'ready');
  assert.ok(ranges[0].startsWith(`bytes=${state.bytesDone}-`), `resumed at ${state.bytesDone}, got ${ranges[0]}`);
});

test('server without Range support falls back to a whole-file download', { skip }, async () => {
  const { store } = makeStore({ url: noRangeUrl });
  await store.init();
  await store.getManifest();
  await store.download('dynasty-yuan');
  assert.equal(store.listPacks().find((p) => p.id === 'dynasty-yuan').status, 'ready');
});

test('checksum mismatch deletes the file and reports CHECKSUM', { skip }, async () => {
  const { store } = makeStore();
  await store.init();
  const m = await store.getManifest();
  m.packs.find((p) => p.id === 'dynasty-qing').sha256 = '0'.repeat(64);
  await assert.rejects(store.download('dynasty-qing'), { code: 'CHECKSUM' });
  const s = store.listPacks().find((p) => p.id === 'dynasty-qing');
  assert.equal(s.status, 'error');
  assert.equal(s.error.code, 'CHECKSUM');
});

test('search: poets by name, alias and traditional input', { skip }, () => {
  const search = createSearch({ stars, meta, getCatalogs: async () => [], releaseCatalogs() {}, readyDynastyMask: () => 0 });
  const su = indexOf('苏轼');
  assert.equal(search.searchPoets('苏轼').items[0].poetIndex, su);
  assert.equal(search.searchPoets('蘇軾').items[0].poetIndex, su);
  const alias = search.searchPoets('东坡');
  assert.ok(alias.items.some((it) => it.poetIndex === su && it.matchedAlias));
  const li = search.searchPoets('李', { limit: 200 });
  assert.ok(li.total > 100);
  const prefix = li.items.map((it) => it.poetIndex).filter((i) => stars.nameAt(i) !== '李' && stars.nameAt(i).startsWith('李'));
  assert.deepEqual(prefix, prefix.slice().sort((a, b) => a - b), 'prefix matches sorted by poem count');
  const tangOnly = search.searchPoets('', { dynasties: [2], limit: 5 });
  assert.ok(tangOnly.items.every((it) => stars.dynasty[it.poetIndex] === 2));
  assert.equal(search.normalizeQuery(' 靜夜思 '), '静夜思');
});

test('search: poems over on-device catalogs with filters and dedup', { skip }, async () => {
  const { store } = makeStore();
  await store.init();
  await store.getManifest();

  const onlySelected = createSearch({ stars, meta, getCatalogs: () => store.getCatalogs(), releaseCatalogs: () => store.releaseCatalogs(), readyDynastyMask: () => store.readyDynastyMask() });
  const sel = await onlySelected.searchPoems('静夜思');
  assert.ok(sel.items.some((r) => r.poetIndex === indexOf('李白')));
  assert.ok(sel.missingDynasties.includes(2));
  const selAll = await onlySelected.searchPoems('', {}, { limit: 100000 });
  assert.equal(selAll.total, store.packEntries().find((p) => p.id === 'famous-selected').poems, 'only the selected pack is searched');

  await store.download('dynasty-tang');
  store.releaseCatalogs();
  const s = onlySelected;
  const jys = await s.searchPoems('静夜思', { dynasties: [2] });
  assert.equal(jys.missingDynasties.length, 0);
  const keys = jys.items.map((r) => `${r.poetIndex}:${r.poemIndex}`);
  assert.equal(new Set(keys).size, keys.length, 'selected + tang results are deduplicated');

  const browse = await s.searchPoems('', { dynasties: [2], genre: C.GENRE.SHI, forms: [C.FORM.QIJUE] }, { limit: 10 });
  const catalogs = await store.getCatalogs();
  const tangCat = catalogs.find((c) => c.packId === 'dynasty-tang').catalog;
  let expected = 0;
  for (let k = 0; k < tangCat.count; k++) if ((tangCat.genreForm[k] & 15) === C.FORM.QIJUE && tangCat.genreForm[k] >> 4 === C.GENRE.SHI) expected++;
  assert.equal(browse.total, expected, '唐 / 七言绝句 count equals the tang catalog');
  assert.equal(browse.items.length, 10);

  const shuidiao = meta.cipai.indexOf('水调歌头');
  const sd = await s.searchPoems('', { dynasties: [4], genre: C.GENRE.CI, cipaiId: shuidiao });
  assert.ok(sd.missingDynasties.includes(4), '宋 not downloaded is reported');
  assert.ok(sd.items.every((r) => r.cipaiId === shuidiao));
  assert.ok(s.listCipai('水调').some((c) => c.name === '水调歌头'));
});
