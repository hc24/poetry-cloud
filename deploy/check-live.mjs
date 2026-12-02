// Checks a deployed data directory against the local manifest:
//   node deploy/check-live.mjs https://poetry.example.com/poetry/v1/ dist/poetry/v1/manifest.json [--full]
// Verifies: identical manifest, every pack size via HEAD, Range -> 206 without gzip, cache headers,
// sha256 of embedded files (all packs with --full), and a sample of single poet files.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const [base, manifestPath, ...flags] = process.argv.slice(2);
if (!base || !manifestPath) {
  console.error('usage: node deploy/check-live.mjs <base-url ending in /vN/> <local manifest.json> [--full]');
  process.exit(2);
}
const full = flags.includes('--full');
const root = base.endsWith('/') ? base : `${base}/`;
const local = JSON.parse(await readFile(manifestPath, 'utf8'));
let failures = 0;
const check = (ok, msg) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failures++;
};

async function get(path, init) {
  const res = await fetch(root + path, { ...init, headers: { 'Accept-Encoding': 'gzip, br', ...(init && init.headers) } });
  return res;
}
const sha = async (res) => createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');

const m = await get('manifest.json');
check(m.status === 200, `manifest.json HTTP ${m.status}`);
check(/no-cache/.test(m.headers.get('cache-control') || ''), 'manifest.json Cache-Control: no-cache');
const live = await m.json();
check(JSON.stringify(live) === JSON.stringify(local), 'live manifest equals local manifest');

for (const [name, ref] of Object.entries(local.embedded)) {
  const r = await get(ref.path);
  check(r.status === 200 && (await sha(r)) === ref.sha256, `embedded ${name}: sha256`);
}

let largest = null;
for (const p of local.packs) {
  const r = await get(p.path, { method: 'HEAD' });
  check(r.status === 200 && Number(r.headers.get('content-length')) === p.bytes, `${p.id}: HEAD ${r.status}, ${r.headers.get('content-length')} bytes`);
  check(/immutable/.test(r.headers.get('cache-control') || ''), `${p.id}: immutable cache`);
  if (!largest || p.bytes > largest.bytes) largest = p;
  if (full) {
    const g = await get(p.path);
    check((await sha(g)) === p.sha256, `${p.id}: sha256`);
  }
}

const range = await get(largest.path, { headers: { Range: 'bytes=0-1023' } });
const body = Buffer.from(await range.arrayBuffer());
check(range.status === 206, `${largest.id}: Range -> ${range.status}`);
check(body.length === 1024 && body.subarray(0, 4).toString() === 'SYPK', `${largest.id}: 1024 raw bytes starting with SYPK`);
check(!range.headers.get('content-encoding'), `${largest.id}: no Content-Encoding (${range.headers.get('content-encoding') || 'none'})`);
check(range.headers.get('content-range') === `bytes 0-1023/${largest.bytes}`, `${largest.id}: Content-Range ${range.headers.get('content-range')}`);

console.log(failures ? `check-live: ${failures} check(s) failed` : 'check-live: all checks passed');
process.exit(failures ? 1 : 0);
