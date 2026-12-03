// Poet relations: binary codec and lookup, title mining, curated file rules, edge scope, the generated data,
// the link layer of the engine (fake WebGL), the page mixin and the poet sheet "诗友" row.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createWxMock } from './support/wx-mock.mjs';
import { installRuntime } from './support/mp-runtime.mjs';
import { encodeEdges, decodeEdges, createIndex, REL, REL_NAMES, REL_BY_NAME, typeNames } from '../pipeline/src/relations/runtime.mjs';
import { buildKeyIndex, mineTitles, acceptMined, minedWeight } from '../pipeline/src/relations/mine-titles.mjs';
import { buildRelations, validateCurated, CORE_TOP, NODE_TOP } from '../pipeline/src/relations/index.mjs';

const require = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;
const MP = join(ROOT, 'miniprogram');
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const shared = require(join(MP, 'pkg-data/relations-lib.js'));
const HAS_DATA = existsSync(join(MP, 'data', 'stars.js')) && existsSync(join(MP, 'pkg-data', 'relations.js'));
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

test('edges keep poets inside the top list or 名家, and need one end in the core', () => {
  const t = table(NODE_TOP + 20);
  t[NODE_TOP + 5].famous = true;
  const curated = {
    edges: [
      { a: '诗0', b: '诗1', type: '友', basis: '测试' },
      { a: '诗0', b: `诗${NODE_TOP + 1}`, type: '友', basis: '测试：一端在 500 名之外' },
      { a: `诗${CORE_TOP + 1}`, b: `诗${CORE_TOP + 2}`, type: '友', basis: '测试：两端都不在核心' },
      { a: `诗${CORE_TOP + 1}`, b: `诗${NODE_TOP + 5}`, type: '师承', basis: '测试：名家算核心', w: 90 },
    ],
  };
  const res = buildRelations({ table: t, curated });
  assert.deepEqual(res.edges.map((e) => [e.a, e.b]), [[0, 1], [CORE_TOP + 1, NODE_TOP + 5]]);
  assert.equal(res.edges[1].mask, REL.TEACH);
  assert.equal(res.edges[1].weight, 90);
  assert.equal(res.report.core.noEdgeTop300, CORE_TOP - 2, 'poets 0 and 1 have an edge; 301 is outside the top 300');
  assert.deepEqual(res.report.unresolved.curated, []);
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
  const hits = text.filter((f) => existsSync(join(ROOT, f)) && banned.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(hits, []);
});

/* ---------- generated data ---------- */

function loadBuilt() {
  const fzstd = require(join(MP, 'vendor/fzstd.js'));
  const { base64ToBytes, getStars } = require(join(MP, 'data/index.js'));
  const edges = decodeEdges(fzstd.decompress(base64ToBytes(require(join(MP, 'pkg-data/relations.js')))));
  return { edges, stars: getStars(), index: createIndex(edges) };
}

test('built data: matches the star list, stays small, contains the curated pairs that are in scope', { skip }, () => {
  const { edges, stars, index } = loadBuilt();
  assert.equal(edges.poetCount, stars.count);
  assert.ok(edges.count >= 600 && edges.count <= 1100, `${edges.count} edges`);
  const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
  const has = (x, y) => index.neighbors(id(x)).find((n) => n.to === id(y));
  assert.ok(has('李白', '杜甫') && has('杜甫', '李白'));
  assert.equal(shared.chipText(has('元稹', '白居易').mask), '唱和');
  assert.equal(shared.chipText(has('欧阳修', '苏轼').mask), '师');
  assert.ok(has('苏轼', '苏辙').mask & REL.KIN, 'brothers');
  for (let k = 0; k < edges.count; k++) {
    const core = (i) => i < CORE_TOP || (stars.flags[i] & 1) !== 0;
    assert.ok(core(edges.a[k]) || core(edges.b[k]), `edge ${edges.a[k]}-${edges.b[k]} touches the core`);
    assert.ok(stars.nameAt(edges.a[k]) !== '无名氏' && stars.nameAt(edges.b[k]) !== '无名氏' && stars.nameAt(edges.a[k]) !== '佚名' && stars.nameAt(edges.b[k]) !== '佚名', 'no anonymous poets');
  }
  const bytes = readFileSync(join(MP, 'pkg-data/relations.js')).length;
  assert.ok(bytes < 12 * 1024, `relations.js is ${bytes} bytes`);
});

test('built data: excluded pairs are really gone', { skip }, () => {
  const { stars, index } = loadBuilt();
  const idOf = new Map([...Array(stars.count).keys()].map((i) => [stars.nameAt(i), i]));
  for (const p of readJson('pipeline/data/poet-relations.exclude.json').pairs) {
    assert.ok(idOf.has(p.a) && idOf.has(p.b), `${p.a}-${p.b} names poets in the data`);
    assert.ok(!index.neighbors(idOf.get(p.a)).some((n) => n.to === idOf.get(p.b)), `${p.a}-${p.b} is still an edge`);
  }
});

test('built data: every curated pair whose ends are both in scope made it into the file', { skip }, () => {
  const { stars, index } = loadBuilt();
  const idOf = new Map([...Array(stars.count).keys()].map((i) => [stars.nameAt(i), i]));
  const node = (i) => i < NODE_TOP || (stars.flags[i] & 1) !== 0;
  const core = (i) => i < CORE_TOP || (stars.flags[i] & 1) !== 0;
  let checked = 0;
  for (const e of readJson('pipeline/data/poet-relations.curated.json').edges) {
    const a = idOf.get(e.a);
    const b = idOf.get(e.b);
    assert.ok(a !== undefined && b !== undefined, `${e.a}-${e.b} names poets in the data`);
    if (!(node(a) && node(b) && (core(a) || core(b)))) continue;
    checked++;
    const n = index.neighbors(a).find((x) => x.to === b);
    assert.ok(n && n.mask & REL_BY_NAME[e.type], `${e.a}-${e.b} ${e.type}`);
  }
  assert.ok(checked > 200);
});

/* ---------- engine link layer ---------- */

function fakeGl() {
  const draws = [];
  const uniforms = {};
  const uploads = [];
  const sources = new Map();
  const parse = (program, kind) => {
    const names = [];
    for (const sh of program.shaders) for (const m of sh.src.matchAll(new RegExp(`${kind}\\s+(?:highp |mediump |lowp )?\\w+\\s+(\\w+)(\\[\\d+\\])?;`, 'g'))) if (!names.includes(m[1])) names.push(m[1]);
    return names;
  };
  const target = {
    ALIASED_POINT_SIZE_RANGE: 'range',
    ARRAY_BUFFER: 'array',
    ACTIVE_ATTRIBUTES: 'na',
    ACTIVE_UNIFORMS: 'nu',
    LINES: 1,
    POINTS: 0,
    TRIANGLES: 4,
    FLOAT: 5126,
    getParameter: () => [1, 63],
    getShaderParameter: () => true,
    createShader: () => ({ src: '' }),
    shaderSource: (sh, src) => (sh.src = src),
    createProgram: () => ({ shaders: [] }),
    attachShader: (p, sh) => p.shaders.push(sh),
    getProgramParameter: (p, what) => (what === 'na' ? parse(p, 'attribute').length : what === 'nu' ? parse(p, 'uniform').length : true),
    getActiveAttrib: (p, i) => ({ name: parse(p, 'attribute')[i] }),
    getActiveUniform: (p, i) => ({ name: parse(p, 'uniform')[i] }),
    getAttribLocation: (p, name) => parse(p, 'attribute').indexOf(name),
    getUniformLocation: (p, name) => name,
    createBuffer: () => ({}),
    isContextLost: () => false,
    bufferData: (...a) => uploads.push(['bufferData', a[1] && a[1].length]),
    bufferSubData: () => uploads.push(['bufferSubData']),
    useProgram: (p) => (target.current = p),
    uniform1f: (name, v) => (uniforms[name] = v),
    uniform1fv: (name, v) => (uniforms[name] = Array.from(v)),
    uniform3f: (name, ...v) => (uniforms[name] = v),
    uniform2f: (name, ...v) => (uniforms[name] = v),
    drawArrays: (mode, first, count) => draws.push({ mode, count, uniforms: { ...uniforms }, program: target.current }),
  };
  const gl = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  return { gl, draws, uniforms, uploads, sources };
}

function engineSetup(n = 6) {
  const { createEngine } = require(join(MP, 'engine/index.js'));
  const fake = fakeGl();
  const rafs = [];
  let t = 1000;
  const host = { gl: fake.gl, now: () => t, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} };
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) positions.set([i * 10, i, -i * 3], i * 3);
  const stars = {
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
  return { engine, fake, frame, lineDraws };
}

