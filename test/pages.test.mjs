// Smoke tests for mini program pages/components: WXML handler wiring, and page logic driven
// through a Node runtime shim against the real data and a local static server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createStaticServer } from '../web/static-server.mjs';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime, wxmlHandlers, wxmlBalanced } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const C0 = require('../miniprogram/shared/constants.js');
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js')) && existsSync(join(ROOT, 'dist', 'poetry', `v${C0.DATA_VERSION}`, 'manifest.json'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const UNITS = ['pages/galaxy/index', 'pages/search/index', 'pages/offline/index', 'pages/game/index', 'components/poet-sheet/index', 'components/offline-card/index', 'components/count-up/index', 'components/orbit-ring/index', 'components/daily-card/index', 'components/journey-panel/index', 'components/poster-card/index', 'components/star-dock/index', 'components/cloud-toggle/index', 'components/fish-card/index', 'components/favorites-panel/index', 'components/dynasty-filter/index', 'components/bgm-toggle/index'];

const dockAwayExpr = readFileSync(join(MP, 'pages/galaxy/index.wxml'), 'utf8').match(/<star-dock\b[\s\S]*?away="\{\{([^"]*)\}\}"/)[1];
const dockVisible = (data) => !new Function('scope', `with (scope) { return (${dockAwayExpr}); }`)(data);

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
    const extras = ['journey.js', 'cloud.js', 'filter.js', 'relations.js'].map((f) => join(MP, `${unit.replace(/index$/, '')}${f}`));
    const src = readFileSync(join(MP, `${unit}.js`), 'utf8') + extras.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join('\n');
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
  const dataModule = require(join(MP, 'data', 'index.js'));
  await dataModule.loadStars();
  stars = dataModule.getStars();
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
  await page.onReady();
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

test('galaxy page: share cards and deep link', { skip }, async () => {
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  const li = indexOf('李白');
  const id = stars.poetIdAt(li);
  page.onLoad({ poet: id });
  assert.equal(page.pendingPoetId, id);
  await page.onReady();
  const app = page.onShareAppMessage();
  assert.equal(app.path, '/pages/galaxy/index');
  assert.equal(app.title, '点亮三千年的诗人星空');
  assert.equal(page.onShareTimeline().title, '每一位诗人都是一颗星，点亮你的诗云宇宙');

  page.setData({ poetIndex: li });
  const poet = page.onShareAppMessage();
  assert.equal(poet.title, `李白在诗云里有 ${stars.poemCounts[li]} 首诗，来看看TA的星`);
  assert.equal(poet.path, `/pages/galaxy/index?poet=${id}`);
  assert.equal(page.onShareTimeline().query, `poet=${id}`);
  assert.equal(stars.indexOfPoetId(id), li, 'shared id resolves back to the poet');

  const ignored = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  ignored.onLoad({ poet: '../evil' });
  assert.equal(ignored.pendingPoetId, '');
});

test('daily star on real data: famous, deterministic, varied', { skip }, async () => {
  const daily = require(join(MP, 'services/daily.js'));
  const C = require(join(MP, 'shared/constants.js'));
  const offline = require(join(MP, 'services/offlineStore.js')).getOfflineStore();
  await offline.init();
  const getPoems = (i) => offline.getPoetPoems(i, { allowNetwork: false });
  const a = await daily.resolveDaily({ stars, getPoems, dateKey: '2026-12-03' });
  const b = await daily.resolveDaily({ stars, getPoems, dateKey: '2026-12-03' });
  assert.deepEqual(a, b);
  assert.ok(stars.flags[a.poetIndex] & C.POET_FLAG.FAMOUS);
  assert.ok(a.lines.length >= 2 && a.lines.every((l) => l.length <= daily.MAX_SEGMENT));
  const seen = new Set();
  for (let d = 1; d <= 40; d++) seen.add((await daily.resolveDaily({ stars, getPoems, dateKey: `2027-01-${String(d).padStart(2, '0')}`.replace('-3', '-0') })).poetIndex);
  assert.ok(seen.size >= 20, `${seen.size} different poets in 40 days`);
});

