// 从云里捞诗: character index, line selection and cycling, favorites, particle picking math.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = { ...require('../miniprogram/pkg-data/fishing.js'), ...require('../miniprogram/services/fishPrefs.js') };
const C = require('../miniprogram/shared/constants.js');
const K = require('../miniprogram/shared/cloud.js');
const M = require('../miniprogram/engine/math.js');
const progressMod = require('../miniprogram/services/progress.js');

const TANG = C.POEM_FLAG.TANG300;
const poem = (i, p, fl = 0, t = `诗${i}`) => ({ i, t, p, fl });
const MOON = poem(1, ['床前明月光，疑是地上霜。', '举头望明月，低头思故乡。'], TANG, '静夜思');
const PLAIN = poem(2, ['月落乌啼霜满天，江枫渔火对愁眠。'], 0, '枫桥夜泊');

test('couplets: pairs of clauses, an odd last clause pairs with the one before, long clauses are skipped', () => {
  const c = F.couplets(MOON);
  assert.deepEqual(c.map((x) => x.lines), [['床前明月光，', '疑是地上霜。'], ['举头望明月，', '低头思故乡。']]);
  assert.deepEqual(F.couplets(poem(3, ['甲乙丙丁戊，己庚辛壬癸，子丑寅卯辰。'])).map((x) => x.lines), [['甲乙丙丁戊，', '己庚辛壬癸，'], ['己庚辛壬癸，', '子丑寅卯辰。']]);
  const withLong = F.couplets(poem(4, ['这是一句特别特别特别长的句子，没法好好地显示。', '短短的。']));
  assert.deepEqual(withLong.map((x) => x.lines), [['没法好好地显示。', '短短的。']], 'a couplet with a too-long clause is dropped');
  assert.deepEqual(F.couplets(poem(5, [])), []);
});

test('index: only allowed characters, anthology lines first, order independent of loading order', () => {
  const build = (order) => {
    const idx = F.createFishIndex('月光明霜');
    for (const [poetIndex, poems] of order) idx.addPoems(poetIndex, poems);
    return idx.finalize();
  };
  const a = build([[1, [MOON]], [2, [PLAIN]]]);
  const b = build([[2, [PLAIN]], [1, [MOON]]]);
  assert.deepEqual([...a.byChar.keys()].sort(), ['光', '明', '月', '霜']);
  assert.ok(!a.byChar.has('床'), 'characters the cloud cannot show are not indexed');
  const ids = (idx, ch) => idx.byChar.get(ch).map((i) => idx.clauses[i].id);
  assert.deepEqual(ids(a, '月'), ids(b, '月'));
  const moon = ids(a, '月');
  assert.equal(moon[0].startsWith('1:'), true, 'the 唐诗三百首 poem outranks the plain one');
  assert.ok(moon.some((id) => id.startsWith('2:')));
  assert.equal(a.poets, 2);
});

test('pickLine: deterministic, varied by date, cycles through different lines on repeated taps', () => {
  const idx = F.createFishIndex('月');
  const poems = Array.from({ length: 40 }, (_, k) => poem(k, [`明月照高楼${k % 7}，流光正徘徊${k % 5}。`], k % 3 === 0 ? TANG : 0));
  idx.addPoems(7, poems);
  idx.finalize();
  const first = F.pickLine(idx, '月', { dateKey: '2026-12-03', tap: 0 });
  assert.deepEqual(F.pickLine(idx, '月', { dateKey: '2026-12-03', tap: 0 }), first, 'same input, same line');
  const seen = [];
  for (let tap = 0; tap < F.TOP; tap++) seen.push(F.pickLine(idx, '月', { dateKey: '2026-12-03', tap }).id);
  assert.equal(new Set(seen).size, F.TOP, `twelve taps give twelve different lines`);
  assert.equal(F.pickLine(idx, '月', { dateKey: '2026-12-03', tap: F.TOP }).id, seen[0], 'then the ring starts over');
  const days = new Set();
  for (let d = 1; d <= 20; d++) days.add(F.pickLine(idx, '月', { dateKey: `2026-12-${String(d).padStart(2, '0')}`, tap: 0 }).id);
  assert.ok(days.size >= 4, `different days start in different places (${days.size})`);
  const recent = seen.slice(0, 3);
  assert.ok(!recent.includes(F.pickLine(idx, '月', { dateKey: '2026-12-03', tap: 0, recent }).id), 'recent lines are skipped');
  assert.equal(F.pickLine(idx, '云', { dateKey: '2026-12-03', tap: 0 }), null, 'a character with no line');
  const top = idx.byChar.get('月').slice(0, F.TOP).map((i) => idx.clauses[i].score);
  assert.deepEqual(top, [...top].sort((a, b) => b - a), 'only the best-known lines are in the ring');
});

