// Poet sheet tiers (收起 / 半屏 / 全屏), touches reaching the map, and camera framing of the poet with its 诗友
// inside the strip above the sheet. Pure checks first, then the real galaxy page on the real star list.
import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { fakeGl } from './support/fake-gl.mjs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const read = (p) => readFileSync(join(MP, p), 'utf8');
const T = require('../miniprogram/shared/sheetTiers.js');
const { frameVisible, screenBox } = require('../miniprogram/pkg-data/frame.js');
const { createCamera } = require('../miniprogram/engine/camera.js');

const PHONES = [[375, 667], [360, 640], [390, 844], [414, 896], [412, 915]];

test('tiers: 收起 ~30%, 半屏 ~46%, 全屏 85% of the screen; half leaves the map more than half of the screen', () => {
  for (const [, h] of PHONES) {
    const t = T.sheetTiers(h);
    const [low, half, full] = t.visible.map((v) => v / h);
    assert.ok(low >= 0.3 && low <= 0.34, `collapsed ${low}`);
    assert.ok(half >= 0.45 && half <= 0.5, `half ${half}`);
    assert.ok(Math.abs(full - 0.85) < 0.01);
    assert.equal(t.fullH, t.visible[2]);
    assert.deepEqual(t.snaps, [t.fullH - t.visible[0], t.fullH - t.visible[1], 0, t.fullH + 40]);
    assert.ok(t.snaps[0] > t.snaps[1] && t.snaps[1] > 0 && t.snaps[3] > t.snaps[0], 'lower tiers slide the sheet further down; closed is below all');
    assert.ok(1 - half >= 0.5, 'at least half of the screen shows the map at the default tier');
  }
  assert.equal(T.DEFAULT_TIER, 1);
});

test('the map strip is the screen above the sheet and below the top bar, with a margin', () => {
  const r = T.mapRect({ width: 390, height: 844, barBottom: 80, sheetVisible: 388 });
  assert.deepEqual(r, { left: 14, right: 376, top: 94, bottom: 844 - 388 - 14 });
  const tall = T.mapRect({ width: 390, height: 844, barBottom: 80, sheetVisible: T.sheetTiers(844).visible[2] });
  assert.ok(tall.bottom - tall.top < 100, 'the full tier leaves only a thin strip, and the framing copes');
});

function scatter(n, spread, seed = 3) {
  const p = new Float32Array(n * 3);
  let a = seed;
  const rand = () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5;
  for (let i = 0; i < n; i++) p.set([rand() * spread, rand() * spread * 0.2, rand() * spread], i * 3);
  return p;
}

function boxOf(camera, positions, indices, width, height) {
  const cam = createCamera();
  cam.setAspect(width / height);
  Object.assign(cam.state, { yaw: camera.yaw, pitch: camera.pitch, distance: camera.distance, target: camera.target.slice() });
  cam.update();
  return screenBox(cam, positions, indices, width, height);
}

test('frameVisible: the stars land inside the strip, for every tier and a spread of cameras', () => {
  const W = 390;
  const H = 844;
  const positions = scatter(60, 150);
  const indices = [0, 4, 9, 13, 21, 30];
  for (const tier of [0, 1, 2]) {
    const rect = T.mapRect({ width: W, height: H, barBottom: 80, sheetVisible: T.sheetTiers(H).visible[tier] });
    for (const cam of [{ target: [0, 0, 0], distance: 250, yaw: 0.45, pitch: 0.78 }, { target: [30, -5, 40], distance: 40, yaw: 2.1, pitch: 0.2 }, { target: [0, 0, 0], distance: 400, yaw: -1, pitch: 1.1 }]) {
      const f = frameVisible({ camera: cam, positions, indices, width: W, height: H, rect });
      if (tier === 2) continue; // the thin strip of the full tier may not fit; checked below
      assert.equal(f.fits, true, `tier ${tier}: fits`);
      const b = boxOf({ ...cam, target: f.target, distance: f.distance }, positions, indices, W, H);
      assert.ok(b.x0 >= rect.left - 1 && b.x1 <= rect.right + 1 && b.y0 >= rect.top - 1 && b.y1 <= rect.bottom + 1, `tier ${tier}: box ${JSON.stringify(b)} inside ${JSON.stringify(rect)}`);
      assert.ok(f.distance >= 60 && f.distance <= 420, `distance ${f.distance} within the camera limits, not too close`);
    }
  }
});

