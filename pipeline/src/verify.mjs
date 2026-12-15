// Verifies dist/poetry/v{N}/ against the contracts. Exit code 1 on any failure.
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, formats, loader, fzstd } from './contracts.mjs';
import { sha256 } from './encode.mjs';
import { verifyRelations } from './relations/verify.mjs';

const require = createRequire(import.meta.url);
const Ajv = require('ajv/dist/2020.js');
const addFormats = require('ajv-formats');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(ROOT, 'dist', 'poetry', `v${constants.DATA_VERSION}`);
const { FORM, POET_FLAG } = constants;

// Counts live in the manifest now: a rebuild after a data expansion is a deliberate act,
// and the guards that matter are the invariants below (sums, uniqueness, sampled frames).
// WeChat limit is 2MB per package; keep headroom for growth. stars.js lives in pkg-data
// since v2 (the expansion doubled it), which keeps the main package at ~500KB.
const MAIN_PACKAGE_LIMIT = 600 * 1024;
const PKG_DATA_LIMIT = 1900 * 1024;

// Files the uploader ships: everything except docs and type declarations.
async function packageBytes(dir, include) {
  const { readdir } = await import('node:fs/promises');
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const p = join(entry.parentPath || entry.path, entry.name);
    // Predicates match on posix separators so the check behaves the same on Windows.
    const rel = p.split(sep).join('/');
    if (rel.endsWith('.md') || rel.endsWith('.d.ts') || !include(rel)) continue;
    total += (await stat(p)).size;
  }
  return total;
}

