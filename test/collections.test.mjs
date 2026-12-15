// Curated collections (选本) and themes (主题): matching rules, theme rules, the pkg-data library, the committed data (drift),
// the strip chips, the search entries and the engine's member dimming. Contract: docs/contracts.md section 15.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { constants } from '../pipeline/src/contracts.mjs';
import { titleKey, firstClause, similarity, indexPoets, matchItems } from '../pipeline/src/collections/match.mjs';
import { tagPoem, fires, THEMES, FESTIVALS } from '../pipeline/src/collections/themes.mjs';
import { SELECTS } from '../pipeline/src/collections/index.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MP = join(ROOT, 'miniprogram');
const DATA_DIR = join(ROOT, 'pipeline', 'data', 'collections');
const read = (p) => readFileSync(join(MP, p), 'utf8');
const lib = require(join(MP, 'pkg-data/collections-lib.js'));
const fzstd = require(join(MP, 'vendor/fzstd.js'));
const utf8 = require(join(MP, 'shared/utf8.js'));
const HAS_DATA = existsSync(join(MP, 'pkg-data', 'stars.js'));
const skip = HAS_DATA ? false : 'run `npm run build:data` first';
const { GENRE, POET_FLAG } = constants;

before(async () => {
  if (HAS_DATA) await require(join(MP, 'data/index.js')).loadStars();
});

const committedPayload = () => {
  const b64 = readFileSync(join(MP, 'pkg-data/collections.js'), 'utf8').match(/^module\.exports="([A-Za-z0-9+/=]*)";\n$/);
  assert.ok(b64, 'collections.js is a base64 module');
  return { b64: b64[1], payload: JSON.parse(utf8.decode(fzstd.decompress(Buffer.from(b64[1], 'base64')))) };
};

/* ---------- matching ---------- */

test('match keys: simplified, no punctuation or brackets, 其二 / 二首 / 「二首 一」 suffixes dropped', () => {
  assert.equal(titleKey('登鸛雀樓'), '登鹳雀楼');
  assert.equal(titleKey('芙蓉楼送辛渐二首 一'), '芙蓉楼送辛渐');
  assert.equal(titleKey('遣悲怀三首·其二'), '遣悲怀');
  assert.equal(titleKey('绝句（迟日江山丽）'), '绝句');
  assert.equal(titleKey('长歌行'), '长歌行');
  assert.equal(firstClause(['寒雨连天夜入湖，平明送客楚山孤。']), '寒雨连天夜入湖');
  assert.equal(similarity('回乐烽前沙似雪', '回乐峰前沙似雪') > 0.8, true);
  assert.equal(similarity('春眠不觉晓', '床前明月光'), 0);
  assert.equal(similarity('春眠不觉', '春眠不觉晓'), 0, 'different lengths never count');
});

const poet = (index, name, poems, flags = 0) => ({ index, name, flags, poems: poems.map(([title, first, genre = GENRE.SHI], i) => ({ index: i, title, genre, paragraphs: [`${first}。`, '下一句。'] })) });

test('match: first clause first, then variants, then a unique title; 词 are matched by their first clause, not their 词牌', () => {
  const poets = [
    poet(0, '李白', [['静夜思', '床前明月光'], ['长相思', '长相思，在长安'], ['秋思', '燕支黄叶落']]),
    poet(1, '王昌龄', [['芙蓉楼送辛渐二首 一', '寒雨连天夜入湖'], ['芙蓉楼送辛渐二首 二', '丹阳城南秋海阴']]),
    poet(2, '苏轼', [['念奴娇', '大江东去', GENRE.CI], ['念奴娇', '凭空眺远', GENRE.CI]]),
    poet(3, '佚名', [['江南', '江南可采莲']], POET_FLAG.ANONYMOUS),
  ];
  const { hits, unmatched } = matchItems(
    [
      ['静夜思', '李白', '床前明月光'],
      ['芙蓉楼送辛渐', '王昌龄', '寒雨连江夜入吴'],
      ['念奴娇·赤壁怀古', '苏轼', '大江东去'],
      ['江南', '佚名', '江南可采莲'],
      ['将进酒', '李白', '君不见黄河之水天上来'],
      ['秋思', '李白', ''],
    ],
    indexPoets(poets)
  );
  const by = (n) => hits.filter((h) => h.item === n);
  assert.deepEqual(by(0).map((h) => [h.poet, h.poem, h.how]), [[0, 0, 'first']]);
  assert.deepEqual(by(1).map((h) => [h.poet, h.poem, h.how]), [[1, 0, 'similar']], 'a variant of the text still finds its poem, and only that one');
  assert.deepEqual(by(2).map((h) => [h.poet, h.poem]), [[2, 0]], 'the right 念奴娇 of two');
  assert.equal(by(3).length, 1, '佚名 matches the anonymous poet');
  assert.deepEqual(unmatched, [4], 'a poem that is not in the corpus stays unmatched (and nothing is invented)');
  assert.deepEqual(by(5).map((h) => h.how), ['title']);
});