test('galaxy page: today\'s star, light-up, milestone, skins, panel', { skip }, async () => {
  const progress = require(join(MP, 'services/progress.js'));
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  page.setData({ showOnboarding: false });
  const calls = [];
  page.stars = stars;
  page.engine = {
    flyTo: async (i, o) => calls.push(['flyTo', i, o.durationMs]),
    project: () => ({ x: 120.4, y: 300.2, visible: true }),
    start: () => calls.push(['start']),
    stop: () => calls.push(['stop']),
    setSelected: () => {},
    setLinks: () => {},
    clearLinks: () => {},
    getLinkState: () => ({ vertices: 0 }),
    revealAbove: () => {},
    setLitStars: (f) => calls.push(['setLitStars', f.length]),
    lightUp: (i) => calls.push(['lightUp', i]),
    setSkin: (s) => calls.push(['setSkin', s]),
    setDynastyHighlight: () => {},
    handleTouch: () => {},
    dispose: () => {},
  };
  page.journeyReady();
  assert.deepEqual(calls.find((c) => c[0] === 'setLitStars'), ['setLitStars', stars.count]);
  clearTimeout(page.dailyTimer);

  page.setData({ status: 'ready' });
  assert.equal(dockVisible(page.data), true, 'dock is visible before the daily card');
  await page.showDaily({ auto: true });
  assert.equal(page.data.dailyVisible, true);
  assert.equal(dockVisible(page.data), true, 'dock stays visible while the daily card is up');
  assert.equal(page.data.halo.show, true);
  assert.deepEqual([page.data.halo.x, page.data.halo.y], [120, 300]);
  const fly = calls.find((c) => c[0] === 'flyTo');
  assert.equal(fly[1], page.data.daily.poetIndex);
  assert.ok(fly[2] >= 3000, 'a slow flight');
  assert.equal(progress.getSummary().streak.activeToday, true, 'seeing the daily star counts as activity');

  page.hideDaily();
  assert.equal(page.data.dailyVisible, false);
  assert.equal(dockVisible(page.data), true, 'and after it');
  const flights = () => calls.filter((c) => c[0] === 'flyTo').length;
  await page.showDaily({ auto: true });
  assert.equal(flights(), 1, 'shown once per day');
  await page.showDaily({ auto: false });
  assert.equal(flights(), 2, 'the star entry revisits it');
  page.onTouchStart({ touches: [] });
  assert.equal(page.data.halo.show, false, 'touching the sky puts the halo away');

  page.onDailyPoster();
  assert.equal(page.data.posterOpen, true);
  assert.equal(page.data.posterSpec.poet, page.data.daily.name);
  assert.equal(page.onShareAppMessage().imageUrl.startsWith('/assets/'), true, 'no poster yet: normal cover');
  page.onPosterReady({ detail: { path: '/tmp/poster.jpg' } });
  const shared = page.onShareAppMessage();
  assert.equal(shared.imageUrl, '/tmp/poster.jpg');
  assert.match(shared.path, /\?poet=/);
  page.onPosterClose();
  assert.equal(page.onShareAppMessage().imageUrl.startsWith('/assets/'), true);

  const li = indexOf('李白');
  page.onSheetViewed({ detail: { poetIndex: li } });
  assert.equal(progress.isPoetLit(stars.poetIdAt(li)), true);
  page.afterSheetClose();
  assert.ok(await until(() => calls.some((c) => c[0] === 'lightUp' && c[1] === li), 1500), 'glow-up plays after the sheet closes');
  page.onSheetViewed({ detail: { poetIndex: li } });
  assert.equal(page.pendingLit, -1, 're-reading does not glow again');

  for (let k = 0; k < 9; k++) progress.markPoetRead(`milestone-${k}`);
  assert.equal(page.data.bloom, true, 'the 10th lit star blooms');
  assert.match(page.data.whisper, /第 10 颗/);

  page.onSkinChange({ detail: { id: 'ember' } });
  assert.equal(page.data.skinId, 'ember');
  assert.ok(calls.filter((c) => c[0] === 'setSkin').pop()[1].tint[0] > 1);
  assert.match(page.data.nebula, /radial-gradient/);

  page.openJourney();
  assert.equal(page.data.journeyOpen, true);
  assert.ok(calls.some((c) => c[0] === 'stop'), 'rendering pauses behind the panel');
  page.closeJourney();
  assert.equal(calls.filter((c) => c[0] === 'start').pop() !== undefined, true);
  page.onUnload();
  clearTimeout(page.bloomTimer);
  clearTimeout(page.whisperTimer);
});

