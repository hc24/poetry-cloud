// Smoke tests for mini program pages/components: WXML handler wiring, and page logic driven
// through a Node runtime shim against the real data and a local static server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createStaticServer } from '../preview/static-server.mjs';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime, wxmlHandlers, wxmlBalanced } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;
const MP = join(ROOT, 'miniprogram');
const HAS_DATA = existsSync(join(MP, 'data', 'stars.js')) && existsSync(join(ROOT, 'dist', 'poetry', 'v1', 'manifest.json'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const UNITS = ['pages/galaxy/index', 'pages/search/index', 'pages/offline/index', 'components/poet-sheet/index', 'components/offline-card/index'];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await wait(20);
  }
  return false;
}

test('every WXML handler exists and tags are balanced', () => {
  for (const unit of UNITS) {
    const wxml = readFileSync(join(MP, `${unit}.wxml`), 'utf8');
    assert.equal(wxmlBalanced(wxml), '', `${unit}.wxml balanced`);
    const src = readFileSync(join(MP, `${unit}.js`), 'utf8');
    for (const h of wxmlHandlers(wxml)) {
      assert.ok(new RegExp(`\\b${h}\\s*\\(`).test(src) || new RegExp(`\\b${h}\\s*:`).test(src), `${unit}: handler ${h} defined`);
    }
    const json = JSON.parse(readFileSync(join(MP, `${unit}.json`), 'utf8'));
    for (const p of Object.values(json.usingComponents || {})) assert.ok(existsSync(join(MP, `${p}.js`)), `${unit}: component ${p} exists`);
  }
  const app = JSON.parse(readFileSync(join(MP, 'app.json'), 'utf8'));
  for (const p of app.pages) assert.ok(UNITS.includes(p), `${p} covered`);
});

let server;
let rt;
let wxCalls;
let stars;
const dirs = [];

before(async () => {
  if (!HAS_DATA) return;
  server = createStaticServer({ mounts: { '/poetry/': join(ROOT, 'dist', 'poetry') } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'syu-pages-'));
  dirs.push(dir);
  wxCalls = [];
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 390, windowHeight: 844 }),
    showToast: (o) => wxCalls.push(['showToast', o]),
    showModal: (o) => {
      wxCalls.push(['showModal', o]);
      o.success && o.success({ confirm: false });
    },
    navigateTo: (o) => wxCalls.push(['navigateTo', o]),
    navigateBack: () => wxCalls.push(['navigateBack']),
    getNetworkType: (o) => o.success({ networkType: 'wifi' }),
    createSelectorQuery: () => ({
      select: () => ({ fields: () => ({ exec: (cb) => cb([{ node: { width: 0, height: 0, getContext: () => null }, width: 390, height: 844 }]) }) }),
    }),
  });
  rt = installRuntime(wx);
  require(join(MP, 'config.js')).POETRY_BASE_URL = `http://127.0.0.1:${server.address().port}/poetry`;
  stars = require(join(MP, 'data', 'index.js')).getStars();
});

