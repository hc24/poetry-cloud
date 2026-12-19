// 诗云模式: quatrain counter math, particle layout, mode transition, budget, atlas, mode toggling on the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const MP = fileURLToPath(new URL('../miniprogram/', import.meta.url));
const Q = require('../miniprogram/shared/quatrain.js');
const K = require('../miniprogram/shared/cloud.js');
const { renderAtlas, ATLAS_SIZE, CELL } = require('../miniprogram/shared/cloudAtlas.js');
const { CLOUD_CHARS, CORPUS_DISTINCT } = require('../miniprogram/shared/cloud-chars.js');
const { cloudData, cloudMethods } = require('../miniprogram/pages/galaxy/cloud.js');
const progressMod = require('../miniprogram/services/progress.js');
const read = (p) => readFileSync(MP + p, 'utf8');

test('quatrain count: 5000^20 is about 10 的 74 次方', () => {
  const d = Q.describeQuatrains();
  assert.equal(d.vocab, 5000);
  assert.ok(Math.abs(d.log10 - 73.979) < 0.001, `log10 ${d.log10}`);
  assert.equal(d.exponent, 74);
  assert.equal(d.floor, 73);
  assert.ok(d.mantissa > 9.5 && d.mantissa < 9.6, `mantissa ${d.mantissa}`);
  assert.equal(Q.describeQuatrains(10000).exponent, 80, '10000^20 is exactly 10^80');
  assert.equal(Q.describeQuatrains(10).exponent, 20);
  assert.equal(Q.quatrainLog10(5000, 1), Math.log10(5000));
  // A cross-check with exact integers: 5000^20 has 74 digits.
  assert.equal((5000n ** 20n).toString().length, 74);
  assert.equal(CORPUS_DISTINCT > 5000, true, 'the real corpus has more than 5000 distinct characters');
});

test('counter line follows how much has been read', () => {
  assert.match(Q.cloudLine(0), /还没被读过/);
  assert.notEqual(Q.cloudLine(3), Q.cloudLine(0));
  assert.notEqual(Q.cloudLine(50), Q.cloudLine(3));
  assert.notEqual(Q.cloudLine(500), Q.cloudLine(50));
  assert.notEqual(Q.cloudLine(5000), Q.cloudLine(500));
  assert.equal(Q.cloudLine(-4), Q.cloudLine(0));
  assert.equal(Q.cloudLine(NaN), Q.cloudLine(0));
});

function stars(n) {
  const positions = new Float32Array(n * 3).map((_, i) => i * 0.5);
  const colors = new Float32Array(n * 3).map((_, i) => (i % 7) / 7);
  return { starCount: n, positions, colors };
}

test('particles are deterministic, bounded, and any prefix is an even thinning', () => {
  const s = stars(500);
  const a = K.buildParticles({ count: 4000, glyphCount: 256, ...s });
  const b = K.buildParticles({ count: 4000, glyphCount: 256, ...s });
  assert.deepEqual(a.orbit, b.orbit);
  assert.deepEqual(a.glyph, b.glyph);
  assert.notDeepEqual(K.buildParticles({ count: 100, glyphCount: 256, seed: 1, ...s }).orbit, K.buildParticles({ count: 100, glyphCount: 256, seed: 2, ...s }).orbit);
  const small = K.buildParticles({ count: 1200, glyphCount: 256, ...s });
  assert.deepEqual(small.orbit, a.orbit.slice(0, 1200 * 3), 'the smaller budget is the first part of the larger one');
  for (let i = 0; i < a.count; i++) {
    assert.ok(a.orbit[i * 3] >= 0 && a.orbit[i * 3] <= 1);
    assert.ok(a.orbit[i * 3 + 1] >= 0 && a.orbit[i * 3 + 1] <= Math.PI * 2);
    assert.ok(a.orbit[i * 3 + 2] >= -1 && a.orbit[i * 3 + 2] <= 1);
    assert.ok(a.glyph[i] >= 0 && a.glyph[i] < 256 && Number.isInteger(a.glyph[i]));
    assert.ok(a.seed[i] >= 0 && a.seed[i] < 1 && a.size[i] >= 3 && a.size[i] <= 12);
  }
  // Every start position is a real star position, and the prefix thinning is even across the cloud.
  const positions = new Set();
  for (let i = 0; i < 500; i++) positions.add(`${s.positions[i * 3]},${s.positions[i * 3 + 1]},${s.positions[i * 3 + 2]}`);
  for (let i = 0; i < 200; i++) assert.ok(positions.has(`${a.start[i * 3]},${a.start[i * 3 + 1]},${a.start[i * 3 + 2]}`));
  const mean = (arr, n) => arr.slice(0, n).reduce((x, y) => x + y, 0) / n;
  assert.ok(Math.abs(mean(small.orbit.filter((_, i) => i % 3 === 0), 1200) - mean(a.orbit.filter((_, i) => i % 3 === 0), 4000)) < 0.03);
  // Frequent characters come up more often than rare ones.
  const low = a.glyph.filter((g) => g < 32).length;
  const high = a.glyph.filter((g) => g >= 224).length;
  assert.ok(low > high * 2, `${low} vs ${high}`);
  assert.equal(K.buildParticles({ count: 10, glyphCount: 0, ...s }).glyph.every((g) => g === 0), true, 'no atlas: single glyph slot');
});