test('galaxy dock: dots follow the daily star, the game and progress; hint is one-time', { skip }, async () => {
  const progress = require(join(MP, 'services/progress.js'));
  progress.getProgress().reset();
  globalThis.wx.setStorageSync('shiyun:dock:v1', {});
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  assert.equal(page.data.dockHint, true, 'first ever launch offers the hint');
  assert.equal(page.data.dockCaptions, true);
  assert.deepEqual(page.data.dots, { daily: true, progress: false, game: true });

  page.onDockHintShown();
  const again = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  again.onLoad({});
  assert.equal(again.data.dockHint, false, 'hint only once');
  assert.equal(again.data.dockCaptions, true, 'captions for the first 3 launches');

  page.stars = stars;
  page.onDockDaily();
  assert.equal(page.data.dots.daily, false, 'tapping today\'s star clears its dot');

  // The auto-popup counts as seen too, with no interaction at all.
  globalThis.wx.setStorageSync('shiyun:dock:v1', { launches: 1, hintDone: true });
  const auto = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  auto.onLoad({});
  auto.setData({ showOnboarding: false });
  auto.stars = stars;
  auto.engine = { flyTo: async () => {}, project: () => ({ x: 10, y: 10, visible: true }), start: () => {}, stop: () => {}, dispose: () => {} };
  assert.equal(auto.data.dots.daily, true, 'dot is on before the card appears');
  await auto.showDaily({ auto: false });
  assert.equal(auto.data.dailyVisible, true);
  assert.equal(auto.data.dots.daily, false, 'dot clears as soon as the card is shown');
  auto.onUnload();
  clearTimeout(auto.dailyHideTimer);

  progress.recordGameResult({ correct: 3, total: 5 });
  assert.equal(page.data.dots.game, false, 'finishing today\'s game clears the game dot');

  for (let k = 0; k < 10; k++) progress.markPoetRead(`dock-${k}`);
  assert.equal(page.data.dots.progress, true, 'a new milestone lights the progress dot');
  page.openJourney();
  assert.equal(page.data.dots.progress, false, 'opening the panel clears it');
  page.closeJourney();

  const third = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  third.onLoad({});
  const fourth = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  fourth.onLoad({});
  assert.equal(fourth.data.dockCaptions, false, 'no captions from the 4th launch');
  for (const p of [page, again, third, fourth]) p.onUnload();
});

test('galaxy page: 诗云模式 toggle, counter, atlas fallback, poems read', { skip }, async () => {
  const progress = require(join(MP, 'services/progress.js'));
  progress.getProgress().reset();
  const calls = [];
  const engine = () => ({
    setCloudMode: (on) => calls.push(['mode', on]),
    setCloudAtlas: (a) => calls.push(['atlas', a.count, a.pixels.length]),
    highlightCloud: () => {},
    start() {},
    stop() {},
    dispose() {},
  });
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  page.stars = stars;
  page.toggleCloud();
  assert.equal(page.data.cloudOn, false, 'nothing to toggle before the engine exists');

  page.engine = engine();
  page.toggleCloud();
  assert.equal(page.data.cloudOn, true);
  assert.equal(page.data.cloudShow, true);
  assert.equal(page.data.cloudExp, 74);
  assert.equal(page.data.cloudRead, 0);
  assert.match(page.data.cloudLine, /还没被读过/);
  assert.deepEqual(calls.filter((c) => c[0] === 'mode'), [['mode', true]]);
  assert.equal(calls.some((c) => c[0] === 'atlas'), false, 'without an offscreen canvas the cloud falls back to dots');

  const li = indexOf('李白');
  page.onPoemRead({ detail: { poetIndex: li, poemIndex: 3 } });
  page.onPoemRead({ detail: { poetIndex: li, poemIndex: 3 } });
  page.onPoemRead({ detail: { poetIndex: li, poemIndex: 4 } });
  assert.equal(page.data.cloudRead, 2, 'each poem counts once, and the counter follows live');
  assert.equal(progress.getSummary().poemsRead, 2);
  assert.ok(!/还没被读过/.test(page.data.cloudLine));

  page.toggleCloud();
  assert.equal(page.data.cloudOn, false);
  assert.equal(page.data.cloudShow, true, 'the counter fades out before it is removed');
  assert.deepEqual(calls.filter((c) => c[0] === 'mode').pop(), ['mode', false]);
  assert.ok(await until(() => page.data.cloudShow === false, 3000));

  // With an offscreen canvas the atlas is rendered once, on first use.
  const pixels = [];
  globalThis.wx.createOffscreenCanvas = ({ width, height }) => ({
    getContext: () => ({
      clearRect() {},
      fillText() {},
      getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
      set fillStyle(v) {},
      set textAlign(v) {},
      set textBaseline(v) {},
      set font(v) {},
    }),
  });
  const second = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  second.onLoad({});
  second.stars = stars;
  second.engine = engine();
  second.toggleCloud();
  second.toggleCloud();
  second.toggleCloud();
  const atlases = calls.filter((c) => c[0] === 'atlas');
  assert.equal(atlases.length, 1, 'rendered once');
  assert.deepEqual(atlases[0].slice(1), [256, 1024 * 1024 * 4]);
  delete globalThis.wx.createOffscreenCanvas;
  void pixels;
  for (const p of [page, second]) {
    clearTimeout(p.cloudHideTimer);
    p.onUnload();
  }
});

