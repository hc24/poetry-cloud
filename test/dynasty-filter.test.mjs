// Dynasty filter: engine (fade, pick, cloud suspension, camera), selection rules, saved choice, and the
// galaxy page / strip / panel wiring. Engine and page tests use small fake stars: no generated data needed
// (only the progress-panel test reads the real star data and is skipped without it).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;
const MP = join(ROOT, 'miniprogram');
const read = (p) => readFileSync(join(MP, p), 'utf8');
const { createEngine } = require(join(MP, 'engine/index.js'));
const { STAR_VS } = require(join(MP, 'engine/shaders.js'));
const F = require(join(MP, 'engine/dynastyFilter.js'));
const sel = require(join(MP, 'shared/dynastySelect.js'));
const { createFilterPrefs, STORAGE_KEY } = require(join(MP, 'services/filterPrefs.js'));
const C = require(join(MP, 'shared/constants.js'));

/* ---------- engine ---------- */

const ATTRIBS = ['aPos', 'aColor', 'aSize', 'aSeed', 'aDyn', 'aLit', 'aOrbit', 'aStart', 'aGlyph', 'aId'];
const UNIFORMS = ['uView', 'uProj', 'uTime', 'uSizeScale', 'uTwinkle', 'uMinPoint', 'uMaxPoint', 'uDim[0]', 'uShow[0]', 'uUnlit', 'uTint', 'uPointSize', 'uColor', 'uBoost', 'uProgress', 'uRadius', 'uCenter', 'uAtlas', 'uGrid', 'uHasAtlas', 'uCloudTime', 'uPick', 'uPickPos', 'uPickAmt', 'uPartRadius', 'uCalm'];

function fakeGl() {
  const log = [];
  const uniforms = {};
  const target = {
    ALIASED_POINT_SIZE_RANGE: 'range',
    ARRAY_BUFFER: 'array',
    ACTIVE_ATTRIBUTES: 'na',
    ACTIVE_UNIFORMS: 'nu',
    getParameter: () => [1, 63],
    getShaderParameter: () => true,
    getProgramParameter: (p, what) => (what === 'na' ? ATTRIBS.length : what === 'nu' ? UNIFORMS.length : true),
    getActiveAttrib: (p, i) => ({ name: ATTRIBS[i] }),
    getActiveUniform: (p, i) => ({ name: UNIFORMS[i] }),
    getAttribLocation: () => 0,
    getUniformLocation: (p, name) => name,
    createShader: () => ({}),
    createProgram: () => ({}),
    createBuffer: () => ({}),
    isContextLost: () => false,
    bufferData: (...a) => log.push(['bufferData', a[1] && a[1].length]),
    bufferSubData: () => log.push(['bufferSubData']),
    uniformMatrix4fv: () => {},
    uniform1fv: (name, v) => (uniforms[name] = Array.from(v)),
    uniform1f: (name, v) => (uniforms[name] = v),
    uniform3f: (name, ...v) => (uniforms[name] = v),
    uniform2f: (name, ...v) => (uniforms[name] = v),
    uniform1i: (name, v) => (uniforms[name] = v),
    drawArrays: (mode, first, count) => log.push(['drawArrays', count]),
  };
  return { gl: new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => undefined) }), log, uniforms };
}

// Six stars in a row, 10 world units apart (about 26 css px on screen): 先秦, 唐, 唐, 宋, 宋, 清.
const DYNASTY_OF = [0, 2, 2, 4, 4, 6];
function setup() {
  const { gl, log, uniforms } = fakeGl();
  const rafs = [];
  let t = 1000;
  const host = { gl, now: () => t, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} };
  const n = DYNASTY_OF.length;
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) positions[i * 3] = (i - 2.5) * 10;
  const stars = {
    count: n,
    positions,
    sizes: new Float32Array(n).fill(2),
    seeds: new Float32Array(n).fill(0.5),
    dynasty: Uint8Array.from(DYNASTY_OF),
    poemCounts: new Uint32Array(n).fill(5),
    flags: new Uint8Array(n),
  };
  const engine = createEngine(host, { width: 300, height: 600, pixelRatio: 2, stars, quality: 'high' });
  const frame = (ms) => {
    t += ms;
    const cb = rafs.shift();
    if (cb) cb(t);
  };
  const frames = (count, ms) => {
    for (let k = 0; k < count; k++) frame(ms);
  };
  return { engine, log, uniforms, frame, frames };
}