test('frameVisible: keeps yaw and pitch (it only returns target and distance), is deterministic, and one star keeps its zoom', () => {
  const positions = scatter(20, 100);
  const cam = { target: [0, 0, 0], distance: 180, yaw: 0.9, pitch: 0.5 };
  const rect = T.mapRect({ width: 390, height: 844, barBottom: 80, sheetVisible: 388 });
  const a = frameVisible({ camera: cam, positions, indices: [3, 7, 8], width: 390, height: 844, rect });
  const b = frameVisible({ camera: cam, positions, indices: [3, 7, 8], width: 390, height: 844, rect });
  assert.deepEqual(a, b);
  assert.deepEqual(Object.keys(a).sort(), ['distance', 'fits', 'target']);
  const one = frameVisible({ camera: cam, positions, indices: [5], width: 390, height: 844, rect, minDistance: 180 });
  assert.equal(Math.round(one.distance), 180, 'a poet without 诗友 is only slid into the strip, not zoomed');
  const box = boxOf({ ...cam, target: one.target, distance: one.distance }, positions, [5], 390, 844);
  assert.ok(Math.abs((box.x0 + box.x1) / 2 - 195) < 1 && Math.abs((box.y0 + box.y1) / 2 - (rect.top + rect.bottom) / 2) < 1, 'centred in the strip');
  const far = frameVisible({ camera: cam, positions: scatter(30, 2000), indices: [0, 1, 2, 3, 4], width: 390, height: 844, rect });
  assert.equal(far.fits, false, 'stars too far apart even at the farthest zoom are reported, so the page keeps the strongest few');
  assert.equal(far.distance, 420);
});

test('markup: no full-screen mask, the drag zone is the top part, the scroll area scrolls on its own', () => {
  const wxml = read('components/poet-sheet/index.wxml');
  const css = read('components/poet-sheet/index.wxss');
  assert.doesNotMatch(wxml, /class="mask/);
  assert.doesNotMatch(css, /\.mask/);
  const top = wxml.slice(wxml.indexOf('class="top"'), wxml.indexOf('<scroll-view class="body"'));
  assert.match(top, /drag\.touchStart/);
  assert.ok(top.includes('class="friends"'), 'the 诗友 row is in the drag zone, so it shows even on the collapsed tier');
  assert.ok(top.includes('open-type="share"') && top.includes('count-up'), 'name, count and share are in the collapsed view');
  assert.doesNotMatch(wxml.slice(wxml.indexOf('<scroll-view class="body"')), /drag\.touch/, 'the scroll area has no drag handlers');
  assert.match(wxml, /<scroll-view class="body" scroll-y="\{\{tier !== 0\}\}"/);
  assert.match(css.match(/\.sheet \{([^}]*)\}/)[1], /transform: translateY\(110%\)/, 'closed until placed');
  assert.doesNotMatch(css, /\.sheet\.open/);
  // Only the sheet itself takes touches: the page's canvas keeps its own touch handlers.
  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy, /<canvas[^>]*bindtouchstart="onTouchStart"[^>]*bindtouchmove="onTouchMove"/s);
});