test('inventories: valid files, counts agree, the hand-typed lists cite their edition and say where they come from', () => {
  const files = readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'));
  for (const sel of SELECTS) if (!sel.collection) assert.ok(files.includes(`${sel.id}.json`), `${sel.id}.json exists`);
  for (const f of files) {
    const doc = JSON.parse(readFileSync(join(DATA_DIR, f), 'utf8'));
    assert.equal(doc.id, f.replace('.json', ''));
    assert.equal(doc.count, doc.items.length, `${f}: count`);
    assert.ok(doc.source && (doc.source.edition || doc.source.commit), `${f}: names its source or edition`);
    for (const it of doc.items) assert.ok(it.length >= 3 && it.length <= 4 && it[0] && it[1] && it[2], `${f}: ${JSON.stringify(it)}`);
  }
  for (const id of ['primary', 'junior', 'senior']) {
    const doc = JSON.parse(readFileSync(join(DATA_DIR, `${id}.json`), 'utf8'));
    assert.match(doc.source.edition, /部编版/, `${id}: names 部编版`);
    assert.match(doc.source.edition, /20\d\d/, `${id}: and its year`);
    assert.ok(doc.source.provenance, `${id}: and how the list was made`);
  }
  for (const id of ['tang300', 'song300', 'qianjiashi']) assert.equal(JSON.parse(readFileSync(join(DATA_DIR, `${id}.json`), 'utf8')).source.license, 'MIT');
});

/* ---------- theme rules ---------- */

const poem = (title, first = '无关的一句', extra = {}) => ({ title, prologue: '', genre: GENRE.SHI, paragraphs: [`${first}。`], ...extra });
const ids = (p) => tagPoem(p).map((t) => t[0]);

test('themes by title: the usual titles hit, near misses do not', () => {
  assert.ok(ids(poem('送杨子奇赴辟潭渊')).includes('farewell'));
  assert.ok(ids(poem('留别涟儿')).includes('farewell'));
  assert.ok(!ids(poem('送春')).includes('farewell'), '送春 is about spring leaving');
  assert.ok(!ids(poem('别业')).includes('farewell'));
  assert.ok(ids(poem('静夜思')).includes('homesick'));
  assert.ok(ids(poem('思归 其一')).includes('homesick'));
  assert.ok(ids(poem('塞下曲二首 一')).includes('frontier'));
  assert.ok(!ids(poem('昭君出塞图')).includes('frontier'));
  assert.ok(ids(poem('山居')).includes('landscape'));
  assert.ok(ids(poem('游忘归岩')).includes('landscape'));
  assert.ok(ids(poem('咏史二首 一')).includes('history'));
  assert.ok(ids(poem('姑苏台览古')).includes('history'));
  assert.ok(ids(poem('咏菊八首 其一')).includes('object'));
  assert.ok(ids(poem('咏蝉')).includes('object'));
  assert.ok(!ids(poem('咏怀')).includes('object') && !ids(poem('咏史')).includes('object'), '咏怀 and 咏史 are not objects');
  assert.ok(!ids(poem('咏邻女楼上弹琴诗')).includes('object'));
  assert.ok(ids(poem('闺情')).includes('love'));
  assert.ok(ids(poem('悼亡')).includes('love'));
  assert.deepEqual(ids(poem('赋得古原草送别')), ['farewell']);
});

test('themes: festivals by title; a place word does not make a 中秋; 词 use the 词序', () => {
  assert.ok(ids(poem('除夕前一日溪岸晚步')).includes('spring-festival'));
  assert.ok(ids(poem('中秋无月同诸子')).includes('mid-autumn'));
  assert.ok(!ids(poem('山中秋夜感兴 其六')).includes('mid-autumn'), '「山中秋夜」 is not 中秋');
  assert.ok(ids(poem('九日对菊有怀')).includes('double-ninth'));
  assert.ok(!ids(poem('朱诚泳 三月十日牡丹盛开共赏九日夜忽风雨')).includes('double-ninth'));
  assert.ok(ids(poem('寒食')).includes('qingming') && ids(poem('上巳日与客同登虎邱')).includes('qingming'));
  assert.ok(ids(poem('元夕二首 其二')).includes('lantern'));
  assert.ok(!ids(poem('上元元年淮西童谣')).includes('lantern'), 'an era name');
  assert.ok(ids(poem('端午帖子')).includes('dragon-boat'));
  assert.ok(ids(poem('七夕穿针诗')).includes('qixi'));
  const ci = poem('水调歌头', '明月几时有', { genre: GENRE.CI, prologue: '丙辰中秋，欢饮达旦，大醉，作此篇，兼怀子由' });
  assert.ok(ids(ci).includes('mid-autumn'), 'the 词序 of a 词 counts as its title');
  assert.ok(ids(ci).includes('festival'), '节令 is the union of the festivals');
  assert.deepEqual(ids(poem('水调歌头', '明月几时有', { genre: GENRE.CI })), [], 'a bare 词牌 says nothing');
});

test('themes: replies and long occasional titles stay untagged; a single common word in the body never tags', () => {
  assert.deepEqual(ids(poem('次韵送张伯玉归京')), []);
  assert.deepEqual(ids(poem('酬乐天扬州初逢席上见赠')), []);
  assert.deepEqual(ids(poem('送' + '山水云烟'.repeat(5))), [], 'a title of 20 characters is occasional verse');
  assert.deepEqual(ids(poem('无题', '玉门关外有胡马')), [], 'one cue phrase is below the 边塞 threshold');
  assert.ok(ids(poem('无题', '玉门关外有胡马，匈奴单于夜遁逃，大漠黄沙起烽火')).includes('frontier'), 'three distinct cue phrases are enough');
  const frontier = THEMES.find((t) => t.id === 'frontier');
  assert.equal(fires(frontier, poem('无题', '玉门胡马玉门胡马')), '', 'the same cue twice is still one');
  assert.equal(THEMES.filter((t) => t.body).length, 1, 'only 边塞 has a body rule');
  for (const f of FESTIVALS) assert.ok(!f.body && !f.bodyFn, `${f.id}: festivals are title-only`);
});