test('pickLines: the whole ring, featured line first, deduplicated, recent ones last', () => {
  const idx = F.createFishIndex('月');
  const poems = Array.from({ length: 40 }, (_, k) => poem(k, [`明月照高楼${k % 7}，流光正徘徊${k % 5}。`], k % 3 === 0 ? TANG : 0));
  idx.addPoems(7, poems);
  idx.addPoems(8, [poem(900, ['明月照高楼0，流光正徘徊0。'], TANG, '重复')]);
  idx.finalize();
  const opts = { dateKey: '2026-12-03', tap: 0 };
  const lines = F.pickLines(idx, '月', opts);
  assert.ok(lines.length > 1 && lines.length <= F.TOP, `${lines.length} lines`);
  assert.equal(lines[0].id, F.pickLine(idx, '月', opts).id, 'the featured line is what a single pick would show');
  assert.equal(new Set(lines.map((l) => l.id)).size, lines.length);
  assert.equal(new Set(lines.map((l) => l.lines.join(''))).size, lines.length, 'identical wordings from different poets appear once');
  assert.deepEqual(F.pickLines(idx, '月', opts).map((l) => l.id), lines.map((l) => l.id), 'deterministic');
  const second = F.pickLines(idx, '月', { ...opts, tap: 1 });
  assert.notEqual(second[0].id, lines[0].id, 'tapping again features a different line first');
  assert.deepEqual(new Set(second.map((l) => l.id)), new Set(lines.map((l) => l.id)), 'same ring, rotated');
  const withRecent = F.pickLines(idx, '月', { ...opts, recent: [lines[0].id, lines[1].id] });
  assert.deepEqual(withRecent.slice(-2).map((l) => l.id).sort(), [lines[0].id, lines[1].id].sort(), 'recent lines go to the end');
  assert.equal(withRecent.length, lines.length);
  assert.deepEqual(F.pickLines(idx, '云', opts), []);
});

test('highlightParts marks every occurrence, merging neighbours', () => {
  assert.deepEqual(F.highlightParts('床前明月光，', '月'), [{ t: '床前明', hi: false }, { t: '月', hi: true }, { t: '光，', hi: false }]);
  assert.deepEqual(F.highlightParts('月月不同，', '月'), [{ t: '月月', hi: true }, { t: '不同，', hi: false }]);
  assert.deepEqual(F.highlightParts('无', '月'), [{ t: '无', hi: false }]);
});

test('buildFishIndex walks the built-in selection poets, tolerates failures and yields between batches', async () => {
  const flags = [0, C.POET_FLAG.IN_SELECTED, C.POET_FLAG.IN_SELECTED | C.POET_FLAG.FAMOUS, C.POET_FLAG.IN_SELECTED, 0];
  const stars = { count: 5, flags };
  const asked = [];
  let yields = 0;
  const idx = await F.buildFishIndex({
    stars,
    chars: '月光',
    yieldEvery: 2,
    yieldFn: async () => {
      yields++;
    },
    getPoems: async (i) => {
      asked.push(i);
      if (i === 3) throw new Error('unreadable');
      return { poems: [MOON] };
    },
  });
  assert.deepEqual(asked, [1, 2, 3]);
  assert.equal(yields, 1);
  assert.equal(idx.poets, 2, 'the unreadable poet is absent');
  assert.ok(idx.byChar.get('月').length >= 2);
});

function favEntry(n) {
  return { id: `1:${n}:0`, poetId: 'abc', poemIndex: n, title: '静夜思', poet: '李白', dynasty: '唐', lines: ['床前明月光，', '疑是地上霜。'], ch: '月' };
}