after(() => {
  server && server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const indexOf = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);

test('galaxy page: onboarding, WebGL failure state, mode choice', { skip }, async () => {
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  assert.equal(page.data.showOnboarding, true);
  page.onReady();
  assert.equal(page.data.status, 'error');
  assert.match(page.data.errorMessage, /WebGL/);
  page.choosePoems();
  assert.equal(page.data.showOnboarding, false);
  assert.equal(require(join(MP, 'services/settings.js')).getSettings().mode, 'poems');
  assert.ok(wxCalls.some(([n, o]) => n === 'showModal' && /名家全作/.test(o.title)));
  page.goSearch();
  const nav = wxCalls.filter(([n]) => n === 'navigateTo').pop()[1];
  assert.equal(nav.url, '/pages/search/index');
  assert.equal(typeof nav.events.openPoet, 'function');
});

test('search page: poets, aliases, poems, filters, EventChannel result', { skip }, async () => {
  const emitted = [];
  const page = rt.loadPage(join(MP, 'pages/search/index.js'), { getOpenerEventChannel: () => ({ emit: (n, p) => emitted.push([n, p]) }) });
  page.onLoad({});
  assert.ok(page.data.items.length > 0, 'browse lists poets');
  assert.equal(page.data.items[0].title, stars.nameAt(0));

  page.setData({ query: '东坡' });
  page.run();
  assert.ok(page.data.items.some((it) => it.title === '苏轼' && it.alias), '东坡 finds 苏轼 by alias');

  page.switchTab({ currentTarget: { dataset: { tab: 'poems' } } });
  page.setData({ query: '静夜思' });
  page.run();
  assert.ok(await until(() => !page.data.loading));
  const hit = page.data.items.find((it) => it.sub.startsWith('李白'));
  assert.ok(hit, '静夜思 found in built-in selected pack');
  assert.ok(page.data.missing.length > 0, 'missing dynasties reported');

  page.chooseGenre({ currentTarget: { dataset: { code: 1 } } });
  page.toggleForm({ currentTarget: { dataset: { k: 1 } } });
  assert.ok(await until(() => !page.data.loading));
  assert.ok(page.data.items.every((it) => it.sub.endsWith('七言绝句')));

  page.openItem({ currentTarget: { dataset: { poet: hit.poetIndex, poem: hit.poemIndex } } });
  assert.deepEqual(emitted[0], ['openPoet', { poetIndex: hit.poetIndex, poemIndex: hit.poemIndex, from: 'search' }]);
  assert.ok(wxCalls.some(([n]) => n === 'navigateBack'));
  page.onUnload();
});

test('poet sheet: bio, poems, focus, paging, poets-only mode', { skip }, async () => {
  const settings = require(join(MP, 'services/settings.js'));
  settings.updateSettings({ mode: 'poems' });
  const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
  const li = indexOf('李白');
  const offline = require(join(MP, 'services/offlineStore.js')).getOfflineStore();
  await offline.init();
  const jys = (await offline.getPoetPoems(li)).poems.find((p) => p.t === '静夜思');

  sheet.setProp('focusPoemIndex', jys.i);
  sheet.setProp('poetIndex', li);
  assert.equal(sheet.data.open, true);
  assert.equal(sheet.data.name, '李白');
  assert.ok(await until(() => sheet.data.state === 'ready' && sheet.data.bio));
  assert.equal(sheet.data.poems[0].t, '静夜思', 'focused poem first');
  assert.equal(sheet.data.expanded[jys.i], true);
  assert.equal(sheet.data.poems.length, 30);
  sheet.loadMore();
  assert.equal(sheet.data.poems.length, 60);
  sheet.togglePoem({ currentTarget: { dataset: { i: sheet.data.poems[5].i } } });
  assert.equal(sheet.data.expanded[sheet.data.poems[5].i], true);

  settings.updateSettings({ mode: 'poets' });
  const obscure = stars.count - 1;
  sheet.setProp('focusPoemIndex', -1);
  sheet.setProp('poetIndex', obscure);
  assert.ok(await until(() => sheet.data.state === 'error'));
  assert.equal(sheet.data.errorCode, 'POETS_MODE');
  sheet.requestPack();
  assert.equal(sheet.events.pop().name, 'requestpack');

  sheet.close();
  assert.ok(await until(() => sheet.events.some((e) => e.name === 'close'), 1000));
});

test('offline page: lists packs, downloads, removes', { skip }, async () => {
  const page = rt.loadPage(join(MP, 'pages/offline/index.js'));
  page.onLoad({});
  assert.ok(await until(() => !page.data.loading && page.data.dynasties.length === 7));
  assert.equal(page.data.recommended[0].status, 'ready');
  assert.equal(page.data.recommended[0].builtin, true);
  await page.onAction({ detail: { id: 'dynasty-wudai', action: 'download' } });
  assert.ok(await until(() => page.data.dynasties.find((c) => c.id === 'dynasty-wudai').status === 'ready'));
  assert.equal(require(join(MP, 'services/settings.js')).getSettings().mode, 'poems', 'downloading switches to poems mode');
  page.setMode({ currentTarget: { dataset: { mode: 'poets' } } });
  assert.equal(page.data.mode, 'poets');
  page.onUnload();
});

test('every unit loads without throwing', { skip }, () => {
  for (const unit of UNITS) {
    const path = join(MP, `${unit}.js`);
    if (unit.startsWith('pages/')) rt.loadPage(path);
    else rt.loadComponent(path);
  }
  assert.ok(readdirSync(join(MP, 'components')).length >= 2);
});