test('mode transition: linear in time, reversible, inactive when settled off', () => {
  const c = K.createCloudController(1000);
  assert.equal(c.progressAt(0), 0);
  assert.equal(c.active(0), false);
  c.setTarget(true, 100);
  assert.equal(c.progressAt(100), 0);
  assert.equal(c.progressAt(600), 0.5);
  assert.equal(c.progressAt(5000), 1);
  assert.equal(c.active(100), true);
  assert.equal(c.settled(600), false);
  assert.equal(c.settled(1100), true);
  c.setTarget(true, 200);
  assert.equal(c.progressAt(600), 0.5, 'same target again changes nothing');
  c.setTarget(false, 600);
  assert.equal(c.progressAt(600), 0.5, 'reversal continues from where it was');
  assert.equal(c.progressAt(850), 0.25);
  assert.equal(c.progressAt(1100), 0);
  assert.equal(c.active(1100), false);
  assert.equal(c.target(), 0);
  c.setTarget(true, 2000);
  c.setTarget(false, 2200);
  c.setTarget(true, 2300);
  assert.ok(c.progressAt(2300) > 0 && c.progressAt(2300) < 0.2, 'rapid toggling stays continuous');
});

test('adaptive budget: steps down only when fully formed and slow', () => {
  assert.deepEqual(K.LEVELS, [4000, 2500, 1200]);
  assert.equal(K.nextLevel(0, 30, 1), 1);
  assert.equal(K.nextLevel(1, 30, 1), 2);
  assert.equal(K.nextLevel(2, 10, 1), 2, 'already the smallest');
  assert.equal(K.nextLevel(0, 60, 1), 0, 'fast: keep');
  assert.equal(K.nextLevel(0, 20, 0.5), 0, 'mid-transition hiccups do not count');
  assert.equal(K.nextLevel(0, 0, 1), 0, 'no measurement yet');
  assert.equal(K.startLevel('low'), 2);
  assert.equal(K.startLevel('auto'), 0);
});