const show = (uniforms) => uniforms['uShow[0]'];

test('the star shader fades by a per-dynasty uniform and moves hidden stars out of the clip volume', () => {
  assert.match(STAR_VS, /uniform float uShow\[8\]/);
  assert.match(STAR_VS, /uShow\[int\(aDyn \+ 0\.5\)\]/);
  assert.match(STAR_VS, /gl_Position = vec4\(2\.0, 2\.0, 2\.0, 1\.0\)/);
  assert.match(STAR_VS, /vAlpha = [^;]*\* show;/, 'alpha follows the fade');
});

test('default: every dynasty and the dust are fully shown', () => {
  const { engine, uniforms, frame } = setup();
  engine.start();
  frame(16);
  assert.deepEqual(show(uniforms), new Array(8).fill(1));
  assert.equal(engine.getDynastyFilter().mask, 0x7f);
  assert.equal(engine.isPoetVisible(0), true);
});

test('setDynastyFilter fades the others out softly, keeps the chosen and the dust, and uploads no buffer', () => {
  const { engine, uniforms, log, frames } = setup();
  engine.start();
  frames(2, 16);
  log.length = 0;
  engine.setDynastyFilter(1 << 2);
  frames(1, 16);
  const first = show(uniforms);
  assert.ok(first[0] < 1 && first[0] > 0.8, `a gentle first step, not a cut (${first[0]})`);
  assert.equal(first[2], 1);
  assert.equal(first[7], 1, 'dust is never filtered');
  const seen = [first[0]];
  for (let k = 0; k < 30; k++) {
    frames(1, 50);
    seen.push(show(uniforms)[0]);
  }
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a), 'monotone fade');
  assert.ok(seen.some((v) => v > 0.3 && v < 0.7), 'passes through the middle (a visible cross-fade)');
  assert.equal(seen[seen.length - 1], 0, 'ends fully hidden');
  assert.deepEqual(show(uniforms).map((v, d) => (d === 2 || d === 7 ? 1 : 0)), show(uniforms), 'only 唐 and the dust remain');
  assert.equal(log.filter((l) => l[0] === 'bufferData' || l[0] === 'bufferSubData').length, 0, 'GPU-side only: no buffer is rebuilt or patched');
  const draws = log.filter((l) => l[0] === 'drawArrays');
  assert.ok(draws.every((l) => l[1] === 6 || l[1] === 6000), 'always the same draw calls');
});

test('immediate skips the fade; an empty mask means all; fading back in works', () => {
  const { engine, uniforms, frame, frames } = setup();
  engine.start();
  frame(16);
  engine.setDynastyFilter(1 << 4, { immediate: true });
  frame(16);
  assert.deepEqual(show(uniforms), [0, 0, 0, 0, 1, 0, 0, 1]);
  engine.setDynastyFilter(0);
  assert.equal(engine.getDynastyFilter().mask, 0x7f);
  frame(16);
  assert.ok(show(uniforms)[0] > 0 && show(uniforms)[0] < 0.2, 'fades in from nothing');
  frames(20, 50);
  assert.deepEqual(show(uniforms), new Array(8).fill(1));
});

test('hidden stars cannot be picked, shown ones still can, and picking returns once they are back', () => {
  const { engine, frames } = setup();
  engine.start();
  frames(2, 16);
  const at = (i) => engine.project(i);
  assert.equal(engine.pick(at(0).x, at(0).y), 0);
  assert.equal(engine.pick(at(3).x, at(3).y), 3);
  engine.setDynastyFilter(1 << 4);
  frames(1, 16);
  assert.equal(engine.pick(at(0).x, at(0).y), -1, 'not even while it is still fading out');
  assert.equal(engine.pick(at(1).x, at(1).y), -1);
  assert.equal(engine.pick(at(3).x, at(3).y), 3);
  assert.equal(engine.isPoetVisible(0), false);
  assert.equal(engine.isPoetVisible(4), true);
  frames(30, 50);
  engine.setDynastyFilter(0x7f);
  frames(1, 16);
  assert.equal(engine.pick(at(0).x, at(0).y), -1, 'still too faint right after the switch');
  frames(10, 50);
  assert.equal(engine.pick(at(0).x, at(0).y), 0);
  assert.equal(engine.isPoetVisible(0), true);
});

