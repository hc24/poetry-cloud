// 飞花令: corpus indexing, daily 令字, session generation and scoring.
// Core tests use a synthetic corpus and need no generated data. Loader tests use the
// built-in famous-selected pack and skip until `npm run build:data` has run. No wx.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'famous-selected.js'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const feihua = require(join(MP, 'services/feihuaCore.js'));
const gameCore = require(join(MP, 'services/gameCore.js'));

function dates(n, from = '2026-01-01') {
  const out = [];
  const d = new Date(`${from}T12:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * Readable 五/七言 poems with many unique 月 lines, every daily candidate except 酒
 * above the live-pool floor, and 酒 kept at five lines so it stays out of the pool.
 */
function syntheticPoems() {
  const filler = Array.from('春风江山云水花鸟人间天地古今秋夜雨雪烟霞舟客灯楼钟声寒暖归路远近白日青松心梦');
  const poems = [];
  let n = 0;
  const pick = (pool) => pool[(n++ * 7 + 3) % pool.length];
  for (let p = 0; p < 40; p++) {
    const len = p % 2 ? 7 : 5;
    const make = (withMoon) => {
      const body = Array.from({ length: len - (withMoon ? 1 : 0) }, () => pick(filler));
      if (withMoon) body.splice(p % len, 0, '月');
      return body.join('').slice(0, len);
    };
    const lines = [make(true), make(true), make(false), make(false)];
    poems.push({
      poet: `诗人${p % 11}`,
      dynasty: '唐',
      title: `题${p}`,
      paragraphs: [`${lines[0]}，${lines[1]}。`, `${lines[2]}，${lines[3]}。`],
      form: len === 5 ? 1 : 2,
      genre: 1,
      famous: true,
    });
  }
  const jiu = ['春风江山酒', '秋夜雨雪酒', '花鸟人间酒', '天地古今酒', '归路远近酒'];
  poems.push({
    poet: '酒客',
    dynasty: '唐',
    title: '酒歌',
    paragraphs: [`${jiu[0]}，${jiu[1]}。`, `${jiu[2]}，${jiu[3]}。`],
    form: 1,
    genre: 1,
    famous: true,
  });
  poems.push({
    poet: '酒客',
    dynasty: '唐',
    title: '再饮',
    paragraphs: [`${jiu[4]}，月照花间人。`, '云水烟霞客，灯楼钟声寒。'],
    form: 1,
    genre: 1,
    famous: true,
  });
  poems.push({
    poet: '佚名',
    dynasty: '唐',
    title: '无名月',
    paragraphs: ['月照青松白，日暖寒江雪。', '心梦归云夜，秋风花鸟春。'],
    form: 1,
    genre: 1,
    famous: true,
  });
  return poems;
}

function sessionTexts(session) {
  const texts = [];
  for (const round of session.rounds) {
    texts.push(round.aiLine.text);
    for (const option of round.options) texts.push(option.text);
  }
  return texts;
}

function assertSessionShape(corpus, session, char) {
  assert.equal(session.char, char);
  assert.equal(session.rounds.length, feihua.ROUNDS_PER_DAY);
  const texts = sessionTexts(session);
  assert.equal(new Set(texts).size, texts.length, 'no repeated lines in a session');
  const poems = new Set();
  for (const round of session.rounds) {
    assert.ok(round.aiLine.text.includes(char), `诗云 line contains ${char}: ${round.aiLine.text}`);
    assert.ok(gameCore.isRealText(corpus, round.aiLine.text), `诗云 line is real: ${round.aiLine.text}`);
    poems.add(`${round.aiLine.poet}\t${round.aiLine.title}`);
    assert.equal(round.options.length, feihua.OPTIONS_PER_ROUND);
    const answer = round.options[round.answerIndex];
    assert.equal(answer.kind, 'real');
    assert.ok(answer.text.includes(char), `answer contains ${char}: ${answer.text}`);
    assert.ok(gameCore.isRealText(corpus, answer.text), `answer is a real line: ${answer.text}`);
    poems.add(`${answer.poet}\t${answer.title}`);
    assert.match(round.note, new RegExp(answer.poet));
    const matching = round.options.filter((o) => o.kind === 'real' && o.text.includes(char));
    assert.equal(matching.length, 1, 'exactly one real 令字 option');
    for (const option of round.options) {
      if (option.kind === 'cloud') {
        assert.ok(option.text.includes(char), `cloud distractor contains ${char}: ${option.text}`);
        assert.ok(!gameCore.isRealText(corpus, option.text), `cloud distractor is not a real line: ${option.text}`);
        assert.equal(option.poet, '');
        assert.equal(option.title, '');
      } else if (option.kind === 'variant') {
        assert.ok(!option.text.includes(char), `variant drops ${char}: ${option.text}`);
        assert.ok(!gameCore.isRealText(corpus, option.text), `variant is not a real line: ${option.text}`);
      } else if (option.kind === 'offchar') {
        assert.ok(!option.text.includes(char), `offchar line lacks ${char}: ${option.text}`);
        assert.ok(gameCore.isRealText(corpus, option.text), `offchar is a real line: ${option.text}`);
      } else if (option.kind !== 'real') {
        assert.fail(`unexpected option kind ${option.kind}`);
      }
    }
  }
  assert.equal(poems.size, feihua.ROUNDS_PER_DAY * 2, '诗云 and answer poems do not repeat');
}

test('corpus index: inverted 令字 map, live pools, and 酒 below the line floor', () => {
  const poems = syntheticPoems();
  const corpus = feihua.buildFeihuaCorpus(poems);
  assert.equal(corpus.minLines, feihua.MIN_LINES_PER_CHAR);
  assert.ok(corpus.lines.length >= feihua.MIN_LINES_PER_CHAR);
  assert.ok(corpus.lines.every((l) => l.len === 5 || l.len === 7));
  assert.equal(new Set(corpus.lines.map((l) => l.text)).size, corpus.lines.length);
  assert.ok(corpus.lines.every((l) => l.poet && l.title && l.poet !== '佚名'));

  for (const [ch, lines] of Object.entries(corpus.byChar)) {
    assert.ok(lines.every((l) => l.text.includes(ch)), `byChar[${ch}] lines contain the character`);
    assert.equal(new Set(lines.map((l) => l.text)).size, lines.length);
  }
  for (const line of corpus.lines) {
    for (const ch of new Set(line.text)) {
      assert.ok(corpus.byChar[ch].some((l) => l.text === line.text), `${line.text} indexed under ${ch}`);
    }
  }

  assert.ok((corpus.byChar['月'] || []).length >= feihua.MIN_LINES_PER_CHAR);
  assert.equal((corpus.byChar['酒'] || []).length, 5);
  assert.ok(!corpus.chars.includes('酒'));
  assert.ok(!corpus.customChars.includes('酒'));
  assert.deepEqual(corpus.chars, feihua.CANDIDATE_CHARS.filter((ch) => (corpus.byChar[ch] || []).length >= corpus.minLines));
  assert.ok(corpus.chars.includes('月'));
  assert.ok(corpus.customChars.length >= corpus.chars.length);
  for (const ch of corpus.chars) assert.ok(corpus.customChars.includes(ch));
  for (const ch of corpus.customChars) assert.ok((corpus.byChar[ch] || []).length >= corpus.minLines);

  const reversed = feihua.buildFeihuaCorpus(poems.slice().reverse());
  assert.deepEqual(reversed.chars, corpus.chars);
  assert.deepEqual(reversed.customChars, corpus.customChars);
  assert.deepEqual(
    reversed.lines.map((l) => l.text),
    corpus.lines.map((l) => l.text),
  );
});

test('same-day determinism: daily 令字, seed and session stay stable', () => {
  const corpus = feihua.buildFeihuaCorpus(syntheticPoems());
  const day = '2026-12-03';
  assert.equal(feihua.pickDailyChar(corpus, day), feihua.pickDailyChar(corpus, day));
  assert.ok(corpus.chars.includes(feihua.pickDailyChar(corpus, day)));
  assert.equal(feihua.dailyFeihuaSeed(day, '月'), feihua.dailyFeihuaSeed(day, '月'));
  assert.notEqual(feihua.dailyFeihuaSeed(day, '月'), feihua.dailyFeihuaSeed('2026-12-04', '月'));
  assert.notEqual(feihua.dailyFeihuaSeed(day, '月'), feihua.dailyFeihuaSeed(day, '花'));

  const char = feihua.pickDailyChar(corpus, day);
  const seed = feihua.dailyFeihuaSeed(day, char);
  const a = feihua.makeFeihuaSession(corpus, char, seed);
  const b = feihua.makeFeihuaSession(feihua.buildFeihuaCorpus(syntheticPoems().reverse()), char, seed);
  assert.deepEqual(a, b);
  assert.equal(a.seed, seed >>> 0);

  const picked = new Set(dates(60).map((d) => feihua.pickDailyChar(corpus, d)));
  assert.ok(picked.size >= 2, 'daily 令字 changes across dates');
});

test('session: no repeated lines, cloud distractors contain the 令字 and are not real', () => {
  const corpus = feihua.buildFeihuaCorpus(syntheticPoems());
  const kinds = new Set();
  for (const char of ['月', '花', '风']) {
    for (let seed = 1; seed <= 24; seed++) {
      const session = feihua.makeFeihuaSession(corpus, char, seed);
      assertSessionShape(corpus, session, char);
      for (const round of session.rounds) for (const option of round.options) kinds.add(option.kind);
    }
  }
  assert.ok(kinds.has('real') && kinds.has('cloud'));
  assert.ok(kinds.has('offchar') || kinds.has('variant'), 'occasional off-char or variant distractors appear');
});

test('score boundaries: four titles on a 7-round daily challenge', () => {
  const names = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => feihua.scoreFeihua(n, 7).name);
  assert.deepEqual(names, ['花间过客', '花间过客', '花间过客', '踏月寻诗', '踏月寻诗', '飞花妙手', '飞花妙手', '诗云谪仙']);
  assert.equal(feihua.scoreFeihua(0, 0).name, feihua.scoreFeihua(0, 7).name);
  assert.equal(feihua.scoreFeihua(-1, 7).name, '花间过客');
  assert.equal(feihua.scoreFeihua(7, 7).line, '令字如月，你已在花间走了一遭。');
  assert.equal(feihua.scoreFeihua(2, 5).name, '踏月寻诗');
  assert.equal(feihua.scoreFeihua(5, 5).name, '诗云谪仙');
  const ranks = new Set([0, 3, 5, 7].map((n) => feihua.scoreFeihua(n, 7).name));
  assert.equal(ranks.size, 4);
});

let liveCorpus;
before(async () => {
  if (!HAS_DATA) return;
  const gameData = require(join(MP, 'services/gameData.js'));
  liveCorpus = await gameData.loadFeihuaCorpus();
});

test('real corpus: live pools exclude 酒 and index every daily 令字', { skip }, () => {
  assert.ok(liveCorpus.chars.length > 0);
  assert.ok(!liveCorpus.chars.includes('酒'));
  assert.ok(!liveCorpus.customChars.includes('酒'));
  assert.ok((liveCorpus.byChar['酒'] || []).length < liveCorpus.minLines);
  for (const ch of liveCorpus.chars) {
    assert.ok(feihua.CANDIDATE_CHARS.includes(ch));
    assert.ok((liveCorpus.byChar[ch] || []).length >= liveCorpus.minLines);
  }
  assert.ok(liveCorpus.customChars.length > liveCorpus.chars.length);
});

test('real corpus: same-day sessions stay identical and never repeat a line', { skip }, () => {
  for (const day of dates(30)) {
    const char = feihua.pickDailyChar(liveCorpus, day);
    const seed = feihua.dailyFeihuaSeed(day, char);
    const a = feihua.makeFeihuaSession(liveCorpus, char, seed);
    const b = feihua.makeFeihuaSession(liveCorpus, char, seed);
    assert.deepEqual(a, b);
    assertSessionShape(liveCorpus, a, char);
  }
});

test('loadDailyFeihua: daily vs custom, and 酒 is rejected', { skip }, async () => {
  const gameData = require(join(MP, 'services/gameData.js'));
  const day = '2026-12-03';
  const daily = await gameData.loadDailyFeihua(day);
  const again = await gameData.loadDailyFeihua(day);
  assert.deepEqual(daily, again);
  assert.equal(daily.dateKey, day);
  assert.equal(daily.custom, false);
  assert.equal(daily.char, daily.dailyChar);
  assert.equal(daily.char, feihua.pickDailyChar(liveCorpus, day));
  assert.equal(daily.seed, feihua.dailyFeihuaSeed(day, daily.char));
  assert.deepEqual(daily.chars, liveCorpus.chars);
  assert.deepEqual(daily.customChars, liveCorpus.customChars);
  assert.equal(daily.rounds.length, feihua.ROUNDS_PER_DAY);
  assertSessionShape(liveCorpus, { char: daily.char, rounds: daily.rounds }, daily.char);

  const sameChar = await gameData.loadDailyFeihua(day, daily.dailyChar);
  assert.equal(sameChar.custom, false);
  assert.equal(sameChar.char, daily.dailyChar);
  assert.deepEqual(sameChar.rounds, daily.rounds);

  const customChar = liveCorpus.customChars.find((ch) => ch !== daily.dailyChar);
  assert.ok(customChar, 'custom pool has another live 令字');
  const custom = await gameData.loadDailyFeihua(day, customChar);
  assert.equal(custom.custom, true);
  assert.equal(custom.char, customChar);
  assert.equal(custom.dailyChar, daily.dailyChar);
  assert.equal(custom.seed, feihua.dailyFeihuaSeed(day, customChar));
  assert.notDeepEqual(custom.rounds, daily.rounds);
  assertSessionShape(liveCorpus, { char: custom.char, rounds: custom.rounds }, custom.char);

  await assert.rejects(() => gameData.loadDailyFeihua(day, '酒'), /feihua 令字 酒 is not in the live pool/);
});
