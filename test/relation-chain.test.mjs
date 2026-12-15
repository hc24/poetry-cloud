// The whole chain on the real star list and the real galaxy page: a tap on a star -> openPoet -> relation index ->
// line geometry -> engine upload -> draw calls with a fake WebGL context. Covers the full sky, single-dynasty views,
// a poet from a hidden dynasty, switching poets, leaving 诗云模式, and the phone-side diagnostics.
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
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js')) && existsSync(join(MP, 'pkg-data', 'relations.js'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';
const STRIDE = 15;

let dir;
let toasts;
let accountInfo;
let stars;
let relationsIndex;

before(async () => {
  if (!HAS_DATA) return;
  dir = mkdtempSync(join(tmpdir(), 'syu-chain-'));
  toasts = [];
  accountInfo = () => ({ miniProgram: { envVersion: 'develop' } });
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 390, windowHeight: 844 }),
    getMenuButtonBoundingClientRect: () => ({ left: 283, right: 370, top: 48, bottom: 80, width: 87, height: 32 }),
    showShareMenu: () => {},
    showToast: (o) => toasts.push(o.title),
    showModal: () => {},
    navigateTo: () => {},
    getAccountInfoSync: () => accountInfo(),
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

/** A galaxy page on the real engine with a fake GL canvas and a clock the test advances. */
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
    fake,
    async settle(frames = 40, ms = 50) {
      for (let k = 0; k < frames; k++) {
        mock.timers.tick(ms);
        await flush();
        const cb = rafs.shift();
        if (cb) cb(Date.now());
      }
    },
    lineDraws: () => fake.draws.filter((d) => d.mode === 4),
    haloDraws: () => fake.draws.filter((d) => d.mode === 0 && d.count === 1),
  };
  await ctx.settle(5);
  assert.equal(page.data.status, 'ready', page.data.errorMessage);
  return ctx;
}

function stop() {
  mock.timers.reset();
  mock.restoreAll();
}

/** The last upload with `length` floats. */
const lastUpload = (fake, length) => fake.uploads.filter((u) => u[0] === 'bufferData' && u[2] && u[2].length === length).pop()?.[2];

async function tapStar(ctx, i) {
  const { page } = ctx;
  const at = page.viewStars().positions;
  page.engine.setCamera({ target: [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]], distance: 40 });
  await ctx.settle(2);
  const p = page.engine.project(i);
  assert.ok(p.visible, `${stars.nameAt(i)} is on screen`);
  page.onTouchStart({ touches: [{ identifier: 1, x: p.x, y: p.y }] });
  page.onTouchEnd({ touches: [] });
}

/** Asserts that the selected poet's lines were built from the positions the engine draws the stars at, and are being drawn. */
async function expectLines(ctx, i, label) {
  const { page, fake } = ctx;
  await ctx.settle(60);
  assert.equal(page.data.poetIndex, i, `${label}: the sheet is open for ${stars.nameAt(i)}`);
  const list = relationsIndex.neighbors(i);
  assert.ok(list.length > 0, `${label}: ${stars.nameAt(i)} has neighbours`);
  const st = page.engine.getLinkState();
  const expected = Math.min(list.length, 24);
  assert.equal(st.vertices, expected * 72, `${label}: line vertices`);
  assert.ok(st.drawn > 0 && st.fade === 1 && st.glError === 0, `${label}: drawn ${st.drawn}, fade ${st.fade}, glError ${st.glError}`);
  const view = page.viewStars().positions;
  // The engine's morph target (what stars rest at) equals the page's view positions: lines and stars share one layout.
  const target = lastUpload(fake, stars.count * 3);
  if (page.viewPositions) {
    assert.ok(page.viewPositions === view);
    assert.equal(lastUpload(fake, stars.count * 3).length, view.length);
  }
  const data = lastUpload(fake, st.vertices * STRIDE);
  assert.ok(data, `${label}: the vertices were uploaded`);
  const near = (a, b) => Math.abs(a - b) < 1e-3;
  const src = [view[i * 3], view[i * 3 + 1], view[i * 3 + 2]];
  assert.ok([0, 1, 2].every((k) => near(data[k], src[k])), `${label}: the lines start at the star's current place`);
  const ends = new Set();
  for (let v = 0; v < data.length; v += STRIDE) if (data[v + 9] === 1) ends.add([data[v], data[v + 1], data[v + 2]].map((x) => x.toFixed(2)).join(','));
  const want = new Set(list.slice(0, 24).map((n) => [view[n.to * 3], view[n.to * 3 + 1], view[n.to * 3 + 2]].map((x) => x.toFixed(2)).join(',')));
  for (const e of want) assert.ok(ends.has(e), `${label}: an arc ends at ${e}`);
  void target;
  const draw = ctx.lineDraws().pop();
  const show = [...draw.uniforms.uShowA, ...draw.uniforms.uShowB];
  const dyn = (k) => stars.dynasty[k];
  assert.ok(show[dyn(i)] > 0.99, `${label}: the source dynasty is shown (${show[dyn(i)]})`);
  for (const n of list.slice(0, 24)) assert.ok(show[dyn(n.to)] > 0.99, `${label}: dynasty of ${stars.nameAt(n.to)} is shown in the line shader`);
  assert.equal(draw.uniforms.uVis, 1);
  assert.equal(draw.uniforms.uFade, 1);
  assert.ok(ctx.haloDraws().length >= expected);
  const p = page.engine.project(i);
  assert.ok(p.visible && p.y < 844 * 0.54, `${label}: the star sits above the half-height sheet (y ${Math.round(p.y)})`);
}

