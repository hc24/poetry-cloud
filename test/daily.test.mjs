// Daily star selection, poster drawing, orbit layout and skins. No generated data needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const D = require('../miniprogram/services/daily.js');
const C = require('../miniprogram/shared/constants.js');
const { drawPoster, POSTER_WIDTH, POSTER_HEIGHT, dateLabel } = require('../miniprogram/pkg-data/poster-draw.js');
const { orbitDots, ringCount, PER_RING, MAX_DAYS } = require('../miniprogram/shared/orbit.js');
const { SKINS, ORDER, nebulaCss, getSkin } = require('../miniprogram/shared/skins.js');
const progress = require('../miniprogram/services/progress.js');
const share = require('../miniprogram/shared/share.js');

const FAMOUS = C.POET_FLAG.FAMOUS | C.POET_FLAG.IN_SELECTED;

/** n poets, ids shuffled relative to index order, every third one not famous. */
function fakeStars(n) {
  const ids = Array.from({ length: n }, (_, i) => ((i * 7919) % 100003).toString(36));
  return {
    count: n,
    flags: Uint8Array.from({ length: n }, (_, i) => (i % 3 === 0 ? 0 : FAMOUS)),
    dynasty: Uint8Array.from({ length: n }, (_, i) => i % 7),
    poemCounts: Uint32Array.from({ length: n }, (_, i) => 10 + i),
    poetIdAt: (i) => ids[i],
    nameAt: (i) => `诗人${i}`,
  };
}

const poem = (i, p, fl = C.POEM_FLAG.TANG300, t = `诗${i}`) => ({ i, t, p, fl });
const GOOD = (i) => poem(i, ['床前明月光，疑是地上霜。', '举头望明月，低头思故乡。']);

test('segments split on punctuation and keep it', () => {
  assert.deepEqual(D.segments(['床前明月光，疑是地上霜。']), ['床前明月光，', '疑是地上霜。']);
  assert.deepEqual(D.segments(['a，b。', 'c？']), ['a，', 'b。', 'c？']);
  assert.deepEqual(D.segments([]), []);
});

test('excerptOf needs short lines and at least two of them', () => {
  assert.deepEqual(D.excerptOf(GOOD(1)), ['床前明月光，', '疑是地上霜。', '举头望明月，', '低头思故乡。']);
  assert.equal(D.excerptOf(poem(2, ['一句话。'])), null);
  assert.equal(D.excerptOf(poem(3, ['这是一句特别特别特别长的句子，没法好好地显示。', '短。'])), null);
});

test('pool: famous poets with built-in poems, ordered by poetId regardless of star order', () => {
  const stars = fakeStars(60);
  const pool = D.dailyPool(stars);
  assert.ok(pool.length > 0 && pool.every((i) => i % 3 !== 0));
  const ids = pool.map((i) => stars.poetIdAt(i));
  assert.deepEqual(ids, [...ids].sort());
  const reversed = { ...stars, poetIdAt: (i) => stars.poetIdAt(i) };
  assert.deepEqual(D.dailyPool(reversed), pool);
});

test('pickPoem: anthology poems only, stable and independent of list completeness', () => {
  const anthology = [GOOD(5), GOOD(9), GOOD(20)];
  const extras = [poem(1, ['a，b。'], 0), poem(2, ['c，d。'], 0), poem(30, ['长长的一首，不在选本。', '没有标记。'], 0)];
  const subset = anthology;
  const complete = [...extras.slice(0, 2), anthology[0], extras[2], anthology[1], anthology[2]];
  for (const date of ['2026-01-01', '2026-06-15', '2026-12-31']) {
    const a = D.pickPoem(subset, date, 'abc');
    const b = D.pickPoem(complete, date, 'abc');
    assert.equal(a.poem.i, b.poem.i, `same poem for ${date} with a subset or the full list`);
    assert.ok([5, 9, 20].includes(a.poem.i));
    assert.deepEqual(D.pickPoem(subset, date, 'abc'), a, 'repeatable');
  }
  assert.equal(D.pickPoem(extras, '2026-01-01', 'abc'), null);
  const picks = new Set();
  for (let d = 1; d <= 28; d++) picks.add(D.pickPoem(anthology, `2026-02-${String(d).padStart(2, '0')}`, 'abc').poem.i);
  assert.equal(picks.size, 3, 'all poems come up over a month');
});

