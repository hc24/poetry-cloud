// Poet relations: binary codec and lookup, title mining, curated file rules, edge scope, the generated data,
// the link layer of the engine (fake WebGL), the page mixin and the poet sheet "诗友" row.
import { test, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { fakeGl } from './support/fake-gl.mjs';
import { encodeEdges, decodeEdges, createIndex, REL, REL_NAMES, REL_BY_NAME, typeNames } from '../pipeline/src/relations/runtime.mjs';
import { buildKeyIndex, mineTitles, acceptMined, minedWeight } from '../pipeline/src/relations/mine-titles.mjs';
import { buildRelations, validateCurated } from '../pipeline/src/relations/index.mjs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const C = require(join(MP, 'shared/constants.js'));

before(async () => {
  if (existsSync(join(MP, 'pkg-data', 'stars.js'))) await require(join(MP, 'data/index.js')).loadStars();
});
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const shared = require(join(MP, 'pkg-data/relations-lib.js'));
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js')) && existsSync(join(MP, 'pkg-data', 'relations.js'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';

/* ---------- codec and index ---------- */

test('edges encode and decode losslessly, sorted by pair', () => {
  const edges = [
    { a: 5, b: 9, mask: REL.FRIEND | REL.CHANT, weight: 80 },
    { a: 1, b: 2, mask: REL.TEACH, weight: 100 },
    { a: 1, b: 7, mask: REL.KIN, weight: 40.4 },
  ];
  const bytes = encodeEdges(edges, 12);
  assert.equal(bytes.length, 8 + 3 * 6);
  const d = decodeEdges(bytes);
  assert.equal(d.poetCount, 12);
  assert.deepEqual([...d.a], [1, 1, 5]);
  assert.deepEqual([...d.b], [2, 7, 9]);
  assert.deepEqual([...d.mask], [REL.TEACH, REL.KIN, REL.FRIEND | REL.CHANT]);
  assert.deepEqual([...d.weight], [100, 40, 80]);
});

test('the encoder rejects malformed edges and the decoder rejects malformed bytes', () => {
  assert.throws(() => encodeEdges([{ a: 3, b: 3, mask: 1, weight: 5 }], 10), /bad edge/);
  assert.throws(() => encodeEdges([{ a: 1, b: 10, mask: 1, weight: 5 }], 10), /bad edge/);
  assert.throws(() => encodeEdges([{ a: 1, b: 2, mask: 0, weight: 5 }], 10), /type mask/);
  assert.throws(() => encodeEdges([{ a: 1, b: 2, mask: 1, weight: 5 }, { a: 1, b: 2, mask: 2, weight: 5 }], 10), /duplicate/);
  const ok = encodeEdges([{ a: 1, b: 2, mask: 1, weight: 5 }], 10);
  assert.throws(() => decodeEdges(ok.subarray(0, ok.length - 1)), /size/);
  assert.throws(() => decodeEdges(Uint8Array.of(9, 0, 0, 0, 0, 0, 0, 0)), /version/);
});

test('the index lists neighbours strongest first, from both ends', () => {
  const idx = createIndex(
    decodeEdges(
      encodeEdges(
        [
          { a: 0, b: 1, mask: REL.FRIEND, weight: 50 },
          { a: 0, b: 2, mask: REL.TEACH, weight: 90 },
          { a: 0, b: 3, mask: REL.CHANT, weight: 50 },
          { a: 2, b: 3, mask: REL.KIN, weight: 10 },
        ],
        5
      )
    )
  );
  assert.deepEqual(idx.neighbors(0).map((n) => n.to), [2, 1, 3]);
  assert.deepEqual(idx.neighbors(3).map((n) => n.to), [0, 2]);
  assert.deepEqual(idx.neighbors(4), []);
  assert.equal(idx.edgeCount, 4);
});

test('chip text names the primary type: 师 友 唱和 亲 僚 敌', () => {
  assert.deepEqual([REL.TEACH, REL.FRIEND, REL.CHANT, REL.KIN, REL.COLLEAGUE, REL.RIVAL].map(shared.chipText), ['师', '友', '唱和', '亲', '僚', '敌']);
  assert.equal(shared.chipText(REL.FRIEND | REL.CHANT), '唱和', 'a reply outranks plain contact');
  assert.equal(shared.chipText(REL.FRIEND | REL.TEACH), '师');
  assert.equal(shared.chipText(0), '');
  assert.deepEqual(typeNames(REL.TEACH | REL.KIN), ['师承', '亲属']);
  assert.equal(REL_BY_NAME[REL_NAMES[REL.RIVAL]], REL.RIVAL);
  for (const bit of shared.REL_ORDER) assert.equal(shared.REL_COLORS[bit].length, 3, 'every type has a line colour');
});

/* ---------- title mining ---------- */

const P = (index, name, dynasty, aliases = []) => ({ index, name, dynasty, aliases });
const SYN = [
  P(0, '苏轼', 'song', ['子瞻', '东坡']),
  P(1, '苏辙', 'song', ['子由']),
  P(2, '黄庭坚', 'song', ['鲁直']),
  P(3, '李白', 'tang', ['太白']),
  P(4, '杜甫', 'tang', ['子美']),
  P(5, '张监', 'song'),
  P(6, '王十朋', 'song'),
  P(7, '释重显', 'song'),
  P(8, '赵蕃', 'song'),
  P(9, '甲乙', 'song', ['东坡']),
];
const mine = (poems, opts) => mineTitles(poems, SYN, opts);
const only = (res) => [...res.pairs.values()];

test('mining: 姓+字 matches after a trigger and the type follows the trigger', () => {
  const [p] = only(mine([{ author: '黄庭坚', title: '次韵苏子瞻寄子由' }]));
  assert.equal(p.a, 0);
  assert.equal(p.b, 2);
  assert.equal(p.mask, REL.CHANT);
  assert.ok(acceptMined(p), 'a 姓+字 key is strong enough on one poem');
  const [q] = only(mine([{ author: '黄庭坚', title: '寄苏子瞻' }]));
  assert.equal(q.mask, REL.FRIEND);
});

test('mining: bare 字号 count only from the whitelist', () => {
  assert.equal(only(mine([{ author: '黄庭坚', title: '寄东坡' }])).length, 0, 'not whitelisted (and also ambiguous)');
  const whitelist = { 苏轼: ['东坡'] };
  const poems = [{ author: '黄庭坚', title: '寄东坡' }];
  const [p] = only(mine(poems, { whitelist }));
  assert.equal(p.a, 0);
  assert.ok(!acceptMined(p), 'one poem with a bare alias is not enough');
  const three = [...poems, { author: '黄庭坚', title: '怀东坡' }, { author: '黄庭坚', title: '梦东坡' }, { author: '黄庭坚', title: '和东坡韵' }];
  const [q] = only(mine(three, { whitelist }));
  assert.equal(q.count, 3, '梦东坡 has no trigger and is not counted');
  assert.ok(acceptMined(q));
});

test('mining: authorIndex picks the right poet when two authors share a name', () => {
  const ps = [P(0, '陈襄', 'song'), P(1, '陈襄', 'ming'), P(2, '苏轼', 'song')];
  const res = mineTitles([{ author: '陈襄', authorIndex: 0, title: '寄苏轼' }, { author: '陈襄', authorIndex: 1, title: '寄苏轼' }], ps);
  const pairs = [...res.pairs.values()];
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0].a, pairs[0].b], [0, 2]);
});