async function closeSheet(ctx) {
  ctx.page.onSheetClose();
  await ctx.settle(30);
  const n = ctx.lineDraws().length;
  await ctx.settle(5);
  assert.equal(ctx.lineDraws().length, n, 'lines are gone after the sheet closes');
  assert.equal(ctx.page.engine.getLinkState().fade, 0);
}

test('full sky: tapping 李白, 杜甫 and 苏轼 draws their lines at the stars\' places', { skip }, async () => {
  const ctx = await startPage();
  try {
    for (const name of ['李白', '杜甫', '苏轼']) {
      await tapStar(ctx, idOf(name));
      await expectLines(ctx, idOf(name), `all/${name}`);
      await closeSheet(ctx);
    }
  } finally {
    stop();
  }
});

test('single-dynasty views: 唐 for 李白 and 杜甫, 宋 for 苏轼, lines follow the view layout', { skip }, async () => {
  const ctx = await startPage();
  try {
    await ctx.page.applyFilterMask(1 << 2, { now: true });
    await ctx.settle(60);
    assert.ok(ctx.page.viewPositions, 'the 唐 galaxy has its own layout');
    assert.notDeepEqual([...ctx.page.viewPositions], [...stars.positions], 'the chosen dynasty gets its own galaxy');
    for (const name of ['李白', '杜甫']) {
      await tapStar(ctx, idOf(name));
      await expectLines(ctx, idOf(name), `tang/${name}`);
      await closeSheet(ctx);
    }
    await ctx.page.applyFilterMask(1 << 4, { now: true });
    await ctx.settle(60);
    await tapStar(ctx, idOf('苏轼'));
    await expectLines(ctx, idOf('苏轼'), 'song/苏轼');
    await closeSheet(ctx);
    // Back to everything.
    await ctx.page.applyFilterMask(0xff, { now: true });
    await ctx.settle(60);
    assert.equal(ctx.page.viewPositions, null);
    await tapStar(ctx, idOf('杜甫'));
    await expectLines(ctx, idOf('杜甫'), 'all again/杜甫');
  } finally {
    stop();
  }
});

test('a tap while the stars fly to a new layout is ignored; once they settle it works', { skip }, async () => {
  const ctx = await startPage();
  try {
    const p0 = ctx.page.engine.project(idOf('李白'));
    ctx.page.applyFilterMask(1 << 2, { now: true });
    await ctx.settle(3, 100);
    assert.ok(ctx.page.engine.getLinkState().vertices === 0);
    assert.equal(ctx.page.engine.pick(p0.x, p0.y), -1, 'picking pauses while stars are in flight');
    await ctx.settle(40);
    await tapStar(ctx, idOf('李白'));
    await expectLines(ctx, idOf('李白'), 'after morph');
  } finally {
    stop();
  }
});

test('a poet from a hidden dynasty (search, deep link): the view gains the dynasty, then the lines show with every end visible', { skip }, async () => {
  const ctx = await startPage();
  try {
    await ctx.page.applyFilterMask(1 << 2, { now: true });
    await ctx.settle(60);
    const su = idOf('苏轼');
    ctx.page.flyAndOpen({ poetIndex: su });
    await ctx.settle(100);
    assert.equal(ctx.page.currentFilterMask(), (1 << 2) | (1 << 4));
    await expectLines(ctx, su, 'hidden dynasty/苏轼');
  } finally {
    stop();
  }
});

test('switching poets without closing the sheet, then closing, then another poet', { skip }, async () => {
  const ctx = await startPage();
  try {
    await tapStar(ctx, idOf('李白'));
    await expectLines(ctx, idOf('李白'), 'first');
    ctx.page.flyAndOpen({ poetIndex: idOf('杜甫') });
    await ctx.settle(100);
    await expectLines(ctx, idOf('杜甫'), 'switched');
    ctx.page.flyAndOpen({ poetIndex: idOf('杜甫') });
    await ctx.settle(100);
    assert.equal(ctx.page.engine.getLinkState().vertices > 0, true, 'opening the same poet again keeps the lines');
    await closeSheet(ctx);
    await tapStar(ctx, idOf('苏轼'));
    await expectLines(ctx, idOf('苏轼'), 'after close');
  } finally {
    stop();
  }
});

