// progress.js: read set, streak edge cases, skins, game stats, persistence. No generated data needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../miniprogram/services/progress.js');

function setup(startDate = '2026-03-01T09:00:00') {
  const store = new Map();
  const clock = { date: new Date(startDate) };
  const storage = { get: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const make = () => P.createProgress({ storage, now: () => clock.date });
  const day = (n, hour = 9) => {
    const d = new Date(startDate);
    d.setDate(d.getDate() + n);
    d.setHours(hour, 0, 0, 0);
    clock.date = d;
  };
  return { store, storage, clock, make, day };
}

const fakeStars = (ids, dynasties) => ({
  count: ids.length,
  dynasty: Uint8Array.from(dynasties),
  indexOfPoetId: (id) => ids.indexOf(id),
});

test('dateKey is local and zero padded; dayNumber is DST-safe', () => {
  assert.equal(P.dateKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(P.dateKey(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
  assert.equal(P.dayNumber('2026-03-30') - P.dayNumber('2026-03-29'), 1);
  assert.equal(P.dayNumber('2026-03-01') - P.dayNumber('2026-02-28'), 1, 'month rollover');
  assert.equal(P.dayNumber('2028-03-01') - P.dayNumber('2028-02-28'), 2, 'leap year');
  assert.equal(P.dayNumber('2027-01-01') - P.dayNumber('2026-12-31'), 1, 'year rollover');
});

test('markPoetRead: idempotent, remembers the first-read date, persists', () => {
  const { make, day, store } = setup();
  const p = make();
  assert.equal(p.isPoetLit('abc'), false);
  const first = p.markPoetRead('abc');
  assert.deepEqual(first, { newlyLit: true, count: 1, milestone: null });
  day(3);
  assert.equal(p.markPoetRead('abc').newlyLit, false);
  assert.equal(p.getSummary().litCount, 1);
  assert.equal(p.getSummary().firstReadDate, '2026-03-01');
  assert.equal(p.markPoetRead('').newlyLit, false);
  assert.equal(p.markPoetRead(undefined).newlyLit, false);

  assert.ok(store.has('shiyun:progress:v1'));
  const reopened = make();
  assert.equal(reopened.isPoetLit('abc'), true);
  assert.equal(reopened.getSummary().litCount, 1);
});

test('streak: same day counts once, consecutive days grow, gaps reset, best is kept', () => {
  const { make, day } = setup();
  const p = make();
  assert.deepEqual(p.recordActivity('read'), { changed: true, streak: 1, unlocked: [] });
  assert.equal(p.recordActivity('daily').changed, false, 'second activity the same day');
  assert.equal(p.recordActivity('game').changed, false);
  assert.equal(p.getSummary().streak.current, 1);
  assert.equal(p.getSummary().streak.activeToday, true);

  day(1);
  assert.equal(p.getSummary().streak.activeToday, false);
  assert.equal(p.getSummary().streak.current, 1, 'still alive until the day ends');
  assert.equal(p.recordActivity('read').streak, 2);
  day(2, 23);
  assert.equal(p.recordActivity('read').streak, 3);

  day(5);
  assert.equal(p.getSummary().streak.current, 0, 'a missed day ends the streak even before the next activity');
  assert.equal(p.getSummary().streak.best, 3);
  assert.equal(p.recordActivity('read').streak, 1, 'gap resets to 1');
  assert.equal(p.getSummary().streak.best, 3);
  assert.equal(p.recordActivity('nonsense').changed, false);
});

test('streak: midnight rollover and a clock that moves backwards', () => {
  const { make, clock } = setup('2026-03-01T23:59:00');
  const p = make();
  p.recordActivity('read');
  clock.date = new Date('2026-03-02T00:01:00');
  assert.equal(p.recordActivity('read').streak, 2, 'two minutes later but a new local day');
  clock.date = new Date('2026-02-20T10:00:00');
  assert.equal(p.recordActivity('read').changed, false, 'earlier date is ignored');
  assert.equal(p.getSummary().streak.current, 2);
  assert.equal(p.getSummary().streak.lastActiveDate, '2026-03-02');
});

test('streak: explicit dates (game worker) and month/year boundaries', () => {
  const { make } = setup();
  const p = make();
  p.recordActivity('game', '2026-12-30');
  p.recordActivity('game', '2026-12-31');
  assert.equal(p.recordActivity('game', '2027-01-01').streak, 3);
  assert.equal(p.recordActivity('game', 'not-a-date').changed, false, 'invalid date falls back to today (earlier), ignored');
});

test('skins unlock at 7, 30 and 100 days and stay unlocked', () => {
  const { make, day } = setup();
  const p = make();
  const events = [];
  p.subscribe((e) => events.push(e));
  const unlockedAt = {};
  for (let n = 0; n < 100; n++) {
    day(n);
    const r = p.recordActivity('read');
    for (const id of r.unlocked) unlockedAt[id] = r.streak;
  }
  assert.deepEqual(unlockedAt, { aurora: 7, ember: 30, violet: 100 });
  assert.deepEqual(events.filter((e) => e.type === 'unlock').map((e) => e.skins[0]), ['aurora', 'ember', 'violet']);
  assert.equal(p.getSummary().skins.next, null);

  day(150);
  p.recordActivity('read');
  assert.equal(p.getSummary().streak.best, 100, 'best survives a reset');
  assert.deepEqual(p.getSummary().skins.unlocked, ['midnight', 'aurora', 'ember', 'violet']);
});

test('selectSkin: only unlocked skins, choice persists', () => {
  const { make, day } = setup();
  const p = make();
  assert.equal(p.selectSkin('aurora'), false);
  assert.equal(p.selectSkin('nope'), false);
  assert.equal(p.getSummary().skins.next.days, 7);
  for (let n = 0; n < 7; n++) {
    day(n);
    p.recordActivity('read');
  }
  assert.equal(p.selectSkin('aurora'), true);
  assert.equal(make().getSummary().skins.selected, 'aurora');
  assert.equal(p.selectSkin('midnight'), true);
});

test('milestones fire once at 10, 50 and 100 lit poets', () => {
  const { make } = setup();
  const p = make();
  const seen = [];
  p.subscribe((e) => e.type === 'milestone' && seen.push(e.milestone));
  const results = [];
  for (let i = 1; i <= 100; i++) results.push(p.markPoetRead(`p${i}`));
  assert.deepEqual(results.filter((r) => r.milestone).map((r) => [r.count, r.milestone]), [[10, 10], [50, 50], [100, 100]]);
  assert.deepEqual(seen, [10, 50, 100]);
  p.markPoetRead('p10');
  assert.deepEqual(seen, [10, 50, 100], 're-reading does not repeat a celebration');
  const reopened = make();
  assert.deepEqual(reopened.getSummary().milestones, [10, 50, 100]);
});

test('game results accumulate and count as activity', () => {
  const { make } = setup();
  const p = make();
  const g1 = p.recordGameResult({ correct: 3, total: 5, date: '2026-03-01' });
  assert.equal(g1.plays, 1);
  assert.equal(p.getSummary().streak.current, 1, 'a game counts for the streak');
  p.recordGameResult({ correct: 5, total: 5, date: '2026-03-01' });
  const g = p.getSummary().game;
  assert.deepEqual([g.plays, g.correct, g.total, g.bestRate, g.lastDate], [2, 8, 10, 1, '2026-03-01']);
  assert.equal(g.today.plays, 2);
  assert.equal(p.recordGameResult({ correct: 1, total: 0 }).plays, 2, 'empty result ignored');
  p.recordGameResult({ correct: 99, total: 4, date: '2026-03-02' });
  assert.equal(p.getSummary().game.correct, 12, 'correct is capped at total');
  assert.equal(p.getSummary().streak.current, 2);
});

test('litCountByDynasty and litFlags follow the star table and refresh after changes', () => {
  const { make } = setup();
  const p = make();
  const stars = fakeStars(['a', 'b', 'c', 'd'], [0, 2, 2, 6]);
  assert.deepEqual(p.litCountByDynasty(stars).map((d) => [d.lit, d.total]), [[0, 1], [0, 0], [0, 2], [0, 0], [0, 0], [0, 0], [0, 1]]);
  p.markPoetRead('b');
  p.markPoetRead('d');
  p.markPoetRead('unknown-id');
  const byDynasty = p.litCountByDynasty(stars);
  assert.deepEqual([byDynasty[2], byDynasty[6]].map((d) => [d.code, d.lit, d.total]), [[2, 1, 2], [6, 1, 1]]);
  const flags = p.litFlags(stars);
  assert.deepEqual([...flags], [0, 1, 0, 1]);
  assert.equal(p.litFlags(stars), flags, 'same array while nothing changed');
  p.markPoetRead('a');
  assert.deepEqual([...p.litFlags(stars)], [1, 1, 0, 1]);
});

test('subscribe/notify, unsubscribe, and a failing subscriber does not break writes', () => {
  const { make } = setup();
  const p = make();
  const seen = [];
  const off = p.subscribe((e) => seen.push(e.type));
  p.subscribe(() => {
    throw new Error('boom');
  });
  p.markPoetRead('x');
  assert.deepEqual(seen, ['poet', 'activity']);
  off();
  p.markPoetRead('y');
  assert.deepEqual(seen, ['poet', 'activity']);
  assert.equal(p.isPoetLit('y'), true);
});

test('corrupt or foreign storage falls back to defaults field by field', () => {
  const { store, make } = setup();
  store.set('shiyun:progress:v1', JSON.stringify({ read: { ok: '2026-01-01', bad: 5 }, streak: { lastActiveDate: 'garbage', current: -4, best: 'x', history: ['2026-01-01', 7] }, skins: { unlocked: ['ember', 'hax'], selected: 'ember' }, game: { plays: 'a' }, milestones: [10, 11] }));
  const s = make().getSummary();
  assert.equal(s.litCount, 2);
  assert.equal(s.streak.current, 0);
  assert.deepEqual(s.streak.history, ['2026-01-01']);
  assert.deepEqual(s.skins.unlocked, ['midnight', 'ember']);
  assert.equal(s.skins.selected, 'ember');
  assert.equal(s.game.plays, 0);
  assert.deepEqual(s.milestones, [10]);
  store.set('shiyun:progress:v1', '"not an object"');
  assert.equal(make().getSummary().litCount, 0);
});

test('shared instance reads wx storage lazily', () => {
  const store = new Map();
  globalThis.wx = { getStorageSync: (k) => (store.has(k) ? JSON.parse(store.get(k)) : ''), setStorageSync: (k, v) => store.set(k, JSON.stringify(v)) };
  const fresh = require('../miniprogram/services/progress.js');
  const before = fresh.getSummary().litCount;
  fresh.markPoetRead('shared-poet');
  assert.equal(fresh.isPoetLit('shared-poet'), true);
  assert.equal(fresh.getSummary().litCount, before + 1);
  assert.ok(store.has('shiyun:progress:v1'));
  delete globalThis.wx;
});
