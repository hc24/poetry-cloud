// Loads the data files, builds the edges and writes the pkg-data module. Used by the full build and by cli.mjs.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstd, toJsModule } from '../encode.mjs';
import { toTable, buildRelations, validateCurated, formatReport } from './index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DATA_DIR = join(ROOT, 'pipeline', 'data');
export const RELATIONS_JS = join(ROOT, 'miniprogram', 'pkg-data', 'relations.js');

const readJson = async (name, optional) => {
  try {
    return JSON.parse(await readFile(join(DATA_DIR, name), 'utf8'));
  } catch (err) {
    if (optional && err.code === 'ENOENT') return undefined;
    throw err;
  }
};

export async function loadRelationInputs() {
  const curated = await readJson('poet-relations.curated.json');
  const errors = validateCurated(curated);
  if (errors.length) throw new Error(`poet-relations.curated.json is invalid:\n${errors.join('\n')}`);
  return { curated, literati: await readJson('poet-relations.literati.json', true), wikidata: await readJson('poet-relations.wikidata.json', true), aliases: await readJson('poet-relations.aliases.json'), exclude: await readJson('poet-relations.exclude.json') };
}

export async function generateRelations(poets, { log = console.log, write = true } = {}) {
  const table = toTable(poets);
  const inputs = await loadRelationInputs();
  const result = buildRelations({ table, ...inputs });
  formatReport(result.report, table, log);
  const unresolved = result.report.unresolved.curated;
  if (unresolved.length) throw new Error(`curated relations name poets that are not in the data: ${unresolved.join(', ')}`);
  const compressed = zstd(Buffer.from(result.binary));
  if (write) await writeFile(RELATIONS_JS, toJsModule(compressed));
  log(`relations: ${result.edges.length} edges, ${result.binary.length} bytes raw, ${compressed.length} bytes zstd -> ${RELATIONS_JS}`);
  return { ...result, table, compressed };
}
