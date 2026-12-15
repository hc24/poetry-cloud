// The expansion contract: adding 明/清/元/金/汉魏 poems may only append. Every poetId and
// every poemIndex that shipped in v1 must still point at the same poet and the same poem.
//
// Full check when both builds are on disk (the usual case right after `npm run build:data`);
// otherwise it falls back to the committed test/support/baseline-v1.json sample, so a fresh
// clone that only built v2 still catches gross damage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { constants } from '../pipeline/src/contracts.mjs';
import { parsePoemRow, parsePoetRow, snapshot } from '../pipeline/src/snapshot.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const distOf = (v) => join(ROOT, 'dist', 'poetry', `v${v}`, 'manifest.json');
const BUILT_V1 = existsSync(distOf(1));
const BUILT_V2 = existsSync(distOf(2));
const BASELINE = join(ROOT, 'test', 'support', 'baseline-v1.json');

function rowsOf(dump, version, kind) {
  const entry = dump.find((d) => d.path.endsWith(`v${version}-${kind}.tsv`));
  assert.ok(entry, `no ${kind} dump for v${version}`);
  return entry.body.split('\n').filter(Boolean);
}

test('constants: 明 is a new code appended after 清', () => {
  const ming = constants.DYNASTIES.find((d) => d.slug === 'ming');
  assert.ok(ming, 'ming must exist');
  assert.equal(ming.code, 7);
  assert.deepEqual(
    constants.DYNASTIES.slice(0, 7).map((d) => d.code),
    [0, 1, 2, 3, 4, 5, 6],
    'existing codes must not move'
  );
  assert.equal(constants.DATA_VERSION, 2);
});

test('v2 appends: every v1 poet and poem is still at the same place', { skip: !(BUILT_V1 && BUILT_V2) ? 'need dist/poetry/v1 and v2' : false }, async () => {
  const a = await snapshot({ version: 1 });
  const b = await snapshot({ version: 2 });

  const poetsV1 = new Map(rowsOf(a.dump, 1, 'poets').map((l) => {
    const { hash, name, dynasty, poems } = parsePoetRow(l);
    return [hash, { name, dynasty, poems }];
  }));
  const poetsV2 = new Map(rowsOf(b.dump, 2, 'poets').map((l) => {
    const { hash, name, dynasty, poems } = parsePoetRow(l);
    return [hash, { name, dynasty, poems }];
  }));

  assert.equal(poetsV1.size, 13441, 'v1 poet count');
  assert.ok(poetsV2.size > poetsV1.size, 'the expansion must add poets');

  for (const [hash, before] of poetsV1) {
    const after = poetsV2.get(hash);
    assert.ok(after, `poetId ${hash} (${before.name}) disappeared`);
    assert.equal(after.name, before.name, `poetId ${hash} changed name`);
    assert.equal(after.dynasty, before.dynasty, `poetId ${hash} (${before.name}) changed dynasty`);
    assert.ok(after.poems >= before.poems, `poetId ${hash} (${before.name}) lost poems`);
  }

  const poemsV2 = new Map(rowsOf(b.dump, 2, 'poems').map((l) => {
    const { hash, index, genre, form, title } = parsePoemRow(l);
    return [`${hash}|${index}`, { genre, form, title }];
  }));
  let checked = 0;
  for (const line of rowsOf(a.dump, 1, 'poems')) {
    const { hash, index, genre, form, title } = parsePoemRow(line);
    const after = poemsV2.get(`${hash}|${index}`);
    assert.ok(after, `poet ${hash} poemIndex ${index} (${title}) is gone`);
    assert.equal(after.title, title, `poet ${hash} poemIndex ${index} changed title`);
    assert.equal(after.genre, genre, `poet ${hash} poemIndex ${index} changed genre`);
    assert.equal(after.form, form, `poet ${hash} poemIndex ${index} changed form`);
    checked++;
  }
  assert.equal(checked, 344991, 'v1 poem count');
});

test('every dynasty has famous stars, but only the curated poets ship in the packs', { skip: !BUILT_V2 ? 'need dist/poetry/v2' : false }, async () => {
  const { loader, fzstd } = await import('../pipeline/src/contracts.mjs');
  const dist = join(ROOT, 'dist', 'poetry', 'v2');
  const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  const stars = loader.parseStars(fzstd.decompress(readFileSync(join(dist, manifest.embedded.stars.path))), { expectedVersion: 2 });

  const famousByDynasty = new Map();
  const poetsByDynasty = new Map();
  let famous = 0;
  for (let i = 0; i < stars.count; i++) {
    const d = stars.dynasty[i];
    poetsByDynasty.set(d, (poetsByDynasty.get(d) || 0) + 1);
    if ((stars.flags[i] & constants.POET_FLAG.FAMOUS) === 0) continue;
    famous++;
    famousByDynasty.set(d, (famousByDynasty.get(d) || 0) + 1);
  }
  for (const d of constants.DYNASTIES) {
    // 先秦 (11 poets, mostly 佚名) and 五代 (3) are too small to need a bright star.
    if ((poetsByDynasty.get(d.code) || 0) < 100) continue;
    assert.ok(famousByDynasty.get(d.code) > 0, `${d.name} has no famous star`);
  }
  const quotas = JSON.parse(readFileSync(join(ROOT, 'pipeline', 'famous-expansion.json'), 'utf8')).quotas;
  for (const [slug, quota] of Object.entries(quotas)) {
    const d = constants.DYNASTIES.find((x) => x.slug === slug);
    assert.ok((famousByDynasty.get(d.code) || 0) >= quota, `${d.name} needs ${quota} bright stars`);
  }
  assert.equal(famous, 240 + Object.values(quotas).reduce((s, n) => s + n, 0), 'curated 240 plus the promoted rim');

  const full = manifest.packs.find((p) => p.id === 'famous-full');
  assert.equal(full.poets, 240, 'the packs keep the curated 240, promoted poets would double them');
});

test('v2 contains the committed v1 baseline', { skip: !BUILT_V2 || !existsSync(BASELINE) ? 'need dist/poetry/v2 and baseline-v1.json' : false }, async () => {
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  const b = await snapshot({ version: 2 });
  const poets = new Map(rowsOf(b.dump, 2, 'poets').map((l) => {
    const row = parsePoetRow(l);
    return [row.hash, { ...row, dynasty: Number(row.dynasty) }];
  }));
  const poems = new Map(rowsOf(b.dump, 2, 'poems').map((l) => {
    const { hash, index, title } = parsePoemRow(l);
    return [`${hash}|${index}`, title];
  }));

  for (const p of baseline.samples.poets) {
    const row = poets.get(p.poetId);
    assert.ok(row, `sampled poet ${p.name} (${p.poetId}) is gone`);
    assert.equal(row.name, p.name);
    assert.equal(row.dynasty, p.dynasty);
    assert.ok(row.poems >= p.poems, `${p.name} lost poems`);
  }
  for (const p of baseline.samples.poems) {
    assert.equal(poems.get(`${p.poetId}|${p.poemIndex}`), p.title, `sampled poem of ${p.poetId} moved`);
  }

  // Per-dynasty v1 counts may only grow.
  for (const [slug, before] of Object.entries(baseline.dynasties)) {
    const after = b.fixture.dynasties[slug];
    assert.ok(after, `dynasty ${slug} vanished`);
    assert.ok(after.poets >= before.poets, `${slug}: poets went from ${before.poets} to ${after.poets}`);
    assert.ok(after.poems >= before.poems, `${slug}: poems went from ${before.poems} to ${after.poems}`);
  }
  assert.equal(baseline.totals.poets, 13441);
});
