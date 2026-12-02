// Downloads the pinned chinese-poetry files into pipeline/.cache/raw/<commit>/.
// Resumable: files already present with the expected size are skipped.
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const SOURCE_PATTERNS = [
  /^全唐诗\/poet\.(tang|song)\.\d+\.json$/,
  /^全唐诗\/authors\.(tang|song)\.json$/,
  /^宋词\/ci\.song\.[^/]+\.json$/,
  /^宋词\/author\.song\.json$/,
  /^五代诗词\/huajianji\/huajianji-(\d+|x)-juan\.json$/,
  /^五代诗词\/nantang\/(poetrys|authors)\.json$/,
  /^元曲\/yuanqu\.json$/,
  /^诗经\/shijing\.json$/,
  /^楚辞\/chuci\.json$/,
  /^曹操诗集\/caocao\.json$/,
  /^纳兰性德\/纳兰性德诗集\.json$/,
];

async function exists(path, size) {
  try {
    const s = await stat(path);
    return size == null || s.size === size;
  } catch {
    return false;
  }
}

async function fetchWithRetry(url, attempts = 4) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  throw lastError;
}

async function listSourceFiles(lock, cacheDir) {
  const treePath = join(cacheDir, `tree-${lock.commit}.json`);
  let tree;
  if (await exists(treePath)) {
    tree = JSON.parse(await readFile(treePath, 'utf8'));
  } else {
    const url = `https://api.github.com/repos/${lock.repo}/git/trees/${lock.commit}?recursive=1`;
    tree = JSON.parse((await fetchWithRetry(url)).toString('utf8'));
    if (tree.truncated) throw new Error('GitHub tree listing truncated');
    await mkdir(cacheDir, { recursive: true });
    await writeFile(treePath, JSON.stringify(tree));
  }
  return tree.tree
    .filter((e) => e.type === 'blob' && SOURCE_PATTERNS.some((re) => re.test(e.path)))
    .map((e) => ({ path: e.path, size: e.size }));
}

export async function fetchSources(lock, cacheDir, { concurrency = 16, log = console.log } = {}) {
  const files = await listSourceFiles(lock, cacheDir);
  const rawDir = join(cacheDir, 'raw', lock.commit);
  let downloaded = 0;
  const queue = files.slice();
  async function worker() {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const dest = join(rawDir, f.path);
      if (await exists(dest, f.size)) continue;
      const url = lock.rawBase + f.path.split('/').map(encodeURIComponent).join('/');
      const buf = await fetchWithRetry(url);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, buf);
      downloaded++;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  log(`fetch: ${files.length} files (${downloaded} downloaded) in ${rawDir}`);
  return { rawDir, files: files.map((f) => f.path) };
}