test('fishing on real data: the built-in selection gives a readable line for nearly every cloud character', { skip }, async () => {
  const fishing = require(join(MP, 'pkg-data/fishing.js'));
  const { CLOUD_CHARS } = require(join(MP, 'shared/cloud-chars.js'));
  const t0 = Date.now();
  const index = await fishing.buildSelectedFishIndex({ stars, chars: CLOUD_CHARS, yieldFn: async () => {} });
  const ms = Date.now() - t0;
  assert.ok(index.poets > 100, `${index.poets} poets indexed`);
  const covered = Array.from(CLOUD_CHARS).filter((c) => (index.byChar.get(c) || []).length >= 3);
  assert.ok(covered.length >= 240, `${covered.length} of 256 characters have at least three lines`);
  assert.ok(index.byChar.get('月').length > 100);
  const best = index.clauses[index.byChar.get('月')[0]];
  assert.ok(best.score >= 3, 'the best-known line comes first');
  const a = fishing.pickLine(index, '月', { dateKey: '2026-12-03', tap: 0 });
  assert.deepEqual(fishing.pickLine(index, '月', { dateKey: '2026-12-03', tap: 0 }), a);
  assert.notEqual(fishing.pickLine(index, '月', { dateKey: '2026-12-03', tap: 1 }).id, a.id);
  assert.ok(a.lines.join('').includes('月'));
  assert.ok(ms < 8000, `index build took ${ms}ms in Node`);
});