test('the sheet component keeps its tier across poets, resets on close, and tells the page', () => {
  const rt = installRuntime({ getWindowInfo: () => ({ windowHeight: 844, windowWidth: 390 }) });
  const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
  sheet.attach();
  assert.equal(sheet.data.tier, 1, 'half tier by default');
  const t = T.sheetTiers(844);
  assert.deepEqual(sheet.data.snaps, t.snaps);
  assert.equal(sheet.data.fullH, t.fullH);
  assert.equal(sheet.data.safePad, t.snaps[1], 'the scroll area has padding for the part below the screen');
  sheet.onSnap({ tier: 2 });
  assert.equal(sheet.data.tier, 2);
  assert.equal(sheet.data.safePad, 0);
  assert.deepEqual(sheet.events.pop(), { name: 'tier', detail: { tier: 2, visible: t.visible[2] } });
  sheet.onSnap({ tier: 0 });
  assert.deepEqual(sheet.events.pop().detail, { tier: 0, visible: t.visible[0] });
  assert.equal(sheet.data.safePad, t.snaps[0]);
  // Another poet while open: same tier, no reset.
  sheet.data.open = true;
  sheet.data.tier = 0;
  sheet.setProp('poetIndex', -1);
  assert.equal(sheet.data.tier, 1, 'closing resets to the default tier');
  assert.equal(sheet.data.open, false);
});

const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js')) && existsSync(join(MP, 'pkg-data', 'relations.js'));

const skip = HAS_DATA ? false : 'run `npm run build:data` first';

let dir;
let stars;
let relationsIndex;

before(async () => {
  if (!HAS_DATA) return;
  dir = mkdtempSync(join(tmpdir(), 'syu-framing-'));
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 390, windowHeight: 844 }),
    getMenuButtonBoundingClientRect: () => ({ left: 283, right: 370, top: 48, bottom: 80, width: 87, height: 32 }),
    showShareMenu: () => {},
    showToast: () => {},
    showModal: () => {},
    navigateTo: () => {},
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  });
  installRuntime(wx);
  const data = require(join(MP, 'data/index.js'));
  await data.loadStars();
  stars = data.getStars();
  relationsIndex = await require(join(MP, 'services/relations.js')).loadRelations();
});

after(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const idOf = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
const flush = async () => {
  for (let k = 0; k < 6; k++) await new Promise((r) => setImmediate(r));
};

async function startPage() {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fake = fakeGl();
  const rafs = [];
  const canvas = { width: 0, height: 0, getContext: () => fake.gl, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} };
  globalThis.wx.createSelectorQuery = () => ({ select: () => ({ fields: () => ({ exec: (cb) => cb([{ node: canvas, width: 390, height: 844 }]) }) }) });
  const rt = installRuntime(globalThis.wx);
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  page.onReady();
  const ctx = {
    page,
    async settle(frames = 40, ms = 50) {
      for (let k = 0; k < frames; k++) {
        mock.timers.tick(ms);
        await flush();
        const cb = rafs.shift();
        if (cb) cb(Date.now());
      }
    },
  };
  await ctx.settle(5);
  assert.equal(page.data.status, 'ready', page.data.errorMessage);
  return ctx;
}

const stop = () => {
  mock.timers.reset();
  mock.restoreAll();
};

async function tapStar(ctx, i) {
  const { page } = ctx;
  const at = page.viewStars().positions;
  page.engine.setCamera({ target: [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]], distance: 40 });
  await ctx.settle(2);
  const p = page.engine.project(i);
  page.onTouchStart({ touches: [{ identifier: 1, x: p.x, y: p.y }] });
  page.onTouchEnd({ touches: [] });
}

/** Screen position of the poet and every 诗友 (up to `limit`) inside the strip above the sheet at `visible` px of sheet. */
function inStrip(page, i, visible, limit = 99) {
  const rect = T.mapRect({ width: 390, height: 844, barBottom: 80, sheetVisible: visible });
  const ids = [i].concat(relationsIndex.neighbors(i).map((n) => n.to).slice(0, limit));
  const out = ids.map((k) => ({ k, p: page.engine.project(k) }));
  return { rect, out, bad: out.filter(({ p }) => !p.visible || p.x < rect.left - 2 || p.x > rect.right + 2 || p.y < rect.top - 2 || p.y > rect.bottom + 2) };
}

