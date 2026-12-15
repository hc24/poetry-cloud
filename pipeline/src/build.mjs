// Full data build: fetch -> normalize -> aggregate -> layout -> encode -> publish.
// Outputs: dist/poetry/v{N}/, miniprogram/data/*.js, manifests/v{N}.json.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, formats } from './contracts.mjs';
import { fetchSources } from './fetch.mjs';
import { normalize, loadBioSources } from './normalize.mjs';
import { aggregate } from './aggregate.mjs';
import { singleCharPairs } from './t2s.mjs';
import { generateRelations } from './relations/generate.mjs';
import { generateCollections } from './collections/index.mjs';
import { buildFacts, encodeFacts, formatFactsReport } from './poet-facts.mjs';
import { encodeStars, encodeBios, encodeFrame, encodeCatalog, encodePack, refFor, zstd, sha256, toJsModule } from './encode.mjs';

const { DATA_VERSION, DYNASTIES, GENRE, PACK_IDS, PACK_KIND } = constants;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PIPELINE = join(ROOT, 'pipeline');
const DIST = join(ROOT, 'dist', 'poetry', `v${DATA_VERSION}`);
const MP_DATA = join(ROOT, 'miniprogram', 'data');
const MP_PKG_DATA = join(ROOT, 'miniprogram', 'pkg-data');
// relations.js, poet-facts.js and collections.js are committed (see pipeline/src/relations/generate.mjs): the build rewrites it but never deletes it.
const GENERATED_JS = ['stars.js', 'search-meta.js', 'bios.js', 'famous-selected.js'];

async function put(path, buf) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buf);
}

function fileRef(path, buf) {
  return { path, bytes: buf.length, sha256: sha256(buf) };
}