test('galaxy page: fishing a character, favorites, chain, sharing, haptic', { skip }, async (t) => {
  const progress = require(join(MP, 'services/progress.js'));
  progress.getProgress().reset();
  const { CLOUD_CHARS } = require(join(MP, 'shared/cloud-chars.js'));
  const moon = Array.from(CLOUD_CHARS).indexOf('月');
  globalThis.wx.setStorageSync('shiyun:fish:v1', {});
  const calls = [];
  const vibes = [];
  globalThis.wx.vibrateShort = (o) => vibes.push(o.type);
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  page.setData({ showOnboarding: false });
  page.stars = stars;
  page.engine = {
    setCloudMode: () => {},
    setCloudAtlas: () => {},
    cloudGlyphAt: (i) => (i === 99 ? -1 : moon),
    highlightCloud: (i) => calls.push(['highlight', i]),
    start() {},
    stop() {},
    dispose() {},
  };
  page.flyAndOpen = (p) => calls.push(['fly', p.poetIndex, p.poemIndex]);
  page.openPoet = (i) => calls.push(['open', i]);
  page.toggleCloud();
  assert.ok(!page.fishIndexPromise, 'entering the cloud does not start indexing during the flight');
  const early = page.ensureFishIndex();
  assert.equal(early, page.ensureFishIndex(), 'early taps reuse the in-flight build');
  assert.ok(await early);

  // Real timers built the index above; from here on a fake clock drives the 600ms "looked at it" rule.
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = [];
  let clock = 0;
  t.after(() => Object.assign(globalThis, real));
  globalThis.setTimeout = (cb, ms) => {
    const h = { cb, at: clock + ms };
    timers.push(h);
    return h;
  };
  globalThis.clearTimeout = (h) => {
    const i = timers.indexOf(h);
    if (i >= 0) timers.splice(i, 1);
  };
  const advance = (ms) => {
    clock += ms;
    for (const h of timers.filter((x) => x.at <= clock).sort((x, y) => x.at - y.at)) {
      const i = timers.indexOf(h);
      if (i >= 0) {
        timers.splice(i, 1);
        h.cb();
      }
    }
  };

  await page.onEngineTap({ cloudIndex: 7, poetIndex: -1 });
  const items = page.data.fishItems;
  const first = page.data.fish;
  assert.equal(page.data.fishVisible, true);
  assert.ok(items.length > 1 && items.length <= 12, `${items.length} lines to scroll through`);
  assert.equal(page.data.fishFocus, 0);
  assert.equal(first.id, items[0].id, 'the featured line is the first one');
  assert.ok(items.every((it) => it.lines.join('').includes('月') && it.parts.some((line) => line.some((p) => p.hi && p.t.includes('月')))), 'every line has the tapped character in gold');
  assert.deepEqual(calls.find((c) => c[0] === 'highlight'), ['highlight', 7]);
  assert.equal(first.poet.length > 0 && first.dynasty.length > 0 && first.title.length > 0, true);
  assert.equal(page.data.fishSession, 1);
  assert.equal(page.data.fishSwipe, true, 'the first time, a faint hint to scroll');
  assert.deepEqual(vibes, ['light'], 'one light vibration on a catch');
  assert.equal(progress.getSummary().poemsRead, 0, 'not counted until it has been looked at');
  advance(500);
  assert.equal(progress.getSummary().poemsRead, 0);
  advance(200);
  assert.equal(progress.getSummary().poemsRead, 1, 'a line that stays in focus counts as read');
  assert.equal(page.data.cloudRead, 1, 'and the counter follows');
  assert.equal(page.data.fishStack.length, 0, 'the line on screen is not in the stack of earlier ones');
  advance(5000);
  assert.equal(page.data.fishSwipe, false, 'the hint fades');

  // Scrolling: focus moves, the card state follows, a flick over a line does not count it.
  const distinct = [];
  items.forEach((it, k) => {
    if (!distinct.some((d) => items[d].poetId === it.poetId && items[d].poemIndex === it.poemIndex)) distinct.push(k);
  });
  assert.ok(distinct.length >= 4, 'enough different poems to scroll through');
  const [a, b, c] = distinct;
  page.onFishFocus({ detail: { index: a } });
  assert.equal(page.data.fish.id, items[a].id, 'same line again changes nothing');
  page.onFishFocus({ detail: { index: b } });
  assert.equal(page.data.fish.id, items[b].id);
  assert.equal(page.data.fishFocus, b);
  assert.equal(page.data.fishFav, progress.isFavorite(items[b].id));
  assert.equal(page.data.fishSession, 1, 'moving between lines does not remount the card');
  advance(300);
  page.onFishFocus({ detail: { index: c } });
  advance(700);
  assert.equal(progress.getSummary().poemsRead, 2, 'the line flicked past was not counted, the one stopped on was');
  assert.equal(page.data.cloudRead, 2);
  assert.deepEqual(page.data.fishStack.map((s) => s.id), [items[distinct[0]].id], 'the stack shows earlier catches only');
  page.onFishFocus({ detail: { index: b } });
  page.onFishFavorite();
  assert.equal(progress.getSummary().poemsRead, 3, 'acting on a line counts it at once');

  // Haptic tick on a finger snap to a new line: touch only, throttled, and it follows the switch.
  const buzzes = vibes.length;
  const realNow = Date.now;
  let tick = 1000000;
  Date.now = () => tick;
  page.onFishFocus({ detail: { index: a, source: '' } });
  assert.equal(vibes.length, buzzes, 'a programmatic change does not buzz');
  page.onFishFocus({ detail: { index: b, source: 'touch' } });
  assert.equal(vibes.length, buzzes + 1, 'a finger snap buzzes once');
  assert.equal(vibes[vibes.length - 1], 'light');
  tick += 60;
  page.onFishFocus({ detail: { index: c, source: 'touch' } });
  assert.equal(vibes.length, buzzes + 1, 'within 120ms it does not buzz again');
  tick += 200;
  page.onFishFocus({ detail: { index: a, source: 'touch' } });
  assert.equal(vibes.length, buzzes + 2);
  page.onFishFocus({ detail: { index: a, source: 'touch' } });
  assert.equal(vibes.length, buzzes + 2, 'staying on the same line does nothing');
  tick += 500;
  page.fishPrefs.setHaptic(false);
  page.onFishFocus({ detail: { index: b, source: 'touch' } });
  assert.equal(vibes.length, buzzes + 2, 'the switch in the favorites panel turns it off');
  page.fishPrefs.setHaptic(true);
  Date.now = realNow;
  vibes.length = buzzes;

  // The same character again features another line first.
  await page.onEngineTap({ cloudIndex: 8, poetIndex: -1 });
  assert.notEqual(page.data.fish.id, first.id, 'the same character gives another line the next time');
  assert.equal(page.data.fishSession, 2, 'a new tap fades the card in again');
  assert.equal(page.data.fishSwipe, false, 'the scroll hint is shown once');
  advance(700);
  for (let k = 0; k < 8; k++) {
    await page.onEngineTap({ cloudIndex: 8 + k, poetIndex: -1 });
    advance(700);
  }
  assert.ok(page.data.fishStack.length >= 3 && page.data.fishStack.length <= 4, 'the faint stack keeps at most five recent lines in all');
  assert.equal(vibes.length, 10);

  await page.onEngineTap({ cloudIndex: 99, poetIndex: -1 });
  assert.equal(vibes.length, 10, 'a character without a glyph does nothing');

  page.onFishFocus({ detail: { index: 0 } });
  page.setData({ fishTip: '' });
  const before = progress.getSummary().favorites;
  page.onFishFavorite();
  assert.equal(page.data.fishFav, true);
  assert.equal(progress.getSummary().favorites, before + 1);
  assert.equal(progress.getFavorites()[0].id, page.data.fish.id);
  page.onFishFavorite();
  assert.equal(page.data.fishFav, false);
  page.onFishFavorite();
  assert.equal(page.data.fishTip, '', 'the favorites hint was already shown the first time');

  const share = page.onShareAppMessage({ from: 'button' });
  assert.match(share.title, /^「.+」· .+《.+》$/);
  assert.match(share.path, /\?poet=/);
  page.onShareAppMessage({ from: 'menu' });
  assert.ok(!/^「/.test(page.onShareAppMessage({ from: 'menu' }).title), 'the capsule menu still shares the app');

  page.onFishShareStack();
  assert.equal(page.data.posterOpen, true);
  assert.equal(page.data.posterSpec.kind, 'fish');
  assert.equal(page.data.posterSpec.entries.length, 5, 'the five most recent catches');
  page.onPosterReady({ detail: { path: '/tmp/fish.jpg' } });
  const stackShare = page.onShareAppMessage({ from: 'button' });
  assert.equal(stackShare.imageUrl, '/tmp/fish.jpg');
  page.onPosterClose();

  const entry = page.data.fish;
  page.onFishGoPoet();
  assert.deepEqual(calls.filter((c) => c[0] === 'fly').pop(), ['fly', entry.poetIndex, entry.poemIndex]);
  assert.equal(page.data.fishVisible, false);
  assert.deepEqual(calls.filter((c) => c[0] === 'highlight').pop(), ['highlight', -1]);

  await page.onEngineTap({ cloudIndex: 5, poetIndex: -1 });
  assert.equal(page.data.fishVisible, true);
  const opens = calls.filter((c) => c[0] === 'open').length;
  await page.onEngineTap({ cloudIndex: -1, poetIndex: 3 });
  assert.equal(calls.filter((c) => c[0] === 'open').length, opens, 'stars are not tappable in 诗云模式');
  assert.equal(page.data.fishVisible, false, 'and a tap on empty sky puts the card away');
  await page.onEngineTap({ cloudIndex: -1, poetIndex: -1 });
  assert.equal(page.data.fishVisible, false);

  page.onFavHaptic({ detail: { on: false } });
  const n = vibes.length;
  await page.onEngineTap({ cloudIndex: 5, poetIndex: -1 });
  assert.equal(vibes.length, n, 'haptics can be switched off');
  page.openFavorites();
  assert.equal(page.data.favOpen, true);
  assert.equal(page.data.fishVisible, false);
  page.setData({ journeyOpen: true, favOpen: false });
  page.onJourneyFavorites();
  assert.equal(page.data.journeyOpen, false, 'the progress panel hands over to the favorites list');
  assert.equal(page.data.favOpen, true);
  page.onFavGoPoet({ detail: { poetId: stars.poetIdAt(3), poemIndex: 2 } });
  assert.deepEqual(calls.filter((c) => c[0] === 'fly').pop(), ['fly', 3, 2]);
  assert.equal(page.data.favOpen, false);

  page.toggleCloud();
  assert.equal(page.data.fishVisible, false, 'leaving 诗云模式 clears the card');
  await page.onEngineTap({ cloudIndex: -1, poetIndex: 3 });
  assert.deepEqual(calls.filter((c) => c[0] === 'open').pop(), ['open', 3], 'outside 诗云模式 a star opens its poet as before');
  Object.assign(globalThis, real);
  delete globalThis.wx.vibrateShort;
  page.onUnload();
});

