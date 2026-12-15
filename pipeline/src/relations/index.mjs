// Poet relation edges: combines our own title mining, a hand-curated file, and two small
// permissively licensed snapshots into undirected typed edges between poetIndex values.
// Sources and licences: README.md ("诗人关系数据") and pipeline/data/README.md.
import { constants } from '../contracts.mjs';
import { REL, REL_BY_NAME, REL_NAMES, typeNames, encodeEdges } from './runtime.mjs';
import { mineTitles, acceptMined, minedWeight, GROUP } from './mine-titles.mjs';

const SLUG = Object.fromEntries(constants.DYNASTIES.map((d) => [d.code, d.slug]));
const DEFAULT_CURATED_WEIGHT = { [REL.TEACH]: 80, [REL.FRIEND]: 72, [REL.CHANT]: 72, [REL.KIN]: 80, [REL.COLLEAGUE]: 56, [REL.RIVAL]: 64 };
const LITERATI_MAP = { 寄: REL.FRIEND, 赠: REL.FRIEND, 赠别: REL.FRIEND, 哀挽: REL.FRIEND, 提及: REL.FRIEND, 和: REL.CHANT, 寄和: REL.CHANT, 新和: REL.CHANT };
// literati-circle-graph writes 释惠洪; the poem data has the same monk as 释德洪.
const LITERATI_NAMES = { 释惠洪: '释德洪' };
const WIKIDATA_MAP = { P1066: REL.TEACH, P802: REL.TEACH, P22: REL.KIN, P40: REL.KIN, P26: REL.KIN, P3373: REL.KIN, P1038: REL.KIN, P3342: REL.FRIEND, P1327: REL.FRIEND };

/** Plain poet records from the aggregate step. */
export function toTable(poets) {
  return poets.map((p) => ({ index: p.index, name: p.name, dynasty: SLUG[p.dynasty], famous: !!p.famous, aliases: [...p.aliases], count: p.poems.length, titles: p.poems.map((x) => x.title) }));
}

export function validateCurated(doc) {
  const errors = [];
  if (!doc || !Array.isArray(doc.edges)) return ['edges must be an array'];
  const seen = new Set();
  doc.edges.forEach((e, k) => {
    const where = `edges[${k}] ${e && e.a}-${e && e.b}`;
    if (!e || typeof e.a !== 'string' || typeof e.b !== 'string' || !e.a || !e.b) errors.push(`${where}: a and b must be names`);
    else if (e.a === e.b) errors.push(`${where}: a === b`);
    if (!e || !REL_BY_NAME[e.type]) errors.push(`${where}: type must be one of ${Object.values(REL_NAMES).join('/')}`);
    if (!e || typeof e.basis !== 'string' || e.basis.trim().length < 2) errors.push(`${where}: basis is required`);
    if (e && e.w !== undefined && !(Number.isInteger(e.w) && e.w >= 1 && e.w <= 100)) errors.push(`${where}: w must be an integer in 1..100`);
    if (e && typeof e.a === 'string') {
      const key = [e.a, e.b].sort().join('|') + '|' + e.type;
      if (seen.has(key)) errors.push(`${where}: duplicate ${e.type} pair`);
      seen.add(key);
    }
  });
  return errors;
}

/**
 * @param {object} input
 * @param {import('./index.mjs').Table} input.table  from toTable()
 * @param {{ edges: object[] }} input.curated  pipeline/data/poet-relations.curated.json
 * @param {{ pairs: object[] }} [input.literati]  pipeline/data/poet-relations.literati.json
 * @param {{ edges: object[] }} [input.wikidata]  pipeline/data/poet-relations.wikidata.json
 * @param {{ pairs: { a: string, b: string }[] }} [input.exclude]  pipeline/data/poet-relations.exclude.json: automatic pairs that are not real relationships
 * @param {{ aliases: Record<string, string[]> }} [input.aliases]  pipeline/data/poet-relations.aliases.json
 */
