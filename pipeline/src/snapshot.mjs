// Baseline snapshot of a built data set.
//
// Purpose: the dataset expansion (docs/contracts.md, dataset-expansion-plan.md) must
// keep every existing poetId and every existing poemIndex pointing at the same poet
// and the same poem. `npm run snapshot` freezes the current build into
// test/support/baseline-v{N}.json so any later accidental drift fails a test instead
// of silently reshuffling the galaxy.
//
// Two outputs:
//   test/support/baseline-v{N}.json  committed, small: totals, per-dynasty counts,
//                                    two order-independent fingerprints, samples.
//   dist/baseline/v{N}-poets.tsv     not committed, full table, for `diff` when a
//   dist/baseline/v{N}-poems.tsv     fingerprint stops matching.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, loader, fzstd } from './contracts.mjs';
import { sha256 } from './encode.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE_DIR = join(ROOT, 'test', 'support');
const DUMP_DIR = join(ROOT, 'dist', 'baseline');

const SAMPLE_POETS = 8;
const SAMPLE_POEMS = 8;

function everyNth(list, n) {
  const step = Math.max(1, Math.floor(list.length / n));
  const out = [];
  for (let i = 0; i < list.length && out.length < n; i += step) out.push(list[i]);
  return out;
}

// A few upstream author names contain tabs ("光\t威\t裒"), so the dump rows cannot be split
// on every tab: the name is whatever sits between the first and the second-to-last one.
export function parsePoetRow(line) {
  const first = line.indexOf('\t');
  const last = line.lastIndexOf('\t');
  const beforeLast = line.lastIndexOf('\t', last - 1);
  return {
    hash: line.slice(0, first),
    name: line.slice(first + 1, beforeLast),
    dynasty: line.slice(beforeLast + 1, last),
    poems: Number(line.slice(last + 1)),
  };
}

/** Dump row: hash, poemIndex, genre, form, then the title (titles may contain tabs). */
export function parsePoemRow(line) {
  const [hash, index, genre, form, ...title] = line.split('\t');
  return { hash, index, genre, form, title: title.join('\t') };
}

export async function snapshot({ version = constants.DATA_VERSION } = {}) {
  const dist = join(ROOT, 'dist', 'poetry', `v${version}`);
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));
  const stars = loader.parseStars(fzstd.decompress(await readFile(join(dist, manifest.embedded.stars.path))), { expectedVersion: version });

  const poets = [];
  for (let i = 0; i < stars.count; i++) {
    poets.push({
      index: i,
      hash: stars.poetIdAt(i),
      name: stars.nameAt(i),
      dynasty: stars.dynasty[i],
      poems: stars.poemCounts[i],
    });
  }
  const hashByIndex = new Map(poets.map((p) => [p.index, p.hash]));

  // Dynasty packs are complete and together cover every poem, so the catalogs alone
  // give the full (poet, poemIndex, title) table without decoding any frame.
  const poems = [];
  for (const pack of manifest.packs) {
    if (pack.kind !== 'dynasty') continue;
    // Packs ship as plain .bin (framed but not zstd-wrapped); only embedded files are .zst.
    const bytes = await readFile(join(dist, pack.path));
    const head = loader.decodePackHead(bytes, { expectedVersion: version });
    if (!head.complete || !head.hasCatalog) throw new Error(`${pack.id}: expected a complete pack with catalog`);
    const catalog = loader.decodeCatalog(fzstd.decompress(bytes.subarray(head.catalogOffset, head.catalogOffset + head.catalogBytes)));
    for (let k = 0; k < catalog.count; k++) {
      const ref = catalog.refAt(k);
      const hash = hashByIndex.get(ref.poetIndex);
      if (hash === undefined) throw new Error(`${pack.id}: catalog ref ${ref.poetIndex} outside the stars table`);
      poems.push({ hash, index: ref.poemIndex, title: ref.title, genre: ref.genre, form: ref.form });
    }
  }

  if (poems.length !== manifest.totals.poems) {
    throw new Error(`catalog covers ${poems.length} poems, manifest says ${manifest.totals.poems}`);
  }

  // Fingerprints are order-independent: they are keyed by poetId, not by poetIndex,
  // so inserting new poets cannot move them.
  const poetRows = poets
    .map((p) => `${p.hash}\t${p.name}\t${p.dynasty}\t${p.poems}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const poemRows = poems
    .map((p) => `${p.hash}\t${p.index}\t${p.genre}\t${p.form}\t${p.title}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Only dynasties that actually have poets: an older build simply has no 明 row.
  const dynasties = {};
  for (const p of poets) {
    const d = constants.DYNASTIES[p.dynasty];
    if (!d) throw new Error(`poet ${p.name} has unknown dynasty code ${p.dynasty}`);
    const bucket = (dynasties[d.slug] ||= { poets: 0, poems: 0 });
    bucket.poets++;
    bucket.poems += p.poems;
  }

  const fixture = {
    schema: 1,
    dataVersion: version,
    source: manifest.source,
    totals: { poets: poets.length, poems: poems.length },
    dynasties,
    fingerprints: {
      poets: sha256(poetRows.join('\n')),
      poems: sha256(poemRows.join('\n')),
    },
    samples: {
      poets: everyNth(poets.map((p) => ({ poetId: p.hash, name: p.name, dynasty: p.dynasty, poems: p.poems })), SAMPLE_POETS),
      poems: everyNth(poems.map((p) => ({ poetId: p.hash, poemIndex: p.index, title: p.title })), SAMPLE_POEMS),
    },
  };

  const dump = [
    { path: join(DUMP_DIR, `v${version}-poets.tsv`), body: poetRows.join('\n') + '\n' },
    { path: join(DUMP_DIR, `v${version}-poems.tsv`), body: poemRows.join('\n') + '\n' },
  ];

  return { fixture, dump };
}

export async function writeSnapshot({ version = constants.DATA_VERSION, log = console.log } = {}) {
  const { fixture, dump } = await snapshot({ version });
  const fixturePath = join(FIXTURE_DIR, `baseline-v${version}.json`);
  await writeFile(fixturePath, JSON.stringify(fixture, null, 2) + '\n');
  await mkdir(DUMP_DIR, { recursive: true });
  for (const f of dump) await writeFile(f.path, f.body);
  log(`snapshot: v${version} ${fixture.totals.poets} poets / ${fixture.totals.poems} poems`);
  log(`  poets ${fixture.fingerprints.poets}`);
  log(`  poems ${fixture.fingerprints.poems}`);
  log(`  written ${fixturePath}`);
  log(`  written ${dump.map((d) => d.path).join(', ')}`);
  return fixture;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv.find((a) => a.startsWith('--version='));
  const version = arg ? Number(arg.slice('--version='.length)) : constants.DATA_VERSION;
  writeSnapshot({ version }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