test('the tap event only reports shown stars', () => {
  const { engine, frames } = setup();
  const taps = [];
  engine.on('tap', (e) => taps.push(e.poetIndex));
  engine.start();
  frames(2, 16);
  engine.setDynastyFilter(1 << 4, { immediate: true });
  const p0 = engine.project(0);
  const p3 = engine.project(3);
  for (const p of [p0, p3]) {
    engine.handleTouch('start', [{ id: 1, x: p.x, y: p.y }]);
    engine.handleTouch('end', []);
  }
  assert.deepEqual(taps, [-1, 3]);
});

test('诗云模式 shows everything while it is on and brings the filter back when it ends', () => {
  const { engine, uniforms, frames } = setup();
  engine.start();
  frames(2, 16);
  engine.setDynastyFilter(1 << 2, { immediate: true });
  frames(2, 16);
  assert.equal(show(uniforms)[4], 0);
  engine.setCloudMode(true);
  frames(20, 50);
  assert.deepEqual(show(uniforms), new Array(8).fill(1), 'the whole sky is part of the cloud');
  assert.equal(engine.getDynastyFilter().mask, 1 << 2, 'the choice itself is kept');
  const p0 = engine.project(0);
  assert.equal(engine.pick(p0.x, p0.y), 0, 'raw pick sees all stars (taps are blocked separately in cloud mode)');
  engine.setCloudMode(false);
  frames(20, 50);
  assert.deepEqual(show(uniforms), [0, 0, 1, 0, 0, 0, 0, 1], 'the filter is restored');
});

test('framing: all is the default view, a subset is centred with a distance that fits it', () => {
  const { engine } = setup();
  assert.deepEqual(engine.frameDynasties(0x7f), { target: [0, -6, 0], distance: 250, count: 6 });
  assert.equal(engine.frameDynasties(1 << 3), null, 'no 五代 stars in this sky');
  const tang = engine.frameDynasties(1 << 2);
  assert.equal(tang.count, 2);
  assert.ok(Math.abs(tang.target[0] - -10) < 1e-6, 'centroid of the two 唐 stars');
  const wide = engine.frameDynasties((1 << 0) | (1 << 6));
  assert.ok(wide.distance > tang.distance, 'a wider set sits further back');
  assert.ok(tang.distance >= 42 && wide.distance <= 280, 'calm range');
});

test('distanceForRadius: narrower screens sit further back, and the range is clamped', () => {
  const fov = (50 * Math.PI) / 180;
  assert.ok(F.distanceForRadius(46, 0.5, fov) > F.distanceForRadius(46, 1.6, fov));
  assert.equal(F.distanceForRadius(0, 0.5, fov), 42);
  assert.equal(F.distanceForRadius(1000, 0.5, fov), 280);
});

test('frameOfDynasties ignores far outliers (96th percentile) and handles an empty set', () => {
  const n = 100;
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) positions[i * 3] = i < 98 ? (i % 7) - 3 : 5000;
  const stars = { count: n, positions, dynasty: new Uint8Array(n).fill(2) };
  const f = F.frameOfDynasties(stars, 1 << 2);
  assert.ok(f.radius < 200, `radius ${f.radius}`);
  assert.equal(F.frameOfDynasties(stars, 1 << 4).count, 0);
});