test('favorites panel: lists saved lines, removes, goes to the poet', { skip }, () => {
  const progress = require(join(MP, 'services/progress.js'));
  progress.getProgress().reset();
  const panel = rt.loadComponent(join(MP, 'components/favorites-panel/index.js'));
  panel.attach();
  panel.setProp('open', true);
  assert.deepEqual(panel.data.items, []);
  progress.addFavorite({ id: 'a:1:0', poetId: 'abc', poemIndex: 1, title: '静夜思', poet: '李白', dynasty: '唐', lines: ['床前明月光，', '疑是地上霜。'], ch: '月' });
  progress.addFavorite({ id: 'a:2:0', poetId: 'def', poemIndex: 2, title: '春晓', poet: '孟浩然', dynasty: '唐', lines: ['春眠不觉晓，', '处处闻啼鸟。'], ch: '春' });
  panel.refresh();
  assert.deepEqual(panel.data.items.map((i) => i.id), ['a:2:0', 'a:1:0']);
  panel.go({ currentTarget: { dataset: { id: 'a:1:0' } } });
  assert.deepEqual(panel.events.pop().detail, { poetId: 'abc', poemIndex: 1 });
  panel.remove({ currentTarget: { dataset: { id: 'a:2:0' } } });
  assert.deepEqual(panel.data.items.map((i) => i.id), ['a:1:0']);
  panel.toggleHaptic();
  assert.deepEqual(panel.events.pop(), { name: 'haptic', detail: { on: false } });
  panel.close();
  assert.equal(panel.events.pop().name, 'close');
});

