// Curated collections (选本) and themes (主题) per poet: loads the title+author inventories, matches them against the corpus,
// tags themes by rule (themes.mjs) and encodes who is in what. Output: miniprogram/pkg-data/collections.js (zstd + base64,
// decoded by pkg-data/collections-lib.js) plus pipeline/reports/collections.json and collections-themes.md. Contract: docs/contracts.md section 15.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstd, toJsModule } from '../encode.mjs';
import { indexPoets, matchItems } from './match.mjs';
import { THEMES, FESTIVALS, FESTIVAL_PARENT, tagPoem, titleTextOf } from './themes.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const COLLECTIONS_DIR = join(ROOT, 'pipeline', 'data', 'collections');
export const COLLECTIONS_JS = join(ROOT, 'miniprogram', 'pkg-data', 'collections.js');
export const REPORTS_DIR = join(ROOT, 'pipeline', 'reports');
export const FORMAT_VERSION = 2;

// The tags the upstream 全唐诗 / 宋词 files carry on part of their poems: an independent (if incomplete) yardstick for the rules.
const UPSTREAM_TAGS = {
  farewell: ['送别', '离别'],
  homesick: ['思乡'],
  frontier: ['边塞'],
  landscape: ['山水', '田园', '山水田园'],
  history: ['咏史怀古', '怀古', '咏史'],
  object: ['咏物', '咏物诗'],
  love: ['爱情', '闺怨'],
};

// Order is the order of the search suggestions. `quick`: the three chips next to 全部 in the dynasty strip.
export const SELECTS = [
  { id: 'primary', name: '小学必背', quick: '小学', aliases: ['小学', '小学古诗', '小学必背古诗', '部编版小学'] },
  { id: 'junior', name: '初中必背', quick: '初中', aliases: ['初中', '初中古诗', '初中必背古诗', '部编版初中'] },
  { id: 'senior', name: '高中必背', quick: '高中', aliases: ['高中', '高中古诗', '高中必背古诗', '部编版高中'] },
  { id: 'tang300', name: '唐诗三百首', aliases: ['唐诗', '三百首', '唐诗300'] },
  { id: 'song300', name: '宋词三百首', aliases: ['宋词', '三百首', '宋词300'] },
  { id: 'gushi19', name: '古诗十九首', aliases: ['十九首', '古诗19首'] },
  { id: 'qianjiashi', name: '千家诗', aliases: ['千家诗选'] },
  { id: 'shijing', name: '诗经', aliases: ['诗三百', '国风', '风雅颂'], collection: '诗经' },
  { id: 'chuci', name: '楚辞', aliases: ['屈原', '离骚'], collection: '楚辞' },
];