/* ---------- library ---------- */

function fakeStars() {
  return { count: 6, dynasty: Uint8Array.from([0, 2, 2, 4, 4, 6]), flags: new Uint8Array(6) };
}
// primary: poet 1 has poems 0, 2, 5; poet 2 has 1, 4; poet 3 has 0, 1 (deltas per poet).
const fakePayload = () => ({
  v: 2,
  n: 6,
  sets: [
    { id: 'primary', kind: 'select', name: '小学必背', quick: '小学', aliases: ['小学'], poets: 3, poems: 7, d: [1, 3, 1, 2, 1, 2], m: [0, 2, 3, 1, 3, 0, 1] },
    { id: 'farewell', kind: 'theme', name: '送别', quick: '', aliases: ['离别'], poets: 1, poems: 9, d: [5, 9], m: [0, 1, 1, 1, 1, 1, 1, 1, 1] },
    { id: 'mid-autumn', kind: 'festival', name: '中秋', quick: '', aliases: ['赏月'], poets: 1, poems: 2, d: [0, 2], m: [3, 1] },
    { id: 'festival', kind: 'festival', name: '节令', quick: '', aliases: [], poets: 2, poems: 4, d: [0, 2, 2, 2] },
    { id: 'lantern', kind: 'festival', name: '元宵', quick: '', aliases: [], poets: 1, poems: 2, d: [2, 2], m: [1, 1] },
  ],
});

test('library: members decode from deltas, totals follow the dynasty mask, search finds names and aliases', () => {
  const c = lib.createCollections(fakePayload(), fakeStars());
  const m = c.members('primary');
  assert.deepEqual(Array.from(m.flags), [0, 1, 1, 1, 0, 0]);
  assert.deepEqual(Array.from(m.counts), [0, 3, 2, 2, 0, 0]);
  assert.deepEqual(c.totals('primary', 0xff), { poets: 3, poems: 7 });
  assert.deepEqual(c.totals('primary', 1 << 2), { poets: 2, poems: 5 }, 'only the 唐 members');
  assert.deepEqual(c.totals('primary', 1 << 6), { poets: 0, poems: 0 });
  assert.equal(c.members('nope'), null);
  assert.deepEqual(c.searchItems('小学').map((x) => x.col), ['primary']);
  assert.deepEqual(c.searchItems('离别').map((x) => [x.col, x.title, x.sub]), [['farewell', '送别', '主题 · 1 位诗人 · 9 首']]);
  assert.equal(c.searchItems('赏月')[0].sub.startsWith('节令'), true);
  const all = c.searchItems('');
  assert.deepEqual(all.map((x) => x.key), ['g:选本', 'c:primary', 'g:主题', 'c:farewell', 'c:mid-autumn', 'c:festival', 'c:lantern'], 'an empty query lists everything under 选本 and 主题 headings');
  assert.equal(all[0].kind, 'group');
  assert.deepEqual(c.searchItems('不存在'), []);
  assert.throws(() => lib.createCollections({ v: 9, n: 6, sets: [] }, fakeStars()), /unsupported version/);
  assert.throws(() => lib.createCollections({ ...fakePayload(), n: 7 }, fakeStars()), /star list differs/);
});

test('library: apply dims the non-members in the engine, swaps the counters and labels, toggles off, and a forced pick stays', () => {
  const stars = { ...fakeStars(), nameAt: (i) => `诗人${i}` };
  const c = lib.createCollections(fakePayload(), stars);
  const calls = [];
  const page = {
    data: {},
    setData(p) {
      Object.assign(this.data, p);
      calls.push(['data', p.collectionId]);
    },
    engine: { setMemberStars: (f) => calls.push(f && Array.from(f)) },
    applyFilterMask: (m) => calls.push(['mask', m]),
    filterRefresh: () => calls.push('refresh'),
    scheduleLabels: () => calls.push('labels'),
    whisperText: (t) => calls.push(t),
  };
  c.apply(page, { id: '小学' });
  assert.deepEqual(calls, [['mask', 0xff], ['data', '小学'], [0, 1, 1, 1, 0, 0], 'refresh', 'labels', '小学必背 · 3 位诗人 · 7 首'], 'a collection first goes back to the whole galaxy; a chip name resolves to its set; the chip stays lit');
  assert.deepEqual(page.collection.totals(0xff), { poets: 3, poems: 7 });
  assert.equal(page.collection.has(1), true);
  assert.equal(page.collection.has(0), false);
  assert.equal(page.collection.label(1), '诗人1 3', 'the label shows how many of the poet\'s poems are in');
  c.apply(page, { id: 'primary', force: true });
  assert.equal(page.collection.id, 'primary', 'a forced pick (search entry) never toggles off');
  calls.length = 0;
  c.apply(page, { id: 'primary' });
  assert.equal(page.collection, null, 'the same pick again turns it off');
  assert.deepEqual(calls, [['data', ''], null, 'refresh', 'labels'], 'turning off leaves the layout alone');
  c.apply(page, { id: 'primary', force: true });
  calls.length = 0;
  page.collection.clear(page);
  assert.equal(page.collection, null, 'the page can clear it when a dynasty is picked');
  assert.deepEqual(calls, [['data', ''], null, 'refresh', 'labels']);
  c.apply(page, { id: 'farewell', force: true });
  assert.equal(page.collection.id, 'farewell');
  assert.equal(page.data.collectionId, 'farewell', 'no chip lights, and 全部 stays off');
  c.apply(page, { id: 'nope' });
  assert.equal(page.collection, null, 'an unknown id clears');
});