test('favorites: add once, newest first, toggle, remove, persist, validate, cap', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const p = progressMod.createProgress({ storage, now: () => new Date('2026-12-03T10:00:00') });
  assert.equal(p.getSummary().favorites, 0);
  assert.equal(p.addFavorite(favEntry(1)), true);
  assert.equal(p.addFavorite(favEntry(1)), false, 'already saved');
  assert.equal(p.addFavorite({ id: 'x', poetId: 'a' }), false, 'no lines');
  assert.equal(p.addFavorite(null), false);
  p.addFavorite(favEntry(2));
  assert.deepEqual(p.getFavorites().map((f) => f.id), ['1:2:0', '1:1:0'], 'newest first');
  assert.equal(p.getFavorites()[0].date, '2026-12-03');
  assert.equal(p.isFavorite('1:1:0'), true);
  assert.equal(p.getSummary().favorites, 2);
  const events = [];
  p.subscribe((e) => e.type === 'favorite' && events.push([e.id, e.on]));
  assert.equal(p.toggleFavorite(favEntry(1)), false, 'toggle removes');
  assert.equal(p.toggleFavorite(favEntry(1)), true, 'and adds again');
  assert.equal(p.removeFavorite('nope'), false);
  assert.equal(p.removeFavorite('1:2:0'), true);
  assert.deepEqual(events, [['1:1:0', false], ['1:1:0', true], ['1:2:0', false]]);
  const copy = p.getFavorites();
  copy[0].lines.push('mutated');
  assert.equal(p.getFavorites()[0].lines.length, 2, 'callers get copies');
  assert.deepEqual(progressMod.createProgress({ storage }).getFavorites().map((f) => f.id), ['1:1:0']);
  for (let n = 100; n < 330; n++) p.addFavorite(favEntry(n));
  assert.equal(p.getSummary().favorites, 200, 'capped, oldest dropped');
  assert.equal(p.isFavorite('1:1:0'), false);
  store.set('shiyun:progress:v1', JSON.stringify({ favorites: [favEntry(1), favEntry(1), { id: 5 }, { id: 'y', poetId: 'p', lines: 'no' }, { id: 'z', poetId: 'p', lines: ['a', 7], date: 'bad' }] }));
  const loaded = progressMod.createProgress({ storage }).getFavorites();
  assert.deepEqual(loaded.map((f) => f.id), ['z', '1:1:0']);
  assert.deepEqual(loaded[0].lines, ['a']);
  assert.equal(loaded[0].date, '');
});

test('prefs: haptic is on by default and remembered', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const prefs = F.createFishPrefs({ storage });
  assert.equal(prefs.haptic(), true);
  prefs.setHaptic(false);
  assert.equal(F.createFishPrefs({ storage }).haptic(), false);
  prefs.setHaptic(true);
  assert.equal(F.createFishPrefs({ storage }).haptic(), true);
});

function cameraFor(width, height, target = [0, 0, 0], distance = 250) {
  const eye = [target[0], target[1] + 80, target[2] + distance];
  const view = M.mat4();
  const proj = M.mat4();
  const viewProj = M.mat4();
  M.lookAt(view, eye, target, [0, 1, 0]);
  M.perspective(proj, (50 * Math.PI) / 180, width / height, 0.5, 2000);
  M.multiply(viewProj, proj, view);
  return { view, viewProj };
}

function project(cam, pos, width, height) {
  const vp = cam.viewProj;
  const w = vp[3] * pos[0] + vp[7] * pos[1] + vp[11] * pos[2] + vp[15];
  return { x: (((vp[0] * pos[0] + vp[4] * pos[1] + vp[8] * pos[2] + vp[12]) / w) * 0.5 + 0.5) * width, y: (0.5 - ((vp[1] * pos[0] + vp[5] * pos[1] + vp[9] * pos[2] + vp[13]) / w) * 0.5) * height };
}

const starsFor = (n) => ({ starCount: n, positions: new Float32Array(n * 3).map((_, i) => ((i * 37) % 200) - 100), colors: new Float32Array(n * 3).fill(0.5) });