test('glyph atlas: one cell per character, raw RGBA, capped at the grid', () => {
  const draws = [];
  const makeCanvas = (w, h) => ({
    getContext: () => ({
      clearRect() {},
      fillText: (ch, x, y) => draws.push([ch, x, y]),
      getImageData: (x, y, ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4) }),
      set fillStyle(v) {},
      set textAlign(v) {},
      set textBaseline(v) {},
      set font(v) {},
    }),
  });
  const atlas = renderAtlas(makeCanvas, '诗云宇宙星');
  assert.equal(atlas.count, 5);
  assert.equal(atlas.cols, ATLAS_SIZE / CELL);
  assert.equal(atlas.pixels.length, ATLAS_SIZE * ATLAS_SIZE * 4);
  assert.ok(atlas.pixels instanceof Uint8Array);
  assert.deepEqual(draws.map((d) => d[0]), ['诗', '云', '宇', '宙', '星']);
  assert.ok(Math.abs(draws[1][1] - (CELL + CELL / 2)) < 1e-9, 'second character sits in the second column');
  const all = renderAtlas(makeCanvas, CLOUD_CHARS + CLOUD_CHARS);
  assert.equal(all.count, 256, 'at most cols x cols glyphs');
  assert.equal(renderAtlas(() => null, 'x'), null);
  assert.equal(renderAtlas(() => ({ getContext: () => null }), 'x'), null);
});

test('cloud characters: 256 distinct Han characters from the corpus, most frequent first', () => {
  const chars = Array.from(CLOUD_CHARS);
  assert.equal(chars.length, 256);
  assert.equal(new Set(chars).size, 256);
  assert.ok(chars.every((c) => /\p{Script=Han}/u.test(c)));
  for (const c of '不人一无风山') assert.ok(chars.indexOf(c) >= 0 && chars.indexOf(c) < 12, `${c} is among the most frequent`);
  assert.ok(chars.includes('月') && chars.includes('云'));
});

function cloudPage() {
  return {
    ...cloudMethods,
    data: { ...cloudData },
    setData(patch) { Object.assign(this.data, patch); },
    engine: { setCloudMode() {}, highlightCloud() {} },
    filterAfterCloud() {},
    fishToken: 0,
  };
}

test('atlas warms in batches, resumes on an early tap, and stops on unload', (t) => {
  const original = globalThis.wx;
  t.after(() => { if (original) globalThis.wx = original; else delete globalThis.wx; });
  const glyphs = [];
  globalThis.wx = {
    createOffscreenCanvas: () => ({
      getContext: () => ({
        clearRect() {},
        fillText(ch) { glyphs.push(ch); },
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      }),
    }),
  };
  for (const scenario of ['normal', 'early', 'unload']) {
    glyphs.length = 0;
    const page = cloudPage();
    const calls = [];
    let next;
    page.canvas = {
      requestAnimationFrame(cb) { next = cb; return 0; },
      cancelAnimationFrame() { next = null; },
    };
    const frame = () => { const cb = next; next = null; cb(); };
    page.engine.setCloudAtlas = () => calls.push('atlas');
    page.engine.setCloudMode = () => calls.push('mode');
    page.cloudReady();
    assert.equal(glyphs.length, 0);
    frame();
    assert.ok(glyphs.length > 0 && glyphs.length < 256);
    if (scenario === 'unload') {
      page.cloudUnload();
      assert.equal(next, null);
      assert.deepEqual(calls, []);
      continue;
    }
    if (scenario === 'normal') {
      while (next) frame();
      assert.deepEqual(calls, ['atlas']);
    }
    page.toggleCloud();
    if (next) frame();
    assert.equal(glyphs.join(''), CLOUD_CHARS);
    assert.deepEqual(calls, ['atlas', 'mode']);
    page.cloudUnload();
  }
});

test('fishing waits for the transition, cancelling pending work on reversal or unload', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = cloudPage();
  let builds = 0;
  page.ensureFishIndex = () => { builds++; };
  page.toggleCloud();
  t.mock.timers.tick(K.TRANSITION_MS - 1);
  assert.equal(builds, 0);
  page.toggleCloud();
  t.mock.timers.tick(K.TRANSITION_MS);
  assert.equal(builds, 0);
  page.toggleCloud();
  t.mock.timers.tick(K.TRANSITION_MS);
  assert.equal(builds, 1);
  page.toggleCloud();
  page.toggleCloud();
  page.cloudUnload();
  t.mock.timers.tick(K.TRANSITION_MS);
  assert.equal(builds, 1);
});