test('library: the search merge puts the entries on top, keeps paging honest and ignores a stale search', () => {
  const c = lib.createCollections(fakePayload(), fakeStars());
  const mk = () => ({
    tokens: { poets: 3 },
    offsets: { poets: 3 },
    search: { normalizeQuery: (q) => q },
    data: { query: '送别', poets: { items: [{ key: 'p0' }], total: 5, extra: 0 } },
    setData(p) {
      for (const [k, v] of Object.entries(p)) this.data[k.split('.')[0]][k.split('.')[1]] = v;
    },
  });
  const page = mk();
  c.mergeSearch(page, 3);
  assert.deepEqual(page.data.poets.items.map((i) => i.key), ['c:farewell', 'p0']);
  assert.equal(page.data.poets.total, 6);
  assert.equal(page.data.poets.extra, 1, 'the summary subtracts the rows that are not poets');
  assert.equal(page.offsets.poets, 4);
  assert.equal(page.extra, 1);
  const stale = mk();
  c.mergeSearch(stale, 2);
  assert.equal(stale.data.poets.items.length, 1, 'a newer search is on screen: nothing is merged');
});

/* ---------- committed data ---------- */

test('committed collections.js: the star table matches, every set decodes, the quick three and the search sets exist', { skip }, () => {
  const data = require(join(MP, 'data/index.js'));
  const stars = data.getStars();
  const { payload } = committedPayload();
  assert.equal(payload.n, stars.count, 'poet count equals the star table (rebuild after a DATA_VERSION change)');
  const names = Object.fromEntries(payload.sets.map((s) => [s.id, s.name]));
  for (const id of ['primary', 'junior', 'senior', 'tang300', 'song300', 'gushi19', 'qianjiashi', 'shijing', 'chuci']) assert.ok(names[id], `${id} is shipped`);
  for (const name of ['送别', '思乡', '边塞', '山水田园', '咏史怀古', '咏物', '爱情', '节令', '春节', '中秋', '重阳', '清明']) assert.ok(Object.values(names).includes(name), `${name} is shipped`);
  assert.deepEqual(payload.sets.filter((s) => s.quick).map((s) => s.quick), ['小学', '初中', '高中'], '唐诗三百首 is a search entry only');
  const c = lib.createCollections(payload, stars);
  const poetsOf = (id) => {
    const m = c.members(id);
    return [...Array(stars.count).keys()].filter((i) => m.flags[i]);
  };
  for (const s of payload.sets) {
    const m = c.members(s.id);
    assert.equal(poetsOf(s.id).length, s.poets, `${s.name}: poets`);
    assert.equal(Array.from(m.counts).reduce((a, b) => a + b, 0), s.poems, `${s.name}: poems`);
    assert.ok(s.poets > 0 && s.poems >= s.poets, `${s.name}: not empty`);
    for (const i of poetsOf(s.id)) assert.ok(m.counts[i] <= stars.poemCounts[i], `${s.name}: ${stars.nameAt(i)} cannot have more selected poems than poems`);
  }
  const has = (id, name) => poetsOf(id).some((i) => stars.nameAt(i) === name);
  assert.ok(has('tang300', '李白') && has('tang300', '杜甫') && has('tang300', '王维'));
  assert.ok(!has('tang300', '苏轼'), '宋 is not 唐诗三百首');
  assert.ok(has('song300', '苏轼') && has('song300', '李清照') && has('song300', '柳永'));
  assert.ok(has('primary', '骆宾王') && has('primary', '李白') && has('junior', '杜甫') && has('senior', '白居易'));
  assert.ok(has('shijing', '佚名') && has('chuci', '屈原'));
  assert.ok(has('farewell', '王维') && has('mid-autumn', '苏轼') && has('qingming', '陆游'));
  const li = [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === '李白');
  assert.ok(c.members('tang300').counts[li] >= 20, '李白 has 20+ poems in 唐诗三百首');
  assert.ok(statSync(join(MP, 'pkg-data/collections.js')).size < 160 * 1024, 'the data module stays within its budget (it lists every selected poem)');
});

test('the committed report: match rates and the unmatched titles are on record', () => {
  const report = JSON.parse(readFileSync(join(ROOT, 'pipeline/reports/collections.json'), 'utf8'));
  const floor = { primary: 0.85, junior: 0.85, senior: 0.9, tang300: 0.95, song300: 0.95, gushi19: 1, qianjiashi: 0.75 };
  for (const [id, min] of Object.entries(floor)) {
    const s = report.selects[id];
    assert.ok(s.matchRate >= min, `${id}: ${s.matchRate} >= ${min}`);
    assert.equal(s.unmatched.length, s.items - s.matched, `${id}: every unmatched title is listed`);
  }
  for (const id of ['shijing', 'chuci']) assert.equal(report.selects[id].matchRate, 1, `${id}: the corpus collection itself`);
  assert.ok(report.upstreamTagCheck.farewell.agreement >= 0.9, 'rule hits agree with the upstream 送别 tags');
});