test('journey panel: rings per dynasty, locked and unlocked skins', { skip }, () => {
  const progress = require(join(MP, 'services/progress.js'));
  progress.getProgress().reset();
  const panel = rt.loadComponent(join(MP, 'components/journey-panel/index.js'));
  panel.attach();
  panel.setProp('open', true);
  assert.equal(panel.data.rings.length, require(join(MP, 'shared/constants.js')).DYNASTIES.length);
  assert.equal(panel.data.litCount, progress.getSummary().litCount);
  assert.equal(panel.data.totalPoets, stars.count);
  assert.ok(panel.data.rings.every((r) => /conic-gradient/.test(r.style)));
  assert.equal(panel.data.skins.length, 4);
  assert.deepEqual(panel.data.skins.filter((s) => s.locked).map((s) => s.id), ['aurora', 'ember', 'violet'].filter((id) => !progress.getSummary().skins.unlocked.includes(id)));

  assert.equal(panel.data.favCount, progress.getSummary().favorites);
  panel.openFavorites();
  assert.equal(panel.events.pop().name, 'favorites');
  panel.pickSkin({ currentTarget: { dataset: { id: 'violet' } } });
  assert.match(panel.data.hint, /100 首/);
  assert.equal(panel.events.some((e) => e.name === 'skinchange'), false);
  for (let i = 0; i < 10; i++) progress.markPoemRead('poet', i);
  panel.refresh();
  panel.pickSkin({ currentTarget: { dataset: { id: 'aurora' } } });
  assert.equal(panel.events.find((e) => e.name === 'skinchange').detail.id, 'aurora');
  assert.equal(progress.getSummary().skins.selected, 'aurora');
  assert.match(panel.data.nextText, /首/);
  panel.close();
  assert.equal(panel.events.pop().name, 'close');
  panel.detach();
});

test('search page: poets, aliases, poems, filters, EventChannel result', { skip }, async () => {
  const emitted = [];
  const page = rt.loadPage(join(MP, 'pages/search/index.js'), { getOpenerEventChannel: () => ({ emit: (n, p) => emitted.push([n, p]) }) });
  await page.onLoad({});
  assert.ok(page.data.poets.items.length > 0, 'browse lists poets');
  assert.equal(page.data.poets.items[0].title, stars.nameAt(0));
  assert.equal(page.data.poems.items.length, 0, 'poems tab is searched lazily');

  page.setData({ query: '东坡' });
  page.run();
  assert.ok(page.data.poets.items.some((it) => it.title === '苏轼' && it.alias), '东坡 finds 苏轼 by alias');

  page.setData({ query: '静夜思' });
  page.switchTab({ currentTarget: { dataset: { tab: 'poems' } } });
  assert.equal(page.data.current, 1, 'tab tap moves the swiper');
  assert.ok(await until(() => !page.data.poems.loading));
  const hit = page.data.poems.items.find((it) => it.sub.startsWith('李白'));
  assert.ok(hit, '静夜思 found in built-in selected pack');
  assert.ok(page.data.poems.missing.length > 0, 'missing dynasties reported');

  page.chooseGenre({ currentTarget: { dataset: { code: 1 } } });
  page.toggleForm({ currentTarget: { dataset: { k: 1 } } });
  assert.ok(await until(() => !page.data.poems.loading));
  assert.ok(page.data.poems.items.every((it) => it.sub.endsWith('七言绝句')));

  // Swiping back: the poets list is refreshed for the changed query only when its tab is shown again.
  page.setData({ query: '李白' });
  page.run();
  assert.ok(page.dirty.poets, 'hidden tab is marked stale');
  page.onSwiperChange({ detail: { current: 0 } });
  assert.equal(page.data.tab, 'poets');
  assert.ok(page.data.poets.items.some((it) => it.title === '李白'));
  assert.equal(page.dirty.poets, false);

  page.onSwiperChange({ detail: { current: 1 } });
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
  assert.deepEqual(sheet.events.find((e) => e.name === 'viewed').detail, { poetIndex: li }, 'showing poems counts as reading');
  assert.equal(sheet.data.poems[0].t, '静夜思', 'focused poem first');
  assert.equal(sheet.data.expanded[jys.i], true);
  assert.equal(sheet.data.poems.length, 100);
  sheet.loadMore();
  assert.equal(sheet.data.poems.length, 200);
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

  // Dragging the grabber past the threshold ends in onDragClosed (called from WXS).
  sheet.events.length = 0;
  sheet.setProp('poetIndex', li);
  assert.equal(sheet.data.open, true);
  sheet.onDragClosed();
  assert.equal(sheet.data.open, false);
  assert.ok(await until(() => sheet.events.some((e) => e.name === 'close'), 1000));
});