test('mining: anonymous authors never start a relation', () => {
  const ps = [P(0, '无名氏', 'song'), P(1, '苏轼', 'song')];
  assert.equal(mineTitles([{ author: '无名氏', authorIndex: 0, title: '寄苏轼' }], ps).pairs.size, 0);
});

test('mining: an ambiguous key is dropped, a different dynasty group never matches, the author is never their own friend', () => {
  assert.equal(only(mine([{ author: '黄庭坚', title: '寄东坡' }], { whitelist: { 苏轼: ['东坡'], 甲乙: ['东坡'] } })).length, 0, 'two poets share 东坡');
  assert.equal(only(mine([{ author: '李白', title: '寄苏子瞻' }])).length, 0, 'Tang author, Song poet');
  assert.equal(only(mine([{ author: '苏轼', title: '次韵苏子瞻' }])).length, 0, 'self');
  assert.equal(only(mine([{ author: '无名氏', title: '寄苏子瞻' }])).length, 0, 'unknown author');
});

test('mining: two-character names need two poems, or a reply in each direction', () => {
  const [one] = only(mine([{ author: '黄庭坚', title: '赠赵蕃' }]));
  assert.ok(!acceptMined(one));
  const [two] = only(mine([{ author: '黄庭坚', title: '赠赵蕃' }, { author: '黄庭坚', title: '送赵蕃' }]));
  assert.ok(acceptMined(two));
  const [mutual] = only(mine([{ author: '黄庭坚', title: '赠赵蕃' }, { author: '赵蕃', title: '和黄鲁直' }]));
  assert.ok(acceptMined(mutual), 'both directions');
  assert.ok(minedWeight(mutual) > minedWeight(one));
});

test('mining: the "X见寄" lead form, filler words and official-title truncation', () => {
  const [lead] = only(mine([{ author: '黄庭坚', title: '苏子瞻见寄' }]));
  assert.equal(lead.b, 2);
  assert.equal(only(mine([{ author: '黄庭坚', title: '苏子瞻论诗' }])).length, 0, 'no relation word after the name');
  const [filler] = only(mine([{ author: '黄庭坚', title: '奉次韵苏子由' }]));
  assert.equal(filler.mask, REL.CHANT);
  assert.equal(only(mine([{ author: '苏辙', title: '寄张监丞' }])).length, 0, '张监丞 is an official, not 张监');
  const index = buildKeyIndex(SYN);
  assert.ok(index.keys.has('释重显') && index.keys.has('重显'), 'a monk is also found without 释');
  assert.ok(index.keys.has('苏子瞻'));
  assert.ok(!index.keys.has('子瞻'), 'bare aliases need the whitelist');
});

/* ---------- scope and merge ---------- */

const table = (n) =>
  Array.from({ length: n }, (_, i) => ({ index: i, name: `诗${i}`, dynasty: 'song', famous: false, aliases: [], count: 1, titles: [] }));

test('every accepted pair is kept, regardless of rank or 名家', () => {
  const t = table(520);
  t[505].famous = true;
  const curated = {
    edges: [
      { a: '诗0', b: '诗1', type: '友', basis: '测试' },
      { a: '诗0', b: '诗501', type: '友', basis: '测试：一端在 500 名之外' },
      { a: '诗301', b: '诗302', type: '友', basis: '测试：两端都在 300 名之外' },
      { a: '诗301', b: '诗505', type: '师承', basis: '测试：名家', w: 90 },
    ],
  };
  const res = buildRelations({ table: t, curated });
  assert.deepEqual(res.edges.map((e) => [e.a, e.b]), [[0, 1], [0, 501], [301, 302], [301, 505]]);
  assert.equal(res.edges[3].mask, REL.TEACH);
  assert.equal(res.edges[3].weight, 90);
  assert.equal(res.report.coverage.withEdges, 6);
  assert.deepEqual(res.report.unresolved.curated, []);
});

test('duplicate poet names resolve to the same-era / 名家 record, not the last one', () => {
  const t = table(6);
  t[0].name = '陈襄'; t[0].dynasty = 'song'; t[0].count = 192;
  t[1].name = '陈襄'; t[1].dynasty = 'ming'; t[1].count = 1;
  t[2].name = '苏轼'; t[2].dynasty = 'song';
  t[3].name = '王翰'; t[3].dynasty = 'ming'; t[3].count = 557;
  t[4].name = '王翰'; t[4].dynasty = 'tang'; t[4].count = 20; t[4].famous = true;
  t[5].name = '张说'; t[5].dynasty = 'tang';
  const curated = { edges: [{ a: '苏轼', b: '陈襄', type: '友', basis: '同朝' }, { a: '张说', b: '王翰', type: '友', basis: '唐人' }] };
  const res = buildRelations({ table: t, curated });
  assert.deepEqual(res.edges.map((e) => [e.a, e.b]), [[0, 2], [4, 5]]);
});

test('sources merge: types add up, weight is the strongest plus a bonus per extra source, unresolved names are reported', () => {
  const t = table(10);
  const curated = { edges: [{ a: '诗0', b: '诗1', type: '师承', basis: '测试', w: 80 }, { a: '诗0', b: '没有这个人', type: '友', basis: '测试' }] };
  const literati = { pairs: [{ a: '诗0', b: '诗1', rel: { 和: 2 } }, { a: '诗2', b: '诗3', rel: { 提及: 1 } }, { a: '诗2', b: '诗4', rel: { 提及: 3 } }] };
  const wikidata = { edges: [{ a: '诗0', b: '诗1', props: ['P22'] }, { a: '诗5', b: '诗6', props: ['P737'] }] };
  const res = buildRelations({ table: t, curated, literati, wikidata });
  const e = res.edges.find((x) => x.a === 0 && x.b === 1);
  assert.equal(e.mask, REL.TEACH | REL.CHANT | REL.KIN);
  assert.equal(e.weight, 80 + 6 * 2);
  assert.deepEqual([...e.sources].sort(), ['curated', 'literati', 'wikidata']);
  assert.ok(!res.edges.some((x) => x.a === 2 && x.b === 3), 'a single mention is too weak');
  assert.ok(res.edges.some((x) => x.a === 2 && x.b === 4), 'three mentions are enough');
  assert.ok(!res.edges.some((x) => x.a === 5), 'a type with no mapping adds nothing');
  assert.deepEqual(res.report.unresolved.curated, ['诗0-没有这个人']);
  assert.equal(res.binary.length, 8 + res.edges.length * 6);
});

test('known false positives are dropped, but never a curated entry', () => {
  const t = table(10);
  const literati = { pairs: [{ a: '诗0', b: '诗1', rel: { 寄: 2 } }, { a: '诗2', b: '诗3', rel: { 寄: 2 } }] };
  const curated = { edges: [{ a: '诗2', b: '诗3', type: '友', basis: '测试' }] };
  const exclude = { pairs: [{ a: '诗1', b: '诗0', reason: '测试' }, { a: '诗3', b: '诗2', reason: '测试' }, { a: '诗8', b: '没有这个人', reason: '测试' }] };
  const res = buildRelations({ table: t, curated, literati, exclude });
  assert.deepEqual(res.edges.map((e) => [e.a, e.b]), [[2, 3]]);
  assert.equal(res.report.excluded, 1);
  assert.deepEqual(res.report.unresolved.exclude, ['诗8-没有这个人']);
});