test('poems read: counted once per poem, persisted, counts as activity', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const p = progressMod.createProgress({ storage, now: () => new Date('2026-12-03T10:00:00') });
  assert.equal(p.getSummary().poemsRead, 0);
  assert.deepEqual(p.markPoemRead('abc', 4), { newlyRead: true, count: 1 });
  assert.deepEqual(p.markPoemRead('abc', 4), { newlyRead: false, count: 1 });
  p.markPoemRead('abc', 9);
  p.markPoemRead('xyz', 4);
  assert.equal(p.getSummary().poemsRead, 3);
  assert.equal(p.getSummary().streak.current, 1, 'reading a poem keeps the streak');
  assert.equal(p.markPoemRead('', 1).newlyRead, false);
  assert.equal(p.markPoemRead('abc', -1).newlyRead, false);
  assert.equal(p.markPoemRead('abc', 1.5).newlyRead, false);
  const events = [];
  p.subscribe((e) => events.push(e.type));
  p.markPoemRead('abc', 10);
  assert.ok(events.includes('poem'));
  assert.equal(progressMod.createProgress({ storage }).getSummary().poemsRead, 4);
  store.set('shiyun:progress:v1', JSON.stringify({ poems: { a: [1, 1, 2, -3, 'x'], b: 'nope', '': [1] } }));
  assert.equal(progressMod.createProgress({ storage }).getSummary().poemsRead, 2, 'corrupt entries are dropped');
});

test('markup: toggle sits at the right on its own row below the strip, the counter is centred, neither touches the other or the dock', () => {
  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy, /<cloud-toggle[\s\S]*?top="\{\{bar\.cloudTop\}\}"[\s\S]*?bind:toggle="toggleCloud"/);
  assert.match(galaxy, /class="cloud-counter [^"]*"[^>]*wx:if="\{\{cloudShow\}\}" style="top: \{\{bar\.bottom \+ 24\}\}px;"/);
  const toggleCss = read('components/cloud-toggle/index.wxss');
  const counterCss = read('pages/galaxy/index.wxss').match(/\.cloud-counter \{([^}]*)\}/)[1];
  const rpx = (css, re) => Number(css.match(re)[1]);
  const toggleW = rpx(toggleCss, /\.toggle \{[^}]*width: (\d+)rpx/);
  const toggleRightPx = rpx(toggleCss, /\.toggle \{[^}]*right: (\d+)px/);
  const counterW = rpx(counterCss, /width: (\d+)rpx/);
  assert.ok(toggleW >= 88, 'touch target');
  for (const w of [320, 360, 375, 390, 414]) {
    const px = (v) => (v * w) / 750;
    const counterRight = w / 2 + px(counterW) / 2;
    const toggleLeft = w - toggleRightPx - px(toggleW);
    assert.ok(counterRight < toggleLeft, `${w}px wide: counter ends at ${counterRight}, toggle starts at ${toggleLeft}`);
  }
  assert.ok(/ready="\{\{true\}\}"/.test(galaxy) && galaxy.includes('class="cc-num"'), 'the counter reuses the count-up component');
  assert.match(galaxy, /<text>10 的 <\/text>/);
  assert.match(galaxy, /<text> 次方<\/text>/);
  assert.match(galaxy, /你已读过 /);
});

test('toggle component: away is tucked away, captions wait for the guide and play once', () => {
  const css = read('components/cloud-toggle/index.wxss');
  assert.match(css, /\.toggle \{[^}]*opacity: 1;/, 'visible by default');
  assert.match(css, /\.toggle\.away \{[^}]*opacity: 0;[\s\S]*?pointer-events: none/);
  assert.ok(!/animation:[^;]*(forwards|both)/.test(css.match(/\.toggle \{([^}]*)\}/)[1]));
  assert.match(css, /\.pulse\.play \{[^}]*animation: pulse[^;]*6\.2s/);
  assert.match(css, /\.caption \{[^}]*animation: caption 8s[^;]*6\.5s both/, 'after the dock introduction');
  assert.match(read('components/cloud-toggle/index.wxml'), /aria-label="\{\{on \? '退出诗云模式' : '进入诗云模式'\}\}"/);
});
