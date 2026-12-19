// The star map lays each dynasty in a ring (shared/layout.js BANDS). The expansion pushed
// 清 and 明 to thousands of poets, so the rings have to be sized to the data or the rim
// turns into a solid smear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { constants } from '../pipeline/src/contracts.mjs';
import { BANDS, GALAXY_RADIUS } from '../miniprogram/shared/layout.js';
import { DYNASTY_ORDER } from '../miniprogram/shared/constants.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASELINE = join(ROOT, 'test', 'support', 'baseline-v2.json');

test('bands: one per dynasty, contiguous, growing outwards', () => {
  assert.equal(BANDS.length, constants.DYNASTIES.length, 'one band per dynasty code');
  const ring = DYNASTY_ORDER.map((code) => BANDS[code]);
  assert.deepEqual(ring[0], [0, ring[0][1]], 'the first band starts at the core');
  for (let i = 1; i < ring.length; i++) {
    assert.equal(ring[i][0], ring[i - 1][1], `ring ${i} (time order) must start where ring ${i - 1} ends`);
    assert.ok(ring[i][1] > ring[i][0], `ring ${i} must have width`);
  }
  assert.equal(ring[ring.length - 1][1], GALAXY_RADIUS, 'the last band ends at the galaxy radius');
  assert.ok(BANDS[7][1] <= BANDS[6][0], '明 sits inside 清');
  assert.equal(DYNASTY_ORDER.map((c) => constants.DYNASTIES[c].name).join(''), '先秦汉魏唐五代宋元明清');
  assert.ok(GALAXY_RADIUS <= 120, 'radius stays near the camera framing');
});

test('bands: no dynasty ring is many times denser than another', { skip: !existsSync(BASELINE) ? 'no baseline-v2.json' : false }, () => {
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  const densities = [];
  for (const d of constants.DYNASTIES) {
    const counts = baseline.dynasties[d.slug];
    assert.ok(counts, `baseline has no counts for ${d.slug}`);
    const [r0, r1] = BANDS[d.code];
    // Area of a ring; a poet count of a handful (先秦, 五代) is too small to be meaningful.
    const area = Math.PI * (r1 * r1 - r0 * r0);
    densities.push({ slug: d.slug, poets: counts.poets, perArea: counts.poets / area });
  }
  const solid = densities.filter((d) => d.poets >= 500);
  assert.ok(solid.length >= 4, 'need a few populated dynasties');
  const min = Math.min(...solid.map((d) => d.perArea));
  const max = Math.max(...solid.map((d) => d.perArea));
  assert.ok(max / min < 4, `densest ring is ${(max / min).toFixed(1)}x the thinnest: ${solid.map((d) => `${d.slug} ${d.perArea.toFixed(3)}`).join(', ')}`);
});