/* ---------- the data files ---------- */

test('curated file: valid, reviewable, one entry per pair and type', () => {
  const doc = readJson('pipeline/data/poet-relations.curated.json');
  assert.deepEqual(validateCurated(doc), []);
  assert.ok(doc.edges.length >= 200, `${doc.edges.length} curated edges`);
  for (const e of doc.edges) {
    assert.ok(REL_BY_NAME[e.type], `${e.a}-${e.b}: type ${e.type}`);
    assert.ok(e.basis.length >= 2, `${e.a}-${e.b}: basis`);
  }
  const bad = validateCurated({ edges: [{ a: '甲', b: '甲', type: '友', basis: '自己' }, { a: '甲', b: '乙', type: '师傅', basis: '' }, { a: '甲', b: '乙', type: '友', basis: '相识朋友' }, { a: '乙', b: '甲', type: '友', basis: '相识朋友' }] });
  assert.equal(bad.length, 4, bad.join('\n'));
});

test('exclude file: every entry names two poets, says why, and the pair is not curated', () => {
  const doc = readJson('pipeline/data/poet-relations.exclude.json');
  const curated = new Set(readJson('pipeline/data/poet-relations.curated.json').edges.map((e) => [e.a, e.b].sort().join('|')));
  assert.ok(doc.pairs.length >= 20);
  for (const p of doc.pairs) {
    assert.ok(p.a && p.b && p.a !== p.b && p.reason.length >= 6, `${p.a}-${p.b}`);
    assert.ok(['title', 'literati', 'wikidata'].includes(p.source), `${p.a}-${p.b}: source`);
    assert.ok(!curated.has([p.a, p.b].sort().join('|')), `${p.a}-${p.b} is curated and excluded`);
  }
});

test('the permissive snapshots carry their attribution', () => {
  const literati = readJson('pipeline/data/poet-relations.literati.json');
  assert.equal(literati.license, 'MIT');
  assert.match(literati.source, /dora-ljh\/literati-circle-graph/);
  assert.match(literati.commit, /^[0-9a-f]{40}$/);
  assert.match(readFileSync(join(ROOT, 'pipeline/data/LICENSE.literati-circle-graph'), 'utf8'), /Copyright \(c\) 2026 dora-ljh/);
  const wikidata = readJson('pipeline/data/poet-relations.wikidata.json');
  assert.match(wikidata.license, /CC0/);
  assert.ok(literati.pairs.length > 300 && wikidata.edges.length > 10);
});

test('no file in the repository names a data source that is not allowed', () => {
  // Built from pieces so this file does not match itself.
  const banned = new RegExp(['c', 'b', 'd', 'b'].join(''), 'i');
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  const text = files.filter((f) => !/\.(png|jpg|jpeg|gif|wasm|woff2?)$/.test(f) && !/package-lock\.json$/.test(f));
  // Generated base64 modules can spell any 4 letters by chance; only scan real source text.
  const sourceOf = (f) => {
    const raw = readFileSync(join(ROOT, f), 'utf8');
    return /^module\.exports="[A-Za-z0-9+/=]*";\n$/.test(raw) ? '' : raw;
  };
  const hits = text.filter((f) => existsSync(join(ROOT, f)) && banned.test(sourceOf(f)));
  assert.deepEqual(hits, []);
});

/* ---------- generated data ---------- */

function loadBuilt() {
  const fzstd = require(join(MP, 'vendor/fzstd.js'));
  const { base64ToBytes, getStars } = require(join(MP, 'data/index.js'));
  const edges = decodeEdges(fzstd.decompress(base64ToBytes(require(join(MP, 'pkg-data/relations.js')))));
  return { edges, stars: getStars(), index: createIndex(edges) };
}

test('built data: matches the star list, stays small, contains known pairs', { skip }, () => {
  const { edges, stars, index } = loadBuilt();
  assert.equal(edges.poetCount, stars.count);
  assert.ok(edges.count >= 1000 && edges.count <= 12000, `${edges.count} edges`);
  const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
  const has = (x, y) => index.neighbors(id(x)).find((n) => n.to === id(y));
  assert.ok(has('李白', '杜甫') && has('杜甫', '李白'));
  assert.equal(shared.chipText(has('元稹', '白居易').mask), '唱和');
  assert.equal(shared.chipText(has('欧阳修', '苏轼').mask), '师');
  assert.ok(has('苏轼', '苏辙').mask & REL.KIN, 'brothers');
  for (let k = 0; k < edges.count; k++) {
    assert.ok(stars.nameAt(edges.a[k]) !== '无名氏' && stars.nameAt(edges.b[k]) !== '无名氏' && stars.nameAt(edges.a[k]) !== '佚名' && stars.nameAt(edges.b[k]) !== '佚名', 'no anonymous poets');
  }
  const bytes = readFileSync(join(MP, 'pkg-data/relations.js')).length;
  assert.ok(bytes < 64 * 1024, `relations.js is ${bytes} bytes`);
});

test('built data: excluded pairs are really gone', { skip }, () => {
  const { stars, index } = loadBuilt();
  const idOf = new Map([...Array(stars.count).keys()].map((i) => [stars.nameAt(i), i]));
  for (const p of readJson('pipeline/data/poet-relations.exclude.json').pairs) {
    assert.ok(idOf.has(p.a) && idOf.has(p.b), `${p.a}-${p.b} names poets in the data`);
    assert.ok(!index.neighbors(idOf.get(p.a)).some((n) => n.to === idOf.get(p.b)), `${p.a}-${p.b} is still an edge`);
  }
});

test('built data: every curated pair made it into the file', { skip }, () => {
  const { stars, index } = loadBuilt();
  const idsOf = (name) => [...Array(stars.count).keys()].filter((i) => stars.nameAt(i) === name);
  let checked = 0;
  for (const e of readJson('pipeline/data/poet-relations.curated.json').edges) {
    const as = idsOf(e.a);
    const bs = idsOf(e.b);
    assert.ok(as.length && bs.length, `${e.a}-${e.b} names poets in the data`);
    checked++;
    const found = as.some((a) => bs.some((b) => index.neighbors(a).some((n) => n.to === b && n.mask & REL_BY_NAME[e.type])));
    assert.ok(found, `${e.a}-${e.b} ${e.type}`);
  }
  assert.ok(checked >= 200);
});

/* ---------- poet sheet ---------- */