export async function build({ log = console.log } = {}) {
  const t0 = Date.now();
  const lock = JSON.parse(await readFile(join(PIPELINE, 'source.lock.json'), 'utf8'));
  const { rawDir } = await fetchSources(lock, join(PIPELINE, '.cache'), { log });

  const poems = await normalize(rawDir, { log, wernerorPath: join(PIPELINE, '.cache', 'werneror', 'poems.jsonl') });
  const famousQuota = JSON.parse(await readFile(join(PIPELINE, 'famous-expansion.json'), 'utf8')).quotas;
  const poets = aggregate(poems, await loadBioSources(rawDir), { log, famousQuota });
  const maxCount = Math.max(...poets.map((p) => p.poems.length));
  if (poets.length > 0xffff || maxCount > 0xffff) throw new Error('poetIndex/poemIndex must fit in u16');

  // Cipai ids: by corpus frequency desc, then name.
  const cipaiCount = new Map();
  for (const p of poems) if (p.genre === GENRE.CI && p.cipai) cipaiCount.set(p.cipai, (cipaiCount.get(p.cipai) || 0) + 1);
  const cipai = [...cipaiCount.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const cipaiIds = new Map(cipai.map(([name], i) => [name, i]));

  for (const poet of poets) poet.frame = encodeFrame(poet, poet.poems, true);
  log(`encode: ${poets.length} poet frames`);

  const packs = [];
  const packFiles = [];
  function addPack({ id, kind, name, dynasty, path, members, complete, selectPoems }) {
    const entries = [];
    const refs = [];
    let poemCount = 0;
    for (const poet of members) {
      const list = selectPoems ? selectPoems(poet) : poet.poems;
      if (list.length === 0) continue;
      const frame = complete ? poet.frame : encodeFrame(poet, list, false);
      entries.push({ hash: poet.hash, frame });
      for (const poem of list) refs.push(refFor(poet, poem, cipaiIds));
      poemCount += list.length;
    }
    const buf = encodePack(entries, { complete, catalog: encodeCatalog(refs), poemCount });
    const entry = { id, kind, name, path, bytes: buf.length, sha256: sha256(buf), poets: entries.length, poems: poemCount, complete, hasCatalog: true };
    if (dynasty !== undefined) entry.dynasty = dynasty;
    packs.push(entry);
    packFiles.push({ path, buf });
    log(`pack: ${id} ${(buf.length / 1e6).toFixed(2)}MB ${entries.length} poets ${poemCount} poems`);
    return buf;
  }

  // Only the curated famous poets ship in the packs; poets promoted by poem count are
  // flagged for brightness and labels but would double the pack size.
  const famous = poets.filter((p) => p.famous && p.poems.some((x) => x.selected));
  const selectedBuf = addPack({
    id: PACK_IDS.FAMOUS_SELECTED,
    kind: PACK_KIND.SELECTED,
    name: '名家精选',
    path: 'packs/famous-selected.bin',
    members: famous,
    complete: false,
    selectPoems: (p) => p.poems.filter((x) => x.selected),
  });
  addPack({ id: PACK_IDS.FAMOUS_FULL, kind: PACK_KIND.FAMOUS, name: '名家全作', path: 'packs/famous-full.bin', members: famous, complete: true });
  for (const d of DYNASTIES) {
    const members = poets.filter((p) => p.dynasty === d.code);
    if (members.length === 0) continue;
    addPack({ id: PACK_IDS.dynasty(d.slug), kind: PACK_KIND.DYNASTY, name: d.name, dynasty: d.code, path: `packs/dynasty/${d.slug}.bin`, members, complete: true });
  }

  const starsZ = zstd(encodeStars(poets));
  const biosZ = zstd(encodeBios(poets));
  const aliases = {};
  for (const p of poets) {
    for (const a of p.aliases) (aliases[a] ||= []).push(p.index);
  }
  const t2sPairs = singleCharPairs();
  const searchMeta = {
    v: formats.FORMAT_VERSION.SEARCH_META,
    dataVersion: DATA_VERSION,
    aliases,
    t2s: t2sPairs.pairs,
    cipai: cipai.map(([n]) => n),
    cipaiCounts: cipai.map(([, c]) => c),
  };
  const searchMetaZ = zstd(Buffer.from(JSON.stringify(searchMeta), 'utf8'));
  log(`search-meta: ${Object.keys(aliases).length} aliases, ${t2sPairs.count} t2s pairs, ${cipai.length} cipai`);

  await rm(DIST, { recursive: true, force: true });
  await put(join(DIST, 'embedded', 'stars.bin.zst'), starsZ);
  await put(join(DIST, 'embedded', 'bios.bin.zst'), biosZ);
  await put(join(DIST, 'embedded', 'search-meta.json.zst'), searchMetaZ);
  for (const f of packFiles) await put(join(DIST, f.path), f.buf);
  let singlesBytes = 0;
  for (const poet of poets) {
    const rel = formats.singlePoetPath(poet.dynasty, formats.poetIdFromHash(poet.hash));
    await put(join(DIST, rel), poet.frame.compressed);
    singlesBytes += poet.frame.compressed.length;
  }

  const manifest = {
    schema: 1,
    dataVersion: DATA_VERSION,
    generatedAt: lock.committedAt,
    source: { repo: lock.repo, commit: lock.commit },
    totals: { poets: poets.length, poems: poems.length },
    embedded: {
      stars: fileRef('embedded/stars.bin.zst', starsZ),
      bios: fileRef('embedded/bios.bin.zst', biosZ),
      searchMeta: fileRef('embedded/search-meta.json.zst', searchMetaZ),
      famousSelected: fileRef('packs/famous-selected.bin', selectedBuf),
    },
    packs,
    singles: { pathTemplate: 'poets/{dynastySlug}/{poetId}.zst', count: poets.length, totalBytes: singlesBytes },
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  await put(join(DIST, 'manifest.json'), manifestJson);
  await put(join(ROOT, 'manifests', `v${DATA_VERSION}.json`), manifestJson);

  // Main package: what the galaxy needs at launch. Subpackage pkg-data: loaded with require.async.
  for (const dir of [MP_DATA, MP_PKG_DATA]) {
    for (const name of GENERATED_JS) await rm(join(dir, name), { force: true });
  }
  // stars.js moved to pkg-data in v2: it nearly doubled, and the main package has a budget.
  // The galaxy page preloads pkg-data and shows its loading state until it resolves.
  await put(join(MP_PKG_DATA, 'stars.js'), toJsModule(starsZ));
  await put(join(MP_DATA, 'search-meta.js'), toJsModule(searchMetaZ));
  await put(join(MP_PKG_DATA, 'bios.js'), toJsModule(biosZ));
  await put(join(MP_PKG_DATA, 'famous-selected.js'), toJsModule(selectedBuf));
  await generateRelations(poets, { log });
  const facts = buildFacts(poets);
  const factsZ = zstd(encodeFacts(facts.payload));
  await put(join(MP_PKG_DATA, 'poet-facts.js'), toJsModule(factsZ));
  formatFactsReport(facts.stats, factsZ.length, log);
  await generateCollections(poets, { log });

  const b64 = (b) => Math.ceil(b.length / 3) * 4;
  const kb = (n) => `${(n / 1024).toFixed(0)}KB`;
  log(`embedded (zstd): stars ${kb(starsZ.length)}, search-meta ${kb(searchMetaZ.length)}, bios ${kb(biosZ.length)}, selected ${kb(selectedBuf.length)}`);
  log(`package files (base64 JS): main ${kb(b64(searchMetaZ))}, pkg-data ${kb(b64(starsZ) + b64(biosZ) + b64(selectedBuf))}`);
  log(`singles: ${poets.length} files ${(singlesBytes / 1e6).toFixed(2)}MB`);
  log(`build: done in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${DIST}`);
  return { manifest, dist: DIST };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
