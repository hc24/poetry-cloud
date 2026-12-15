// Poet sheet facts: rank, genre mix (pipeline rule + bar), signature characters, 字号籍贯 parser, the committed data, the sheet branches.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { classifyForm } from '../pipeline/src/classify.mjs';
import { constants } from '../pipeline/src/contracts.mjs';
import { genreBucket, genreCounts, countChars, signatureChars, parseIdentity, buildFacts, STOP_CHARS } from '../pipeline/src/poet-facts.mjs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const { poetRank, rankText } = require(join(MP, 'shared/poetRank.js'));
const lib = require(join(MP, 'pkg-data/poet-facts-lib.js'));
const { GENRE, FORM, POET_FLAG } = constants;
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js'));

before(async () => {
  if (HAS_DATA) await require(join(MP, 'data/index.js')).loadStars();
});
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

const line = (k) => '山'.repeat(k);
const poemOf = (n, k, genre = GENRE.SHI) => {
  const paragraphs = Array.from({ length: n }, () => `${line(k)}，`);
  return { genre, form: genre === GENRE.SHI ? classifyForm(paragraphs) : FORM.NONE, paragraphs };
};

/* ---------- 1. rank ---------- */

const fakeStars = (rows) => ({
  count: rows.length,
  poemCounts: Uint32Array.from(rows.map((r) => r[0])),
  dynasty: Uint8Array.from(rows.map((r) => r[1])),
  flags: Uint8Array.from(rows.map((r) => r[2] || 0)),
});

test('rank: competition ranking over the table and inside the dynasty, ties share a rank, 佚名 does not count', () => {
  const stars = fakeStars([
    [900, 2, POET_FLAG.ANONYMOUS],
    [500, 2],
    [400, 4],
    [400, 2],
    [400, 4],
    [10, 4],
  ]);
  assert.deepEqual(poetRank(stars, 1), { all: 1, dynasty: 1, dynastyName: '唐' });
  assert.deepEqual(poetRank(stars, 2), { all: 2, dynasty: 1, dynastyName: '宋' });
  assert.deepEqual(poetRank(stars, 3), { all: 2, dynasty: 2, dynastyName: '唐' }, 'tied with 2 and 4: shares rank 2');
  assert.deepEqual(poetRank(stars, 4), { all: 2, dynasty: 1, dynastyName: '宋' });
  assert.deepEqual(poetRank(stars, 5), { all: 5, dynasty: 3, dynastyName: '宋' }, 'the next rank skips the tie');
  assert.equal(poetRank(stars, 0), null);
  assert.equal(poetRank(stars, 99), null);
  assert.equal(rankText(poetRank(stars, 2)), '全库第 2 位 · 宋代第 1 位');
  assert.equal(rankText({ all: 7, dynasty: 2, dynastyName: '先秦' }), '全库第 7 位 · 先秦第 2 位');
  assert.equal(rankText({ all: 7, dynasty: 2, dynastyName: '五代' }), '全库第 7 位 · 五代第 2 位');
  assert.equal(rankText(null), '');
});

test('rank: real data, 陆游 is near the top of 宋 and ranks match the star order', { skip }, () => {
  const stars = require(join(MP, 'data/index.js')).getStars();
  const id = [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === '陆游');
  const r = poetRank(stars, id);
  assert.ok(r.all <= 5 && r.dynasty <= 3 && r.dynastyName === '宋');
  assert.ok(poetRank(stars, stars.count - 1).all > 5000);
});

/* ---------- 2. genre mix ---------- */

test('genre rule: 五七言绝/律 by line count x line length, 词 and 曲 by collection, everything else is 其它', () => {
  assert.equal(genreBucket(poemOf(4, 5)), 0);
  assert.equal(genreBucket(poemOf(4, 7)), 1);
  assert.equal(genreBucket(poemOf(8, 5)), 2);
  assert.equal(genreBucket(poemOf(8, 7)), 3);
  assert.equal(genreBucket(poemOf(12, 7)), 6, '长篇 / 排律 is 其它');
  assert.equal(genreBucket(poemOf(6, 7)), 6, '古诗 is 其它');
  assert.equal(genreBucket(poemOf(4, 4)), 6, '四言 is 其它');
  assert.equal(genreBucket({ paragraphs: ['山山山山山，山山山山山，'], genre: GENRE.SHI, form: classifyForm(['山山山山山，山山山山山，']) }), 6);
  assert.equal(genreBucket(poemOf(4, 7, GENRE.CI)), 4, 'a 词 with 七言 lines is still 词');
  assert.equal(genreBucket(poemOf(4, 7, GENRE.QU)), 5);
  assert.equal(genreBucket(poemOf(4, 5, GENRE.SHIJING)), 6);
  assert.equal(genreBucket(poemOf(4, 5, GENRE.CHUCI)), 6);
  assert.deepEqual(genreCounts([poemOf(4, 5), poemOf(4, 5), poemOf(8, 7), poemOf(4, 7, GENRE.CI), poemOf(5, 5)]), [2, 0, 0, 1, 1, 0, 1]);
});