test('resolveDaily: deterministic per date, varied across dates, skips poets without a usable poem', async () => {
  const stars = fakeStars(90);
  const bare = new Set();
  const calls = [];
  const getPoems = async (i) => {
    calls.push(i);
    if (bare.has(i)) return { poems: [poem(1, ['短。'], 0)] };
    if (i === 13) throw new Error('offline');
    return { poems: [GOOD(3), GOOD(8)] };
  };
  const a = await D.resolveDaily({ stars, getPoems, dateKey: '2026-12-03' });
  const b = await D.resolveDaily({ stars, getPoems, dateKey: '2026-12-03' });
  assert.deepEqual(a, b);
  assert.equal(a.dateKey, '2026-12-03');
  assert.equal(a.poetId, stars.poetIdAt(a.poetIndex));
  assert.ok(a.lines.length >= 2 && a.title && a.line && a.name === `诗人${a.poetIndex}`);

  const poets = new Set();
  for (let d = 1; d <= 60; d++) {
    const r = await D.resolveDaily({ stars, getPoems, dateKey: `2026-03-${String(d).padStart(2, '0')}` });
    poets.add(r.poetIndex);
  }
  assert.ok(poets.size >= 25, `${poets.size} different poets in 60 days`);

  // The poet the date points at has nothing usable: the next one in the pool takes over, same for everyone.
  const pool = D.dailyPool(stars);
  const first = pool[D.dailyOrder('2026-12-03', pool.length).at(0)];
  bare.add(first);
  const c = await D.resolveDaily({ stars, getPoems, dateKey: '2026-12-03' });
  assert.equal(c.poetIndex, pool[D.dailyOrder('2026-12-03', pool.length).at(1)]);

  assert.equal(await D.resolveDaily({ stars: fakeStars(0), getPoems, dateKey: '2026-12-03' }), null);
  assert.equal(await D.resolveDaily({ stars, getPoems: async () => ({ poems: [] }), dateKey: '2026-12-03' }), null);
});

test('dailyOrder and gentleLine depend only on the date', () => {
  assert.equal(D.dailyOrder('2026-12-03', 50).start, D.dailyOrder('2026-12-03', 50).start);
  assert.ok(D.dailyOrder('2026-12-03', 50).start < 50);
  assert.equal(D.dailyOrder('2026-12-03', 50).at(49), (D.dailyOrder('2026-12-03', 50).start + 49) % 50);
  assert.equal(D.gentleLine('2026-12-03'), D.gentleLine('2026-12-03'));
  assert.ok(D.GENTLE_LINES.includes(D.gentleLine('2027-01-01')));
});

test('daily state: shown once per date, persisted', () => {
  const store = new Map();
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const s = D.createDailyState({ storage });
  assert.equal(s.shownOn('2026-12-03'), false);
  s.markShown('2026-12-03');
  assert.equal(s.shownOn('2026-12-03'), true);
  assert.equal(s.shownOn('2026-12-04'), false);
  assert.equal(D.createDailyState({ storage }).shownOn('2026-12-03'), true);
});

function fakeCtx() {
  const calls = [];
  const rec = (name) => (...args) => calls.push([name, ...args]);
  const gradient = { addColorStop: rec('stop') };
  return {
    calls,
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (t) => ({ width: t.length * 20 }),
    fillText: (...a) => calls.push(['fillText', ...a]),
    fillRect: rec('fillRect'),
    beginPath: rec('beginPath'),
    arc: rec('arc'),
    fill: rec('fill'),
    set fillStyle(v) {},
    set font(v) {},
    set textAlign(v) {},
    set textBaseline(v) {},
  };
}

