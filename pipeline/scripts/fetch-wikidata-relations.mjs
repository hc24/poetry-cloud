// Regenerates pipeline/data/poet-relations.wikidata.json from Wikidata (CC0) via the public SPARQL endpoint.
// Needs network access and the cached upstream poems (npm run build:data once). Usage: npm run relations:wikidata
// Poets are matched by Chinese label and a birth-year window per dynasty.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, loadBioSources } from '../src/normalize.mjs';
import { aggregate } from '../src/aggregate.mjs';
import { constants } from '../src/contracts.mjs';
import { t2s } from '../src/t2s.mjs';

const PIPELINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(PIPELINE, 'data', 'poet-relations.wikidata.json');
const ENDPOINT = 'https://query.wikidata.org/sparql';
const PROPS = ['P1066', 'P802', 'P22', 'P40', 'P26', 'P3373', 'P1038', 'P3342', 'P1327'];
const BORN = { xianqin: [-9999, -100], hanwei: [100, 260], tang: [550, 915], wudai: [850, 965], song: [880, 1300], yuan: [1150, 1380], qing: [1600, 1700] };

async function sparql(query) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${ENDPOINT}?query=${encodeURIComponent(query)}`, {
        headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'poetry-cloud-relations/1.0 (https://github.com/hc24/poetry-cloud)' },
        signal: AbortSignal.timeout(90000),
      });
      if (res.ok) return (await res.json()).results.bindings;
    } catch {
      // retry below
    }
    if (attempt === 5) throw new Error('Wikidata query failed');
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  return [];
}

// One query per property keeps each under the endpoint's 60 s limit.
const LANGS = '"zh","zh-hans","zh-cn","zh-hant","zh-tw"';
const edgeQuery = (prop) => `SELECT ?a ?la ?ba ?b ?lb ?bb WHERE {
  ?a wdt:${prop} ?b.
  ?a wdt:P106 wd:Q49757; wdt:P569 ?ba. ?b wdt:P106 wd:Q49757; wdt:P569 ?bb.
  FILTER(YEAR(?ba) < 1912 && YEAR(?bb) < 1912)
  ?a rdfs:label ?la. ?b rdfs:label ?lb.
  FILTER(LANG(?la) IN (${LANGS}) && LANG(?lb) IN (${LANGS}))
}`;

const lock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));
const rawDir = join(PIPELINE, '.cache', 'raw', lock.commit);
const poets = aggregate(await normalize(rawDir, { log() {} }), await loadBioSources(rawDir), { log() {} });
const slug = Object.fromEntries(constants.DYNASTIES.map((d) => [d.code, d.slug]));
const byName = new Map(poets.map((p) => [p.name, p]));

function match(label, born) {
  const year = Number(born.slice(0, born.startsWith('-') ? 5 : 4));
  const name = t2s(label);
  const p = byName.get(name) || byName.get(`释${name}`);
  if (!p) return null;
  const [lo, hi] = BORN[slug[p.dynasty]];
  return year >= lo && year <= hi ? p.name : null;
}

const edges = new Map();
for (const prop of PROPS) {
  const rows = await sparql(edgeQuery(prop));
  let kept = 0;
  for (const r of rows) {
    const a = match(r.la.value, r.ba.value);
    const b = match(r.lb.value, r.bb.value);
    if (!a || !b || a === b) continue;
    const [x, y] = [a, b].sort();
    const key = `${x}\t${y}`;
    const set = edges.get(key) || new Set();
    if (!set.has(prop)) kept++;
    set.add(prop);
    edges.set(key, set);
  }
  console.log(`${prop}: ${rows.length} rows, ${kept} matched`);
  await new Promise((r) => setTimeout(r, 2000));
}
const list = [...edges.entries()].sort().map(([key, props]) => {
  const [a, b] = key.split('\t');
  return { a, b, props: [...props].sort() };
});
const head = { source: 'https://www.wikidata.org (SPARQL)', license: 'CC0 1.0', retrieved: new Date().toISOString().slice(0, 10), properties: PROPS, note: 'Poet pairs matched to this project by Chinese label and birth-year window; only pairs where both ends matched are kept.' };
const body = list.map((e) => `  ${JSON.stringify(e)}`).join(',\n');
await writeFile(OUT, `${JSON.stringify(head, null, 1).replace(/\n}$/, ',\n "edges": [')}\n${body}\n ]\n}\n`);
console.log(`${list.length} edges`);