test('flyToDynasties glides to the set, keeps the viewing angle, and a touch interrupts it', async () => {
  const { engine, frames } = setup();
  engine.start();
  frames(2, 16);
  const before = engine.getCamera();
  const goal = engine.frameDynasties(1 << 2);
  const done = engine.flyToDynasties(1 << 2, { durationMs: 600 });
  frames(5, 200);
  await done;
  const after = engine.getCamera();
  assert.ok(Math.abs(after.target[0] - goal.target[0]) < 1e-3);
  assert.ok(Math.abs(after.distance - goal.distance) < 1e-2);
  assert.equal(after.yaw, before.yaw);
  assert.equal(after.pitch, before.pitch);

  let resolved = false;
  const second = engine.flyToDynasties((1 << 0) | (1 << 6), { durationMs: 5000 }).then(() => (resolved = true));
  frames(1, 100);
  engine.handleTouch('start', [{ id: 1, x: 10, y: 10 }]);
  await second;
  assert.equal(resolved, true, 'a touch cancels the flight and still resolves it');
  const mid = engine.getCamera();
  assert.ok(mid.distance !== engine.frameDynasties((1 << 0) | (1 << 6)).distance, 'it stopped where the finger landed, not at the goal');
});

/* ---------- selection rules ---------- */

test('selection: first tap is solo, then add/remove, the last removal returns to all', () => {
  const A = sel.ALL_MASK;
  assert.equal(sel.toggleMask(A, 2), 1 << 2, 'from all: only 唐');
  assert.equal(sel.toggleMask(1 << 2, 4), (1 << 2) | (1 << 4), 'adds 宋');
  assert.equal(sel.toggleMask((1 << 2) | (1 << 4), 2), 1 << 4, 'removes 唐');
  assert.equal(sel.toggleMask(1 << 4, 4), A, 'removing the last one is all');
  let m = 1 << 0;
  for (const c of [1, 2, 3, 4, 5, 6]) m = sel.toggleMask(m, c);
  assert.equal(m, A, 'selecting every dynasty is the same as all');
  assert.equal(sel.normalize(0), A);
  assert.equal(sel.normalize(0x1ff), A, 'bits past the seventh are ignored');
  assert.equal(sel.withDynasty(1 << 2, 4), (1 << 2) | (1 << 4));
  assert.equal(sel.withDynasty(A, 4), A);
});

test('selection: chips and the status line', () => {
  const counts = [11, 1, 3551, 3, 9641, 233, 1];
  assert.equal(sel.summaryOf(sel.ALL_MASK, counts), '', 'nothing to say when all is shown');
  assert.equal(sel.summaryOf(1 << 2, counts), '只看 唐 · 3,551 位诗人');
  assert.equal(sel.summaryOf((1 << 2) | (1 << 4), counts), '只看 唐、宋 · 13,192 位诗人');
  assert.equal(sel.summaryOf(0b0011110, counts), '只看 4 个朝代 · 13,196 位诗人');
  const chips = sel.chipsOf(1 << 2, counts);
  assert.deepEqual(chips.map((c) => c.name), C.DYNASTIES.map((d) => d.name));
  assert.deepEqual(chips.map((c) => c.on), [false, false, true, false, false, false, false]);
  assert.match(chips[2].style, /border-color/, 'the chosen capsule is outlined in its colour');
  assert.equal(chips[0].style, '');
  assert.ok(sel.chipsOf(sel.ALL_MASK, counts).every((c) => c.on && c.style === ''), 'the default stays quiet');
  assert.deepEqual(sel.countsByDynasty({ count: 4, dynasty: Uint8Array.from([2, 2, 4, 0]) }), [1, 0, 2, 0, 1, 0, 0]);
});

test('saved selection: own storage key, survives a reload, bad values fall back to all', () => {
  const store = new Map();
  const storage = { get: (k) => store.get(k) || null, set: (k, v) => store.set(k, v) };
  assert.equal(STORAGE_KEY, 'shiyun:filter:v1');
  const a = createFilterPrefs({ storage });
  assert.equal(a.mask(), 0x7f);
  a.setMask((1 << 2) | (1 << 4));
  assert.deepEqual(store.get(STORAGE_KEY), { mask: (1 << 2) | (1 << 4) });
  assert.equal(createFilterPrefs({ storage }).mask(), (1 << 2) | (1 << 4));
  a.setMask(0);
  assert.equal(a.mask(), 0x7f, 'an empty choice is stored as all');
  for (const bad of [{ mask: 0 }, { mask: 'x' }, { mask: 999 }, { mask: 1.5 }, 'nope', null]) {
    store.set(STORAGE_KEY, bad);
    assert.equal(createFilterPrefs({ storage }).mask(), 0x7f, JSON.stringify(bad));
  }
  const settingsKey = C.STORAGE_KEYS.SETTINGS;
  assert.notEqual(STORAGE_KEY, settingsKey);
});