let failures = 0;
function check(ok, message) {
  if (ok) {
    console.log(`  ok  ${message}`);
  } else {
    failures++;
    console.log(`  FAIL ${message}`);
  }
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const manifest = JSON.parse(await readFile(join(DIST, 'manifest.json'), 'utf8'));
  console.log(`verify ${DIST}`);

  const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(await readFile(join(ROOT, 'pipeline', 'schema', 'manifest.schema.json'), 'utf8')));
  check(validate(manifest), `manifest matches schema ${validate.errors ? JSON.stringify(validate.errors) : ''}`);
  const committed = await readFile(join(ROOT, 'manifests', `v${constants.DATA_VERSION}.json`), 'utf8').catch(() => '');
  // Compare on normalized line endings: git may check the file out with CRLF on Windows.
  check(committed.replace(/\r\n/g, '\n') === JSON.stringify(manifest, null, 2) + '\n', `manifests/v${constants.DATA_VERSION}.json equals dist manifest`);
  check(manifest.totals.poems > 0 && manifest.totals.poets > 0, `manifest totals: ${manifest.totals.poets} poets / ${manifest.totals.poems} poems`);

  const files = { ...manifest.embedded };
  for (const p of manifest.packs) files[p.id] = p;
  for (const [name, ref] of Object.entries(files)) {
    const buf = await readFile(join(DIST, ref.path));
    check(buf.length === ref.bytes && sha256(buf) === ref.sha256, `${name}: size and sha256`);
  }

  const stars = loader.parseStars(fzstd.decompress(await readFile(join(DIST, manifest.embedded.stars.path))));
  const bios = loader.parseBios(fzstd.decompress(await readFile(join(DIST, manifest.embedded.bios.path))));
  const meta = loader.parseSearchMeta(fzstd.decompress(await readFile(join(DIST, manifest.embedded.searchMeta.path))));
  check(stars.count === manifest.totals.poets && bios.count === stars.count, 'stars and bios counts match manifest');
  let sum = 0;
  for (let i = 0; i < stars.count; i++) sum += stars.poemCounts[i];
  check(sum === manifest.totals.poems, 'sum of poemCounts equals total poems');
  check(new Set(stars.poetIdHash).size === stars.count, 'poetIdHash unique');
  for (const name of ['陆游', '苏轼', '李白', '杜甫']) {
    const n = [...Array(stars.count).keys()].filter((i) => stars.nameAt(i) === name).length;
    check(n === 1, `${name} is exactly one star (traditional/simplified merged)`);
  }
  check([...Array(stars.count).keys()].every((i) => (bios.bioAt(i) !== '') === ((stars.flags[i] & POET_FLAG.HAS_BIO) !== 0)), 'HAS_BIO flag matches bios');
  const su = [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === '苏轼');
  check((meta.aliases['东坡'] || []).includes(su), 'alias 东坡 -> 苏轼');
  check(meta.cipai.length === meta.cipaiCounts.length && meta.cipai.length > 1000, `cipai table (${meta.cipai.length})`);

  const rand = mulberry(20261202);
  const forms = {};
  let dynastyMask = 0;
  for (const pack of manifest.packs) {
    const buf = await readFile(join(DIST, pack.path));
    const head = loader.decodePackHead(buf);
    check(head.poetCount === pack.poets && head.poemCount === pack.poems && head.complete === pack.complete, `${pack.id}: header matches manifest`);
    const hashes = head.hashes();
    let sorted = true;
    for (let i = 1; i < hashes.length; i++) if (hashes[i - 1] >= hashes[i]) sorted = false;
    check(sorted, `${pack.id}: index sorted by poetIdHash`);

    const catalog = loader.decodeCatalog(fzstd.decompress(buf.subarray(head.catalogOffset, head.catalogOffset + head.catalogBytes)));
    check(catalog.count === pack.poems, `${pack.id}: catalog has one ref per poem`);

    const sample = Math.min(50, hashes.length);
    let framesOk = true;
    let singlesOk = true;
    const picked = new Set();
    while (picked.size < sample) picked.add(hashes[Math.floor(rand() * hashes.length)]);
    for (const h of picked) {
      const e = head.find(h);
      const raw = buf.subarray(e.frameOffset, e.frameOffset + e.frameBytes);
      const dec = fzstd.decompress(raw);
      const frame = loader.decodePoetFrame(dec);
      const poetIndex = stars.indexOfPoetId(frame.id);
      if (dec.length !== e.rawBytes || poetIndex < 0 || frame.n !== stars.nameAt(poetIndex)) framesOk = false;
      if (pack.complete && (frame.poems.length !== stars.poemCounts[poetIndex] || frame.poems.some((p, k) => p.i !== k))) framesOk = false;
      if (pack.complete) {
        const single = await readFile(join(DIST, formats.singlePoetPath(stars.dynasty[poetIndex], frame.id)));
        if (!single.equals(raw)) singlesOk = false;
      }
      for (const p of frame.poems) {
        const k = refLookup(catalog, poetIndex, p.i);
        if (k < 0 || catalog.genreForm[k] !== formats.packGenreForm(p.g, p.f)) framesOk = false;
      }
    }
    check(framesOk, `${pack.id}: ${sample} sampled frames decode and match stars + catalog`);
    if (pack.complete) check(singlesOk, `${pack.id}: sampled single files equal pack frames`);

    if (pack.kind === 'dynasty') {
      dynastyMask |= 1 << pack.dynasty;
      for (let k = 0; k < catalog.count; k++) {
        const f = catalog.genreForm[k] & 15;
        forms[f] = (forms[f] || 0) + 1;
      }
    }
  }
  let classified = 0;
  for (const [, n] of Object.entries(forms)) classified += n;
  check(classified === manifest.totals.poems, `every poem in a dynasty pack is classified: ${classified} == ${manifest.totals.poems}`);
  for (const form of Object.keys(forms)) check(constants.FORM_NAMES[form] !== undefined, `form ${form} is a known code`);

  const singlesDir = join(DIST, 'poets');
  let singlesCount = 0;
  for (const d of constants.DYNASTIES) {
    if (dynastyMask & (1 << d.code)) {
      const { readdir } = await import('node:fs/promises');
      singlesCount += (await readdir(join(singlesDir, d.slug))).length;
    }
  }
  check(singlesCount === manifest.singles.count, `single poet files: ${singlesCount}`);

  await verifyRelations(check, stars);
  {
    const b64 = (await readFile(join(ROOT, 'miniprogram/pkg-data/collections.js'), 'utf8')).match(/^module\.exports="([A-Za-z0-9+/=]*)";\n$/);
    check(!!b64, 'collections.js is a base64 module');
    const payload = JSON.parse(Buffer.from(fzstd.decompress(Buffer.from(b64[1], 'base64'))).toString('utf8'));
    check(payload.n === stars.count, `collections: built for ${payload.n} poets == star count ${stars.count}`);
    check(payload.sets.length >= 20 && payload.sets.every((s) => s.poets > 0), `collections: ${payload.sets.length} sets, none empty`);
  }

  const b64 = (n) => Math.ceil(n / 3) * 4;
  const moduleTail = 'module.exports="";\n'.length;
  const mainData = (await stat(join(ROOT, 'miniprogram/data/search-meta.js'))).size;
  check(mainData === b64(manifest.embedded.searchMeta.bytes) + moduleTail, 'main package data modules match the manifest');
  const pkgStars = (await stat(join(ROOT, 'miniprogram/pkg-data/stars.js'))).size;
  check(pkgStars === b64(manifest.embedded.stars.bytes) + moduleTail, 'pkg-data stars module matches the manifest');
  check(!existsSync(join(ROOT, 'miniprogram/data/stars.js')), 'stars.js is not in the main package');
  const mainBytes = await packageBytes(join(ROOT, 'miniprogram'), (p) => !p.includes('/pkg-data/'));
  const pkgBytes = await packageBytes(join(ROOT, 'miniprogram', 'pkg-data'), () => true);
  check(mainBytes <= MAIN_PACKAGE_LIMIT, `main package ${(mainBytes / 1024).toFixed(0)}KB <= ${MAIN_PACKAGE_LIMIT / 1024}KB`);
  check(pkgBytes <= PKG_DATA_LIMIT, `pkg-data subpackage ${(pkgBytes / 1024).toFixed(0)}KB <= ${PKG_DATA_LIMIT / 1024}KB`);

  console.log(failures === 0 ? 'verify: all checks passed' : `verify: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

function refLookup(catalog, poetIndex, poemIndex) {
  let lo = 0;
  let hi = catalog.count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const a = catalog.poetIndex[mid];
    const b = catalog.poemIndex[mid];
    if (a === poetIndex && b === poemIndex) return mid;
    if (a < poetIndex || (a === poetIndex && b < poemIndex)) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