test('poster: draws the poet, lines, date and app name inside the canvas, deterministically', () => {
  const spec = { poet: '李白', dynasty: '唐', title: '静夜思', lines: ['床前明月光，', '疑是地上霜。', '举头望明月，', '低头思故乡。', '多余的第五行'], dateKey: '2026-12-03', dateLabel: dateLabel('2026-12-03') };
  const a = fakeCtx();
  drawPoster(a, spec);
  const texts = a.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]).join('');
  for (const must of ['李', '白', '唐', '床前明月光，'.slice(0, 1), '《静夜思》'.slice(0, 1), '2026 · 12 · 03'.slice(0, 1), '诗', '云']) assert.ok(texts.includes(must), must);
  assert.ok(!texts.includes('多'), 'at most four lines');
  for (const c of a.calls.filter((c) => c[0] === 'fillText')) {
    assert.ok(c[2] >= 0 && c[2] <= POSTER_WIDTH && c[3] >= 0 && c[3] <= POSTER_HEIGHT, `inside the canvas: ${c.join(' ')}`);
  }
  const b = fakeCtx();
  drawPoster(b, spec);
  assert.deepEqual(a.calls, b.calls, 'same input, same card');
  const other = fakeCtx();
  drawPoster(other, { ...spec, dateKey: '2026-12-04' });
  assert.notDeepEqual(a.calls.filter((c) => c[0] === 'arc'), other.calls.filter((c) => c[0] === 'arc'), 'a different day has a different starfield');
  assert.equal(dateLabel('2026-12-03'), '2026 · 12 · 03');
});

test('orbit: one dot per day, rings of 30, newest brightest', () => {
  assert.equal(orbitDots(0).length, 0);
  assert.equal(orbitDots(7).length, 7);
  assert.equal(orbitDots(500).length, MAX_DAYS);
  const dots = orbitDots(45);
  assert.equal(dots.filter((d) => d.ring === 0).length, PER_RING);
  assert.equal(dots.filter((d) => d.ring === 1).length, 15);
  assert.equal(dots[44].opacity, 1);
  assert.ok(dots[0].opacity < dots[44].opacity && dots[0].opacity >= 0.2);
  assert.ok(new Set(dots.map((d) => d.radius)).size === 2);
  assert.deepEqual([ringCount(0), ringCount(30), ringCount(31), ringCount(200)], [0, 1, 2, 3]);
});

test('skins: every unlock has a skin, defaults exist, nebula CSS is a layered gradient', () => {
  assert.deepEqual(ORDER, [progress.DEFAULT_SKIN, ...progress.SKIN_UNLOCKS.map((u) => u.id)]);
  for (const id of ORDER) {
    const s = SKINS[id];
    assert.ok(s.name && s.tint.length === 3 && s.clear.length === 3 && s.glow.length === 2 && s.swatch.length === 2);
    assert.match(nebulaCss(s), /radial-gradient.*radial-gradient/);
  }
  assert.equal(getSkin('nope').id, 'midnight');
});

test('daily share card uses the poster as cover and deep-links to the poet', () => {
  const msg = share.dailyMessage({ name: '李白', lines: ['床前明月光，', '疑是地上霜。'], poetId: 'abc12' }, '/tmp/poster.jpg');
  assert.equal(msg.title, '今日之星 · 李白：「床前明月光」');
  assert.equal(msg.path, '/pages/galaxy/index?poet=abc12');
  assert.equal(msg.imageUrl, '/tmp/poster.jpg');
  assert.equal(share.dailyMessage({ name: 'x', lines: ['a。'], poetId: '../x' }, '').path, '/pages/galaxy/index');
});