/* ---------- strip component ---------- */

function setupMp() {
  const dir = mkdtempSync(join(tmpdir(), 'syu-filter-'));
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 375, windowHeight: 667 }),
    getMenuButtonBoundingClientRect: () => ({ left: 268, right: 355, top: 48, bottom: 80, width: 87, height: 32 }),
    showShareMenu: () => {},
    showToast: () => {},
    showModal: () => {},
    navigateTo: () => {},
  });
  const rt = installRuntime(wx);
  return { rt, wx, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('strip component: tapping a capsule or 全部 / 清除 emits events; the layout avoids the cloud toggle and the capsule', () => {
  const { rt, cleanup } = setupMp();
  const strip = rt.loadComponent(join(MP, 'components/dynasty-filter/index.js'));
  strip.onChip({ currentTarget: { dataset: { code: '2' } } });
  strip.onAll();
  assert.deepEqual(strip.events, [
    { name: 'toggle', detail: { code: 2 } },
    { name: 'all', detail: {} },
  ]);
  cleanup();

  const wxml = read('components/dynasty-filter/index.wxml');
  const css = read('components/dynasty-filter/index.wxss');
  const toggleCss = read('components/cloud-toggle/index.wxss');
  assert.match(wxml, /scroll-x="\{\{true\}\}"/, 'slides sideways');
  assert.match(wxml, /<text class="name">全部<\/text>/);
  assert.match(wxml, /<text>清除<\/text>/);
  assert.match(wxml, /wx:for="\{\{chips\}\}"/);
  assert.match(wxml, /bindtap="onChip"/);
  assert.equal((wxml.match(/bindtap="onAll"/g) || []).length, 2, '全部 and 清除 both reset');
  assert.match(wxml, /aria-label="\{\{item\.name\}\}，\{\{item\.count\}\} 位诗人/);

  // Right edge stops before the cloud toggle (88rpx wide, 12px from the edge).
  assert.match(toggleCss, /\.toggle \{[^}]*right: 12px;[^}]*width: 88rpx/s);
  assert.match(css, /\.wrap \{[^}]*right: calc\(88rpx \+ 20px\)/s);
  assert.match(css, /\.wrap \{[^}]*left: 12px/s);
  assert.match(css, /\.wrap\.away \{[^}]*pointer-events: none/s);
  assert.match(css, /\.strip \{[^}]*-webkit-mask-image/s, 'a soft edge hints that it slides');
  const rpx = (name) => Number(css.match(new RegExp(`\\.${name} \\{[^}]*?height: (\\d+)rpx`, 's'))[1]);
  const px = (v) => (v * 375) / 750;
  const total = px(rpx('strip')) + px(rpx('status')) + 1;
  assert.ok(total <= 62, `strip plus status line take ${total.toFixed(0)}px: it must not crowd a 667px-high screen`);
  assert.ok(px(rpx('chip')) + 2 * px(8) >= 36, 'each capsule has a touch area of 36px or more');
  assert.match(read('pages/galaxy/index.wxml'), /<dynasty-filter[^>]*top="\{\{bar\.bottom \+ 8\}\}"/, 'placed under the capsule row, never beside it');
});

test('strip is hidden while a sheet, panel, poster, favourites or the cloud own the screen', () => {
  const wxml = read('pages/galaxy/index.wxml');
  const tag = wxml.match(/<dynasty-filter\b[\s\S]*?\/>/)[0];
  const expr = tag.match(/away="\{\{([^"]*)\}\}"/)[1];
  const away = (data) => new Function('scope', `with (scope) { return (${expr}); }`)(data);
  const idle = { status: 'ready', poetIndex: -1, journeyOpen: false, posterOpen: false, cloudOn: false, favOpen: false };
  assert.equal(away(idle), false);
  assert.equal(away({ ...idle, status: 'loading' }), true);
  for (const k of [{ poetIndex: 3 }, { journeyOpen: true }, { posterOpen: true }, { cloudOn: true }, { favOpen: true }]) assert.equal(away({ ...idle, ...k }), true, JSON.stringify(k));
  assert.match(tag, /bind:toggle="onFilterToggle"/);
  assert.match(tag, /bind:all="onFilterAll"/);
});