test('the committed collections.js equals what the pipeline generates from the inventories and the corpus', { skip: existsSync(join(ROOT, 'pipeline/.cache/werneror/poems.jsonl')) ? false : 'run `npm run build:data` first' }, async () => {
  const { readFile } = await import('node:fs/promises');
  const { normalize, loadBioSources } = await import('../pipeline/src/normalize.mjs');
  const { aggregate } = await import('../pipeline/src/aggregate.mjs');
  const { buildCollections } = await import('../pipeline/src/collections/index.mjs');
  const lock = JSON.parse(await readFile(join(ROOT, 'pipeline/source.lock.json'), 'utf8'));
  const rawDir = join(ROOT, 'pipeline/.cache/raw', lock.commit);
  const famousQuota = JSON.parse(await readFile(join(ROOT, 'pipeline', 'famous-expansion.json'), 'utf8')).quotas;
  const poets = aggregate(await normalize(rawDir, { log() {}, wernerorPath: join(ROOT, 'pipeline/.cache/werneror/poems.jsonl') }), await loadBioSources(rawDir), { log() {}, famousQuota });
  const { payload } = await buildCollections(poets, { log() {} });
  assert.deepEqual(payload, committedPayload().payload, 'collections.js is stale: run `npm run build:collections` and commit it');
});

/* ---------- wiring ---------- */

