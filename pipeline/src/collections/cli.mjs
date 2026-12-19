// npm run collections: rebuilds only the collections / themes module (from the cached corpus) and its reports.
// `npm run build:data` does the same as part of the full build.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSources } from '../fetch.mjs';
import { normalize, loadBioSources } from '../normalize.mjs';
import { aggregate } from '../aggregate.mjs';
import { generateCollections } from './index.mjs';

const PIPELINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));
const { rawDir } = await fetchSources(lock, join(PIPELINE, '.cache'), { log: () => {} });
const poems = await normalize(rawDir, { log: () => {}, wernerorPath: join(PIPELINE, '.cache', 'werneror', 'poems.jsonl') });
const famousQuota = JSON.parse(await readFile(join(PIPELINE, 'famous-expansion.json'), 'utf8')).quotas;
const poets = aggregate(poems, await loadBioSources(rawDir), { log: () => {}, famousQuota });
await generateCollections(poets, { log: console.log });