test('poet sheet: 诗友 chips with the relation word, tapping one asks the page to open that poet', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-sheet-'));
  try {
    const wx = createWxMock({ userDataPath: dir });
    const rt = installRuntime(wx);
    const settings = require(join(MP, 'services/settings.js'));
    settings.updateSettings({ mode: 'poets' });
    const sheet = rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
    const { getStars } = require(join(MP, 'data/index.js'));
    const stars = getStars();
    const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
    sheet.setProp('poetIndex', id('杜甫'));
    const until = async (fn) => {
      for (let k = 0; k < 100 && !fn(); k++) await new Promise((r) => setTimeout(r, 20));
      return fn();
    };
    assert.ok(await until(() => sheet.data.friends.length > 0));
    const { friends } = sheet.data;
    assert.ok(friends.length <= 6);
    const li = friends.find((f) => f.name === '李白');
    assert.ok(li, '李白 is a 诗友 of 杜甫');
    assert.equal(li.index, id('李白'));
    assert.ok(['友', '唱和', '师', '亲', '僚', '敌'].includes(li.rel));
    assert.match(li.color, /^#/);
    sheet.openFriend({ currentTarget: { dataset: { i: li.index } } });
    assert.deepEqual(sheet.events.pop(), { name: 'openpoet', detail: { poetIndex: li.index } });

    sheet.setProp('poetIndex', stars.count - 1);
    assert.deepEqual(sheet.data.friends, [], 'the row is cleared, not left from the previous poet');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(sheet.data.friends, []);

    const wxml = readFileSync(join(MP, 'components/poet-sheet/index.wxml'), 'utf8');
    assert.match(wxml, /wx:if="\{\{friends\.length\}\}"/);
    assert.match(wxml, /诗友/);
    assert.match(wxml, /bindtap="openFriend"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


function sheetWith(stub) {
  const servicePath = require.resolve(join(MP, 'services/relations.js'));
  const saved = require.cache[servicePath];
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: stub };
  try {
    const rt = installRuntime(globalThis.wx);
    return rt.loadComponent(join(MP, 'components/poet-sheet/index.js'));
  } finally {
    require.cache[servicePath] = saved;
  }
}

test('poet sheet: without relation data, or without edges, the grey 诗友 note shows only with diagnostics on; otherwise the row is simply absent', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-note-'));
  try {
    const wx = createWxMock({ userDataPath: dir });
    installRuntime(wx);
    require(join(MP, 'services/settings.js')).updateSettings({ mode: 'poets' });
    const wait = () => new Promise((r) => setTimeout(r, 40));
    const cases = [
      ['debug', { loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => "module 'pkg-data/relations.js' is not defined" }, '诗友: 缺少 pkg-data/relations.js'],
      ['debug', { loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => 'timeout' }, '诗友: 数据未加载'],
      ['debug', { loadRelations: async () => fakeIndex({}), peekRelations: () => fakeIndex({}), relationsLoadError: () => '' }, '诗友: 无记录'],
      ['develop', { loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => "module 'pkg-data/relations.js' is not defined" }, ''],
      ['trial', { loadRelations: async () => fakeIndex({}), peekRelations: () => fakeIndex({}), relationsLoadError: () => '' }, ''],
      ['release', { loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => '' }, ''],
    ];
    for (const [env, stub, note] of cases) {
      await withWx(env, async () => {
        const sheet = sheetWith(stub);
        sheet.setProp('poetIndex', 3);
        await wait();
        assert.equal(sheet.data.friendsNote, note);
        assert.deepEqual(sheet.data.friends, []);
      });
    }
    assert.match(readFileSync(join(MP, 'components/poet-sheet/index.wxml'), 'utf8'), /wx:elif="\{\{friendsNote\}\}"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- loading the subpackage ---------- */

test('loader: a subpackage that is not ready is retried and logged, never cached as "no data"', async () => {
  const { createRelationsLoader } = require(join(MP, 'services/relations.js'));
  const lib = { poetCount: 7, edges: 1 };
  const warnings = [];
  let tries = 0;
  const loader = createRelationsLoader({
    loadLib: async () => {
      tries++;
      if (tries <= 2) throw new Error('subpackage not downloaded yet');
      return lib;
    },
    decode: (l) => ({ ...l, neighbors: () => [] }),
    starCount: () => 7,
    delay: async () => {},
    warn: (m) => warnings.push(m),
  });
  assert.equal(loader.peek(), null);
  const index = await loader.load();
  assert.equal(tries, 3, 'two failures, then it worked');
  assert.equal(index.poetCount, 7);
  assert.equal(loader.peek(), index);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /\[relations\] subpackage not ready \(1\/4\): subpackage not downloaded yet/);
  assert.equal(await loader.load(), index, 'loaded once, then served from memory');
  assert.equal(tries, 3);
});

test('loader: when every attempt fails the answer is null, and the next call starts over', async () => {
  const { createRelationsLoader } = require(join(MP, 'services/relations.js'));
  let ready = false;
  let tries = 0;
  const warnings = [];
  const loader = createRelationsLoader({
    loadLib: async () => {
      tries++;
      if (!ready) throw new Error('offline');
      return { poetCount: 3 };
    },
    decode: (l) => l,
    starCount: () => 3,
    delay: async () => {},
    warn: (m) => warnings.push(m),
  });
  assert.equal(await loader.load(), null);
  assert.equal(tries, 4);
  assert.equal(warnings.length, 4, 'every failed attempt is reported');
  ready = true;
  assert.equal((await loader.load()).poetCount, 3, 'a failure is not remembered');
  const concurrent = createRelationsLoader({ loadLib: async () => ({ poetCount: 3 }), decode: (l) => l, starCount: () => 3, warn: () => {} });
  const [a, b] = await Promise.all([concurrent.load(), concurrent.load()]);
  assert.equal(a, b);
});

test('loader: data built for another star list switches relations off, loudly and once', async () => {
  const { createRelationsLoader } = require(join(MP, 'services/relations.js'));
  const warnings = [];
  let loads = 0;
  const loader = createRelationsLoader({ loadLib: async () => (loads++, { poetCount: 100 }), decode: (l) => l, starCount: () => 200, delay: async () => {}, warn: (m) => warnings.push(m) });
  assert.equal(await loader.load(), null);
  assert.equal(await loader.load(), null);
  assert.equal(loads, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /100 poets.*200/);
});

function mixinWith(stub) {
  const servicePath = require.resolve(join(MP, 'services/relations.js'));
  const mixinPath = require.resolve(join(MP, 'pages/galaxy/relations.js'));
  const saved = require.cache[servicePath];
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: stub };
  delete require.cache[mixinPath];
  const { relationsMethods } = require(mixinPath);
  delete require.cache[mixinPath];
  require.cache[servicePath] = saved;
  return relationsMethods;
}

/* ---------- engine link layer ---------- */

function engineSetup(n = 6, realStars) {
  const { createEngine } = require(join(MP, 'engine/index.js'));
  const fake = fakeGl();
  const rafs = [];
  let t = 1000;
  const host = { gl: fake.gl, now: () => t, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} };
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) positions.set([i * 10, i, -i * 3], i * 3);
  const stars = realStars || {
    count: n,
    positions,
    sizes: new Float32Array(n).fill(1),
    seeds: new Float32Array(n).fill(0.5),
    dynasty: Uint8Array.from({ length: n }, (_, i) => (i < 3 ? 2 : 4)),
    poemCounts: new Uint32Array(n).fill(5),
    flags: new Uint8Array(n),
  };
  const engine = createEngine(host, { width: 300, height: 600, pixelRatio: 2, stars });
  const frame = (ms) => {
    t += ms;
    const cb = rafs.shift();
    if (cb) cb(t);
  };
  engine.start();
  frame(16);
  const lineDraws = () => fake.draws.filter((d) => d.mode === 4);
  const haloDraws = () => fake.draws.filter((d) => d.mode === 0 && d.count === 1);
  const set = (from, list) => {
    const links = lib.buildLinks(from, list, stars);
    engine.setLinks(links && links.vertices, links && links.halo);
    return links;
  };
  return { engine, fake, frame, lineDraws, haloDraws, set, stars };
}

const lib = require(join(MP, 'pkg-data/relations-lib.js'));
const NEIGHBORS = [
  { to: 1, mask: REL.FRIEND, weight: 90, rgb: [0.6, 0.8, 1] },
  { to: 4, mask: REL.TEACH, weight: 60, rgb: [1, 0.8, 0.5] },
];
const SEG = lib.SEGMENTS * lib.VERTS_PER_SEGMENT;

test('lib geometry: a ribbon of quads per neighbour, bad targets dropped, capped at 24, halo list', () => {
  const stars = { count: 40, positions: new Float32Array(120).map((_, i) => i), dynasty: new Uint8Array(40) };
  const g = lib.buildLinks(0, [...NEIGHBORS, { to: 0, weight: 1 }, { to: 99, weight: 1 }, { to: -1, weight: 1 }], stars);
  assert.equal(g.vertices.length, 2 * SEG * lib.STRIDE);
  assert.deepEqual(g.halo, [1, 4]);
  assert.ok(g.vertices.every(Number.isFinite));
  assert.equal(lib.buildLinks(0, [], stars), null);
  assert.equal(lib.buildLinks(0, [{ to: 0, weight: 1 }], stars), null, 'only itself');
  const many = lib.buildLinks(0, Array.from({ length: 39 }, (_, i) => ({ to: i + 1, weight: 50 })), stars);
  assert.equal(many.halo.length, lib.MAX_LINKS);
  assert.equal(many.vertices.length, lib.MAX_LINKS * SEG * lib.STRIDE);
  // Each quad's two ends carry the dynasty of both stars, side is +-1, along is +-1.
  const v = g.vertices;
  for (let k = 0; k < v.length; k += lib.STRIDE) {
    assert.ok(Math.abs(v[k + 13]) === 1 && Math.abs(v[k + 14]) === 1);
    assert.ok(v[k + 9] >= 0 && v[k + 9] <= 1);
  }
});

test('engine links: nothing is drawn until setLinks, then one draw call fades in', () => {
  const { engine, set, frame, lineDraws } = engineSetup();
  frame(16);
  assert.equal(lineDraws().length, 0);
  set(0, NEIGHBORS);
  frame(16);
  frame(100);
  const draws = lineDraws();
  assert.ok(draws.length >= 2);
  assert.equal(draws[0].count, NEIGHBORS.length * SEG, 'one ribbon of quads per neighbour, in a single call');
  assert.deepEqual(draws[0].uniforms.uViewport, [600, 1200], 'device pixels');
  assert.equal(draws[0].uniforms.uHalf, 1.15 * 2, 'the ribbon is a fixed number of pixels wide, not a hairline');
  const fades = draws.map((d) => d.uniforms.uFade);
  assert.deepEqual(fades, [...fades].sort((a, b) => a - b), 'fade rises monotonically');
  assert.ok(fades[0] < fades[fades.length - 1] && fades[fades.length - 1] < 1);
  for (let k = 0; k < 20; k++) frame(100);
  assert.equal(lineDraws().pop().uniforms.uFade, 1);
  assert.ok(engine.linkSettleMs >= 1100 && engine.linkSettleMs <= 2000);
  const st = engine.getLinkState();
  assert.equal(st.vertices, NEIGHBORS.length * SEG);
  assert.ok(st.drawn > 5);
  assert.equal(st.glError, 0);
});

test('engine links: geometry is uploaded once per selection, never per frame', () => {
  const { set, fake, frame } = engineSetup();
  set(0, NEIGHBORS);
  frame(16);
  const before = fake.uploads.length;
  for (let k = 0; k < 30; k++) frame(33);
  assert.equal(fake.uploads.length, before, 'no buffer upload while the lines animate');
});

test('engine links: the first GL error right after a draw is reported in the link state', () => {
  const { engine, set, fake, frame } = engineSetup();
  set(0, NEIGHBORS);
  fake.state.error = 0x502;
  frame(100);
  assert.equal(engine.getLinkState().glError, 0x502);
});

test('engine links: clearLinks fades out and stops drawing; a new set cross-fades after the old one is gone', () => {
  const { engine, set, fake, frame, lineDraws } = engineSetup();
  set(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  engine.clearLinks();
  frame(100);
  const mid = lineDraws().pop().uniforms.uFade;
  assert.ok(mid < 1 && mid > 0, 'fading out');
  for (let k = 0; k < 10; k++) frame(100);
  const count = lineDraws().length;
  frame(100);
  assert.equal(lineDraws().length, count, 'nothing is drawn once faded out');

  set(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  const uploadsBefore = fake.uploads.length;
  set(2, [{ to: 5, mask: REL.CHANT, weight: 50, rgb: [1, 1, 1] }]);
  assert.equal(fake.uploads.filter((u) => u[0] === 'bufferData' && u[1] > 1000).length, fake.uploads.slice(0, uploadsBefore).filter((u) => u[0] === 'bufferData' && u[1] > 1000).length, 'the new line vertices wait for the old set to fade');
  for (let k = 0; k < 20; k++) frame(100);
  assert.equal(lineDraws().pop().count, SEG, 'then they are drawn');
});

test('engine links: null or an empty set clears', () => {
  const { engine, set, frame, lineDraws } = engineSetup();
  set(0, NEIGHBORS);
  frame(300);
  assert.ok(lineDraws().length > 0);
  engine.setLinks(null, []);
  for (let k = 0; k < 10; k++) frame(100);
  const n = lineDraws().length;
  frame(300);
  assert.equal(lineDraws().length, n);
});

test('engine links: 诗云模式 hides the lines and halos, and each line follows the dynasty filter of both ends', () => {
  const { engine, set, frame, lineDraws, haloDraws } = engineSetup();
  set(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  const shown = lineDraws().pop();
  assert.equal(shown.uniforms.uVis, 1);
  assert.deepEqual(shown.uniforms.uShowA, [1, 1, 1, 1]);
  assert.deepEqual(shown.uniforms.uShowB.slice(0, 3), [1, 1, 1]);
  engine.setDynastyFilter(1 << 4, { immediate: true });
  frame(16);
  assert.deepEqual(lineDraws().pop().uniforms.uShowA, [0, 0, 1 - 1, 0].map((v, i) => (i === 2 ? 0 : v)), 'tang (2) is off, song (4) is on');
  assert.equal(lineDraws().pop().uniforms.uShowB[0], 1);
  engine.setDynastyFilter(C.ALL_DYNASTY_MASK, { immediate: true });
  engine.setCloudMode(true);
  for (let k = 0; k < 40; k++) frame(100);
  const n = lineDraws().length;
  const h = haloDraws().length;
  frame(100);
  assert.equal(lineDraws().length, n, 'no lines while the cloud is formed');
  assert.equal(haloDraws().length, h, 'and no halos');
  engine.setCloudMode(false);
  for (let k = 0; k < 40; k++) frame(100);
  assert.ok(lineDraws().length > n && haloDraws().length > h, 'they come back with the star map');
});

test('engine halos: a ring around every related star while the lines are up, dimmed by the dynasty filter, gone after clear', () => {
  const { engine, set, frame, haloDraws } = engineSetup();
  set(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  const frameDraws = haloDraws().slice(-2);
  assert.deepEqual(frameDraws.map((d) => d.first).sort(), [0, 1], 'one point per related star (indices into the halo list)');
  assert.ok(frameDraws.every((d) => d.uniforms.uColor.every((c) => c > 0.3)), 'bright enough to see');
  assert.equal(frameDraws[0].uniforms.uPointSize, 44);
  engine.setDynastyFilter(1 << 4, { immediate: true });
  const before = haloDraws().length;
  frame(16);
  const after = haloDraws().slice(before);
  assert.equal(after.length, 1, 'the tang star (index 1) is filtered out, the song star (index 4) stays');
  assert.equal(after[0].first, 1);
  engine.setDynastyFilter(C.ALL_DYNASTY_MASK, { immediate: true });
  engine.clearLinks();
  for (let k = 0; k < 20; k++) frame(100);
  const n = haloDraws().length;
  frame(100);
  assert.equal(haloDraws().length, n);
});

test('engine links: the layer is hard-capped', () => {
  const { set, frame, lineDraws } = engineSetup(40);
  set(0, Array.from({ length: 39 }, (_, i) => ({ to: i + 1, mask: REL.FRIEND, weight: 50, rgb: [1, 1, 1] })));
  frame(300);
  assert.equal(lineDraws()[0].count, lib.MAX_LINKS * SEG);
});

test('line shader review for phones: highp only in the vertex stage, no uniform-array indexing, no ternaries, few attributes and varyings', () => {
  const { LINK_VS } = require(join(MP, 'engine/links.js'));
  const src = readFileSync(join(MP, 'engine/links.js'), 'utf8');
  const fs = src.slice(src.indexOf('const LINK_FS'));
  assert.match(LINK_VS, /precision highp float/);
  assert.doesNotMatch(fs.slice(0, fs.indexOf('`;', 20)), /highp/, 'the fragment stage is mediump');
  assert.doesNotMatch(LINK_VS, /uniform float uShow\[|\[\s*int\(/, 'no dynamic uniform-array index');
  assert.doesNotMatch(LINK_VS, /\?|texture2D|for\s*\(|while\s*\(/, 'no ternary, texture fetch or loop');
  assert.equal((LINK_VS.match(/^attribute /gm) || []).length, 6, 'six attributes (WebGL guarantees eight)');
  assert.equal((LINK_VS.match(/^varying /gm) || []).length, 2);
  assert.match(LINK_VS, /uniform vec4 uShowA;\s*uniform vec4 uShowB;/);
  assert.match(LINK_VS, /mix\(0\.9, 0\.34, t\)/, 'starts at 0.9 and softens towards the far end');
  assert.ok(LINK_VS.length < 2600);
});

/* ---------- page mixin ---------- */

function mixinPageEngine(log) {
  return {
    linkSettleMs: 1700,
    setLinks: (v, halo) => log.push(['setLinks', v ? v.length : 0, halo ? halo.length : 0]),
    clearLinks: () => log.push(['clearLinks']),
    getLinkState: () => ({ vertices: 144, drawn: 3, glError: 0 }),
    start: () => log.push(['start']),
    stop: () => log.push(['stop']),
    revealAbove: (i, y, o) => log.push(['revealAbove', i, y, o.durationMs]),
  };
}

const fakeIndex = (links) => ({ edgeCount: 800, neighbors: (i) => (links[i] || []), links: (i) => (links[i] ? { vertices: new Float32Array(144 * lib.STRIDE), halo: links[i].map((l) => l.to) } : null) });

const logged = (spy) => spy.mock.calls.map((c) => String(c.arguments[0]));

function withWx(env, fn) {
  const saved = globalThis.wx;
  const toasts = [];
  // Diagnostics are off unless the storage switch says 'on': env 'debug' sets it, any other value is just a build type.
  globalThis.wx = { getAccountInfoSync: () => ({ miniProgram: { envVersion: env === 'debug' ? 'release' : env } }), getStorageSync: () => (env === 'debug' ? 'on' : ''), showToast: (o) => toasts.push(o.title) };
  return Promise.resolve(fn(toasts)).finally(() => (globalThis.wx = saved));
}

test('page: data that arrives after the tap draws the lines then, and wakes the renderer that was paused behind the sheet', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(console, 'warn', () => {});
  const info = mock.method(console, 'log', () => {});
  try {
    await withWx('debug', async (toasts) => {
      let resolve;
      const slow = new Promise((r) => (resolve = r));
      const index = fakeIndex({ 3: [{ to: 1, mask: 2, weight: 50 }, { to: 2, mask: 4, weight: 40 }] });
      const log = [];
      const page = { ...mixinWith({ loadRelations: () => slow, peekRelations: () => null }), engine: mixinPageEngine(log), data: { poetIndex: 3, bar: { bottom: 80 } }, size: { height: 700 }, stars: {} };
      assert.equal(page.relationsShow(3), false, 'nothing to wait for yet');
      assert.deepEqual(log, [], 'no lines, and nothing started');
      page.scheduleSheetStop(350);
      mock.timers.tick(400);
      assert.deepEqual(log.pop(), ['stop'], 'the sheet had already paused rendering');
      resolve(index);
      await slow;
      await Promise.resolve();
      assert.deepEqual(log.slice(0, 2), [['setLinks', 144 * lib.STRIDE, 2], ['start']], 'late data: lines are set and rendering resumes');
      log.length = 0;
      mock.timers.tick(1000);
      assert.deepEqual(log, [], 'rendering stays on while the lines fade in');
      mock.timers.tick(800);
      assert.deepEqual(log, [['stop']], 'and pauses again once they are in');
      assert.equal(info.mock.calls.length, 1);
      assert.match(info.mock.calls[0].arguments[0], /\[relations\] ok: poet 3, edges 800, links 2, vertices 144, draws 3, glError 0/);
      assert.deepEqual(toasts, ['关系:ok 边2 顶点144'], 'the phone shows it too');
    });
  } finally {
    mock.timers.reset();
    mock.restoreAll();
  }
});

test('page: every selection logs one line and, with diagnostics on (storage shiyun:debug:v1 = on), shows one toast: empty, shown, unloaded (with the missing file), error, GL error, not drawn, skipped', async () => {
  const warn = mock.method(console, 'warn', () => {});
  const error = mock.method(console, 'error', () => {});
  mock.method(console, 'log', () => {});
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await withWx('debug', async (toasts) => {
      const empty = fakeIndex({});
      const log = [];
      const page = { ...mixinWith({ loadRelations: async () => empty, peekRelations: () => empty }), engine: mixinPageEngine(log), data: { poetIndex: -1 }, stars: {} };
      assert.equal(page.relationsShow(5), false);
      page.relationsShow(5);
      page.relationsHide();
      page.relationsShow(6);
      assert.equal(logged(warn).filter((m) => m.startsWith('[relations] empty')).length, 2, 'one line per selection');
      assert.ok(logged(warn).some((m) => /\[relations\] empty: poet 5, edges 800, links 0/.test(m)));
      assert.deepEqual(toasts, ['关系:该诗人无边', '关系:已显示', '关系:该诗人无边']);

      const notBuilt = "module 'pkg-data/relations.js' is not defined, require args is './relations.js'";
      const down = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => notBuilt }), engine: mixinPageEngine([]), data: { poetIndex: 2 }, stars: {} };
      toasts.length = 0;
      down.relationsShow(2);
      await new Promise((r) => setImmediate(r));
      assert.ok(logged(error).some((m) => /\[relations\] unloaded: poet 2, edges n\/a.*relations\.js' is not defined/.test(m)));
      assert.deepEqual(toasts, ['关系:缺少 pkg-data/relations.js']);
      const noLib = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => "module 'pkg-data/relations-lib.js' is not defined" }), engine: mixinPageEngine([]), data: { poetIndex: 2 }, stars: {} };
      noLib.relationsShow(2);
      await new Promise((r) => setImmediate(r));
      assert.equal(toasts[1], '关系:缺少 pkg-data/relations-lib.js');
      const slow = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null, relationsLoadError: () => 'timeout' }), engine: mixinPageEngine([]), data: { poetIndex: 2 }, stars: {} };
      slow.relationsShow(2);
      await new Promise((r) => setImmediate(r));
      assert.equal(toasts[2], '关系:子包未就绪');

      toasts.length = 0;
      const boom = fakeIndex({ 7: [{ to: 1, weight: 1 }] });
      const bad = { ...mixinWith({ loadRelations: async () => boom, peekRelations: () => boom }), engine: { ...mixinPageEngine([]), setLinks: () => { throw new Error('INVALID_OPERATION: bufferData'); } }, data: { poetIndex: 7 }, stars: {} };
      assert.equal(bad.relationsShow(7), false, 'a throw never reaches the tap handler');
      assert.ok(logged(error).some((m) => /\[relations\] error: poet 7.*INVALID_OPERATION/s.test(m)));
      assert.deepEqual(toasts, ['关系:setLinks异常 INVALID_OPERAT']);
      // openPoet's single call: even a throwing engine ends in a report and a scheduled stop.
      toasts.length = 0;
      const throwing = { ...mixinWith({ loadRelations: async () => boom, peekRelations: () => boom }), engine: { ...mixinPageEngine([]), setLinks: () => {}, revealAbove: () => { throw new Error('no camera'); } }, data: { poetIndex: 7 }, size: { height: 800 }, stars: {} };
      throwing.relationsOpen(7);
      await new Promise((r) => setImmediate(r));
      assert.ok(toasts.some((t) => t.startsWith('关系:setLinks异常 no camera')), toasts.join('|'));
      const missing = { ...mixinWith({ loadRelations: async () => boom, peekRelations: () => boom }), data: { poetIndex: 7 } };
      toasts.length = 0;
      missing.relationsShow(7);
      assert.deepEqual(toasts, ['关系:未执行 skip: no engine']);

      mock.timers.tick(1000);
      toasts.length = 0;
      const idx = fakeIndex({ 1: [{ to: 2, weight: 1 }], 2: [{ to: 1, weight: 1 }] });
      const glBad = { ...mixinWith({ loadRelations: async () => idx, peekRelations: () => idx }), engine: { ...mixinPageEngine([]), getLinkState: () => ({ vertices: 144, drawn: 4, glError: 0x502 }) }, data: { poetIndex: 1 }, stars: {} };
      glBad.relationsShow(1);
      mock.timers.tick(1000);
      assert.deepEqual(toasts, ['关系:GL错误0x502']);
      toasts.length = 0;
      const undrawn = { ...mixinWith({ loadRelations: async () => idx, peekRelations: () => idx }), engine: { ...mixinPageEngine([]), getLinkState: () => ({ vertices: 144, drawn: 0, glError: 0 }) }, data: { poetIndex: 2 }, stars: {} };
      undrawn.relationsShow(2);
      mock.timers.tick(1000);
      assert.deepEqual(toasts, ['关系:已设线但未绘制']);
    });
    await withWx('release', async (toasts) => {
      const idx = fakeIndex({ 1: [{ to: 2, weight: 1 }] });
      const page = { ...mixinWith({ loadRelations: async () => idx, peekRelations: () => idx }), engine: mixinPageEngine([]), data: { poetIndex: 1 }, stars: {} };
      page.relationsShow(1);
      mock.timers.tick(1000);
      assert.deepEqual(toasts, [], 'diagnostics are off by default: no toast');
    });
    // Off by default in every kind of build (even when the build type cannot be read); a broken storage never throws.
    for (const wx of [{ showToast: null }, { getAccountInfoSync: () => { throw new Error('boom'); } }, { getAccountInfoSync: () => ({}) }, { getStorageSync: () => { throw new Error('storage'); } }, { getStorageSync: () => 'on', getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }) }]) {
      const shown = [];
      const saved = globalThis.wx;
      globalThis.wx = { showToast: (o) => shown.push(o.title), ...wx };
      try {
        const idx = fakeIndex({ 1: [{ to: 2, weight: 1 }] });
        const page = { ...mixinWith({ loadRelations: async () => idx, peekRelations: () => idx }), engine: mixinPageEngine([]), data: { poetIndex: 1 }, stars: {} };
        page.relationsShow(1);
        mock.timers.tick(1000);
        const on = wx.getStorageSync && !/storage/.test(String(wx.getStorageSync)) && wx.getStorageSync() === 'on';
        assert.equal(shown.length, on ? 1 : 0, JSON.stringify(Object.keys(wx)));
      } finally {
        globalThis.wx = saved;
      }
    }
  } finally {
    mock.timers.reset();
    mock.restoreAll();
  }
});