function setupMp() {
  const dir = mkdtempSync(join(tmpdir(), 'syu-collections-'));
  const wx = createWxMock({ userDataPath: dir });
  Object.assign(wx, {
    getWindowInfo: () => ({ pixelRatio: 3, statusBarHeight: 44, windowWidth: 375, windowHeight: 667 }),
    getMenuButtonBoundingClientRect: () => ({ left: 268, right: 355, top: 48, bottom: 80, width: 87, height: 32 }),
    showShareMenu: () => {},
    showToast: () => {},
    showModal: () => {},
    navigateTo: () => {},
    navigateBack: () => {},
  });
  return { rt: installRuntime(wx), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('strip: 全部 | 小学 | 初中 | 高中 | the dynasties in time order, one scroll row, 全部 lit by default', () => {
  const wxml = read('components/dynasty-filter/index.wxml');
  const strip = wxml.slice(wxml.indexOf('<scroll-view'), wxml.indexOf('</scroll-view>'));
  const at = (s) => strip.indexOf(s);
  assert.ok(at('bindtap="onAll"') < at('wx:for="{{quick}}"') && at('wx:for="{{quick}}"') < at('wx:for="{{chips}}"'), '全部, then the quick three, then the dynasties');
  assert.equal((wxml.match(/<scroll-view/g) || []).length, 1, 'one strip, one row: the top height does not change');
  assert.match(wxml, /bindtap="onQuick"/);
  assert.match(wxml, /class="chip all \{\{active \|\| pick \? '' : 'on'\}\}"/, '全部 is lit unless a dynasty or a collection is chosen');
  const { rt, cleanup } = setupMp();
  const comp = rt.loadComponent(join(MP, 'components/dynasty-filter/index.js'));
  assert.deepEqual(comp.data.quick, ['小学', '初中', '高中'], 'no 唐诗三百首 chip');
  comp.onQuick({ currentTarget: { dataset: { id: '初中' } } });
  assert.deepEqual(comp.events, [{ name: 'quick', detail: { id: '初中' } }]);
  cleanup();
  const C = require(join(MP, 'shared/constants.js'));
  const chips = require(join(MP, 'shared/dynastySelect.js')).chipsOf(C.ALL_DYNASTY_MASK, { poets: new Array(8).fill(1) });
  assert.equal(chips.map((c) => c.name).join(''), '先秦汉魏唐五代宋元明清', 'time order up to 清');
  const galaxy = read('pages/galaxy/index.wxml');
  assert.match(galaxy.match(/<dynasty-filter\b[\s\S]*?\/>/)[0], /pick="\{\{collectionId\}\}"[\s\S]*bind:quick="onQuick"/);
});

test('galaxy page: chips and search entries go to the library, counters and label candidates follow the collection', async () => {
  const { rt, cleanup } = setupMp();
  const svc = require.resolve(join(MP, 'services/collections.js'));
  const calls = [];
  const fake = {
    apply: (page, pick) => {
      calls.push(pick);
      page.collection = { has: (i) => i === 1, totals: () => ({ poets: 2, poems: 5 }), label: (i) => `诗人${i} 4` };
      page.filterRefresh();
    },
  };
  // filter.js binds loadCollections when it is loaded: drop the cached copy so it binds this test's stub.
  delete require.cache[require.resolve(join(MP, 'pages/galaxy/filter.js'))];
  const saved = require.cache[svc];
  require.cache[svc] = { id: svc, filename: svc, loaded: true, exports: { loadCollections: () => Promise.resolve(fake) } };
  let page;
  try {
    page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  } finally {
    require.cache[svc] = saved;
  }
  page.onLoad({});
  page.stars = { count: 3, dynasty: Uint8Array.from([2, 2, 4]), poemCounts: Uint32Array.from([5, 6, 7]), flags: new Uint8Array(3), nameAt: (i) => `诗人${i}` };
  assert.equal(page.data.collectionId, '');
  await page.onQuick({ detail: { id: '小学' } });
  assert.deepEqual(calls, [{ id: '小学' }], 'a chip tap is handed to the library as it is');
  assert.equal(page.data.poetCount, 2, 'the top counters show the member poets');
  assert.equal(page.data.poemCount, 5, 'and the selected poems');
  assert.deepEqual(page.viewLabelCandidates(require(join(MP, 'shared/dynastySelect.js')).ALL_MASK).slice(0, 1), [1], 'label candidates are members only');
  cleanup();
  assert.match(read('pages/galaxy/index.js'), /openCollection: \(payload\) => this\.onQuick\(\{ detail: \{ id: payload\.id, force: true \} \}\)/);
});

test('search page: collection entries join the poets list on top and open through their own event', async () => {
  const { rt, cleanup } = setupMp();
  const svc = require.resolve(join(MP, 'services/collections.js'));
  // filter.js binds loadCollections when it is loaded: drop the cached copy so it binds this test's stub.
  delete require.cache[require.resolve(join(MP, 'pages/galaxy/filter.js'))];
  const saved = require.cache[svc];
  require.cache[svc] = { id: svc, filename: svc, loaded: true, exports: { loadCollections: () => Promise.resolve({ mergeSearch: (p, token) => lib.createCollections({ ...fakePayload(), sets: [{ id: 'farewell', kind: 'theme', name: '送别', quick: '', aliases: [], poets: 1, poems: 9, d: [0, 9] }] }, fakeStars()).mergeSearch(p, token) }) } };
  const emitted = [];
  let page;
  try {
    page = rt.loadPage(join(MP, 'pages/search/index.js'), { getOpenerEventChannel: () => ({ emit: (n, p) => emitted.push([n, p]) }) });
  } finally {
    require.cache[svc] = saved;
  }
  page.stars = { count: 3, dynasty: Uint8Array.from([2, 2, 4]), poemCounts: Uint32Array.from([5, 6, 7]), nameAt: (i) => `诗人${i}` };
  page.search = { searchPoets: (q, o) => ({ total: 3, items: [{ poetIndex: 0 }, { poetIndex: 1 }, { poetIndex: 2 }].slice(o.offset) }), normalizeQuery: (q) => q };
  page.tokens = { poets: 0, poems: 0 };
  page.offsets = { poets: 0, poems: 0 };
  page.dirty = { poets: false, poems: true };
  page.setData({ query: '送别', tab: 'poets' });
  page.runTab('poets');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(page.data.poets.items.map((it) => it.key), ['c:farewell', 'p0', 'p1', 'p2'], 'the entry is on top of the poets');
  assert.equal(page.data.poets.total, 4);
  assert.equal(page.offsets.poets - page.extra, 3, 'paging counts the poets only');
  page.openItem({ currentTarget: { dataset: { poet: -1, poem: -1, col: 'farewell' } } });
  assert.deepEqual(emitted, [['openCollection', { id: 'farewell' }]]);
  page.openItem({ currentTarget: { dataset: { poet: 1, poem: -1 } } });
  assert.deepEqual(emitted[1], ['openPoet', { poetIndex: 1, from: 'search' }]);
  assert.match(read('pages/search/index.wxml'), /data-col="\{\{item\.col\}\}"/);
  cleanup();
});

test('engine: the shader dims non-members through one attribute, and the dust is exempt', () => {
  const { STAR_VS } = require(join(MP, 'engine/shaders.js'));
  assert.match(STAR_VS, /attribute float aOff/);
  assert.match(STAR_VS, /float mem = aDyn > 6\.5 \? 1\.0 : 1\.0 - 0\.88 \* aOff/);
  assert.match(STAR_VS, /vColor = [^;]*\* mem \*/);
  const engineSrc = read('engine/index.js');
  assert.match(engineSrc, /setMemberStars\(flags\)/);
  assert.match(engineSrc, /bindAttrib\(gl, starProg\.attribs\.aOff, set\.off \|\| set\.lit, 1\)/);
});

test('packaging: the library and its data are committed and not ignored; the main package only holds the thin loader', () => {
  const { execFileSync } = require('node:child_process');
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  for (const f of ['pkg-data/collections.js', 'pkg-data/collections-lib.js']) assert.ok(tracked.includes(`miniprogram/${f}`), `${f} is committed`);
  assert.match(read('services/collections.js'), /require\.async\('\.\.\/pkg-data\/collections-lib\.js'\)/, 'a string literal: the bundler resolves it statically');
  assert.ok(statSync(join(MP, 'services/collections.js')).size < 1024, 'the loader is a few hundred bytes');
  const build = readFileSync(join(ROOT, 'pipeline/src/build.mjs'), 'utf8');
  assert.match(build, /generateCollections\(poets/, 'the full build regenerates the module');
  assert.doesNotMatch(build, /GENERATED_JS = \[[^\]]*'collections\.js'/, 'a failed build must never delete the committed file');
});

/* ---------- regressions from the phone ---------- */

function walkJs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkJs(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []));
}

test('every require.async names its target as a string literal (a variable path never loads on the phone: the collections silently stayed empty)', () => {
  let calls = 0;
  for (const file of walkJs(MP)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/require\.async\(([^)]{0,60})/g)) {
      calls++;
      assert.match(m[1], /^'[^']+'$/, `${file.slice(MP.length + 1)}: require.async(${m[1]}) must take a string literal`);
    }
  }
  assert.ok(calls >= 8, `${calls} calls checked`);
});

test('real data: the chips 小学 / 初中 / 高中 through the real loader light a non-empty set and dim the rest', { skip }, async () => {
  const { loadCollections } = require(join(MP, 'services/collections.js'));
  const c = await loadCollections();
  assert.ok(c, 'the library loads (null here means the subpackage could not be required)');
  const stars = require(join(MP, 'data/index.js')).getStars();
  for (const [name, min] of [['小学', 25], ['初中', 15], ['高中', 10]]) {
    const dimmed = [];
    const page = {
      data: {},
      setData(p) {
        Object.assign(this.data, p);
      },
      engine: { setMemberStars: (f) => dimmed.push(f && f.reduce((a, b) => a + b, 0)) },
      applyFilterMask() {},
      filterRefresh() {},
    };
    c.apply(page, { id: name });
    assert.equal(page.data.collectionId, name, `${name}: the chip lights`);
    assert.ok(page.collection, `${name}: a collection is active`);
    assert.ok(page.collection.totals(C_ALL).poets >= min, `${name}: ${page.collection.totals(C_ALL).poets} member poets`);
    assert.deepEqual(dimmed.length, 1);
    assert.ok(dimmed[0] >= min && dimmed[0] < stars.count / 100, `${name}: ${dimmed[0]} bright stars out of ${stars.count}`);
  }
});
const C_ALL = 0xff;