test('poet sheet biography: collapsed to three lines, toggle only when it is longer, animated, reset per poet', { skip }, async () => {
  const settings = require(join(MP, 'services/settings.js'));
  settings.updateSettings({ mode: 'poets' });
  const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
  const { linesHeightPx } = require(join(MP, 'shared/bioClamp.js'));
  const collapsed = Math.round(linesHeightPx(390));
  const withBio = (name) => [...Array(stars.count).keys()].filter((i) => stars.flags[i] & 4 && stars.nameAt(i) === name)[0] ?? indexOf(name);
  const li = indexOf('李白');
  const du = indexOf('杜甫');

  sheet.measureRect = { height: 330, width: 348 };
  sheet.setProp('poetIndex', li);
  assert.equal(sheet.data.bioExpanded, false, 'collapsed by default');
  assert.equal(sheet.data.bioClamp, true);
  assert.equal(sheet.data.bioMax, collapsed, 'three lines high from the first frame');
  assert.equal(sheet.data.bioLong, false);
  assert.ok(await until(() => sheet.data.bio && sheet.data.bioLong), 'a long biography gets the toggle');
  assert.equal(sheet.data.bioMax, collapsed);
  assert.equal(sheet.data.bioClamp, true);

  sheet.toggleBio();
  assert.equal(sheet.data.bioExpanded, true);
  assert.equal(sheet.data.bioClamp, false, 'the ellipsis clamp is off while it is open');
  assert.equal(sheet.data.bioMax, 330, 'it grows to the measured full height');
  sheet.toggleBio();
  assert.equal(sheet.data.bioExpanded, false);
  assert.equal(sheet.data.bioMax, collapsed, 'and back to three lines');
  assert.equal(sheet.data.bioClamp, false, 'the clamp returns after the transition, not during it');
  assert.ok(await until(() => sheet.data.bioClamp === true, 1500));
  sheet.toggleBio();
  sheet.toggleBio();
  sheet.toggleBio();
  assert.equal(sheet.data.bioExpanded, true, 'it toggles back and forth');

  // Switching poets restores the collapsed state.
  sheet.measureRect = { height: 330, width: 348 };
  sheet.setProp('poetIndex', du);
  assert.equal(sheet.data.bioExpanded, false);
  assert.equal(sheet.data.bioClamp, true);
  assert.equal(sheet.data.bioLong, false);
  assert.equal(sheet.data.bioMax, collapsed);

  // A short biography is shown whole, with no button.
  sheet.measureRect = { height: collapsed - 20, width: 348 };
  sheet.setProp('poetIndex', -1);
  sheet.setProp('poetIndex', li);
  assert.ok(await until(() => sheet.data.bio && sheet.data.bioMax === collapsed - 20));
  assert.equal(sheet.data.bioLong, false);
  assert.equal(sheet.data.bioClamp, false);
  sheet.toggleBio();
  assert.equal(sheet.data.bioExpanded, false, 'nothing to expand');

  // Not measurable: estimated from the length instead of leaving the text unclamped or the button missing.
  sheet.measureRect = null;
  sheet.setProp('poetIndex', -1);
  sheet.setProp('poetIndex', li);
  assert.ok(await until(() => sheet.data.bio && sheet.data.bioMax > 0));
  assert.equal(sheet.data.bioLong, sheet.data.bio.length > 3 * Math.floor((390 * 0.893) / ((26 * 390) / 750)));
  void withBio;
  sheet.close();
});

test('offline page: lists packs, downloads, removes', { skip }, async () => {
  const page = rt.loadPage(join(MP, 'pages/offline/index.js'));
  page.onLoad({});
  const dynastyCount = require(join(MP, 'shared/constants.js')).DYNASTIES.length;
  assert.ok(await until(() => !page.data.loading && page.data.dynasties.length === dynastyCount));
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

test('bgm toggle: flips the remembered switch and follows the service', { skip }, () => {
  const settings = require(join(MP, 'services/settings.js'));
  const audio = require(join(MP, 'services/audio.js'));
  settings.updateSettings({ bgm: true });
  const seen = [];
  const off = audio.onChange((s) => seen.push(s));
  const toggle = rt.loadComponent(join(MP, 'components/bgm-toggle/index.js'));
  toggle.attach();
  assert.equal(toggle.data.on, true, 'music is on by default');

  toggle.tap();
  assert.equal(audio.isOn(), false);
  assert.equal(settings.getSettings().bgm, false, 'the choice is remembered for the next launch');
  assert.equal(toggle.data.on, false, 'the button follows the service');
  assert.equal(toggle.data.tip, '静音');

  toggle.tap();
  assert.equal(audio.isOn(), true);
  assert.equal(toggle.data.tip, '乐起');
  assert.deepEqual(seen.map((s) => s.on), [false, true]);
  assert.equal(audio.isPlaying(), false, 'no audio API in Node: it stays quiet instead of throwing');

  off();
  toggle.detach();
  settings.updateSettings({ bgm: true });
});