/* ---------- galaxy page ---------- */

function fakeStars() {
  const dynasty = Uint8Array.from([2, 2, 4, 4, 0, 6]);
  const ids = ['aaaaaaa', 'bbbbbbb', 'ccccccc', 'ddddddd', 'eeeeeee', 'fffffff'];
  const names = ['李白', '杜甫', '苏轼', '辛弃疾', '屈原', '纳兰性德'];
  return {
    count: 6,
    dynasty,
    poemCounts: new Uint32Array(6).fill(10),
    flags: new Uint8Array(6).fill(1),
    nameAt: (i) => names[i],
    poetIdAt: (i) => ids[i],
    indexOfPoetId: (id) => ids.indexOf(id),
  };
}

function fakeEngine(calls) {
  return {
    flyTo: async (i) => calls.push(['flyTo', i]),
    flyToDynasties: async (mask, o) => calls.push(['flyToDynasties', mask, o.durationMs]),
    frameDynasties: () => ({ target: [1, 2, 3], distance: 120, count: 2 }),
    setCamera: (s) => calls.push(['setCamera', s.distance]),
    setDynastyFilter: (mask, o) => calls.push(['filter', mask, !!(o && o.immediate)]),
    project: (i) => ({ x: 100 + i * 70, y: 200, visible: true }),
    start: () => calls.push(['start']),
    stop: () => calls.push(['stop']),
    setSelected: () => {},
    setLinks: () => {},
    clearLinks: () => {},
    getLinkState: () => ({ vertices: 0 }),
    revealAbove: () => {},
    setLitStars: () => {},
    setSkin: () => {},
    setDynastyHighlight: () => {},
    setCloudMode: (on) => calls.push(['cloud', on]),
    setCloudAtlas: () => {},
    highlightCloud: () => {},
    lightUp: () => {},
    handleTouch: () => {},
    dispose: () => {},
  };
}

function loadPage(rt, calls, saved) {
  if (saved !== undefined) globalThis.wx.setStorageSync(STORAGE_KEY, saved);
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  page.setData({ showOnboarding: false, status: 'ready' });
  clearTimeout(page.dailyTimer);
  page.stars = fakeStars();
  page.filterCountCache = null;
  page.engine = fakeEngine(calls);
  page.labelCandidates = [0, 1, 2, 3, 4, 5];
  return page;
}

test('page: restores the saved choice on load and applies it to the engine without a fade, framed on its dynasties', () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  page.filterRefresh();
  assert.equal(page.data.filterMask, 1 << 2);
  assert.equal(page.data.filterActive, true);
  assert.match(page.data.filterSummary, /^只看 唐 · 2 位诗人$/);
  assert.deepEqual(page.data.filterChips.map((c) => c.on), [false, false, true, false, false, false, false]);
  page.filterReady();
  assert.deepEqual(calls, [['filter', 1 << 2, true], ['setCamera', 120]]);
  page.onUnload();
  cleanup();
});

test('page: default is all, nothing is shown in the status line, and "all" does not move the camera on load', () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls);
  page.filterRefresh();
  assert.equal(page.data.filterActive, false);
  assert.equal(page.data.filterSummary, '');
  assert.ok(page.data.filterChips.every((c) => c.on));
  page.filterReady();
  assert.deepEqual(calls, [['filter', 0x7f, true]]);
  page.onUnload();
  cleanup();
});