test('page: the poet and its 诗友 are framed above the sheet, and the selection hooks are wired', async () => {
  const log = [];
  const positions = new Float32Array(30);
  for (let k = 0; k < 10; k++) positions.set([k * 6 - 20, k * 2, -k * 4], k * 3);
  const index = fakeIndex({ 9: [{ to: 1 }, { to: 3 }, { to: 5 }] });
  const engine = { ...mixinPageEngine(log), getCamera: () => ({ target: [0, 0, 0], distance: 200, yaw: 0.4, pitch: 0.6 }), setCamera: (s, o) => log.push(['setCamera', s.distance, o.durationMs]) };
  const page = { ...mixinWith({ loadRelations: async () => index, peekRelations: () => index }), engine, data: { bar: { bottom: 80 } }, size: { width: 390, height: 700 }, stars: { positions } };
  assert.equal(page.relationsReveal(9), 800);
  await new Promise((r) => setImmediate(r));
  const cam = log.find((l) => l[0] === 'setCamera');
  assert.ok(cam && cam[1] >= 60 && cam[1] <= 420 && cam[2] === 800, 'the camera flies to a framing of the poet and its 诗友');
  // Without the framing inputs it still lifts the star above the sheet the old way.
  const plain = [];
  const fallback = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null }), engine: mixinPageEngine(plain), data: { bar: { bottom: 80 } }, size: { height: 700 } };
  fallback.relationsReveal(9);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(plain.find((l) => l[0] === 'revealAbove').slice(0, 3), ['revealAbove', 9, 0.25]);
  const src = readFileSync(join(MP, 'pages/galaxy/index.js'), 'utf8');
  const wxml = readFileSync(join(MP, 'pages/galaxy/index.wxml'), 'utf8');
  assert.match(src, /\.\.\.relationsMethods/);
  assert.match(src, /this\.relationsOpen\(poetIndex\)/);
  assert.match(src, /this\.relationsFingerprint\(\)/);
  assert.match(src, /this\.relationsHide\(\)/);
  assert.match(src, /onSheetOpenPoet\(e\) \{\s*this\.flyAndOpen\(\{ poetIndex: e\.detail\.poetIndex \}\)/, 'a friend chip goes through flyAndOpen (which also adds a hidden dynasty to the filter)');
  assert.match(wxml, /bind:openpoet="onSheetOpenPoet"/);
  assert.ok(!/setData[^;]*link/i.test(readFileSync(join(MP, 'pages/galaxy/relations.js'), 'utf8')), 'the page never setData-s line state');
});

