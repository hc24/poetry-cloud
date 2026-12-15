// Guards the baseline frozen by `npm run snapshot` (test/support/baseline-v{N}.json).
//
// The dataset expansion appends new poets and poems; it must never move an existing
// poetId or poemIndex. This test recomputes the snapshot of whatever build is on disk
// and compares it with the committed baseline, so any silent reordering, renaming or
// re-counting fails here instead of showing up as a wrong star in the app.
//
// Skips when the build output for that version is absent (fresh clone: run
// `npm run build:data` first).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { snapshot } from '../pipeline/src/snapshot.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SUPPORT = join(ROOT, 'test', 'support');

const baselines = readdirSync(SUPPORT)
  .filter((f) => /^baseline-v\d+\.json$/.test(f))
  .map((f) => ({ file: f, version: Number(f.match(/^baseline-v(\d+)\.json$/)[1]) }))
  .sort((a, b) => a.version - b.version);

assert.ok(baselines.length > 0, 'no baseline fixture found: run `npm run snapshot`');

for (const { file, version } of baselines) {
  const built = existsSync(join(ROOT, 'dist', 'poetry', `v${version}`, 'manifest.json'));

  test(`baseline v${version}: ${file} still matches the build`, { skip: built ? false : `no dist/poetry/v${version}` }, async () => {
    const expected = JSON.parse(readFileSync(join(SUPPORT, file), 'utf8'));
    const { fixture } = await snapshot({ version });

    assert.deepEqual(fixture.totals, expected.totals, 'total poets/poems moved');
    assert.deepEqual(fixture.dynasties, expected.dynasties, 'per-dynasty counts moved');
    assert.equal(
      fixture.fingerprints.poets,
      expected.fingerprints.poets,
      'poet table changed (poetId, name, dynasty or poem count) — see dist/baseline/v1-poets.tsv',
    );
    assert.equal(
      fixture.fingerprints.poems,
      expected.fingerprints.poems,
      'poem table changed (poetId, poemIndex, title, genre or form) — see dist/baseline/v1-poems.tsv',
    );
    assert.deepEqual(fixture.samples, expected.samples, 'sampled rows moved');
  });
}
