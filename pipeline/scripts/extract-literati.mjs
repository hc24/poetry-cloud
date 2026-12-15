// Regenerates pipeline/data/poet-relations.literati.json from a checkout of
// https://github.com/dora-ljh/literati-circle-graph (MIT, (c) 2026 dora-ljh).
// Usage: node scripts/extract-literati.mjs <path-to-checkout>
// Only poet pairs and relation counts are kept; poem texts are not copied.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('usage: node scripts/extract-literati.mjs <path-to-literati-circle-graph>');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'poet-relations.literati.json');

const commit = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const names = new Map();
const counts = new Map();
for (const file of ['song.ts', 'tang.ts']) {
  const text = await readFile(join(checkout, 'src', 'data', file), 'utf8');
  for (const m of text.matchAll(/\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)'/g)) names.set(m[1], m[2]);
  for (const m of text.matchAll(/source:\s*'([^']+)',\s*target:\s*'([^']+)',\s*relation:\s*'([^']+)'/g)) {
    const key = `${m[1]}\t${m[2]}`;
    const rel = counts.get(key) || {};
    rel[m[3]] = (rel[m[3]] || 0) + 1;
    counts.set(key, rel);
  }
}

const merged = new Map();
for (const [key, rel] of counts) {
  const [s, t] = key.split('\t');
  if (!names.has(s) || !names.has(t)) continue;
  const [a, b] = [names.get(s), names.get(t)].sort();
  const id = `${a}\t${b}`;
  const into = merged.get(id) || {};
  for (const [r, n] of Object.entries(rel)) into[r] = (into[r] || 0) + n;
  merged.set(id, into);
}
const pairs = [...merged.entries()].sort().map(([id, rel]) => {
  const [a, b] = id.split('\t');
  return { a, b, rel };
});
const head = {
  source: 'https://github.com/dora-ljh/literati-circle-graph',
  license: 'MIT',
  copyright: 'Copyright (c) 2026 dora-ljh',
  commit,
  note: 'Poet pairs and per-relation counts derived from src/data/song.ts and src/data/tang.ts. See pipeline/data/LICENSE.literati-circle-graph.',
};
// One pair per line keeps the file small and reviewable.
const body = pairs.map((p) => `  ${JSON.stringify(p)}`).join(',\n');
await writeFile(OUT, `${JSON.stringify(head, null, 1).replace(/\n}$/, ',\n "pairs": [')}\n${body}\n ]\n}\n`);
console.log(`${pairs.length} pairs from ${names.size} poets (commit ${commit.slice(0, 7)})`);