export function buildRelations({ table, curated, literati, wikidata, aliases, exclude }) {
  // 454 names in the full corpus belong to more than one poet (e.g. 宋 陈襄 and 明 陈襄).
  // Resolve a named pair jointly: same era first, then 名家, then the fuller record (lower index).
  const byName = new Map();
  for (const p of table) {
    if (!byName.has(p.name)) byName.set(p.name, []);
    byName.get(p.name).push(p);
  }
  const resolve = (an, bn) => {
    const as = byName.get(an) || [];
    const bs = byName.get(bn) || [];
    if (!as.length || !bs.length) return [null, null];
    let best = null;
    for (const pa of as) {
      for (const pb of bs) {
        // A same-name pair resolves to the same poet and is dropped by `put` as a self-edge.
        const score = (GROUP[pa.dynasty] === GROUP[pb.dynasty] ? 8 : 0) + (pa.famous ? 4 : 0) + (pb.famous ? 4 : 0) - (pa.index + pb.index) / Math.max(1, table.length);
        if (!best || score > best.score) best = { pa, pb, score };
      }
    }
    return best ? [best.pa, best.pb] : [null, null];
  };
  const merged = new Map();
  const report = { unresolved: { curated: [], literati: [], wikidata: [], exclude: [] }, sources: {}, rejected: { mined: 0 } };

  const put = (source, a, b, mask, weight) => {
    if (a === b) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const id = `${lo}-${hi}`;
    let e = merged.get(id);
    if (!e) merged.set(id, (e = { a: lo, b: hi, mask: 0, weight: 0, sources: new Set(), perSource: {} }));
    e.mask |= mask;
    e.perSource[source] = Math.max(e.perSource[source] || 0, weight);
    e.sources.add(source);
  };

  // 1. Curated.
  for (const e of curated.edges) {
    const [pa, pb] = resolve(e.a, e.b);
    if (!pa || !pb) {
      report.unresolved.curated.push(`${e.a}-${e.b}`);
      continue;
    }
    const bit = REL_BY_NAME[e.type];
    put('curated', pa.index, pb.index, bit, e.w || DEFAULT_CURATED_WEIGHT[bit]);
  }

  // 2. Own poem titles.
  const poems = table.flatMap((p) => p.titles.map((title) => ({ author: p.name, authorIndex: p.index, title })));
  const mined = mineTitles(poems, table, { whitelist: (aliases && aliases.aliases) || {} });
  report.titleStats = mined.stats;
  for (const pair of mined.pairs.values()) {
    if (!acceptMined(pair)) {
      report.rejected.mined++;
      continue;
    }
    put('title', pair.a, pair.b, pair.mask || REL.FRIEND, minedWeight(pair));
  }
  report.minedPairs = mined.pairs;

  // 3. literati-circle-graph snapshot (MIT).
  for (const pair of (literati && literati.pairs) || []) {
    const [pa, pb] = resolve(LITERATI_NAMES[pair.a] || pair.a, LITERATI_NAMES[pair.b] || pair.b);
    if (!pa || !pb) {
      report.unresolved.literati.push(`${pair.a}-${pair.b}`);
      continue;
    }
    let mask = 0;
    let n = 0;
    for (const [rel, count] of Object.entries(pair.rel)) {
      // A pair that is only ever "mentioned" is too weak to draw.
      if (rel === '提及' && Object.keys(pair.rel).length === 1 && count < 3) continue;
      mask |= LITERATI_MAP[rel] || 0;
      n += count;
    }
    if (mask) put('literati', pa.index, pb.index, mask, Math.min(60, 20 + 8 * n));
  }

  // 4. Wikidata snapshot (CC0).
  for (const e of (wikidata && wikidata.edges) || []) {
    const [pa, pb] = resolve(e.a, e.b);
    if (!pa || !pb) {
      report.unresolved.wikidata.push(`${e.a}-${e.b}`);
      continue;
    }
    let mask = 0;
    for (const prop of e.props) mask |= WIKIDATA_MAP[prop] || 0;
    if (mask) put('wikidata', pa.index, pb.index, mask, 55);
  }

  // 5. Known false positives of the automatic sources (never applied to curated entries).
  report.excluded = 0;
  for (const pair of (exclude && exclude.pairs) || []) {
    const [pa, pb] = resolve(pair.a, pair.b);
    if (!pa || !pb) {
      report.unresolved.exclude.push(`${pair.a}-${pair.b}`);
      continue;
    }
    const id = `${Math.min(pa.index, pb.index)}-${Math.max(pa.index, pb.index)}`;
    const e = merged.get(id);
    if (e && !e.sources.has('curated')) {
      merged.delete(id);
      report.excluded++;
    }
  }

  for (const e of merged.values()) {
    const sources = Object.keys(e.perSource);
    const top = Math.max(...Object.values(e.perSource));
    e.weight = Math.min(100, top + 6 * (sources.length - 1));
  }

  // Every accepted pair is kept: the star map draws at most 24 links for the selected poet,
  // so the total edge count only costs compressed bytes and a one-off adjacency build.
  const all = [...merged.values()];
  const edges = all.sort((x, y) => x.a - y.a || x.b - y.b);

  for (const source of ['curated', 'title', 'literati', 'wikidata']) {
    report.sources[source] = { all: all.filter((e) => e.sources.has(source)).length, kept: edges.filter((e) => e.sources.has(source)).length, only: edges.filter((e) => e.sources.size === 1 && e.sources.has(source)).length };
  }
  report.total = { all: all.length, kept: edges.length };
  report.types = {};
  for (const bit of Object.keys(REL_NAMES).map(Number)) report.types[REL_NAMES[bit]] = edges.filter((e) => e.mask & bit).length;

  const degree = new Map();
  for (const e of edges) {
    degree.set(e.a, (degree.get(e.a) || 0) + 1);
    degree.set(e.b, (degree.get(e.b) || 0) + 1);
  }
  const deg = (i) => degree.get(i) || 0;
  const withEdges = table.filter((p) => deg(p.index) > 0);
  report.coverage = {
    poets: table.length,
    withEdges: withEdges.length,
    noEdges: table.length - withEdges.length,
    top300WithEdges: table.filter((p) => p.index < 300 && deg(p.index) > 0).length,
    famousWithEdges: table.filter((p) => p.famous && deg(p.index) > 0).length,
  };
  report.degree = {
    max: Math.max(0, ...degree.values()),
    top: [...degree.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([i, d]) => `${table[i].name}:${d}`),
    median: median(withEdges.map((p) => deg(p.index))),
  };
  report.degreeOf = (i) => deg(i);

  const binary = encodeEdges(edges.map((e) => ({ a: e.a, b: e.b, mask: e.mask, weight: e.weight })), table.length);
  return { edges, binary, report };
}

