// Checks of the generated pkg-data/relations.js against the star list (called from src/verify.mjs).
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fzstd } from '../contracts.mjs';
import { decodeEdges, createIndex } from './runtime.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const EDGE_RANGE = [1000, 12000];

export async function verifyRelations(check, stars) {
  const text = await readFile(join(ROOT, 'miniprogram', 'pkg-data', 'relations.js'), 'utf8');
  const b64 = text.match(/^module\.exports="([A-Za-z0-9+/=]*)";\n$/);
  check(!!b64, 'relations.js is a base64 module');
  if (!b64) return;
  const edges = decodeEdges(fzstd.decompress(Buffer.from(b64[1], 'base64')));
  check(edges.poetCount === stars.count, `relations: built for ${edges.poetCount} poets == star count ${stars.count}`);
  check(edges.count >= EDGE_RANGE[0] && edges.count <= EDGE_RANGE[1], `relations: ${edges.count} edges within ${EDGE_RANGE.join('..')}`);
  let ordered = true;
  let inRange = true;
  for (let k = 0; k < edges.count; k++) {
    if (!(edges.a[k] < edges.b[k]) || edges.b[k] >= stars.count) inRange = false;
    if (k > 0 && !(edges.a[k - 1] < edges.a[k] || (edges.a[k - 1] === edges.a[k] && edges.b[k - 1] < edges.b[k]))) ordered = false;
  }
  check(inRange && ordered, 'relations: edges are a < b, in range, sorted and unique');
  const index = createIndex(edges);
  const named = (name) => [...Array(stars.count).keys()].find((i) => stars.nameAt(i) === name);
  const has = (x, y) => index.neighbors(named(x)).some((n) => n.to === named(y));
  check(has('李白', '杜甫') && has('苏轼', '苏辙') && has('白居易', '元稹') && has('王维', '孟浩然'), 'relations: sample famous pairs are present');
}
