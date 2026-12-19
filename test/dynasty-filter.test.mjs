// Dynasty filter: engine (fade, pick, cloud suspension, camera), selection rules, saved choice, and the
// galaxy page / strip / panel wiring. Engine and page tests use small fake stars: no generated data needed
// (only the progress-panel test reads the real star data and is skipped without it).
import { test, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const read = (p) => readFileSync(join(MP, p), 'utf8');
const { createEngine } = require(join(MP, 'engine/index.js'));
const { STAR_VS } = require(join(MP, 'engine/shaders.js'));
const { createMorph, shown } = require(join(MP, 'engine/morph.js'));
const { layoutView, viewRadius } = require(join(MP, 'pkg-data/view-layout.js'));
const { getView } = require(join(MP, 'services/viewLayout.js'));
const { computeTopbar } = require(join(MP, 'shared/topbar.js'));
const sel = require(join(MP, 'shared/dynastySelect.js'));
const { createFilterPrefs, STORAGE_KEY } = require(join(MP, 'services/filterPrefs.js'));
const C = require(join(MP, 'shared/constants.js'));
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js'));

before(async () => {
  if (HAS_DATA) await require(join(MP, 'data/index.js')).loadStars();
});

/* ---------- engine ---------- */

const ATTRIBS = ['aPos', 'aPosTo', 'aColor', 'aSize', 'aSeed', 'aDyn', 'aLit', 'aOrbit', 'aStart', 'aGlyph', 'aId'];
const UNIFORMS = ['uView', 'uProj', 'uTime', 'uSizeScale', 'uTwinkle', 'uMinPoint', 'uMaxPoint', 'uDim[0]', 'uShowA', 'uShowB', 'uMorph', 'uUnlit', 'uTint', 'uPointSize', 'uColor', 'uBoost', 'uProgress', 'uRadius', 'uCenter', 'uAtlas', 'uGrid', 'uHasAtlas', 'uCloudTime', 'uPick', 'uPickPos', 'uPickAmt', 'uPartRadius', 'uCalm'];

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
    bufferData: (...a) => log.push(['bufferData', a[1] && a[1].length, a[1] && Array.from(a[1])]),
    bufferSubData: () => log.push(['bufferSubData']),
    uniformMatrix4fv: () => {},
    uniform1fv: (name, v) => (uniforms[name] = Array.from(v)),
    uniform1f: (name, v) => (uniforms[name] = v),
    uniform3f: (name, ...v) => (uniforms[name] = v),
    uniform4f: (name, ...v) => (uniforms[name] = v),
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

const show = (uniforms) => [...uniforms.uShowA, ...uniforms.uShowB];

test('the star shader fades by a per-dynasty uniform and moves hidden stars out of the clip volume', () => {
  assert.match(STAR_VS, /uniform vec4 uShowA/);
  assert.match(STAR_VS, /uniform vec4 uShowB/);
  assert.match(STAR_VS, /showOf\(aDyn\)/);
  assert.doesNotMatch(STAR_VS, /uShow\[/, 'no uniform array indexing for the view fade (some phone GPUs mishandle it)');
  assert.match(STAR_VS, /attribute vec3 aPosTo/);
  assert.match(STAR_VS, /uniform float uMorph/);
  assert.match(STAR_VS, /mix\(aPos, aPosTo/, 'stars fly between two layouts in the vertex shader');
  assert.match(STAR_VS, /gl_Position = vec4\(2\.0, 2\.0, 2\.0, 1\.0\)/);
  assert.match(STAR_VS, /vAlpha = [^;]*\* show;/, 'alpha follows the fade');
});

test('default: every dynasty and the dust are fully shown', () => {
  const { engine, uniforms, frame } = setup();
  engine.start();
  frame(16);
  assert.deepEqual(show(uniforms), new Array(8).fill(1));
  assert.equal(engine.getDynastyFilter().mask, C.ALL_DYNASTY_MASK);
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
  assert.equal(engine.getDynastyFilter().show.length, C.DYNASTIES.length, 'the fade covers every dynasty; dust is a separate slot');
  const seen = [first[0]];
  for (let k = 0; k < 30; k++) {
    frames(1, 50);
    seen.push(show(uniforms)[0]);
  }
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a), 'monotone fade');
  assert.ok(seen.some((v) => v > 0.3 && v < 0.7), 'passes through the middle (a visible cross-fade)');
  assert.equal(seen[seen.length - 1], 0, 'ends fully hidden');
  assert.deepEqual(show(uniforms).map((v, d) => (d === 2 ? 1 : 0)), show(uniforms), 'only 唐 and the dust remain');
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
  assert.deepEqual(show(uniforms), [0, 0, 0, 0, 1, 0, 0, 0]);
  engine.setDynastyFilter(0);
  assert.equal(engine.getDynastyFilter().mask, C.ALL_DYNASTY_MASK);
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
  engine.setDynastyFilter(C.ALL_DYNASTY_MASK);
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
  assert.deepEqual(show(uniforms), [0, 0, 1, 0, 0, 0, 0, 0], 'the filter is restored');
});

test('layout morph: shown() eases and staggers by seed, and a retarget starts from where the stars are drawn', () => {
  assert.equal(shown(0, 0.5), 0);
  assert.equal(shown(1, 1), 1, 'everything arrives by the end');
  assert.ok(shown(0.5, 0) > shown(0.5, 1), 'a higher seed starts later');
  const m = createMorph(new Float32Array([0, 0, 0, 10, 0, 0]), new Float32Array([0, 1]));
  const first = m.retarget(new Float32Array([0, 10, 0, 10, 10, 0]), 1000);
  assert.equal(first.from[1], 0);
  m.step(300);
  const mid = m.retarget(new Float32Array([5, 0, 0, 5, 0, 0]), 1000);
  assert.ok(mid.from[1] > 0 && mid.from[1] < 10, `star 0 is part-way (${mid.from[1]})`);
  assert.equal(mid.from[4], 0, 'star 1 has not left yet (it starts late)');
  assert.equal(m.pos()[0], 5);
  const now = m.retarget(new Float32Array([1, 1, 1, 1, 1, 1]), 0);
  assert.deepEqual(Array.from(now.from), [1, 1, 1, 1, 1, 1], 'a zero duration snaps');
  assert.equal(m.moving(), false);
});

function layoutFor(engineStars) {
  const out = new Float32Array(engineStars.length);
  for (let i = 0; i < out.length; i += 3) {
    out[i] = -engineStars[i] * 2;
    out[i + 1] = engineStars[i + 1] + 3;
    out[i + 2] = engineStars[i + 2];
  }
  return out;
}

test('setLayout: stars fly on the GPU (uMorph 0..1), two uploads in total, nothing per frame', () => {
  const { engine, uniforms, log, frames } = setup();
  engine.start();
  frames(2, 16);
  assert.equal(uniforms.uMorph, 1, 'at rest');
  const base = new Float32Array(18);
  for (let i = 0; i < 6; i++) base[i * 3] = (i - 2.5) * 10;
  log.length = 0;
  engine.setLayout(layoutFor(base));
  const uploads = log.filter((l) => l[0] === 'bufferData');
  assert.equal(uploads.length, 2, 'source and target, once');
  assert.ok(uploads.every((l) => l[1] === 18));
  const seen = [];
  for (let k = 0; k < 32; k++) {
    frames(1, 50);
    seen.push(uniforms.uMorph);
  }
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'monotone');
  assert.ok(seen[0] > 0 && seen[0] < 0.1);
  assert.equal(seen[seen.length - 1], 1, 'ends exactly at the new layout');
  assert.equal(log.filter((l) => l[0] === 'bufferData').length, 2, 'no uploads while flying');
  assert.equal(log.filter((l) => l[0] === 'bufferSubData').length, 0);
  assert.equal(engine.layoutMs, 1300);
});

