// Stage A of the dataset expansion: read Werneror/Poetry, clean it against the corpus we
// already ship, and write an intermediate file plus a report. Nothing here touches the
// mini program or dist/ — the aggregate changes come in stage B.
//
//   npm run werneror            # uses the commit pinned in pipeline/source.werneror.json
//
// Outputs:
//   pipeline/.cache/werneror/poems.jsonl   accepted poems, one per line, grouped by dynasty
//   pipeline/reports/werneror.json         counts per bucket/rule and the merge decisions
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants } from './contracts.mjs';
import { fetchSources } from './fetch.mjs';
import { normalize } from './normalize.mjs';
import { cipaiName } from './classify.mjs';
import { buildExistingIndex, expand, fetchBuckets, readBuckets } from './sources/werneror.mjs';

const PIPELINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(PIPELINE, '.cache');
const REPORTS = join(PIPELINE, 'reports');
const { GENRE, DYNASTIES } = constants;

const bySlug = new Map(DYNASTIES.map((d) => [d.slug, d]));

function summarise(stats, poems, log) {
  const byDynasty = {};
  const poetsByDynasty = {};
  for (const p of poems) {
    const s = (byDynasty[p.dynasty] ||= { poems: 0, poets: new Set() });
    s.poems++;
    s.poets.add(p.author);
  }
  for (const [slug, s] of Object.entries(byDynasty)) {
    poetsByDynasty[slug] = { poets: s.poets.size, poems: s.poems, known: bySlug.has(slug) };
    delete s.poets;
  }
  log('');
  log(`werneror: ${stats.rows} rows -> ${stats.accepted} poems, ${stats.poets} poets (${stats.newPoets} new)`);
  log(`  genre  诗 ${stats.genre.shi} / 词 ${stats.genre.ci} / 曲 ${stats.genre.qu}`);
  log(`  increments for existing poets: ${stats.incrementPoems}, anonymous: ${stats.anonymousPoems}`);
  log(`  aliases ${stats.aliases.length}, dirty names ${stats.dirtyNames.length}, conflicts ${stats.dropped['attribution-conflict']}`);
  for (const [slug, s] of Object.entries(poetsByDynasty).sort()) {
    log(`  ${slug.padEnd(8)} ${String(s.poems).padStart(7)} poems  ${String(s.poets).padStart(6)} poets`);
  }
  const dropped = Object.entries(stats.dropped).filter(([, n]) => n);
  log(`  dropped ${dropped.map(([r, n]) => `${r} ${n}`).join(', ')}`);
  return byDynasty;
}

export async function run({ log = console.log } = {}) {
  const lock = JSON.parse(await readFile(join(PIPELINE, 'source.werneror.json'), 'utf8'));
  const baseLock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));

  log('werneror: loading the existing corpus (this is what dedupe and aliases compare against)');
  const { rawDir } = await fetchSources(baseLock, CACHE, { log });
  // The expansion collection is not part of "existing": an empty file stands in for it on a fresh checkout.
  const emptyExpansion = join(CACHE, 'werneror', 'empty.jsonl');
  await mkdir(dirname(emptyExpansion), { recursive: true });
  await writeFile(emptyExpansion, '');
  const existingPoems = await normalize(rawDir, { log, wernerorPath: emptyExpansion });
  const existing = buildExistingIndex(existingPoems);

  const cipais = new Set();
  const qupais = new Set();
  for (const p of existingPoems) {
    if (p.genre === GENRE.CI && p.cipai) cipais.add(p.cipai);
    if (p.genre === GENRE.QU) {
      const head = cipaiName(p.title);
      if (head) qupais.add(head);
    }
  }
  log(`werneror: ${cipais.size} cipai, ${qupais.size} qupai known from the existing corpus`);

  await fetchBuckets(lock, CACHE, { log });
  const records = await readBuckets(lock, CACHE, { log });
  const { poems, stats } = expand({ records, existing, cipais, qupais });

  // One JSONL row per accepted poem, ordered by dynasty then bucket so stage B can read
  // it as a stream. `key` is dropped: it only exists to dedupe.
  const outDir = join(CACHE, 'werneror');
  await mkdir(outDir, { recursive: true });
  const jsonl = join(outDir, 'poems.jsonl');
  const lines = poems.map((p) => JSON.stringify(p));
  await writeFile(jsonl, lines.join('\n') + '\n');

  const byDynasty = summarise(stats, poems, log);

  await mkdir(REPORTS, { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    source: { repo: lock.repo, commit: lock.commit, license: lock.license, licenseHolder: lock.licenseHolder },
    buckets: lock.buckets,
    excludedBuckets: Object.keys(lock.excludedBuckets),
    totals: {
      rows: stats.rows,
      poems: stats.accepted,
      poets: stats.poets,
      newPoets: stats.newPoets,
      incrementPoems: stats.incrementPoems,
      anonymousPoems: stats.anonymousPoems,
      genre: stats.genre,
      dropped: stats.dropped,
    },
    byDynasty,
    byBucket: stats.byBucket,
    aliases: stats.aliases,
    dirtyNames: stats.dirtyNames,
    repairedNames: stats.repairedNames,
    attributionConflicts: stats.attributionConflicts,
    intermediate: 'pipeline/.cache/werneror/poems.jsonl',
  };
  const reportPath = join(REPORTS, 'werneror.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  log(`werneror: wrote ${jsonl}`);
  log(`werneror: wrote ${reportPath}`);
  return { report, jsonl };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