test('page: tapping capsules filters, saves, labels follow, and the camera flies once after the last tap', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, wx, cleanup } = setupMp();
  try {
    const calls = [];
    const page = loadPage(rt, calls);
    page.onFilterToggle({ detail: { code: 2 } });
    assert.deepEqual(calls, [['filter', 1 << 2, false]]);
    assert.equal(page.data.filterSummary, '只看 唐 · 2 位诗人');
    assert.deepEqual(wx.getStorageSync(STORAGE_KEY), { mask: 1 << 2 }, 'saved on every change');
    page.onFilterToggle({ detail: { code: 4 } });
    assert.equal(page.data.filterSummary, '只看 唐、宋 · 4 位诗人');
    mock.timers.tick(200);
    assert.equal(calls.filter((c) => c[0] === 'flyToDynasties').length, 0, 'waits for the taps to settle');
    mock.timers.tick(300);
    const flights = calls.filter((c) => c[0] === 'flyToDynasties');
    assert.deepEqual(flights, [['flyToDynasties', (1 << 2) | (1 << 4), 1300]], 'one flight, to the final set');

    page.updateLabels();
    assert.deepEqual(page.data.labels.map((l) => l.i), [0, 1, 2, 3], 'labels of hidden dynasties are not placed');

    page.onFilterAll();
    assert.equal(page.data.filterActive, false);
    assert.deepEqual(wx.getStorageSync(STORAGE_KEY), { mask: 0x7f });
    mock.timers.tick(500);
    assert.deepEqual(calls[calls.length - 1], ['flyToDynasties', 0x7f, 1300], 'clearing flies back to the whole sky');
    const count = calls.length;
    page.onFilterAll();
    mock.timers.tick(500);
    assert.equal(calls.length, count, 'no change, no work');
    page.onUnload();
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('page: no flight while a sheet is open or in 诗云模式; a flight asked for under the progress panel waits until it closes', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, cleanup } = setupMp();
  try {
    const calls = [];
    const page = loadPage(rt, calls);
    const flights = () => calls.filter((c) => c[0] === 'flyToDynasties').length;
    page.setData({ cloudOn: true });
    page.onFilterToggle({ detail: { code: 2 } });
    mock.timers.tick(600);
    assert.equal(flights(), 0, 'cloud mode');
    assert.equal(page.data.filterMask, 1 << 2, 'the choice is still recorded');
    page.setData({ cloudOn: false, journeyOpen: true });
    page.onFilterToggle({ detail: { code: 4 } });
    mock.timers.tick(600);
    assert.equal(flights(), 0, 'the panel pauses the engine, so the flight waits');
    page.closeJourney();
    mock.timers.tick(600);
    assert.equal(flights(), 1, 'after the panel closes');
    page.onUnload();
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('page: opening a poet from a hidden dynasty (deep link, search, fished line) adds that dynasty first', async () => {
  const { rt, wx, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  page.filterRefresh();
  calls.length = 0;
  await page.flyAndOpen({ poetIndex: 2 });
  assert.deepEqual(calls.slice(0, 3), [['filter', (1 << 2) | (1 << 4), false], ['start'], ['flyTo', 2]], 'the dynasty fades in before the camera arrives');
  assert.equal(page.data.filterMask, (1 << 2) | (1 << 4));
  assert.deepEqual(wx.getStorageSync(STORAGE_KEY), { mask: (1 << 2) | (1 << 4) });
  assert.match(page.data.whisper, /宋/, 'says so, quietly');
  assert.equal(page.data.poetIndex, 2);

  calls.length = 0;
  await page.flyAndOpen({ poetIndex: 3 });
  assert.equal(calls.some((c) => c[0] === 'filter'), false, 'already shown: nothing changes');

  // Deep link: ?poet=<id> goes through the same path.
  const link = loadPage(rt, [], { mask: 1 << 4 });
  link.engine = fakeEngine((link.calls = []));
  link.pendingPoetId = 'eeeeeee';
  link.openSharedPoet();
  await new Promise((r) => setImmediate(r));
  assert.equal(link.data.filterMask, (1 << 4) | (1 << 0), '屈原 (先秦) joins the view');
  page.onUnload();
  link.onUnload();
  cleanup();
});

test("page: today's star in a hidden dynasty is not visited automatically, but the dock entry shows it", async () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 4 });
  page.filterRefresh();
  const daily = require(join(MP, 'services/daily.js'));
  const original = daily.resolveDaily;
  daily.resolveDaily = async () => ({ dateKey: '2026-12-03', poetIndex: 0, poetId: 'aaaaaaa', name: '李白', dynasty: 2, poemCount: 10, title: 't', lines: ['a', 'b'], line: '' });
  try {
    await page.showDaily({ auto: true });
    assert.equal(page.data.dailyVisible, false);
    assert.equal(calls.some((c) => c[0] === 'flyTo'), false, 'no automatic flight into a hidden dynasty');
    assert.equal(page.data.filterMask, 1 << 4, 'and the choice is untouched');
    await page.showDaily({ auto: false });
    assert.equal(page.data.filterMask, (1 << 4) | (1 << 2), 'asked for: 唐 joins');
    assert.deepEqual(calls.find((c) => c[0] === 'flyTo'), ['flyTo', 0]);
  } finally {
    daily.resolveDaily = original;
    page.onUnload();
    cleanup();
  }
});