test('setLayout: picking pauses while stars fly, then follows the new positions', () => {
  const { engine, frames } = setup();
  engine.start();
  frames(2, 16);
  const oldAt = engine.project(4);
  const base = new Float32Array(18);
  for (let i = 0; i < 6; i++) base[i * 3] = (i - 2.5) * 10;
  engine.setLayout(layoutFor(base));
  frames(1, 16);
  assert.equal(engine.pick(oldAt.x, oldAt.y), -1, 'nothing to tap in mid-flight');
  frames(30, 50);
  const now = engine.project(4);
  assert.ok(Math.abs(now.x - oldAt.x) > 10, 'the star moved on screen');
  assert.equal(engine.pick(now.x, now.y), 4);
  assert.notEqual(engine.pick(oldAt.x, oldAt.y), 4, 'and is no longer where it was');
  engine.setLayout(null);
  frames(30, 50);
  const back = engine.project(4);
  assert.ok(Math.abs(back.x - oldAt.x) < 1e-3, 'null is the default layout again');
});

test('setLayout: a change of mind in mid-flight starts from where the stars are drawn, immediate snaps, bad input is ignored', () => {
  const { engine, log, frames, uniforms } = setup();
  engine.start();
  frames(2, 16);
  const base = new Float32Array(18);
  for (let i = 0; i < 6; i++) base[i * 3] = (i - 2.5) * 10;
  const target = layoutFor(base);
  engine.setLayout(target);
  frames(10, 50);
  log.length = 0;
  engine.setLayout(null);
  const from = log.find((l) => l[0] === 'bufferData');
  const x0 = from[2][0];
  assert.ok(x0 !== base[0] && x0 !== target[0], `source is the blend (${x0}), not either end`);
  frames(1, 16);
  assert.ok(uniforms.uMorph < 0.05, 'restarts the flight');
  log.length = 0;
  engine.setLayout(new Float32Array(5));
  assert.equal(log.filter((l) => l[0] === 'bufferData').length, 0, 'wrong size: ignored');
  engine.setLayout(target, { immediate: true });
  frames(1, 16);
  assert.equal(uniforms.uMorph, 1, 'immediate: no flight');
});

test('诗云模式 uses the default layout and the chosen one returns afterwards', () => {
  const { engine, frames } = setup();
  engine.start();
  frames(2, 16);
  const base = new Float32Array(18);
  for (let i = 0; i < 6; i++) base[i * 3] = (i - 2.5) * 10;
  const home = engine.project(4);
  engine.setLayout(layoutFor(base), { immediate: true });
  frames(2, 16);
  const moved = engine.project(4);
  assert.ok(Math.abs(moved.x - home.x) > 10);
  engine.setCloudMode(true);
  frames(30, 50);
  assert.ok(Math.abs(engine.project(4).x - home.x) < 1e-3, 'in the cloud the stars are in their default places');
  engine.setCloudMode(false);
  frames(30, 50);
  assert.ok(Math.abs(engine.project(4).x - moved.x) < 1e-3, 'and back in the chosen galaxy');
});