test('engine: revealAbove puts the star where asked without changing zoom or angle', () => {
  const { engine, frame } = engineSetup();
  const before = engine.getCamera();
  for (const screenY of [0.2, 0.25, 0.7]) {
    engine.revealAbove(4, screenY, { durationMs: 500 });
    for (let k = 0; k < 12; k++) frame(100);
    assert.ok(Math.abs(engine.project(4).y - screenY * 600) < 1.5, `y ${engine.project(4).y} for ${screenY}`);
  }
  const after = engine.getCamera();
  assert.equal(after.distance, before.distance);
  assert.equal(after.yaw, before.yaw);
  assert.equal(after.pitch, before.pitch);
});

/* ---------- the whole chain on the real data ---------- */

test('popular poets always have lines: index, geometry, engine upload, triangle draw and halos, on the real star list', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-pop-'));
  try {
    installRuntime(createWxMock({ userDataPath: dir }));
    const { loadRelations } = require(join(MP, 'services/relations.js'));
    const index = await loadRelations();
    assert.ok(index, 'the relation data loads from pkg-data');
    const stars = require(join(MP, 'data/index.js')).getStars();
    const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
    const { engine, fake, frame, lineDraws, haloDraws } = engineSetupReal(stars);
    for (const name of ['李白', '杜甫', '苏轼', '白居易', '陆游', '王安石', '欧阳修', '辛弃疾']) {
      const i = id(name);
      assert.ok(i >= 0, name);
      const list = index.neighbors(i);
      assert.ok(list.length >= 3, `${name} has ${list.length} neighbours`);
      const links = index.links(i, stars);
      assert.ok(links && links.vertices.length > 0 && links.halo.length === Math.min(list.length, lib.MAX_LINKS), `${name}: geometry`);
      engine.setLinks(links.vertices, links.halo);
      for (let k = 0; k < 40; k++) frame(100);
      const state = engine.getLinkState();
      assert.equal(state.vertices, links.halo.length * SEG, `${name}: line vertices`);
      assert.equal(state.fade, 1);
      assert.equal(lineDraws().pop().count, state.vertices, `${name}: drawn`);
      assert.ok(haloDraws().length >= links.halo.length, `${name}: halos`);
      engine.clearLinks();
      for (let k = 0; k < 20; k++) frame(100);
    }
    assert.equal(fake.state.error, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function engineSetupReal(stars) {
  const made = engineSetup(0, stars);
  return made;
}

/* ---------- packaging: the files a phone needs are in the upload ---------- */

test('packaging: the relation library and its data are committed and not ignored, and both are referenced by a literal require', () => {
  const tracked = execFileSync('git', ['ls-files', 'miniprogram/pkg-data'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  assert.ok(tracked.includes('miniprogram/pkg-data/relations-lib.js'), 'relations-lib.js is committed');
  assert.ok(tracked.includes('miniprogram/pkg-data/relations.js'), 'relations.js is committed: a pull is enough, no build needed');
  const ignored = (f) => { try { execFileSync('git', ['check-ignore', '-q', f], { cwd: ROOT }); return true; } catch { return false; } };
  assert.equal(ignored('miniprogram/pkg-data/relations-lib.js'), false);
  assert.equal(ignored('miniprogram/pkg-data/relations.js'), false);

  const config = readJson('project.config.json');
  for (const f of ['miniprogram/pkg-data/relations-lib.js', 'miniprogram/pkg-data/relations.js']) {
    const hit = (config.packOptions.ignore || []).some((r) => (r.type === 'suffix' && f.endsWith(r.value)) || (r.type === 'file' && f === r.value) || (r.type === 'folder' && f.startsWith(r.value.replace(/\/?$/, '/'))));
    assert.ok(!hit, `${f} is not excluded by packOptions.ignore`);
  }
  // ignoreUploadUnusedFiles drops files no module requires, so both must be reached by a literal path.
  assert.equal(config.setting.ignoreUploadUnusedFiles, true);
  const service = readFileSync(join(MP, 'services/relations.js'), 'utf8');
  assert.match(service, /require\.async\('\.\.\/pkg-data\/relations-lib\.js'\)/);
  assert.match(service, /require\('\.\.\/pkg-data\/relations-lib\.js'\)/);
  assert.match(readFileSync(join(MP, 'pkg-data/relations-lib.js'), 'utf8'), /require\('\.\/relations\.js'\)/);
  const app = readJson('miniprogram/app.json');
  assert.ok(app.subPackages.some((s) => s.root === 'pkg-data'));
  assert.deepEqual(app.preloadRule['pages/galaxy/index'].packages, ['pkg-data']);
  const build = readFileSync(join(ROOT, 'pipeline/src/build.mjs'), 'utf8');
  assert.doesNotMatch(build, /GENERATED_JS = \[[^\]]*'relations\.js'/, 'a failed build must never delete the committed file');
  assert.match(build, /await generateRelations\(poets/);
});

test('the committed relations.js equals what the pipeline generates from the curated, exclude and mined inputs', { skip: existsSync(join(ROOT, 'pipeline/.cache/raw')) ? false : 'run `npm run build:data` first' }, async () => {
  const { readFile } = await import('node:fs/promises');
  const { normalize, loadBioSources } = await import('../pipeline/src/normalize.mjs');
  const { aggregate } = await import('../pipeline/src/aggregate.mjs');
  const { generateRelations } = await import('../pipeline/src/relations/generate.mjs');
  const lock = JSON.parse(await readFile(join(ROOT, 'pipeline/source.lock.json'), 'utf8'));
  const rawDir = join(ROOT, 'pipeline/.cache/raw', lock.commit);
  // Rebuild with the same options as `npm run build:data`: the expansion is part of v2.
  const { readFile: rf } = await import('node:fs/promises');
  const wernerorPath = join(ROOT, 'pipeline', '.cache', 'werneror', 'poems.jsonl');
  const famousQuota = JSON.parse(await rf(join(ROOT, 'pipeline', 'famous-expansion.json'), 'utf8')).quotas;
  const poets = aggregate(await normalize(rawDir, { log() {}, wernerorPath }), await loadBioSources(rawDir), { log() {}, famousQuota });
  const { binary } = await generateRelations(poets, { log() {}, write: false });
  const fzstd = require(join(MP, 'vendor/fzstd.js'));
  const committed = readFileSync(join(MP, 'pkg-data/relations.js'), 'utf8').match(/^module\.exports="([A-Za-z0-9+/=]*)";\n$/);
  assert.ok(committed, 'relations.js is a base64 module');
  const bytes = fzstd.decompress(Buffer.from(committed[1], 'base64'));
  assert.equal(Buffer.from(bytes).toString('hex'), Buffer.from(binary).toString('hex'), 'relations.js is stale: run `npm run build:relations` and commit it');
});

test('the fingerprint hash is a short, stable fingerprint of the decoded data', () => {
  const a = lib.dataHash(Uint8Array.of(1, 2, 3));
  assert.match(a, /^[0-9a-f]{6}$/);
  assert.equal(lib.dataHash(Uint8Array.of(1, 2, 3)), a);
  assert.notEqual(lib.dataHash(Uint8Array.of(1, 2, 4)), a);
  assert.match(lib.dataHash(new Uint8Array(0)), /^[0-9a-f]{6}$/);
});