test('page: 诗云模式 keeps the choice, the strip steps aside, and leaving the cloud shows it again', () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  page.filterRefresh();
  page.toggleCloud();
  assert.equal(page.data.cloudOn, true);
  assert.equal(page.data.filterMask, 1 << 2, 'unchanged');
  assert.deepEqual(calls.filter((c) => c[0] === 'cloud'), [['cloud', true]]);
  page.toggleCloud();
  assert.equal(page.data.cloudOn, false);
  assert.equal(page.data.filterMask, 1 << 2);
  assert.equal(page.data.filterActive, true);
  page.onUnload();
  cleanup();
});

test('page: the poet sheet and the search page do not know about the filter', () => {
  const sheet = read('components/poet-sheet/index.js');
  const search = read('pages/search/index.js');
  assert.ok(!/dynastySelect|filterMask|setDynastyFilter/.test(sheet), 'the poet sheet does not know about the filter');
  assert.ok(!/dynastySelect|filterMask|setDynastyFilter/.test(search), 'search does not know about the filter');
});

/* ---------- progress panel legend ---------- */

const HAS_DATA = existsSync(join(MP, 'data', 'stars.js'));

test('progress panel: the legend dims hidden dynasties and a tap goes to the same selection', { skip: HAS_DATA ? false : 'run `npm run build:data` first' }, () => {
  const { rt, cleanup } = setupMp();
  const panel = rt.loadComponent(join(MP, 'components/journey-panel/index.js'));
  panel.attach();
  panel.setProp('filterMask', (1 << 2) | (1 << 4));
  assert.deepEqual(panel.data.chipOff, [true, true, false, true, false, true, true]);
  panel.setProp('filterMask', 0x7f);
  assert.ok(panel.data.chipOff.every((v) => !v));

  panel.pickDynasty({ currentTarget: { dataset: { code: '2' } } });
  assert.deepEqual(panel.events, [{ name: 'dynasty', detail: { code: 2 } }]);
  assert.match(panel.data.hint, /^只看 唐 · [\d,]+ 位诗人$/, 'the panel says what the map will show');
  panel.setProp('filterMask', 1 << 2);
  panel.pickDynasty({ currentTarget: { dataset: { code: '2' } } });
  assert.equal(panel.data.hint, '星图显示全部朝代');

  const wxml = read('components/journey-panel/index.wxml');
  assert.match(wxml, /class="chip \{\{chipOff\[index\] \? 'off' : ''\}\}"[^>]*bindtap="pickDynasty"/);
  assert.match(read('pages/galaxy/index.wxml'), /<journey-panel[^>]*filter-mask="\{\{filterMask\}\}"[^>]*bind:dynasty="onFilterToggle"/, 'the page owns the selection');
  cleanup();
});

test('panel layout is unchanged: the legend rows keep their size, so 667px-high screens still fit', () => {
  const css = read('components/journey-panel/index.wxss');
  assert.match(css, /\.chip \{[^}]*width: 25%;[^}]*height: 58rpx/s);
  const { panelMetrics } = require(join(MP, 'shared/panelLayout.js'));
  const m = panelMetrics({ windowWidth: 375, windowHeight: 667, topPx: 48 });
  assert.equal(m.scroll, false, 'one screen at 667px');
});