test('leaving 诗云模式: the lines come back for the next selection, in the full sky and in a view', { skip }, async () => {
  const ctx = await startPage();
  try {
    ctx.page.toggleCloud();
    await ctx.settle(80);
    ctx.page.toggleCloud();
    await ctx.settle(80);
    await tapStar(ctx, idOf('李白'));
    await expectLines(ctx, idOf('李白'), 'after cloud');
    await closeSheet(ctx);
    await ctx.page.applyFilterMask(1 << 2, { now: true });
    await ctx.settle(60);
    ctx.page.toggleCloud();
    await ctx.settle(80);
    ctx.page.toggleCloud();
    await ctx.settle(100);
    await tapStar(ctx, idOf('杜甫'));
    await expectLines(ctx, idOf('杜甫'), 'view after cloud');
  } finally {
    stop();
  }
});

test('diagnostics are off by default in every build; only the storage switch shiyun:debug:v1 = "on" turns the toasts on; console lines stay', { skip }, async () => {
  const builds = [
    ['develop', () => ({ miniProgram: { envVersion: 'develop' } })],
    ['trial', () => ({ miniProgram: { envVersion: 'trial' } })],
    ['release', () => ({ miniProgram: { envVersion: 'release' } })],
    ['throws', () => { throw new Error('getAccountInfoSync:fail'); }],
    ['no miniProgram field', () => ({})],
  ];
  for (const [label, info] of builds) {
    toasts.length = 0;
    accountInfo = info;
    globalThis.wx.setStorageSync('shiyun:debug:v1', '');
    const ctx = await startPage();
    const log = mock.method(console, 'log', () => {});
    try {
      await tapStar(ctx, idOf('杜甫'));
      await ctx.settle(60);
      assert.deepEqual(toasts, [], `${label}: no toast by default`);
      assert.equal(ctx.page.data.buildInfo, '', `${label}: no fingerprint by default`);
      assert.ok(log.mock.calls.some((c) => /\[relations\] ok/.test(String(c.arguments[0]))), `${label}: the console line is still written`);
      assert.ok(ctx.page.engine.getLinkState().vertices > 0, `${label}: the lines are drawn all the same`);
    } finally {
      stop();
    }
  }
  // Anything but exactly 'on' leaves them off (old values that used to switch them on included).
  for (const value of ['off', true, 1, '1', 'yes', 'ON']) {
    accountInfo = () => ({ miniProgram: { envVersion: 'develop' } });
    globalThis.wx.setStorageSync('shiyun:debug:v1', value);
    toasts.length = 0;
    const ctx = await startPage();
    try {
      await tapStar(ctx, idOf('杜甫'));
      await ctx.settle(60);
      assert.deepEqual(toasts, [], `${JSON.stringify(value)} does not switch diagnostics on`);
    } finally {
      stop();
    }
  }
  // Switched on: a toast per selection and the fingerprint, whatever the build type.
  for (const env of ['release', 'develop']) {
    accountInfo = () => ({ miniProgram: { envVersion: env } });
    globalThis.wx.setStorageSync('shiyun:debug:v1', 'on');
    toasts.length = 0;
    const on = await startPage();
    try {
      await tapStar(on, idOf('杜甫'));
      await on.settle(60);
      const expected = relationsIndex.neighbors(idOf('杜甫')).length;
      assert.deepEqual(toasts, [`关系:ok 边${expected} 顶点${Math.min(expected, 24) * 72}`], `${env}: one toast`);
      assert.match(on.page.data.buildInfo, /^build r\d+ · rel /);
      await closeSheet(on);
      toasts.length = 0;
      await tapStar(on, idOf('李白'));
      await on.settle(60);
      assert.equal(toasts.length, 1, `${env}: a second selection toasts again`);
    } finally {
      stop();
    }
  }
  globalThis.wx.setStorageSync('shiyun:debug:v1', '');
  accountInfo = () => ({ miniProgram: { envVersion: 'develop' } });
});

test('fingerprint (diagnostics on): the corner of the star map shows the code revision and the edge count and hash of the data that is in the package', { skip }, async () => {
  const { expectedFingerprint } = await import('../pipeline/src/doctor.mjs');
  globalThis.wx.setStorageSync('shiyun:debug:v1', 'on');
  const ctx = await startPage();
  try {
    await ctx.settle(10);
    assert.equal(ctx.page.data.buildInfo, expectedFingerprint().text);
    assert.match(ctx.page.data.buildInfo, /^build r\d+ · rel \d+#[0-9a-f]{6}$/);
    assert.equal(expectedFingerprint().poetCount, stars.count);
    assert.match(readFileSync(join(MP, 'pages/galaxy/index.wxml'), 'utf8'), /<view class="build-info" wx:if="\{\{buildInfo\}\}">/);
  } finally {
    globalThis.wx.setStorageSync('shiyun:debug:v1', '');
    stop();
  }
});