async function readInventory(id) {
  try {
    return JSON.parse(await readFile(join(COLLECTIONS_DIR, `${id}.json`), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

const hashOf = (a, b) => Math.imul((a + 1) * 2654435761, (b + 7) * 40503) >>> 0;

/**
 * @param poets aggregate() output
 * @returns {{ payload: object, report: object, themeSamples: object, compressed: Buffer }}
 */
export async function buildCollections(poets, { log = console.log } = {}) {
  const byName = indexPoets(poets);
  const sets = [];
  const report = { generatedFrom: 'pipeline/data/collections/*.json + corpus', selects: {}, themes: {} };
  const members = (id) => {
    const m = new Map();
    const add = (poet, poem) => {
      if (!m.has(poet)) m.set(poet, new Set());
      m.get(poet).add(poem);
    };
    return { map: m, add };
  };
  const encode = (map) => {
    const d = [];
    const m = [];
    let prev = 0;
    let poems = 0;
    for (const poet of [...map.keys()].sort((a, b) => a - b)) {
      const list = [...map.get(poet)].sort((a, b) => a - b);
      d.push(poet - prev, list.length);
      let last = 0;
      for (const k of list) {
        m.push(k - last);
        last = k;
      }
      prev = poet;
      poems += list.length;
    }
    return { d, m, poets: map.size, poems };
  };

  for (const sel of SELECTS) {
    const acc = members(sel.id);
    const entry = { id: sel.id, name: sel.name };
    if (sel.collection) {
      for (const poet of poets) for (const poem of poet.poems) if (poem.collection === sel.collection) acc.add(poet.index, poem.index);
      entry.source = `corpus collection ${sel.collection} (every poem)`;
      entry.items = [...acc.map.values()].reduce((n, s) => n + s.size, 0);
      entry.matched = entry.items;
      entry.matchRate = 1;
      entry.unmatched = [];
    } else {
      const inv = await readInventory(sel.id);
      if (!inv) {
        report.selects[sel.id] = { id: sel.id, name: sel.name, skipped: 'no inventory file' };
        log(`collections: ${sel.name} skipped (no inventory)`);
        continue;
      }
      const { hits, unmatched } = matchItems(inv.items, byName);
      for (const h of hits) acc.add(h.poet, h.poem);
      entry.source = inv.source;
      entry.items = inv.items.length;
      entry.matched = inv.items.length - unmatched.length;
      entry.matchRate = Number((entry.matched / inv.items.length).toFixed(4));
      entry.byMethod = hits.reduce((o, h) => ((o[h.how] = (o[h.how] || 0) + 1), o), {});
      // Matches that were not an exact first-clause hit, for the spot-check.
      entry.fuzzy = hits
        .filter((h) => h.how !== 'first')
        .map((h) => `${h.how}: ${inv.items[h.item][0]} / ${inv.items[h.item][1]} -> ${poets[h.poet].poems[h.poem].title} / ${poets[h.poet].name}`);
      entry.unmatched = unmatched.map((n) => `${inv.items[n][0]} / ${inv.items[n][1]}`);
    }
    const enc = encode(acc.map);
    entry.poets = enc.poets;
    entry.poems = enc.poems;
    report.selects[sel.id] = entry;
    sets.push({ id: sel.id, kind: 'select', name: sel.name, quick: sel.quick || '', aliases: sel.aliases, poets: enc.poets, poems: enc.poems, d: enc.d, m: enc.m });
    log(`collections: ${sel.name} ${entry.matched}/${entry.items} items matched (${Math.round(entry.matchRate * 100)}%), ${enc.poets} poets, ${enc.poems} poems`);
  }

  // Themes: one pass over every poem.
  const rules = [...THEMES, ...FESTIVALS, FESTIVAL_PARENT];
  const acc = new Map(rules.map((r) => [r.id, members(r.id)]));
  const kindCount = new Map(rules.map((r) => [r.id, { title: 0, body: 0 }]));
  const pool = new Map(rules.map((r) => [r.id, []]));
  let total = 0;
  const upstream = Object.fromEntries(Object.keys(UPSTREAM_TAGS).map((id) => [id, { tagged: 0, recalled: 0, ours: 0, oursTagged: 0 }]));
  const anyTag = new Set(Object.values(UPSTREAM_TAGS).flat());
  for (const poet of poets) {
    for (const poem of poet.poems) {
      total++;
      const ids = new Set();
      for (const [id, kind] of tagPoem(poem)) {
        ids.add(id);
        acc.get(id).add(poet.index, poem.index);
        kindCount.get(id)[kind]++;
        pool.get(id).push([hashOf(poet.index, poem.index), poet.index, poem.index, kind]);
      }
      // Upstream tags exist only on part of 全唐诗 / 宋词: count against the poems that carry any theme tag at all.
      if (poem.tags.some((t) => anyTag.has(t))) {
        for (const [id, tags] of Object.entries(UPSTREAM_TAGS)) {
          const has = poem.tags.some((t) => tags.includes(t));
          if (has) upstream[id].tagged++;
          if (has && ids.has(id)) upstream[id].recalled++;
          if (ids.has(id)) {
            upstream[id].ours++;
            if (has) upstream[id].oursTagged++;
          }
        }
      }
    }
  }
  report.upstreamTagCheck = Object.fromEntries(
    Object.entries(upstream).map(([id, u]) => [id, { ...u, recall: Number((u.recalled / Math.max(1, u.tagged)).toFixed(3)), agreement: Number((u.oursTagged / Math.max(1, u.ours)).toFixed(3)) }])
  );
  const themeSamples = {};
  for (const r of rules) {
    const enc = encode(acc.get(r.id).map);
    const kinds = kindCount.get(r.id);
    report.themes[r.id] = { name: r.name, poems: enc.poems, poets: enc.poets, byTitleRule: kinds.title, byBodyRule: kinds.body };
    const group = r.id === FESTIVAL_PARENT.id || FESTIVALS.includes(r) ? 'festival' : '';
    const kind = group && r.id !== FESTIVAL_PARENT.id ? 'festival' : 'theme';
    // 节令 is the union of the festivals: its poem lists are left out (the lib unions them), which saves a sixth of the module.
    sets.push({ id: r.id, kind, name: r.name, quick: '', aliases: r.aliases, poets: enc.poets, poems: enc.poems, d: enc.d, ...(r.id === FESTIVAL_PARENT.id ? {} : { m: enc.m }) });
    // A deterministic sample, half from each rule kind, for the spot-check report.
    const pick = (k, n) =>
      pool
        .get(r.id)
        .filter((x) => x[3] === k)
        .sort((a, b) => a[0] - b[0])
        .slice(0, n)
        .map(([, pi, mi]) => {
          const poet = poets[pi];
          const poem = poet.poems[mi];
          return { author: poet.name, title: poem.title, text: titleTextOf(poem) === poem.title ? poem.paragraphs[0] : `${titleTextOf(poem)} | ${poem.paragraphs[0]}`, rule: k };
        });
    themeSamples[r.id] = { name: r.name, poems: enc.poems, poets: enc.poets, byTitleRule: kinds.title, byBodyRule: kinds.body, sample: [...pick('title', 12), ...pick('body', 12)] };
    log(`themes: ${r.name} ${enc.poems} poems / ${enc.poets} poets (title rules ${kinds.title}, body rules ${kinds.body})`);
  }
  report.themePoemsScanned = total;

  const payload = { v: FORMAT_VERSION, n: poets.length, sets };
  const compressed = zstd(Buffer.from(JSON.stringify(payload), 'utf8'));
  return { payload, report, themeSamples, compressed };
}

export function themeSampleMarkdown(themeSamples) {
  const lines = ['# 主题标签抽样（规则命中，供人工抽查）', '', '由 `npm run collections` 生成。每个主题先列总量与规则来源，再列确定性抽样（题目规则 12 首、正文线索规则 12 首）。', ''];
  for (const [id, s] of Object.entries(themeSamples)) {
    lines.push(`## ${s.name}（${id}）`, '', `${s.poems} 首 / ${s.poets} 位诗人；题目规则 ${s.byTitleRule}，正文线索 ${s.byBodyRule}`, '', '| 规则 | 诗人 | 题目 | 首句 |', '|---|---|---|---|');
    for (const x of s.sample) lines.push(`| ${x.rule === 'title' ? '题目' : '正文'} | ${x.author} | ${x.title} | ${x.text.replace(/\|/g, '/')} |`);
    lines.push('');
  }
  return lines.join('\n');
}

export async function generateCollections(poets, { log = console.log, write = true } = {}) {
  const result = await buildCollections(poets, { log });
  if (write) {
    await writeFile(COLLECTIONS_JS, toJsModule(result.compressed));
    await mkdir(REPORTS_DIR, { recursive: true });
    await writeFile(join(REPORTS_DIR, 'collections.json'), JSON.stringify(result.report, null, 2) + '\n');
    await writeFile(join(REPORTS_DIR, 'collections-themes.md'), themeSampleMarkdown(result.themeSamples));
  }
  log(`collections: ${result.payload.sets.length} sets, ${result.compressed.length} bytes zstd -> ${COLLECTIONS_JS}`);
  return result;
}