const NEIGHBORS = [
  { to: 1, mask: REL.FRIEND, weight: 90 },
  { to: 4, mask: REL.TEACH, weight: 60 },
];

test('engine links: nothing is drawn until setLinks, then one draw call fades in', () => {
  const { engine, fake, frame, lineDraws } = engineSetup();
  frame(16);
  assert.equal(lineDraws().length, 0);
  engine.setLinks(0, NEIGHBORS);
  frame(16);
  frame(100);
  const draws = lineDraws();
  assert.ok(draws.length >= 2);
  const { SEGMENTS, VERTS_PER_SEGMENT } = require(join(MP, 'engine/links.js'));
  assert.equal(draws[0].count, NEIGHBORS.length * SEGMENTS * VERTS_PER_SEGMENT, 'one ribbon of quads per neighbour, in a single call');
  assert.deepEqual(draws[0].uniforms.uViewport, [600, 1200], 'device pixels');
  assert.equal(draws[0].uniforms.uHalf, 1.15 * 2, 'the ribbon is a fixed number of pixels wide, not a hairline');
  const fades = draws.map((d) => d.uniforms.uFade);
  assert.deepEqual(fades, [...fades].sort((a, b) => a - b), 'fade rises monotonically');
  assert.ok(fades[0] < fades[fades.length - 1] && fades[fades.length - 1] < 1);
  for (let k = 0; k < 20; k++) frame(100);
  assert.equal(lineDraws().pop().uniforms.uFade, 1);
  assert.ok(engine.linkSettleMs >= 1100 && engine.linkSettleMs <= 2000);
});