test('particlePosition: start at progress 0, a bounded swirl around the centre at progress 1, moves with time', () => {
  const p = K.buildParticles({ count: 200, glyphCount: 256, ...starsFor(50) });
  const out = [0, 0, 0];
  for (let i = 0; i < 200; i++) {
    const k0 = K.particlePosition(out, p, i, 3, 0, 212, [5, -6, 7]);
    assert.equal(k0, 0);
    assert.deepEqual(out.map((v) => Math.round(v * 1e3) / 1e3), [p.start[i * 3], p.start[i * 3 + 1], p.start[i * 3 + 2]].map((v) => Math.round(v * 1e3) / 1e3));
  }
  let moved = 0;
  for (let i = 0; i < 200; i++) {
    assert.equal(K.particlePosition(out, p, i, 3, 1, 212, [5, -6, 7]), 1);
    const d = Math.hypot(out[0] - 5, out[1] + 6, out[2] - 7);
    assert.ok(d <= 212 * 1.2 && d >= 212 * 0.28 * 0.5, `distance ${d}`);
    const before = out.slice();
    K.particlePosition(out, p, i, 30, 1, 212, [5, -6, 7]);
    if (Math.hypot(out[0] - before[0], out[1] - before[1], out[2] - before[2]) > 0.1) moved++;
  }
  assert.ok(moved > 150, 'the swirl moves');
});

test('pickParticle: finds the particle under the finger, prefers larger and nearer, ignores unformed and off-screen ones', () => {
  const W = 390;
  const H = 844;
  const p = K.buildParticles({ count: 1500, glyphCount: 256, ...starsFor(300) });
  const cam = cameraFor(W, H);
  const common = { count: 1500, particles: p, cloudTime: 5, progress: 1, radius: 212, center: [0, 0, 0], viewProj: cam.viewProj, view: cam.view, width: W, height: H, apparentRadius: (i, z) => Math.max(3, (p.size[i] * 150) / z) };
  const out = [0, 0, 0];
  let hits = 0;
  for (let i = 0; i < 1500; i += 7) {
    K.particlePosition(out, p, i, 5, 1, 212, [0, 0, 0]);
    const s = project(cam, out, W, H);
    if (s.x < 5 || s.x > W - 5 || s.y < 5 || s.y > H - 5) continue;
    const r = K.pickParticle({ ...common, x: s.x, y: s.y, radiusPx: 22 });
    assert.ok(r.index >= 0, `particle ${i} under the finger`);
    K.particlePosition(out, p, r.index, 5, 1, 212, [0, 0, 0]);
    const t = project(cam, out, W, H);
    assert.ok(Math.hypot(t.x - s.x, t.y - s.y) <= 22 + 1e-6, 'the pick is within the finger radius');
    hits++;
  }
  assert.ok(hits > 10);
  assert.equal(K.pickParticle({ ...common, x: -400, y: -400, radiusPx: 22 }).index, -1, 'nothing far off screen');
  assert.equal(K.pickParticle({ ...common, progress: 0, x: W / 2, y: H / 2, radiusPx: 400 }).index, -1, 'particles still in the star map are not pickable');
  assert.equal(K.pickParticle({ ...common, count: 0, x: W / 2, y: H / 2, radiusPx: 400 }).index, -1);

  // Two particles at the same spot: the larger one wins.
  const two = { orbit: new Float32Array([0.5, 0, 0, 0.5, 0, 0]), start: new Float32Array(6), seed: new Float32Array([0, 0]), size: new Float32Array([4, 11]), glyph: new Float32Array(2) };
  K.particlePosition(out, two, 0, 0, 1, 212, [0, 0, 0]);
  const s0 = project(cam, out, W, H);
  const winner = K.pickParticle({ ...common, particles: two, count: 2, cloudTime: 0, x: s0.x, y: s0.y, radiusPx: 10, apparentRadius: (i) => two.size[i] });
  assert.equal(winner.index, 1, 'larger first');
  // The hot path stays cheap: 4000 particles per tap.
  const big = K.buildParticles({ count: 4000, glyphCount: 256, ...starsFor(300) });
  const t0 = process.hrtime.bigint();
  for (let k = 0; k < 20; k++) K.pickParticle({ ...common, particles: big, count: 4000, x: 200, y: 400, radiusPx: 22, apparentRadius: (i, z) => (big.size[i] * 150) / z });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 20;
  assert.ok(ms < 8, `a tap pick over 4000 particles takes ${ms.toFixed(2)}ms`);
});
