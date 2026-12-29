// Daily game: pure logic (seed, questions, cloud lines, scoring) and the page flow.
// The corpus tests use the built-in famous-selected pack, so they need `npm run build:data`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'famous-selected.js')) && existsSync(join(MP, 'pkg-data', 'stars.js'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const core = require(join(MP, 'services/gameCore.js'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await wait(15);
  }
  return false;
}

function dates(n, from = '2026-01-01') {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// ---------- tiny synthetic corpus: runs without generated data ----------

function syntheticPoems() {
  const chars = Array.from('春风明月江山云水花鸟人间天地古今秋夜雨雪烟霞舟客灯楼钟声寒暖归路远近白日青松');
  const poems = [];
  let n = 0;
  const pick = () => chars[(n++ * 7 + 3) % chars.length];
  for (let p = 0; p < 60; p++) {
    const len = p % 2 ? 7 : 5;
    const lines = Array.from({ length: 4 }, () => Array.from({ length: len }, pick).join(''));
    poems.push({
      poet: `诗人${p % 9}`,
      dynasty: '唐',
      title: `题${p}`,
      paragraphs: [`${lines[0]}，${lines[1]}。`, `${lines[2]}，${lines[3]}。`],
      form: len === 5 ? 1 : 2,
      genre: 1,
      famous: true,
    });
  }
  return poems;
}

test('daily seed: stable per date, different across dates', () => {
  assert.equal(core.dailySeed('2026-12-03'), core.dailySeed('2026-12-03'));
  assert.notEqual(core.dailySeed('2026-12-03'), core.dailySeed('2026-12-04'));
  const a = core.createRng(42);
  const b = core.createRng(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
});

test('splitSentences keeps position and drops sentences with non-Han characters', () => {
  const s = core.splitSentences(['床前明月光，疑是地上霜。', '举头望□月，低头思故乡。']);
  assert.deepEqual(
    s.map((x) => [x.text, x.pos]),
    [['床前明月光', 0], ['疑是地上霜', 1], ['', 2], ['低头思故乡', 3]],
  );
});

test('synthetic corpus: five questions, deterministic, cloud lines are never real', () => {
  const corpus = core.buildCorpus(syntheticPoems());
  const qs = core.makeDailyQuestions(corpus, '2026-05-01');
  assert.equal(qs.length, 5);
  assert.deepEqual(qs, core.makeDailyQuestions(core.buildCorpus(syntheticPoems().reverse()), '2026-05-01'), 'independent of input order');
  for (const q of qs) {
    assert.ok([5, 7].includes(q.len));
    assert.equal(q.real.text.length, q.len);
    assert.equal(q.cloud.text.length, q.len);
    assert.ok(!core.isRealText(corpus, q.cloud.text));
    assert.ok(core.isRealText(corpus, q.real.text));
    assert.ok(q.realSide === 'a' || q.realSide === 'b');
  }
});

test('scoring tiers cover 0..5 and rank by score', () => {
  const names = [0, 1, 2, 3, 4, 5].map((n) => core.scoreTier(n, 5).name);
  assert.equal(new Set(names).size, 6);
  assert.equal(core.scoreTier(5, 5).line, '你比神更懂诗。');
  assert.equal(core.scoreTier(0, 0).name, core.scoreTier(0, 5).name);
  assert.equal(core.shareTitle(4, 5), '我在诗云里找到了 4/5 首真诗，你能分辨吗？');
  assert.equal(core.isCorrect({ realSide: 'b' }, 'b'), true);
  assert.equal(core.isCorrect({ realSide: 'b' }, 'a'), false);
});

test('history text: empty, and averages from progress summary', () => {
  assert.equal(core.describeHistory({ plays: 0 }).empty, true);
  const h = core.describeHistory({ plays: 3, correct: 9, total: 15, bestRate: 0.8 });
  assert.equal(h.rate, 60);
  assert.equal(h.best, 80);
  assert.match(h.text, /3 夜.*60%.*80%/);
});

test('driftFor is deterministic and covers every character', () => {
  const d = core.driftFor('云在青天水在瓶');
  assert.deepEqual(d, core.driftFor('云在青天水在瓶'));
  assert.equal(d.map((x) => x.ch).join(''), '云在青天水在瓶');
  assert.ok(d.every((x) => x.dy < 0));
});

// ---------- real corpus ----------

let corpus;
let allSentences;
before(async () => {
  if (!HAS_DATA) return;
  const gameData = require(join(MP, 'services/gameData.js'));
  corpus = await gameData.loadCorpus();
  const poems = gameData.poemsFromPack(await require(join(MP, 'data/index.js')).getSelectedPack());
  allSentences = new Set();
  for (const p of poems) for (const s of core.splitSentences(p.paragraphs)) if (s.text) allSentences.add(s.text);
});

test('real corpus: every day gives the same five questions, different days differ', { skip }, async () => {
  const gameData = require(join(MP, 'services/gameData.js'));
  const a = await gameData.loadDailyQuestions('2026-12-03');
  const b = await gameData.loadDailyQuestions('2026-12-03');
  assert.deepEqual(a, b);
  assert.equal(a.length, 5);
  const next = await gameData.loadDailyQuestions('2026-12-04');
  assert.notDeepEqual(a.map((q) => q.real.text), next.map((q) => q.real.text));
  assert.equal(new Set(a.map((q) => q.real.title + q.real.poet)).size, 5, 'five different poems');
});

test('real corpus: over a year, cloud lines are never real lines and match length and rhyme position', { skip }, () => {
  const endings = { 0: new Set(), 1: new Set() };
  for (const l of corpus.lines) endings[l.parity].add(`${l.len}${l.text[l.len - 1]}`);
  const lens = new Set();
  let sides = 0;
  for (const day of dates(366)) {
    for (const q of core.makeDailyQuestions(corpus, day)) {
      assert.ok(allSentences.has(q.real.text), `real line comes from the data: ${q.real.text}`);
      assert.ok(!allSentences.has(q.cloud.text), `cloud line must not be a corpus line: ${q.cloud.text}`);
      for (const s of allSentences) if (s.length > q.len) assert.ok(!s.includes(q.cloud.text), `cloud line must not sit inside a real line: ${q.cloud.text}`);
      assert.equal(q.cloud.text.length, q.real.text.length, 'same form');
      assert.match(q.cloud.text, /^[\u4e00-\u9fff]+$/);
      const parity = corpus.lines.find((l) => l.text === q.real.text).parity;
      assert.ok(endings[parity].has(`${q.len}${q.cloud.text[q.len - 1]}`), 'ending character is one that ends corpus lines at the same couplet position');
      lens.add(q.len);
      if (q.realSide === 'a') sides++;
    }
  }
  assert.deepEqual([...lens].sort(), [5, 7]);
  const share = sides / (366 * 5);
  assert.ok(share > 0.4 && share < 0.6, `real line sides are balanced (${share})`);
});

test('real corpus: lines are readable (no rare characters, no anonymous poets)', { skip }, () => {
  for (const day of dates(60)) {
    for (const q of core.makeDailyQuestions(corpus, day)) {
      assert.ok(!['不详', '佚名', '无名氏', '失名'].includes(q.real.poet));
      assert.ok(q.real.title && q.real.dynasty);
    }
  }
});

// ---------- page flow ----------

let rt;
let storage;
let calls;
let tmp;

before(() => {
  if (!HAS_DATA) return;
  tmp = mkdtempSync(join(tmpdir(), 'syu-game-'));
  storage = new Map();
  calls = [];
  const wx = createWxMock({ userDataPath: tmp, storage });
  Object.assign(wx, {
    navigateBack: () => calls.push('navigateBack'),
    reLaunch: (o) => calls.push(['reLaunch', o.url]),
    showShareMenu: (o) => calls.push(['showShareMenu', o]),
  });
  rt = installRuntime(wx);
  globalThis.getCurrentPages = () => [{}, {}];
});

after(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

async function play(page, picks) {
  page.start();
  for (let i = 0; i < picks.length; i++) {
    assert.ok(await until(() => (page.data.phase === 'ai_turn' || page.data.phase === 'asking') && page.data.index === i, 8000), `round ${i}`);
    if (page.data.phase === 'ai_turn') page.skipAi();
    assert.ok(await until(() => page.data.phase === 'asking' && page.data.index === i), `asking ${i}`);
    assert.ok(await until(() => page.data.stageIn), 'stage fades in');
    const round = page.session.rounds[i];
    const wrong = round.answerIndex === 0 ? 1 : 0;
    page.choose({ currentTarget: { dataset: { index: picks[i] ? round.answerIndex : wrong } } });
    assert.equal(page.data.phase, 'revealed');
    assert.equal(page.data.correct, picks[i]);
    assert.equal(page.data.note, round.note);
    assert.ok(page.data.options.every((opt) => opt.note), 'reveal shows a note on every option');
    page.choose({ currentTarget: { dataset: { index: wrong } } });
    assert.equal(page.data.pips.filter((p) => p === 'hit' || p === 'miss').length, i + 1, 'second tap does not answer twice');
    page.next();
  }
  assert.ok(await until(() => page.data.phase === 'result', 8000), 'result appears');
}

test('page: full run records one result, share card reflects the score, replay is practice', { skip }, async () => {
  const progress = require(join(MP, 'services/progress.js'));
  const feihua = require(join(MP, 'services/feihuaCore.js'));
  const page = rt.loadPage(join(MP, 'pages/game/index.js'));
  page.onLoad({});
  assert.ok(await until(() => page.data.phase === 'intro', 8000));
  assert.equal(page.data.practice, false);
  assert.equal(page.data.options.length, 0);
  assert.ok(page.data.char);
  assert.ok(page.data.customChars.length > 0);
  assert.equal(page.data.customChars.includes('酒'), false, '酒 is not in the live custom pool');
  assert.ok(calls.some(([n]) => n === 'showShareMenu'));
  assert.match(page.onShareAppMessage().title, /飞花令/);

  await play(page, [true, true, false, true, false, true, true]);
  assert.equal(page.data.score, 5);
  assert.equal(page.data.tierName, feihua.scoreFeihua(5, 7).name);
  assert.match(page.data.history.text, /1 局/);

  const summary = progress.getSummary();
  assert.equal(summary.game.plays, 1);
  assert.equal(summary.game.today.correct, 5);
  assert.equal(summary.game.today.total, 7);
  assert.equal(summary.streak.activeToday, true, 'game counts as activity');
  assert.ok(storage.has('shiyun:progress:v1'));

  assert.equal(page.onShareAppMessage().title, `我在诗云飞花令「${page.data.char}」里接住了 5/7 句，你来试试？`);
  assert.equal(page.onShareAppMessage().path, '/pages/game/index');
  assert.equal(page.onShareTimeline().title, `我在诗云飞花令「${page.data.char}」里接住了 5/7 句，你来试试？`);

  await play(page, [true, true, true, true, true, true, true]);
  assert.equal(page.data.score, 7);
  assert.equal(progress.getSummary().game.plays, 1, 'replaying the same set is not recorded again');

  page.goGalaxy();
  assert.ok(calls.includes('navigateBack'));
  page.onUnload();
});

test('page: custom-char practice does not overwrite today\'s daily score', { skip }, async () => {
  const progress = require(join(MP, 'services/progress.js'));
  const page = rt.loadPage(join(MP, 'pages/game/index.js'));
  page.onLoad({});
  assert.ok(await until(() => page.data.phase === 'intro', 8000));
  const other = page.data.customChars.find((ch) => ch !== page.data.dailyChar);
  assert.ok(other, 'custom pool has another live char');
  page.pickChar({ currentTarget: { dataset: { char: other } } });
  assert.ok(await until(() => page.data.phase === 'intro' && page.data.custom && page.data.char === other, 8000));
  const before = progress.getSummary().game;
  await play(page, [true, true, true, true, true, true, true]);
  assert.equal(page.data.score, 7);
  const after = progress.getSummary().game;
  assert.equal(after.plays, before.plays, 'custom practice is not recorded');
  assert.equal(after.today.correct, before.today.correct);
  assert.equal(after.today.total, before.today.total);
  page.onUnload();
});

test('page: coming back the same day shows today\'s score and starts in practice mode', { skip }, async () => {
  const page = rt.loadPage(join(MP, 'pages/game/index.js'));
  page.onLoad({});
  assert.ok(await until(() => page.data.phase === 'intro', 8000));
  assert.equal(page.data.practice, true);
  assert.match(page.data.playedToday, /5\/7/);
  page.onUnload();
});