test('engine links: geometry is uploaded once per selection, never per frame', () => {
  const { engine, fake, frame } = engineSetup();
  engine.setLinks(0, NEIGHBORS);
  frame(16);
  const before = fake.uploads.length;
  for (let k = 0; k < 30; k++) frame(33);
  assert.equal(fake.uploads.length, before, 'no buffer upload while the lines animate');
});

test('engine links: clearLinks fades out and stops drawing; a new set cross-fades after the old one is gone', () => {
  const { engine, fake, frame, lineDraws } = engineSetup();
  engine.setLinks(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  engine.clearLinks();
  frame(100);
  const mid = lineDraws().pop().uniforms.uFade;
  assert.ok(mid < 1 && mid > 0, 'fading out');
  for (let k = 0; k < 6; k++) frame(200);
  const count = lineDraws().length;
  frame(100);
  assert.equal(lineDraws().length, count, 'nothing is drawn once faded out');

  engine.setLinks(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  const uploadsBefore = fake.uploads.length;
  engine.setLinks(2, [{ to: 5, mask: REL.CHANT, weight: 50 }]);
  assert.equal(fake.uploads.length, uploadsBefore, 'the new set waits for the old one to fade');
  for (let k = 0; k < 10; k++) frame(200);
  assert.ok(fake.uploads.length > uploadsBefore, 'then it is uploaded');
  assert.equal(lineDraws().pop().count, 12 * 6, 'and drawn');
});

test('engine links: bad targets are ignored, an empty list clears', () => {
  const { engine, frame, lineDraws } = engineSetup();
  engine.setLinks(0, [{ to: 0, mask: 1, weight: 1 }, { to: 99, mask: 1, weight: 1 }, { to: -1, mask: 1, weight: 1 }]);
  frame(300);
  assert.equal(lineDraws().length, 0, 'self and out-of-range targets are dropped');
  engine.setLinks(0, NEIGHBORS);
  frame(300);
  assert.ok(lineDraws().length > 0);
  engine.setLinks(0, []);
  for (let k = 0; k < 6; k++) frame(300);
  const n = lineDraws().length;
  frame(300);
  assert.equal(lineDraws().length, n);
});

test('engine links: 诗云模式 hides the lines, and each line follows the dynasty filter of both ends', () => {
  const { engine, frame, lineDraws } = engineSetup();
  engine.setLinks(0, NEIGHBORS);
  for (let k = 0; k < 20; k++) frame(100);
  const shown = lineDraws().pop();
  assert.equal(shown.uniforms.uVis, 1);
  assert.equal(shown.uniforms.uShow.length, 8);
  engine.setDynastyFilter(1 << 4, { immediate: true });
  frame(16);
  assert.equal(lineDraws().pop().uniforms.uShow[2], 0, 'the shader reads the same per-dynasty fades as the stars');
  assert.match(require(join(MP, 'engine/links.js')).LINK_VS, /min\(uShow\[int\(aDyn\.x \+ 0\.5\)\], uShow\[int\(aDyn\.y \+ 0\.5\)\]\)/);
  engine.setDynastyFilter(0x7f, { immediate: true });
  engine.setCloudMode(true);
  for (let k = 0; k < 20; k++) frame(200);
  const n = lineDraws().length;
  frame(100);
  assert.equal(lineDraws().length, n, 'no lines while the cloud is formed');
  engine.setCloudMode(false);
  for (let k = 0; k < 20; k++) frame(200);
  assert.ok(lineDraws().length > n, 'they come back with the star map');
});

test('engine links: the layer is cheap to build and hard-capped', () => {
  const links = require(join(MP, 'engine/links.js'));
  assert.equal(links.MAX_LINKS, 24);
  const { engine, frame, lineDraws } = engineSetup(40);
  engine.setLinks(0, Array.from({ length: 39 }, (_, i) => ({ to: i + 1, mask: REL.FRIEND, weight: 50 })));
  frame(300);
  assert.equal(lineDraws()[0].count, links.MAX_LINKS * links.SEGMENTS * links.VERTS_PER_SEGMENT);
  assert.ok(links.LINK_VS.length < 2400, 'the shader stays small');
});

/* ---------- page mixin ---------- */

test('galaxy page mixin: lines are shown once per selection and hidden on close', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-rel-'));
  try {
    const wx = createWxMock({ userDataPath: dir });
    installRuntime(wx);
    const { relationsMethods } = require(join(MP, 'pages/galaxy/relations.js'));
    const { loadRelations } = require(join(MP, 'services/relations.js'));
    const index = await loadRelations();
    assert.ok(index && index.edgeCount > 600);
    const calls = [];
    const page = { ...relationsMethods, data: { poetIndex: -1 }, engine: { setLinks: (i, list) => calls.push(['set', i, list.length]), clearLinks: () => calls.push(['clear']), getLinkState: () => ({ vertices: 0 }) } };
    const { getStars } = require(join(MP, 'data/index.js'));
    const stars = getStars();
    const li = [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === '李白');
    assert.equal(page.relationsShow(li), true, 'there are lines to wait for');
    assert.equal(page.relationsShow(li), false, 'the same poet again changes nothing');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'set');
    assert.ok(calls[0][2] >= 3);
    page.relationsHide();
    assert.deepEqual(calls[1], ['clear']);
    assert.equal(page.relationsShow(stars.count - 1), false, 'an obscure poet has no lines');
    assert.deepEqual(calls[2], ['set', stars.count - 1, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('galaxy page: the selection hooks and the sheet event are wired', () => {
  const page = readFileSync(join(MP, 'pages/galaxy/index.js'), 'utf8');
  const wxml = readFileSync(join(MP, 'pages/galaxy/index.wxml'), 'utf8');
  assert.match(page, /\.\.\.relationsMethods/);
  assert.match(page, /this\.relationsShow\(poetIndex\)/);
  assert.match(page, /this\.relationsHide\(\)/);
  assert.match(page, /onSheetOpenPoet\(e\) \{\s*this\.flyAndOpen\(\{ poetIndex: e\.detail\.poetIndex \}\)/, 'a friend chip goes through flyAndOpen (which also adds a hidden dynasty to the filter)');
  assert.match(wxml, /bind:openpoet="onSheetOpenPoet"/);
  assert.ok(!/setData[^;]*link/i.test(readFileSync(join(MP, 'pages/galaxy/relations.js'), 'utf8')), 'the page never setData-s line state');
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

/* ---------- why lines did not show on a phone ---------- */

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

function fakePageEngine(log) {
  return {
    linkSettleMs: 1700,
    setLinks: (i, list) => log.push(['setLinks', i, list.length]),
    clearLinks: () => log.push(['clearLinks']),
    getLinkState: () => ({ vertices: 144 }),
    start: () => log.push(['start']),
    stop: () => log.push(['stop']),
    revealAbove: (i, y, o) => log.push(['revealAbove', i, y, o.durationMs]),
  };
}

test('page: data that arrives after the tap draws the lines then, and wakes the renderer that was paused behind the sheet', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(console, 'warn', () => {});
  const info = mock.method(console, 'log', () => {});
  try {
    let resolve;
    const slow = new Promise((r) => (resolve = r));
    const index = { edgeCount: 800, neighbors: (i) => (i === 3 ? [{ to: 1, mask: 2, weight: 50 }, { to: 2, mask: 4, weight: 40 }] : []) };
    const stub = { loadRelations: () => slow, peekRelations: () => null };
    const log = [];
    const page = { ...mixinWith(stub), engine: fakePageEngine(log), data: { poetIndex: 3, bar: { bottom: 80 } }, size: { height: 700 } };
    assert.equal(page.relationsShow(3), false, 'nothing to wait for yet');
    assert.deepEqual(log, [], 'no lines, and nothing started');
    page.scheduleSheetStop(350);
    mock.timers.tick(400);
    assert.deepEqual(log.pop(), ['stop'], 'the sheet had already paused rendering');

    resolve(index);
    await slow;
    await Promise.resolve();
    assert.deepEqual(log.slice(0, 2), [['setLinks', 3, 2], ['start']], 'late data: lines are set and rendering resumes');
    log.length = 0;
    mock.timers.tick(1000);
    assert.deepEqual(log, [], 'rendering stays on while the lines fade in');
    mock.timers.tick(800);
    assert.deepEqual(log, [['stop']], 'and pauses again once they are in');
    assert.equal(info.mock.calls.length, 1);
    assert.match(info.mock.calls[0].arguments[0], /\[relations\] ok: poet 3, edges 800, links 2, vertices 144/);
  } finally {
    mock.timers.reset();
    mock.restoreAll();
  }
});

test('page: a poet without edges and data that never loaded each log one diagnostic line, and draw nothing', async () => {
  const warn = mock.method(console, 'warn', () => {});
  try {
    const log = [];
    const empty = { edgeCount: 800, neighbors: () => [] };
    const page = { ...mixinWith({ loadRelations: async () => empty, peekRelations: () => empty }), engine: fakePageEngine(log), data: { poetIndex: -1 } };
    assert.equal(page.relationsShow(5), false);
    page.relationsHide();
    page.relationsShow(6);
    assert.equal(warn.mock.calls.length, 1, 'once, not per selection');
    assert.match(warn.mock.calls[0].arguments[0], /\[relations\] empty: poet 5, edges 800, links 0, vertices 144/);

    const down = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null }), engine: fakePageEngine([]), data: { poetIndex: 2 } };
    down.relationsShow(2);
    await new Promise((r) => setImmediate(r));
    assert.equal(warn.mock.calls.length, 2);
    assert.match(warn.mock.calls[1].arguments[0], /\[relations\] unloaded: poet 2, edges n\/a/);
  } finally {
    mock.restoreAll();
  }
});

test('page: the star is lifted into the band above the sheet', () => {
  const log = [];
  const page = { ...mixinWith({ loadRelations: async () => null, peekRelations: () => null }), engine: fakePageEngine(log), data: { bar: { bottom: 80 } }, size: { height: 700 } };
  assert.equal(page.relationsReveal(9), 700);
  const [, i, y] = log[0];
  assert.equal(i, 9);
  assert.ok(y > 0.15 && y < 0.3, `screenY ${y} is between the top bar and the sheet (which starts at 0.36)`);
  const src = readFileSync(join(MP, 'pages/galaxy/index.js'), 'utf8');
  assert.match(src, /const reveal = this\.relationsReveal\(poetIndex\)/);
  assert.match(src, /this\.scheduleSheetStop\(Math\.max\(reveal \+ 100, linked \? this\.engine\.linkSettleMs : 0\)\)/);
});

test('engine: revealAbove puts the star where asked without changing zoom or angle', () => {
  const { engine, frame } = engineSetup();
  const before = engine.getCamera();
  const star = 4;
  for (const screenY of [0.2, 0.25, 0.7]) {
    engine.revealAbove(star, screenY, { durationMs: 500 });
    for (let k = 0; k < 12; k++) frame(100);
    const p = engine.project(star);
    assert.ok(Math.abs(p.y - screenY * 600) < 1.5, `y ${p.y} for ${screenY}`);
  }
  const after = engine.getCamera();
  assert.equal(after.distance, before.distance);
  assert.equal(after.yaw, before.yaw);
  assert.equal(after.pitch, before.pitch);
});

test('popular poets always have lines: the index has them, the engine builds vertices, and a triangle draw follows', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syu-pop-'));
  try {
    installRuntime(createWxMock({ userDataPath: dir }));
    const { loadRelations } = require(join(MP, 'services/relations.js'));
    const index = await loadRelations();
    const { getStars } = require(join(MP, 'data/index.js'));
    const stars = getStars();
    const id = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
    const { createEngine } = require(join(MP, 'engine/index.js'));
    const { SEGMENTS, VERTS_PER_SEGMENT } = require(join(MP, 'engine/links.js'));
    const fake = fakeGl();
    let t = 0;
    const rafs = [];
    const engine = createEngine({ gl: fake.gl, now: () => t, requestAnimationFrame: (cb) => rafs.push(cb), cancelAnimationFrame: () => {} }, { width: 390, height: 844, pixelRatio: 3, stars });
    engine.start();
    for (const name of ['李白', '杜甫', '苏轼', '白居易', '陆游', '王安石']) {
      const i = id(name);
      assert.ok(i >= 0 && i < stars.count, name);
      const list = index.neighbors(i);
      assert.ok(list.length >= 3, `${name} has ${list.length} neighbours`);
      assert.ok(list.every((n) => n.to !== i && n.to < stars.count && n.rgb.length === 3), `${name}: valid targets and colours`);
      engine.setLinks(i, list);
      for (let k = 0; k < 40; k++) {
        t += 100;
        rafs.shift()(t);
      }
      const state = engine.getLinkState();
      assert.equal(state.vertices, Math.min(list.length, 24) * SEGMENTS * VERTS_PER_SEGMENT, `${name}: line vertices`);
      assert.equal(state.fade, 1);
      const draw = fake.draws.filter((d) => d.mode === 4).pop();
      assert.equal(draw.count, state.vertices, `${name}: drawn`);
      assert.equal(draw.uniforms.uViewport[0], 1170);
      engine.clearLinks();
      for (let k = 0; k < 20; k++) {
        t += 100;
        rafs.shift()(t);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the line shader is a ribbon with soft edges, brighter than the first version, and highp in the vertex stage', () => {
  const { LINK_VS } = require(join(MP, 'engine/links.js'));
  assert.match(LINK_VS, /precision highp float/);
  assert.match(LINK_VS, /uniform vec2 uViewport/);
  assert.match(LINK_VS, /mix\(0\.9, 0\.34, t\)/, 'starts at 0.9 and softens towards the far end');
  assert.doesNotMatch(LINK_VS, /texture2D/);
});