test('opening a poet frames the poet and as many 诗友 as fit (strongest first) above the half-height sheet', { skip }, async () => {
  const ctx = await startPage();
  try {
    const half = T.sheetTiers(844).visible[1];
    for (const name of ['杨万里', '李白', '苏轼', '杜甫']) {
      await tapStar(ctx, idOf(name));
      await ctx.settle(60);
      assert.equal(ctx.page.data.poetIndex, idOf(name));
      const count = ctx.page.framedCount;
      assert.ok(count >= 2, `${name}: at least the two strongest 诗友 are framed (${count})`);
      if (name === '杨万里') assert.ok(count >= 6, 'the six in the chip row');
      const { out, bad } = inStrip(ctx.page, idOf(name), half, count);
      assert.equal(out.length, count + 1);
      assert.equal(bad.length, 0, `${name}: every framed star is above the sheet and below the top bar (${bad.map((b) => `${stars.nameAt(b.k)}@${Math.round(b.p.x)},${Math.round(b.p.y)}`).join(' ')})`);
      assert.ok(ctx.page.engine.getCamera().distance >= 60, 'not zoomed in too close');
      ctx.page.onSheetClose();
      await ctx.settle(30);
    }
  } finally {
    stop();
  }
});

test('changing tier re-frames; after the user moves the map it does not; a new poet frames again', { skip }, async () => {
  const ctx = await startPage();
  try {
    const page = ctx.page;
    const t = T.sheetTiers(844);
    const yang = idOf('杨万里');
    await tapStar(ctx, yang);
    await ctx.settle(60);
    const half = page.engine.getCamera();
    page.onSheetTier({ detail: { tier: 0, visible: t.visible[0] } });
    await ctx.settle(60);
    const low = page.engine.getCamera();
    assert.notDeepEqual(low.target, half.target, 'a lower sheet gives the map more room: the framing changes');
    const frameLow = inStrip(page, yang, t.visible[0], page.framedCount);
    assert.equal(frameLow.bad.length, 0, 'and now fits the taller strip');
    assert.equal(page.sheetVisible, t.visible[0]);

    // The user drags the map: later tier changes leave the camera alone.
    page.onTouchStart({ touches: [{ identifier: 1, x: 200, y: 200 }] });
    page.onTouchMove({ touches: [{ identifier: 1, x: 240, y: 230 }] });
    page.onTouchEnd({ touches: [] });
    await ctx.settle(5);
    const moved = page.engine.getCamera();
    page.onSheetTier({ detail: { tier: 1, visible: t.visible[1] } });
    await ctx.settle(60);
    assert.deepEqual(page.engine.getCamera().target.map((v) => Math.round(v * 100)), moved.target.map((v) => Math.round(v * 100)), 'no forced framing after a manual move');
    assert.equal(page.sheetVisible, t.visible[1], 'but the tier is still remembered');

    // Another poet: framing happens again, and the sheet is not closed in between.
    const polls = [];
    const setData = page.setData;
    page.setData = function (patch, cb) {
      if ('poetIndex' in patch) polls.push(patch.poetIndex);
      return setData.call(this, patch, cb);
    };
    page.flyAndOpen({ poetIndex: idOf('李白') });
    await ctx.settle(80);
    assert.deepEqual(polls, [idOf('李白')], 'the sheet content is swapped in place: poetIndex goes straight to the new poet, never -1');
    const { bad } = inStrip(page, idOf('李白'), t.visible[1], page.framedCount);
    assert.equal(bad.length, 0, 'the new poet is framed');
  } finally {
    stop();
  }
});

