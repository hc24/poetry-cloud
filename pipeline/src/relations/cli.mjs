// npm run relations: rebuilds only the relation edges (from the cached upstream data) and writes
// miniprogram/pkg-data/relations.js plus a readable report. `npm run build:data` does the same as part of the full build.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSources } from '../fetch.mjs';
import { normalize, loadBioSources } from '../normalize.mjs';
import { aggregate } from '../aggregate.mjs';
import { generateRelations } from './generate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PIPELINE = join(ROOT, 'pipeline');

const lock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));
const { rawDir } = await fetchSources(lock, join(PIPELINE, '.cache'), { log: () => {} });
// Keep these inputs identical to build.mjs: without them the committed relations.js would
// disagree with the star list produced by a full `npm run build:data`.
const poems = await normalize(rawDir, { log: () => {}, wernerorPath: join(PIPELINE, '.cache', 'werneror', 'poems.jsonl') });
const famousQuota = JSON.parse(await readFile(join(PIPELINE, 'famous-expansion.json'), 'utf8')).quotas;
const poets = aggregate(poems, await loadBioSources(rawDir), { log: () => {}, famousQuota });
const { report } = await generateRelations(poets, { log: console.log });
await mkdir(join(PIPELINE, '.cache'), { recursive: true });
await writeFile(join(PIPELINE, '.cache', 'relations-report.json'), JSON.stringify({ ...report, minedPairs: undefined, degreeOf: undefined }, null, 2));