test('exclusive capsules: a collection clears the dynasty galaxy, a dynasty clears the collection, 全部 clears both', async () => {
  const { rt, cleanup } = setupMp();
  const svc = require.resolve(join(MP, 'services/collections.js'));
  const stars = { ...fakeStars(), poemCounts: Uint32Array.from([5, 6, 7, 8, 9, 10]), nameAt: (i) => `诗人${i}` };
  const c = lib.createCollections(fakePayload(), stars);
  // filter.js binds loadCollections when it is loaded: drop the cached copy so it binds this test's stub.
  delete require.cache[require.resolve(join(MP, 'pages/galaxy/filter.js'))];
  const saved = require.cache[svc];
  require.cache[svc] = { id: svc, filename: svc, loaded: true, exports: { loadCollections: () => Promise.resolve(c) } };
  let page;
  try {
    page = rt.loadPage(join(MP, 'pages/galaxy/index.js'));
  } finally {
    require.cache[svc] = saved;
  }
  const dim = [];
  page.onLoad({});
  page.stars = stars;
  // Every other engine call is a no-op: the layout work after the 220 ms pause is not what is tested here.
  page.engine = new Proxy({ setMemberStars: (f) => dim.push(f ? 'dim' : 'clear'), project: () => ({ visible: false }) }, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const mask = () => page.data.filterMask;
  const ALL = require(join(MP, 'shared/dynastySelect.js')).ALL_MASK;

  page.onFilterToggle({ detail: { code: 2 } });
  assert.equal(mask(), 1 << 2, '唐 chosen');
  await page.onQuick({ detail: { id: '小学' } });
  assert.equal(mask(), ALL, 'a collection goes back to the whole galaxy first');
  assert.equal(page.data.collectionId, '小学');
  assert.deepEqual(dim, ['dim']);
  assert.equal(page.data.filterActive, false, 'no dynasty is chosen any more');

  page.onFilterToggle({ detail: { code: 4 } });
  assert.equal(page.collection, null, 'a dynasty clears the collection');
  assert.equal(page.data.collectionId, '', 'the chip goes out');
  assert.equal(mask(), 1 << 4);
  assert.deepEqual(dim, ['dim', 'clear'], 'the dimming is lifted');

  await page.onQuick({ detail: { id: '小学' } });
  assert.equal(mask(), ALL);
  page.onFilterAll();
  assert.equal(page.collection, null, '全部 clears the collection');
  assert.equal(page.data.collectionId, '');
  assert.equal(mask(), ALL);
  assert.deepEqual(dim.slice(-1), ['clear']);

  await page.onQuick({ detail: { id: '小学' } });
  await page.onQuick({ detail: { id: '小学' } });
  assert.equal(page.collection, null, 'the chosen chip again is off');
  await page.onQuick({ detail: { id: 'farewell', force: true } });
  assert.equal(page.collection.id, 'farewell', 'a search entry lights its set (and no chip)');
  assert.equal(page.data.collectionId, 'farewell');
  page.onUnload();
  cleanup();
});

/* ---------- the poet sheet under a collection ---------- */

test('library: filterPoems keeps the selected poems of the poet, the asked-for one, and unions the festivals', () => {
  const c = lib.createCollections(fakePayload(), fakeStars());
  const poems = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ i, t: `诗${i}` }));
  const ids = (r) => r.list.map((p) => p.i);
  const a = c.filterPoems('小学', 1, poems, -1);
  assert.deepEqual(ids(a), [0, 2, 5], 'a chip name resolves; only the poet\'s selected poems stay, in the original order');
  assert.equal(a.label, '小学必背 · 3 首');
  assert.deepEqual(ids(c.filterPoems('primary', 2, poems, -1)), [1, 4], 'a set id works too, per poet');
  assert.deepEqual(ids(c.filterPoems('primary', 1, poems, 3)), [0, 2, 3, 5], 'the poem that was opened on purpose stays even if it is not selected');
  assert.equal(c.filterPoems('primary', 1, [{ i: 9 }], -1).list, null, 'nothing of the selection loaded here: the sheet shows everything');
  assert.deepEqual(ids(c.filterPoems('festival', 0, poems, -1)), [3, 4], '节令 is the union of the festivals');
  assert.equal(c.filterPoems('nope', 1, poems, -1), null);
  assert.equal(c.filterPoems('primary', 5, poems, -1).list, null, 'not a member: nothing selected');
});