test('genre bar view: fixed order, only genres present, top three, hidden below 5 poems', () => {
  assert.equal(lib.genreView([1, 1, 1, 1, 0, 0, 0]), null, '4 poems: not shown');
  const v = lib.genreView([10, 0, 0, 30, 20, 0, 40]);
  assert.deepEqual(v.segs.map((s) => s.name), ['五绝', '七律', '词', '其它']);
  assert.equal(v.total, 100);
  assert.equal(v.top, '其它 40% · 七律 30% · 词 20%');
  assert.equal(v.segs[0].pct, 10);
  assert.ok(v.segs.every((s) => /^#[0-9a-f]{6}$/.test(s.color) && s.full));
  assert.equal(lib.genreView([5, 0, 0, 0, 0, 0, 0]).segs.length, 1);
  assert.equal(lib.genreView([1000, 0, 0, 0, 0, 0, 1]).segs[1].pct, 1, 'a sliver never reads 0%');
});

/* ---------- 3. signature characters ---------- */

test('signature characters: distinctive, not frequent; stop characters, variants, rare uses and the poet’s own name are out', () => {
  const mk = (...lines) => ({ genre: GENRE.SHI, form: FORM.NONE, paragraphs: lines });
  const crowd = [];
  for (let i = 0; i < 300; i++) crowd.push(mk('不人无风月山春天一之。', '风月山春天一不人无之。'));
  for (let i = 0; i < 40; i++) crowd.push(mk('愁江归月不人，', '愁风一不无之，'));
  const own = [];
  for (let i = 0; i < 20; i++) own.push(mk('愁江归不人风一，', '愁劒归月之无，', '甫甫不人无之，'));
  own.push(mk('偶尔。'));
  const global = countChars([...crowd, ...own]);
  const chars = signatureChars(countChars(own), global, 5, '甫');
  assert.ok(chars.length >= 3 && chars.length <= 5);
  for (const ch of '不人无之一风') assert.ok(!chars.includes(ch), `${ch} is a stop character`);
  assert.ok(!chars.includes('甫'), 'own name excluded');
  assert.ok(!chars.includes('偶'), 'fewer than 3 uses');
  assert.ok(chars.includes('剑'), 'the variant 劒 counts as 剑');
  assert.ok(!chars.includes('劒'));
  assert.deepEqual(signatureChars(countChars([]), global), []);
  for (const ch of '不人无之一风') assert.ok(STOP_CHARS.has(ch));
  assert.ok(!STOP_CHARS.has('月') && !STOP_CHARS.has('酒') && !STOP_CHARS.has('愁'), '月 酒 愁 can be the signal');
});

test('facts build: poets under the thresholds get nothing, collective authors get nothing, coverage is counted', () => {
  const mk = (n, k, g) => Array.from({ length: n }, () => poemOf(4, k, g));
  const poets = [
    { name: '甲', dynasty: 2, flags: 0, bio: '甲，字子美，襄阳人。', poems: mk(20, 7) },
    { name: '乙', dynasty: 4, flags: 0, bio: '', poems: mk(6, 5) },
    { name: '丙', dynasty: 4, flags: 0, bio: '', poems: mk(2, 5) },
    { name: '佚名', dynasty: 4, flags: POET_FLAG.ANONYMOUS, bio: '', poems: mk(50, 5) },
  ];
  const { payload, stats } = buildFacts(poets);
  assert.equal(payload.n, 4);
  assert.deepEqual(payload.g.filter((_, k) => k % 8 === 0), [0, 1], 'genre for 甲 and 乙 only');
  assert.ok(!(2 in payload.c) && !(3 in payload.c), 'no characters for 丙 / 佚名');
  assert.deepEqual(payload.b, [[0, '子美', '', '襄阳']]);
  assert.equal(stats.byDynasty[2].zi, 1);
  assert.equal(stats.byDynasty[4].genre, 1, '佚名 is not counted');
  const facts = lib.createFacts(payload);
  assert.equal(facts.get(0).ident, '字子美 · 襄阳');
  assert.equal(facts.get(1).genre.total, 6);
  assert.deepEqual(facts.get(2), { genre: null, chars: [], ident: '' });
  assert.throws(() => lib.createFacts({ v: 9 }), /unsupported/);
});

/* ---------- 4. 字 / 号 / 籍贯 ---------- */

test('identity parser: the common ways a bio opens', () => {
  const cases = [
    ['杨万里', '(1127－1206) 字廷秀，号诚斋，吉州吉水 (今属江西) 人。绍兴二十四年进士。', ['廷秀', '诚斋', '吉州吉水（今江西）']],
    ['陆游', '(1125－1210) 字务观，号放翁，越州山阴 (今浙江绍兴) 人。绍兴中，应礼部试。', ['务观', '放翁', '越州山阴（今浙江绍兴）']],
    ['苏轼', '苏轼：(1037-1101) 北宋文学家、书画家。字子瞻，号东坡居士，眉州眉山（今属四川）人。苏洵子。', ['子瞻', '东坡居士', '眉州眉山（今四川）']],
    ['李白', '李白，字太白，陇西成纪人，凉武昭王暠九世孙。或曰山东人。', ['太白', '', '陇西成纪']],
    ['白居易', '白居易，字乐天，下邽人。贞元中，擢进士第。', ['乐天', '', '下邽']],
    ['元稹', '元稹，字微之，河南河内人。幼孤。', ['微之', '', '河南河内']],
    ['陆龟蒙', '陆龟蒙，字鲁望，苏州人，元方七世孙。举进士不第，自号天随子。', ['鲁望', '天随子', '苏州']],
    ['齐己', '齐己，名得生，姓胡氏，潭之益阳人。出家大沩山同庆寺，自号衡岳沙门。', ['', '', '潭之益阳']],
    ['李煜', '李煜（937年8月15日―978年8月13日），南唐元宗李璟第六子，初名从嘉，字重光，号钟隐、莲峰居士，生于金陵（今江苏南京）。', ['重光', '钟隐', '']],
    ['方回', '方回（一二二七～一三○七），字万里，一字渊甫，号虚谷，别号紫阳山人，歙县（今属安徽）人。', ['万里', '虚谷', '歙县（今安徽）']],
    ['管鉴', '字明仲，龙泉 (今属浙江) 人，随父宦，始居临川。', ['明仲', '', '龙泉（今浙江）']],
    ['李好古', '高安人。自署乡贡免解进士。词多呼吁北伐。', ['', '', '高安']],
    ['王氏', '王氏，广陵（今江苏苏州）人。令姊。', ['', '', '广陵（今江苏苏州）']],
    ['黄庭坚', '黄庭坚： (1045－1105)，字鲁直，自号山谷道人，晚号涪翁，洪州分宁（今江西修水）人。', ['鲁直', '山谷道人', '洪州分宁（今江西修水）']],
    ['白居易', '白居易字乐天，号香山居士，下邽人。', ['乐天', '香山居士', '下邽']],
  ];
  for (const [name, bio, [zi, hao, place]] of cases) assert.deepEqual(parseIdentity(bio, name), { zi, hao, place }, name);
});

test('identity parser: conservative, no guess when the bio does not say it plainly', () => {
  const none = { zi: '', hao: '', place: '' };
  const cases = [
    ['王逸', '王逸，生平不详。当时作送舒殿丞诗者有赵安仁、李维、孙仅等。'],
    ['易静', '易静，唐时任武安军左押衙。著有《兵要望江南》。'],
    ['某', '某，著名诗人，一代词人。'],
    ['某', '某，宋人。'],
    ['某', '某，唐朝人。'],
    ['某', '某，其先襄阳人，曾祖依艺为巩令，因居巩。'],
    ['某', '某，作者显非一人。'],
    ['某', '某，死难者三十六人。'],
    ['某', '某，宋时有名的诗人，后来为官，号令天下。'],
    ['某', '某，年号天宝，号称天下第一。'],
    ['某', '某，字不详。'],
    ['某', ''],
    ['某', undefined],
  ];
  for (const [name, bio] of cases) assert.deepEqual(parseIdentity(bio, name), none, String(bio));
  assert.equal(parseIdentity('某，字德隐，俗姓姜氏，兰溪人。七岁出家。', '某').place, '兰溪');
  assert.equal(parseIdentity('某，初字至宏，改德恭，号栟榈，南剑州沙县（今属福建）人。', '某').zi, '', 'only plain 字 / 自字 forms');
  assert.equal(parseIdentity('某，号称天下第一，字子美。', '某').hao, '', '号称 is not a 号');
  assert.equal(identTextOf('', '', ''), '');
});

function identTextOf(zi, hao, place) {
  return lib.identText(zi, hao, place);
}

test('identity text: one small line', () => {
  assert.equal(lib.identText('廷秀', '诚斋', '吉州吉水（今江西）'), '字廷秀 · 号诚斋 · 吉州吉水（今江西）');
  assert.equal(lib.identText('', '放翁', ''), '号放翁');
  assert.equal(lib.identText('', '', '莆田（今福建）'), '莆田（今福建）');
});

/* ---------- committed data ---------- */

test('committed poet-facts.js: matches the star table, genre counts add up to the poem counts, spot checks', { skip }, () => {
  const data = require(join(MP, 'data/index.js'));
  const fzstd = require(join(MP, 'vendor/fzstd.js'));
  const utf8 = require(join(MP, 'shared/utf8.js'));
  const payload = JSON.parse(utf8.decode(fzstd.decompress(data.base64ToBytes(lib.loadPayload()))));
  const stars = data.getStars();
  assert.equal(payload.n, stars.count, 'poet count equals the star table (rebuild after a DATA_VERSION change)');
  for (let k = 0; k < payload.g.length; k += 8) {
    const i = payload.g[k];
    const sum = payload.g.slice(k + 1, k + 8).reduce((a, b) => a + b, 0);
    assert.equal(sum, stars.poemCounts[i], `${stars.nameAt(i)}: genre counts add up`);
    assert.ok(sum >= lib.MIN_POEMS_GENRE);
  }
  for (const [i, chars] of Object.entries(payload.c)) {
    assert.ok(stars.poemCounts[i] >= 8 && [...chars].length >= 3 && [...chars].length <= 5);
    for (const ch of chars) assert.ok(!STOP_CHARS.has(ch));
  }
  const facts = lib.createFacts(payload);
  const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
  assert.equal(facts.get(id('杨万里')).ident, '字廷秀 · 号诚斋 · 吉州吉水（今江西）');
  assert.match(facts.get(id('陆游')).ident, /^字务观 · 号放翁 · 越州山阴/);
  const du = facts.get(id('杜甫'));
  assert.ok(du.genre.segs.find((s) => s.name === '七律').n > 100);
  assert.ok(du.chars.length >= 3);
  const yan = facts.get(id('柳永'));
  assert.ok(yan.genre.segs.find((s) => s.name === '词').n > 100);
  assert.equal(facts.get(stars.count - 1).genre, null, 'a one-poem poet has no bar');
  assert.ok(readFileSync(join(MP, 'pkg-data/poet-facts.js')).length < 300 * 1024);
});

/* ---------- the sheet ---------- */

function sheetWith(stub) {
  const servicePath = require.resolve(join(MP, 'services/poetFacts.js'));
  const saved = require.cache[servicePath];
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: stub };
  try {
    return installRuntime(globalThis.wx).loadComponent(join(MP, 'components/poet-sheet/index.js'));
  } finally {
    require.cache[servicePath] = saved;
  }
}

// v2 sorts by poem count, so index 3 can be an anonymous group (which has no rank).
// Pick real, non-anonymous poets for the facts fixture instead of a hardcoded index.
const factIndices = () => {
  const stars = require(join(MP, 'data/index.js')).getStars();
  const found = [];
  for (let i = 0; i < stars.count && found.length < 3; i++) if (!(stars.flags[i] & 8)) found.push(i);
  return found;
};
const sampleFacts = () => {
  const [i] = factIndices();
  return lib.createFacts({ v: 1, n: require(join(MP, 'data/index.js')).getStars().count, g: [i, 0, 2, 0, 90, 0, 0, 8], c: { [i]: '愁归江' }, b: [[i, '子美', '', '襄阳']] });
};

test('sheet: rank at once, facts when the data is there (ready or late), cleared on the next poet, tap shows the number', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-facts-'));
  try {
    installRuntime(createWxMock({ userDataPath: dir }));
    require(join(MP, 'services/settings.js')).updateSettings({ mode: 'poets' });
    const wait = () => new Promise((r) => setTimeout(r, 40));
    const facts = sampleFacts();

    const ready = sheetWith({ loadFacts: async () => facts, peekFacts: () => facts });
    ready.setProp('poetIndex', factIndices()[0]);
    assert.match(ready.data.rankText, /^全库第 \d+ 位 · .+第 \d+ 位$/, 'rank needs no subpackage');
    assert.equal(ready.data.genre.total, 100, 'ready data: shown in the same tick');
    assert.deepEqual(ready.data.chars, ['愁', '归', '江']);
    assert.equal(ready.data.ident, '字子美 · 襄阳');
    assert.equal(ready.data.genreNote, ready.data.genre.top);

    ready.tapGenre({ currentTarget: { dataset: { k: 3 } } });
    assert.equal(ready.data.genreSel, 3);
    assert.equal(ready.data.genreNote, '七言律诗 90 首 · 90%');
    ready.tapGenre({ currentTarget: { dataset: { k: 3 } } });
    assert.equal(ready.data.genreSel, -1);
    assert.equal(ready.data.genreNote, ready.data.genre.top, 'the same segment again goes back');
    ready.tapGenre({ currentTarget: { dataset: { k: 6 } } });
    assert.equal(ready.data.genreNote, '其它 8 首 · 8%');

    ready.setProp('poetIndex', factIndices()[1]);
    assert.equal(ready.data.genre, null, 'cleared, not left from the previous poet');
    assert.deepEqual(ready.data.chars, []);
    assert.equal(ready.data.ident, '');

    const pending = [];
    const release = (f) => pending.splice(0).forEach((r) => r(f));
    const late = sheetWith({ loadFacts: () => new Promise((r) => pending.push(r)), peekFacts: () => null });
    late.setProp('poetIndex', factIndices()[0]);
    assert.ok(late.data.rankText);
    assert.equal(late.data.genre, null, 'late data: nothing yet, nothing broken');
    late.setProp('poetIndex', factIndices()[2]);
    release(facts);
    await wait();
    assert.equal(late.data.genre, null, 'data for the previous poet never lands on the new one');
    assert.deepEqual(late.data.chars, []);
    late.setProp('poetIndex', factIndices()[0]);
    release(facts);
    await wait();
    assert.deepEqual(late.data.chars, ['愁', '归', '江']);

    const missing = sheetWith({ loadFacts: async () => null, peekFacts: () => null });
    missing.setProp('poetIndex', factIndices()[0]);
    await wait();
    assert.ok(missing.data.rankText && missing.data.genre === null && missing.data.chars.length === 0);

    const few = sheetWith({ loadFacts: async () => lib.createFacts({ v: 1, n: facts.poetCount, g: [3, 1, 1, 0, 0, 0, 0, 0], c: {}, b: [] }), peekFacts: () => null });
    few.setProp('poetIndex', factIndices()[0]);
    await wait();
    assert.equal(few.data.genre, null, 'a few poems: no bar');
    assert.deepEqual(few.data.chars, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sheet markup: the facts sit in the scroll area (half tier and up), after the 诗友 row and before the bio; taps do not reach the drag zone', () => {
  const wxml = readFileSync(join(MP, 'components/poet-sheet/index.wxml'), 'utf8');
  const at = (s) => wxml.indexOf(s);
  assert.ok(at('class="friends"') < at('class="facts"') && at('class="facts"') < at('class="bio '));
  assert.ok(at('class="top"') < at('class="friends"') && at('<scroll-view class="body"') < at('class="facts"'), 'facts are inside the body scroll-view, not the collapsed-tier drag zone');
  assert.match(wxml, /bindtap="tapGenre" bindlongpress="tapGenre"/);
  assert.ok(!/class="char"[^>]*bind/.test(wxml), 'the characters are display only');
});