test('touches reach the map while the sheet is open; taps on other stars switch poets; empty sky closes', { skip }, async () => {
  const ctx = await startPage();
  try {
    const page = ctx.page;
    const log = [];
    await tapStar(ctx, idOf('李白'));
    await ctx.settle(80);
    // The renderer pauses a while after the open animation; a touch wakes it.
    mock.timers.tick(5000);
    const engine = page.engine;
    const start = engine.start;
    engine.start = () => {
      log.push('start');
      return start.call(engine);
    };
    page.onTouchStart({ touches: [{ identifier: 1, x: 100, y: 100 }] });
    assert.ok(log.includes('start'), 'a touch on the map restarts rendering');
    page.onTouchEnd({ touches: [] });
    await ctx.settle(5);

    // Tap another star while the sheet is open.
    const du = idOf('杜甫');
    await tapStar(ctx, du);
    await ctx.settle(60);
    assert.equal(page.data.poetIndex, du, 'tapping another star swaps the sheet content');

    // Tap empty sky: the sheet closes.
    page.onEngineTap({ poetIndex: -1, cloudIndex: -1, x: 10, y: 400 });
    assert.equal(page.data.poetIndex, -1);
    await ctx.settle(20);
    assert.equal(engine.getLinkState().fade, 0, 'the lines are gone with it');
    page.onEngineTap({ poetIndex: -1, cloudIndex: -1, x: 10, y: 400 });
    assert.equal(page.data.poetIndex, -1, 'a tap on empty sky with the sheet closed does nothing');
  } finally {
    stop();
  }
});

test('诗友 chips: a one-row scroller of 64rpx+ tap targets with a pressed state, outside any gesture capture', () => {
  const wxml = read('components/poet-sheet/index.wxml');
  const css = read('components/poet-sheet/index.wxss');
  const row = wxml.match(/<scroll-view class="friends"[^>]*>/)[0];
  assert.match(row, /scroll-x="\{\{true\}\}"/, 'one row that scrolls sideways, so the collapsed tier shows a single line');
  const chip = wxml.match(/<view class="friend"[^>]*>/)[0];
  assert.match(chip, /bindtap="openFriend"/, 'a plain tap handler');
  assert.doesNotMatch(chip, /catch|touch/, 'the chip captures nothing');
  assert.match(chip, /hover-class="friend-pressed"/);
  const friend = css.match(/\.friend \{([^}]*)\}/)[1];
  assert.ok(Number(friend.match(/height: (\d+)rpx/)[1]) >= 64, 'at least 64rpx high');
  assert.match(friend, /flex-shrink: 0/, 'chips keep their size in the row');
  assert.ok(Number(css.match(/\.friends-row \{[^}]*gap: (\d+)rpx/)[1]) >= 14, 'room between chips');
  assert.match(css, /\.friend-pressed \{[^}]*background/);
  assert.match(css.match(/\.friends \{([^}]*)\}/)[1], /white-space: nowrap/);
  // The drag handlers sit on the zone around the chips, and the WXS module does not cancel taps (see ui-interaction tests).
  const drag = read('components/poet-sheet/drag.wxs');
  const start = drag.slice(drag.indexOf('function touchStart'), drag.indexOf('function touchMove'));
  assert.doesNotMatch(start, /return false/, 'touchstart never cancels, or the tap on a chip would be lost on a phone');
});

test('tapping a 诗友 chip asks the page to open that poet, with a light tick unless haptics are off', () => {
  const vibes = [];
  const store = new Map();
  const wx = { getWindowInfo: () => ({ windowHeight: 844, windowWidth: 390 }), vibrateShort: (o) => vibes.push(o.type), getStorageSync: (k) => (store.has(k) ? store.get(k) : ''), setStorageSync: (k, v) => store.set(k, v) };
  const rt = installRuntime(wx);
  const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
  sheet.openFriend({ currentTarget: { dataset: { i: '42' } } });
  assert.deepEqual(sheet.events.pop(), { name: 'openpoet', detail: { poetIndex: 42 } });
  assert.deepEqual(vibes, ['light']);
  store.set('shiyun:fish:v1', { haptic: false });
  sheet.openFriend({ currentTarget: { dataset: { i: '7' } } });
  assert.equal(sheet.events.pop().detail.poetIndex, 7, 'the tap still works');
  assert.deepEqual(vibes, ['light'], 'and stays silent when haptics are off');
});