function sheetUnder(poems, stub) {
  const stub2 = (rel, exports) => {
    const path = require.resolve(join(MP, rel));
    const saved = require.cache[path];
    require.cache[path] = { id: path, filename: path, loaded: true, exports };
    return () => (require.cache[path] = saved);
  };
  const undo = [
    stub2('services/collections.js', { loadCollections: stub }),
    stub2('services/offlineStore.js', { getOfflineStore: () => ({ getPoetPoems: async () => ({ poems, source: 'pack', complete: true }) }) }),
  ];
  try {
    return installRuntime(globalThis.wx).loadComponent(join(MP, 'components/poet-sheet/index.js'));
  } finally {
    undo.forEach((u) => u());
  }
}
const sheetPoem = (i) => ({ i, t: `诗${i}`, g: 1, f: 0, fl: 0, p: [`第${i}句`, '下一句'] });
const waitMs = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('sheet: under a collection only the poet\'s selected poems, a tag with the count, 查看全部 toggles, 全部 restores', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-sheet-col-'));
  try {
    installRuntime(createWxMock({ userDataPath: dir }));
    require(join(MP, 'services/settings.js')).updateSettings({ mode: 'poets' });
    const c = lib.createCollections(fakePayload(), { ...fakeStars(), nameAt: (i) => `诗人${i}` });
    const poems = [0, 1, 2, 3, 4, 5].map(sheetPoem);
    const sheet = sheetUnder(poems, () => Promise.resolve(c));
    sheet.setProp('poetIndex', 0);
    await waitMs();
    assert.equal(sheet.data.poems.length, 6, 'no collection: everything');
    assert.equal(sheet.data.colName, '');
    assert.equal(sheet.data.shown, 6);

    sheet.setProp('poetIndex', -1);
    sheet.setProp('collection', '小学');
    sheet.setProp('poetIndex', 1);
    await waitMs();
    assert.deepEqual(sheet.data.poems.map((p) => p.i), [0, 2, 5], 'only the selected poems');
    assert.equal(sheet.data.colName, '小学必背 · 3 首');
    assert.equal(sheet.data.shown, 3);
    assert.equal(sheet.data.hasMore, false);

    sheet.toggleAll();
    await waitMs();
    assert.equal(sheet.data.poems.length, 6, '查看全部');
    assert.equal(sheet.data.colAll, true);
    assert.equal(sheet.data.colName, '小学必背 · 3 首', 'the tag stays');
    sheet.toggleAll();
    await waitMs();
    assert.deepEqual(sheet.data.poems.map((p) => p.i), [0, 2, 5], 'again: back to the selected ones');

    sheet.setProp('collection', '');
    await waitMs();
    assert.equal(sheet.data.poems.length, 6, '全部: the list is as it was');
    assert.equal(sheet.data.colName, '');
    assert.equal(sheet.data.shown, 6);

    sheet.setProp('collection', 'primary');
    await waitMs();
    assert.equal(sheet.data.poems.length, 3, 'a collection chosen while the sheet is open applies at once (search entry)');
    sheet.setProp('poetIndex', 2);
    await waitMs();
    assert.deepEqual(sheet.data.poems.map((p) => p.i), [1, 4], 'the next poet: its own selection, the toggle is back to 只看入选');
    assert.equal(sheet.data.colAll, false);

    const none = sheetUnder(poems, () => Promise.resolve(null));
    none.setProp('collection', '小学');
    none.setProp('poetIndex', 1);
    await waitMs();
    assert.equal(none.data.poems.length, 6, 'the library could not load: the sheet is whole, never empty');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sheet markup and wiring: the bar sits in the scroll area (not the drag zone), the page passes the collection down', () => {
  const wxml = read('components/poet-sheet/index.wxml');
  assert.ok(wxml.indexOf('<scroll-view class="body"') < wxml.indexOf('class="col-bar"'), 'inside the body scroll-view');
  assert.ok(wxml.indexOf('class="section-title"') < wxml.indexOf('class="col-bar"') && wxml.indexOf('class="col-bar"') < wxml.indexOf('class="poems"'));
  assert.match(wxml, /bindtap="toggleAll"[^>]*>\{\{colAll \? '只看入选' : '查看全部'\}\}/);
  assert.match(wxml, /共 \{\{shown\}\} 首/, 'the end line counts what is shown');
  assert.match(read('pages/galaxy/index.wxml').match(/<poet-sheet\b[\s\S]*?\/>/)[0], /collection="\{\{collectionId\}\}"/);
  assert.doesNotMatch(read('components/poet-sheet/drag.wxs'), /collection|colAll/, 'the drag and tier logic is untouched');
});

test('real data: 李白 under 唐诗三百首 shows only his selected poems (the sheet, the real store and the real library)', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-sheet-real-'));
  try {
    installRuntime(createWxMock({ userDataPath: dir }));
    require(join(MP, 'services/settings.js')).updateSettings({ mode: 'poets' });
    const stars = require(join(MP, 'data/index.js')).getStars();
    const li = [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === '李白');
    const { getOfflineStore } = require(join(MP, 'services/offlineStore.js'));
    const all = (await getOfflineStore().getPoetPoems(li, { allowNetwork: false })).poems;
    const sheet = installRuntime(globalThis.wx).loadComponent(join(MP, 'components/poet-sheet/index.js'));
    sheet.setProp('collection', 'tang300');
    sheet.setProp('poetIndex', li);
    await waitMs(400);
    assert.ok(sheet.data.colName.startsWith('唐诗三百首 · '), sheet.data.colName);
    const shown = sheet.data.poems.map((p) => p.t);
    assert.ok(shown.includes('静夜思'), '静夜思 is in 唐诗三百首');
    assert.ok(shown.length > 0 && shown.length < all.length, `${shown.length} of ${all.length} loaded poems`);
    sheet.toggleAll();
    await waitMs(100);
    assert.equal(sheet.data.shown, all.length, '查看全部 shows what the sheet had before');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