test('flyTo and revealAbove aim at the laid-out position', async () => {
  const { engine, frames } = setup();
  engine.start();
  frames(2, 16);
  const base = new Float32Array(18);
  for (let i = 0; i < 6; i++) base[i * 3] = (i - 2.5) * 10;
  const lay = layoutFor(base);
  engine.setLayout(lay, { immediate: true });
  const done = engine.flyTo(5, { durationMs: 200 });
  frames(4, 100);
  await done;
  assert.ok(Math.abs(engine.getCamera().target[0] - lay[15]) < 1e-3);
});

/* ---------- the layout algorithm (pkg-data/view-layout.js) ---------- */

function syntheticSky(n = 4000) {
  const dynasty = new Uint8Array(n);
  const poemCounts = new Uint32Array(n);
  const poetIdHash = new Uint32Array(n);
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    dynasty[i] = i % 3 === 0 ? 4 : i % 3 === 1 ? 2 : 5;
    poemCounts[i] = Math.max(1, Math.round(900 / (1 + i / 20)));
    poetIdHash[i] = (Math.imul(i + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
    positions[i * 3] = 1000 + i;
  }
  return { count: n, dynasty, poemCounts, poetIdHash, positions };
}

const radiusOf = (v, i) => Math.hypot(v.positions[i * 3], v.positions[i * 3 + 2]);

test('layoutView: one dynasty fills the whole sky with arms, a bright core and a long tail', () => {
  const stars = syntheticSky(9300);
  const mask = 1 << 2;
  const members = [...Array(stars.count).keys()].filter((i) => stars.dynasty[i] === 2);
  const v = layoutView(stars, mask);
  assert.equal(v.count, members.length);
  assert.equal(v.radius, 100);
  assert.equal(v.distance, 250, 'a full-size galaxy is framed like the default view');
  const rs = members.map((i) => radiusOf(v, i)).sort((a, b) => a - b);
  const q = (p) => rs[Math.floor(p * (rs.length - 1))];
  assert.ok(q(0.95) > 85 && q(1) < 125, `the tail reaches the edge of the sky (p95 ${q(0.95).toFixed(0)})`);
  assert.ok(q(0.5) > 40 && q(0.5) < 80, `median ${q(0.5).toFixed(0)}: spread out, not clumped`);
  assert.ok(members.filter((i) => radiusOf(v, i) > 50).length / members.length > 0.35, 'plenty of stars in the outer half');
  const core = members.slice(0, Math.floor(members.length * 0.05));
  const coreR = core.reduce((a, i) => a + radiusOf(v, i), 0) / core.length;
  assert.ok(coreR < 40, `the best-known poets sit near the core (${coreR.toFixed(0)})`);
  // Sectors around the centre are all populated (arms wind around, nothing is a lump on one side).
  const sector = new Array(8).fill(0);
  for (const i of members) sector[Math.min(7, Math.floor(((Math.atan2(v.positions[i * 3 + 2], v.positions[i * 3]) + Math.PI) / (2 * Math.PI)) * 8))] += 1;
  assert.ok(sector.every((c) => c / members.length > 0.06), `sectors ${sector}`);
  // Thin disc, as in the default layout.
  assert.ok(members.every((i) => Math.abs(v.positions[i * 3 + 1]) < 40));
});

test('layoutView: deterministic, others keep their place, merged dynasties share one galaxy, the size follows the count', () => {
  const stars = syntheticSky();
  const a = layoutView(stars, 1 << 2);
  const b = layoutView(stars, 1 << 2);
  assert.deepEqual(a.positions, b.positions);
  for (let i = 0; i < stars.count; i++) if (stars.dynasty[i] !== 2) assert.equal(a.positions[i * 3], stars.positions[i * 3], 'not in the view: untouched');
  const both = layoutView(stars, (1 << 2) | (1 << 4));
  assert.equal(both.count, Array.from(stars.dynasty).filter((d) => d === 2 || d === 4).length);
  const mixed = [...Array(stars.count).keys()].filter((i) => stars.dynasty[i] !== 5);
  const mixedR = mixed.map((i) => radiusOf(both, i)).sort((x, y) => x - y);
  assert.ok(mixedR[Math.floor(mixedR.length * 0.95)] > 85, 'one merged galaxy fills the sky too');
  const tiny = { ...stars, dynasty: Uint8Array.from(stars.dynasty, (d, i) => (i < 11 ? 0 : 6)) };
  const small = layoutView(tiny, 1 << 0);
  assert.equal(small.count, 11);
  assert.ok(small.radius > 50 && small.radius < 56, `radius ${small.radius}`);
  assert.ok(small.distance >= 130 && small.distance < 140, 'a handful of poets get a smaller galaxy, not a huge close-up');
  assert.ok(small.starScale > 1 && small.starScale <= 1.8, 'and bigger small stars, within limits');
  assert.ok([...Array(11).keys()].every((i) => radiusOf(small, i) < small.radius * 1.3));
  const one = layoutView({ ...tiny, dynasty: Uint8Array.from(tiny.dynasty, (d, i) => (i === 0 ? 1 : 6)) }, 1 << 1);
  assert.ok(radiusOf(one, 0) < 3, 'a lone poet sits at the centre');
  assert.equal(viewRadius(3000), 100);
  assert.ok(viewRadius(233) > 60 && viewRadius(233) < 70);
});

test('getView: all dynasties is the default layout (null), views are cached, other star data starts clean', async () => {
  const stars = syntheticSky(600);
  assert.equal(await getView(stars, C.ALL_DYNASTY_MASK), null);
  const a = await getView(stars, 1 << 2);
  assert.equal(await getView(stars, 1 << 2), a, 'cached');
  const other = syntheticSky(600);
  assert.notEqual(await getView(other, 1 << 2), a, 'a different star list is not served from the cache');
  for (const m of [1 << 4, 1 << 5, (1 << 2) | (1 << 4), 1 << 3]) await getView(other, m);
  const again = await getView(other, 1 << 2);
  assert.deepEqual(again.positions, a.positions, 'recomputed after eviction, same result');
});

test('the view layout lives in the subpackage, not the main package', () => {
  assert.ok(existsSync(join(MP, 'pkg-data/view-layout.js')));
  assert.ok(!existsSync(join(MP, 'shared/viewLayout.js')));
  assert.match(read('services/viewLayout.js'), /require\.async\('\.\.\/pkg-data\/view-layout\.js'\)/);
  const app = JSON.parse(read('app.json'));
  assert.ok(app.subPackages.some((p) => p.root === 'pkg-data'));
  assert.ok(app.preloadRule['pages/galaxy/index'].packages.includes('pkg-data'), 'preloaded when the galaxy page opens');
});

/* ---------- selection rules ---------- */

test('selection: every capsule is exclusive, tapping the chosen one again returns to all', () => {
  const A = sel.ALL_MASK;
  assert.equal(sel.toggleMask(A, 2), 1 << 2, 'from all: only 唐');
  assert.equal(sel.toggleMask(1 << 2, 4), 1 << 4, 'another dynasty replaces it, nothing is added');
  assert.equal(sel.toggleMask((1 << 2) | (1 << 4), 2), 1 << 2, 'a saved multi-dynasty choice from before becomes solo');
  assert.equal(sel.toggleMask(1 << 4, 4), A, 'the chosen one again is all');
  assert.equal(sel.normalize(0), A);
  assert.equal(sel.normalize(0x1ff), A, 'bits past the eighth are ignored');
  assert.equal(sel.withDynasty(1 << 2, 4), (1 << 2) | (1 << 4));
  assert.equal(sel.withDynasty(A, 4), A);
});

test('selection: totals follow the chosen dynasties, the status line names the galaxy', () => {
  const stats = { poets: [11, 785, 3551, 3, 9887, 1221, 8802, 4461], poems: [648, 6881, 56960, 68, 283684, 50888, 105103, 249359] };
  assert.deepEqual(sel.totalsOf(sel.ALL_MASK, stats), { poets: 28721, poems: 753591 }, 'all: the whole library, as before');
  assert.deepEqual(sel.totalsOf(1 << 2, stats), { poets: 3551, poems: 56960 });
  assert.deepEqual(sel.totalsOf((1 << 2) | (1 << 4), stats), { poets: 13438, poems: 340644 }, 'several: the sum');
  assert.equal(sel.summaryOf(sel.ALL_MASK), '', 'nothing to say when all is shown');
  assert.equal(sel.summaryOf(1 << 2), '唐星图');
  assert.equal(sel.summaryOf((1 << 2) | (1 << 4)), '唐、宋星图');
  assert.equal(sel.summaryOf(0b0011110), '4 个朝代星图');
  assert.equal(sel.detailOf(1 << 2, stats), '唐星图 · 3,551 位诗人 · 56,960 首');
  const chips = sel.chipsOf(1 << 2, stats);
  assert.deepEqual(chips.map((c) => c.name), C.DYNASTY_ORDER.map((code) => C.DYNASTIES[code].name), 'time order: ... 元, 明, 清');
  assert.deepEqual(chips.map((c) => c.on), [false, false, true, false, false, false, false, false]);
  assert.deepEqual(chips.map((c) => c.count), C.DYNASTY_ORDER.map((code) => stats.poets[code]));
  assert.match(chips[2].style, /border-color/, 'the chosen capsule is outlined in its colour');
  assert.equal(chips[0].style, '');
  assert.ok(sel.chipsOf(sel.ALL_MASK, stats).every((c) => c.on && c.style === ''), 'the default stays quiet');
  assert.deepEqual(sel.statsByDynasty({ count: 4, dynasty: Uint8Array.from([2, 2, 4, 0]), poemCounts: Uint32Array.from([5, 7, 1, 2]) }), {
    poets: [1, 0, 2, 0, 1, 0, 0, 0],
    poems: [2, 0, 12, 0, 1, 0, 0, 0],
  });
});

test('selection: per-dynasty numbers come from the star data and match the manifest packs', { skip: HAS_DATA && existsSync(join(ROOT, 'dist', 'poetry', `v${C.DATA_VERSION}`, 'manifest.json')) ? false : 'run `npm run build:data` first' }, () => {
  const stars = require(join(MP, 'data/index.js')).getStars();
  const stats = sel.statsByDynasty(stars);
  const manifest = JSON.parse(readFileSync(join(ROOT, 'dist', 'poetry', `v${C.DATA_VERSION}`, 'manifest.json'), 'utf8'));
  for (const d of C.DYNASTIES) {
    const pack = manifest.packs.find((p) => p.id === C.PACK_IDS.dynasty(d.slug));
    assert.equal(stats.poets[d.code], pack.poets, `${d.name} poets`);
    assert.equal(stats.poems[d.code], pack.poems, `${d.name} poems`);
  }
  assert.deepEqual(sel.totalsOf(sel.ALL_MASK, stats), { poets: 28721, poems: 753591 });
});

test('saved selection: own storage key, survives a reload, bad values fall back to all', () => {
  const store = new Map();
  const storage = { get: (k) => store.get(k) || null, set: (k, v) => store.set(k, v) };
  assert.equal(STORAGE_KEY, 'shiyun:filter:v1');
  const a = createFilterPrefs({ storage });
  assert.equal(a.mask(), C.ALL_DYNASTY_MASK);
  a.setMask((1 << 2) | (1 << 4));
  assert.deepEqual(store.get(STORAGE_KEY), { mask: (1 << 2) | (1 << 4) });
  assert.equal(createFilterPrefs({ storage }).mask(), (1 << 2) | (1 << 4));
  a.setMask(0);
  assert.equal(a.mask(), C.ALL_DYNASTY_MASK, 'an empty choice is stored as all');
  for (const bad of [{ mask: 0 }, { mask: 'x' }, { mask: 999 }, { mask: 1.5 }, 'nope', null]) {
    store.set(STORAGE_KEY, bad);
    assert.equal(createFilterPrefs({ storage }).mask(), C.ALL_DYNASTY_MASK, JSON.stringify(bad));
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

test('strip component: tapping a capsule or 全部 / 回到全部 emits events', () => {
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
  assert.match(wxml, /scroll-x="\{\{true\}\}"/, 'slides sideways');
  assert.match(wxml, /<text class="name">全部<\/text>/);
  assert.match(wxml, /<text>回到全部<\/text>/);
  assert.match(wxml, /wx:for="\{\{chips\}\}"/);
  assert.match(wxml, /bindtap="onChip"/);
  assert.equal((wxml.match(/bindtap="onAll"/g) || []).length, 2, '全部 and 回到全部 both reset');
  assert.match(wxml, /aria-label="\{\{item\.name\}\}，\{\{item\.count\}\} 位诗人/);
  assert.doesNotMatch(wxml + read('components/journey-panel/index.wxml'), /筛选|只看/, 'copy says star map, not filter');
});

// Phones as WeChat reports them: [name, window width, window height, status bar, capsule rect].
const PHONES = [
  ['iPhone SE 375x667', 375, 667, 20, { left: 281, right: 368, top: 26, bottom: 58, width: 87, height: 32 }],
  ['iPhone 14 390x844', 390, 844, 47, { left: 296, right: 383, top: 51, bottom: 83, width: 87, height: 32 }],
  ['notch phone 375x812', 375, 812, 44, { left: 281, right: 368, top: 48, bottom: 80, width: 87, height: 32 }],
  ['Android 360x640', 360, 640, 24, { left: 266, right: 353, top: 30, bottom: 62, width: 87, height: 32 }],
  ['small 320x568', 320, 568, 20, { left: 226, right: 313, top: 26, bottom: 58, width: 87, height: 32 }],
  ['wide 430x932', 430, 932, 59, { left: 336, right: 423, top: 63, bottom: 95, width: 87, height: 32 }],
  ['no capsule rect (fallback)', 375, 667, 20, null],
];

test('strip layout: derived from the capsule safe area, clear of the capsule row, the counters, the cloud icon and the sheet area', () => {
  const css = read('components/dynasty-filter/index.wxss');
  const toggleCss = read('components/cloud-toggle/index.wxss');
  const rpxOf = (name, prop) => Number(css.match(new RegExp(`\\.${name} \\{[^}]*?${prop}: (\\d+)rpx`, 's'))[1]);
  assert.equal(rpxOf('strip', 'height') + rpxOf('status', 'height') + 2, 76 + 42, 'the topbar helper knows the strip height');
  assert.doesNotMatch(css.match(/\.wrap \{[^}]*\}/s)[0], /left:|right:/, 'the side margins come from computeTopbar, nothing is reserved for the cloud icon');
  assert.match(read('components/dynasty-filter/index.wxml'), /style="top: \{\{top\}\}px; left: \{\{left\}\}px; right: \{\{right\}\}px;"/);
  assert.match(read('pages/galaxy/index.wxml'), /<cloud-toggle[^>]*top="\{\{bar\.cloudTop\}\}"/, 'the cloud icon has its own row');
  assert.match(css, /\.strip \{[^}]*width: 100%/s, 'the strip fills its box and scrolls sideways');
  assert.match(read('components/dynasty-filter/index.wxml'), /<scroll-view class="strip" scroll-x="\{\{true\}\}"/);
  assert.match(toggleCss, /\.toggle \{[^}]*right: 12px;[^}]*width: 88rpx/s);
  assert.match(read('pages/galaxy/index.wxml'), /<dynasty-filter[^>]*top="\{\{bar\.stripTop\}\}"/, 'placed from the computed safe area, never a fixed offset');
  for (const [name, w, h, status, menu] of PHONES) {
    const bar = computeTopbar({ statusBarHeight: status, windowWidth: w }, menu);
    const px = (rpx) => (rpx * w) / 750;
    const counterBottom = bar.top + bar.height + px(22 * 1.5); // title row (capsule height) plus the counters line
    assert.ok(bar.stripTop >= counterBottom + 6, `${name}: ${bar.stripTop - counterBottom}px between the counters and the strip`);
    assert.ok(bar.stripTop - bar.bottom >= 18, `${name}: below the capsule row and the counters`);
    const chipTop = bar.stripTop + px(8);
    assert.ok(chipTop >= counterBottom + 8, `${name}: the capsules themselves keep 8px of air`);
    assert.equal(bar.stripLeft, 16, `${name}: left margin`);
    assert.equal(bar.stripRight, 16, `${name}: right margin: the strip spans the screen`);
    assert.ok(w - bar.stripLeft - bar.stripRight >= w - 40, `${name}: ${w - bar.stripLeft - bar.stripRight}px wide`);
    // The cloud icon sits on its own row below the strip block: no vertical overlap, so it can never read as part of the strip.
    assert.ok(bar.cloudTop >= bar.stripBottom + 4, `${name}: cloud icon ${bar.cloudTop - bar.stripBottom}px below the strip block`);
    const cloudBottom = bar.cloudTop + px(88);
    assert.ok(cloudBottom < h * 0.4, `${name}: the icon stays in the top part of the screen (${Math.round((cloudBottom / h) * 100)}%)`);
    assert.ok(bar.cloudTop > bar.top + bar.height, `${name}: below the capsule row`);
    assert.ok(Math.abs(bar.stripBottom - (bar.stripTop + px(76 + 42))) <= 1, `${name}: bottom includes the status line`);
    assert.ok(bar.stripBottom < h * 0.3, `${name}: the strip block stays in the top ${Math.round((bar.stripBottom / h) * 100)}% of the screen`);
    const labelsFrom = cloudBottom + 12;
    assert.ok(h - labelsFrom > h * 0.55, `${name}: ${Math.round(h - labelsFrom)}px left below for stars, labels, the hint and the dock`);
  }
});

test('strip layout: a poet sheet hides the strip, so it never sits behind the sheet; labels start below the status line', () => {
  const wxml = read('pages/galaxy/index.wxml');
  assert.match(wxml.match(/<dynasty-filter\b[\s\S]*?\/>/)[0], /poetIndex !== -1/);
  const { rt, cleanup } = setupMp();
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.onLoad({});
  assert.equal(page.labelTop(), page.data.bar.stripBottom + 12);
  assert.ok(page.data.bar.stripTop > page.data.bar.bottom + 18);
  cleanup();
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

// Six poets: 李白 杜甫 (唐), 苏轼 辛弃疾 (宋), 屈原 (先秦), 纳兰性德 (清).
function fakeStars() {
  const dynasty = Uint8Array.from([2, 2, 4, 4, 0, 6]);
  const ids = ['aaaaaaa', 'bbbbbbb', 'ccccccc', 'ddddddd', 'eeeeeee', 'fffffff'];
  const names = ['李白', '杜甫', '苏轼', '辛弃疾', '屈原', '纳兰性德'];
  const positions = new Float32Array(18);
  for (let i = 0; i < 6; i++) positions[i * 3] = i * 10;
  return {
    count: 6,
    dynasty,
    positions,
    poemCounts: Uint32Array.from([1000, 800, 700, 600, 50, 20]),
    poetIdHash: Uint32Array.from([11, 22, 33, 44, 55, 66]),
    flags: new Uint8Array(6).fill(1),
    nameAt: (i) => names[i],
    poetIdAt: (i) => ids[i],
    indexOfPoetId: (id) => ids.indexOf(id),
  };
}
const TOTAL = { poets: 6, poems: 3170 };

function fakeEngine(calls) {
  return {
    layoutMs: 1300,
    flyTo: async (i) => calls.push(['flyTo', i]),
    setCamera: (s, o) => calls.push(['camera', s.distance, o ? o.durationMs : 0]),
    setLayout: (p, o) => calls.push(['layout', p ? 'view' : null, !!(o && o.immediate)]),
    setDynastyFilter: (mask, o) => calls.push(['filter', mask, !!(o && o.immediate)]),
    project: (i) => ({ x: 100 + i * 70, y: 400, visible: true }),
    start: () => calls.push(['start']),
    stop: () => calls.push(['stop']),
    setSelected: () => {},
    setLinks: () => {},
    clearLinks: () => {},
    getLinkState: () => ({}),
    revealAbove: async () => {},
    linkSettleMs: 1,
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

const flush = () => new Promise((r) => setImmediate(r));

function loadPage(rt, calls, saved) {
  globalThis.wx.setStorageSync(STORAGE_KEY, saved === undefined ? null : saved);
  const page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  page.stars = fakeStars();
  page.filterStatsCache = null;
  page.onLoad({});
  page.setData({ showOnboarding: false, status: 'ready' });
  clearTimeout(page.dailyTimer);
  page.engine = fakeEngine(calls);
  return page;
}

test('page: restores the saved view at start without a flight; the top counters show its totals', async () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  assert.equal(page.data.filterMask, 1 << 2);
  assert.equal(page.data.filterSummary, '唐星图');
  assert.deepEqual(page.data.filterChips.map((c) => c.on), [false, false, true, false, false, false, false, false]);
  assert.equal(page.data.poetCount, 2);
  assert.equal(page.data.poemCount, 1800);
  await page.filterReady();
  assert.deepEqual(calls, [['filter', 1 << 2, true], ['layout', 'view', true], ['camera', 130, 0]]);
  assert.deepEqual(page.labelCandidates.slice(0, 2), [0, 1]);
  page.onUnload();
  cleanup();
});

test('page: all is the default layout and the whole-library numbers', async () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls);
  assert.equal(page.data.filterActive, false);
  assert.equal(page.data.filterSummary, '');
  assert.ok(page.data.filterChips.every((c) => c.on));
  assert.equal(page.data.poetCount, TOTAL.poets);
  assert.equal(page.data.poemCount, TOTAL.poems);
  await page.filterReady();
  assert.deepEqual(calls, [['filter', C.ALL_DYNASTY_MASK, true], ['layout', null, true]], 'no camera move for the default view');
  page.onUnload();
  cleanup();
});

test('page: a tap changes the strip and the counters at once; the engine follows once, after the last tap', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, wx, cleanup } = setupMp();
  try {
    const calls = [];
    const page = loadPage(rt, calls);
    const counters = [];
    const setData = page.setData;
    page.setData = (patch, cb) => {
      if ('poetCount' in patch) counters.push([patch.poetCount, patch.poemCount]);
      return setData(patch, cb);
    };
    page.onFilterToggle({ detail: { code: 2 } });
    assert.equal(page.data.filterSummary, '唐星图');
    assert.deepEqual([page.data.poetCount, page.data.poemCount], [2, 1800]);
    assert.deepEqual(wx.getStorageSync(STORAGE_KEY), { mask: 1 << 2 }, 'saved on every change');
    assert.deepEqual(calls, [], 'the engine waits for the taps to settle');
    page.onFilterToggle({ detail: { code: 4 } });
    assert.equal(page.data.filterSummary, '宋星图', 'exclusive: the second tap replaces the first');
    assert.deepEqual([page.data.poetCount, page.data.poemCount], [2, 1300]);
    mock.timers.tick(300);
    await flush();
    assert.deepEqual(calls, [['filter', 1 << 4, false], ['layout', 'view', false], ['start'], ['camera', 130, 1300]], 'one change of view for both taps, camera and stars in step');
    assert.equal(counters.length, 2, 'one counter update per tap, nothing per frame');
    calls.length = 0;

    page.onFilterToggle({ detail: { code: 4 } });
    assert.equal(page.data.filterActive, false, 'the chosen dynasty again is all');
    assert.deepEqual([page.data.poetCount, page.data.poemCount], [TOTAL.poets, TOTAL.poems], 'all: the whole library again');
    mock.timers.tick(300);
    await flush();
    assert.deepEqual(calls, [['filter', C.ALL_DYNASTY_MASK, false], ['layout', null, false], ['start'], ['camera', 250, 1300]], 'back to the default layout and the home camera');
    calls.length = 0;
    page.onFilterAll();
    mock.timers.tick(500);
    await flush();
    assert.deepEqual(calls, [], 'no change, no work');
    page.onUnload();
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('page: labels are picked from the chosen galaxy and wait for the stars to settle', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, cleanup } = setupMp();
  try {
    const calls = [];
    const page = loadPage(rt, calls);
    page.onFilterToggle({ detail: { code: 4 } });
    assert.deepEqual(page.labelCandidates.slice(0, 2), [2, 3], 'only 宋 poets, best-known first');
    assert.ok(page.labelCandidates.every((i) => page.stars.dynasty[i] === 4));
    mock.timers.tick(300);
    await flush();
    assert.equal(page.data.labelsVisible, false, 'hidden while the stars fly');
    mock.timers.tick(1500);
    assert.equal(page.data.labelsVisible, true);
    assert.deepEqual(page.data.labels.map((l) => l.i), [2, 3]);
    assert.ok(page.data.labels.every((l) => l.y >= page.labelTop()), 'below the strip');
    page.onUnload();
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('page: no camera flight while a sheet or 诗云模式 owns the screen; under the progress panel the change waits for it to close', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { rt, cleanup } = setupMp();
  try {
    const calls = [];
    const page = loadPage(rt, calls);
    const cameras = () => calls.filter((c) => c[0] === 'camera').length;
    page.setData({ cloudOn: true });
    page.onFilterToggle({ detail: { code: 2 } });
    mock.timers.tick(400);
    await flush();
    assert.equal(cameras(), 0, 'cloud mode');
    assert.ok(calls.some((c) => c[0] === 'layout'), 'the engine still takes the view (it shows it after the cloud)');
    assert.equal(page.data.filterMask, 1 << 2, 'the choice is recorded');
    page.setData({ cloudOn: false, journeyOpen: true });
    calls.length = 0;
    page.onFilterToggle({ detail: { code: 4 } });
    mock.timers.tick(600);
    await flush();
    assert.deepEqual(calls, [], 'the panel pauses the engine, so the change waits');
    assert.equal(page.data.poetCount, 2, 'but the numbers already follow (the panel shows them)');
    page.closeJourney();
    await flush();
    assert.equal(cameras(), 1, 'after the panel closes');
    assert.ok(calls.some((c) => c[0] === 'layout'));
    calls.length = 0;
    page.setData({ poetIndex: 2 });
    page.onFilterToggle({ detail: { code: 0 } });
    mock.timers.tick(400);
    await flush();
    assert.equal(cameras(), 0, 'sheet open: no flight');
    page.onUnload();
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('page: geometry built from star positions (relation lines) gets the positions of the chosen galaxy', async () => {
  const { rt, cleanup } = setupMp();
  const page = loadPage(rt, [], { mask: 1 << 2 });
  assert.equal(page.viewStars(), page.stars, 'before a layout is applied: the default positions');
  await page.filterReady();
  const v = page.viewStars();
  assert.notEqual(v.positions, page.stars.positions);
  assert.equal(v.positions.length, page.stars.positions.length);
  assert.equal(v.dynasty, page.stars.dynasty, 'everything else is the same star list');
  assert.equal(v.nameAt(0), '李白');
  page.onFilterAll();
  await page.applyView({ fly: false });
  assert.equal(page.viewStars(), page.stars, 'all: the default positions again');
  page.onUnload();
  cleanup();
});

test('page: leaving 诗云模式 flies the camera to the chosen galaxy', async () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  page.toggleCloud();
  assert.equal(page.data.cloudOn, true);
  assert.equal(page.data.filterMask, 1 << 2, 'unchanged');
  assert.equal(page.data.poetCount, 2, 'the counters keep the choice (the strip is away in the cloud)');
  calls.length = 0;
  page.toggleCloud();
  await flush();
  assert.deepEqual(calls.filter((c) => c[0] === 'cloud'), [['cloud', false]]);
  assert.deepEqual(calls.filter((c) => c[0] === 'camera'), [['camera', 130, 1300]]);
  page.onUnload();
  cleanup();
});

test('page: opening a poet from another galaxy (deep link, search, fished line) adds the dynasty and waits for the layout', async () => {
  const { rt, wx, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 2 });
  await page.filterReady();
  calls.length = 0;
  await page.flyAndOpen({ poetIndex: 2 });
  assert.deepEqual(calls.slice(0, 4), [['filter', (1 << 2) | (1 << 4), false], ['layout', 'view', false], ['start'], ['flyTo', 2]], 'the galaxy takes the poet in before the camera goes there');
  assert.equal(calls.filter((c) => c[0] === 'camera').length, 0, 'the flight to the poet is the only camera move');
  assert.equal(page.data.filterMask, (1 << 2) | (1 << 4));
  assert.deepEqual(wx.getStorageSync(STORAGE_KEY), { mask: (1 << 2) | (1 << 4) });
  assert.match(page.data.whisper, /已加入「宋」/);
  assert.equal(page.data.poetIndex, 2);
  assert.deepEqual([page.data.poetCount, page.data.poemCount], [4, 3100], 'the counters include the new dynasty');

  calls.length = 0;
  await page.flyAndOpen({ poetIndex: 3 });
  assert.equal(calls.some((c) => c[0] === 'filter' || c[0] === 'layout'), false, 'already in the view: nothing changes');

  const link = loadPage(rt, [], { mask: 1 << 4 });
  link.engine = fakeEngine([]);
  link.pendingPoetId = 'eeeeeee';
  link.openSharedPoet();
  await flush();
  await flush();
  assert.equal(link.data.filterMask, (1 << 4) | (1 << 0), '屈原 (先秦) joins the view');
  page.onUnload();
  link.onUnload();
  cleanup();
});

test("page: today's star in a hidden galaxy is not visited automatically, but the dock entry brings it in", async () => {
  const { rt, cleanup } = setupMp();
  const calls = [];
  const page = loadPage(rt, calls, { mask: 1 << 4 });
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

test('page: the strip is the only entry; sheet and search do not know about views', () => {
  const sheet = read('components/poet-sheet/index.js');
  const search = read('pages/search/index.js');
  assert.ok(!/dynastySelect|filterMask|setDynastyFilter|setLayout/.test(sheet), 'the poet sheet does not know about views');
  assert.ok(!/dynastySelect|filterMask|setDynastyFilter|setLayout/.test(search), 'search does not know about views');
  assert.ok(!/engine\/dynastyFilter/.test(read('pages/galaxy/index.js')));
});

test('top counters: they roll from the shown value to the new one, and a change in mid-roll continues from there', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { rt, cleanup } = setupMp();
  try {
    const counter = rt.loadComponent(join(MP, 'components/count-up/index.js'));
    counter.setProp('value', 13441);
    counter.attach();
    mock.timers.tick(3000);
    assert.equal(counter.data.display, '13,441');
    counter.setProp('value', 3551);
    mock.timers.tick(200);
    const first = Number(counter.data.display.replace(/,/g, ''));
    assert.ok(first < 13441 && first > 3551, `rolling down (${first})`);
    counter.setProp('value', 12345);
    const after = Number(counter.data.display.replace(/,/g, ''));
    assert.equal(after, first, 'a new target does not jump: it continues from the number on screen');
    const seen = [];
    for (let k = 0; k < 40; k++) {
      mock.timers.tick(40);
      seen.push(Number(counter.data.display.replace(/,/g, '')));
    }
    assert.ok(seen.every((v) => v >= first - 1 && v <= 12345), 'never below the number it started from, never flashing to 0');
    assert.equal(counter.data.display, '12,345');
    assert.equal(counter.data.final, '12,345');
    counter.detach();
  } finally {
    mock.timers.reset();
    cleanup();
  }
  const wxml = read('pages/galaxy/index.wxml');
  assert.match(wxml, /<count-up value="\{\{poetCount\}\}" duration="\{\{1500\}\}" \/>\s*<text> 位诗人 · <\/text>\s*<count-up value="\{\{poemCount\}\}"/, 'the existing counters, now driven by the chosen view');
  assert.match(read('pages/galaxy/filter.js'), /poetCount: totals\.poets,\s*poemCount: totals\.poems/);
});

/* ---------- progress panel legend ---------- */


test('progress panel: the legend dims hidden dynasties and a tap goes to the same selection', { skip: HAS_DATA ? false : 'run `npm run build:data` first' }, () => {
  const { rt, cleanup } = setupMp();
  const panel = rt.loadComponent(join(MP, 'components/journey-panel/index.js'));
  panel.attach();
  panel.setProp('filterMask', (1 << 2) | (1 << 4));
  assert.deepEqual(panel.data.chipOff, [true, true, false, true, false, true, true, true]);
  panel.setProp('filterMask', C.ALL_DYNASTY_MASK);
  assert.ok(panel.data.chipOff.every((v) => !v));

  panel.pickDynasty({ currentTarget: { dataset: { code: '2' } } });
  assert.deepEqual(panel.events, [{ name: 'dynasty', detail: { code: 2 } }]);
  assert.match(panel.data.hint, /^唐星图 · [\d,]+ 位诗人 · [\d,]+ 首$/, 'the panel (which covers the counters) says what the map will show');
  panel.setProp('filterMask', 1 << 2);
  panel.pickDynasty({ currentTarget: { dataset: { code: '2' } } });
  assert.equal(panel.data.hint, '回到全部朝代的星图');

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