function median(list) {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

export function formatReport(report, table, log = console.log) {
  log(`relations: ${report.total.kept} edges kept of ${report.total.all} candidates (all accepted pairs, no rank cut-off)`);
  for (const [source, s] of Object.entries(report.sources)) log(`  source ${source}: ${s.kept} kept (${s.only} only from this source) / ${s.all} candidates`);
  log(`  types: ${Object.entries(report.types).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  log(`  ${report.excluded} automatic pairs dropped as false positives (poet-relations.exclude.json)`);
  log(`  title mining: ${report.titleStats.hits} titles matched of ${report.titleStats.triggered} with a trigger; ${report.rejected.mined} weak pairs rejected`);
  log(`  coverage: ${report.coverage.withEdges}/${report.coverage.poets} poets have edges (top 300: ${report.coverage.top300WithEdges}, 名家: ${report.coverage.famousWithEdges})`);
  log(`  degree: median ${report.degree.median} (poets with edges), max ${report.degree.max}, top ${report.degree.top.join(' ')}`);
  for (const [source, list] of Object.entries(report.unresolved)) if (list.length) log(`  unresolved ${source} names (${list.length}): ${list.slice(0, 20).join(' ')}${list.length > 20 ? ' ...' : ''}`);
  return table;
}

export { typeNames };
