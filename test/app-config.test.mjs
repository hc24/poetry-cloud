// Static checks that mirror what WeChat DevTools validates when it opens the project.
// No generated data is required: build outputs (data/*.js, pkg-data/*.js) are only size-checked when present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const projectConfig = readJson(join(ROOT, 'project.config.json'));
const MP = join(ROOT, projectConfig.miniprogramRoot || '');
const app = readJson(join(MP, 'app.json'));

const PAGE_FILES = ['js', 'json', 'wxml', 'wxss'];
const PACKAGE_LIMIT = 2 * 1024 * 1024;
// Extensions WeChat keeps when uploading a code package; anything else is silently dropped.
const UPLOAD_EXT = new Set(['.js', '.json', '.wxml', '.wxss', '.wxs', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.mp3', '.wasm', '.cer']);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const posixRel = (full) => relative(MP, full).split(sep).join('/');

function isPackIgnored(full) {
  const relRoot = relative(ROOT, full).split(sep).join('/');
  return (projectConfig.packOptions?.ignore || []).some((rule) => {
    if (rule.type === 'suffix') return relRoot.endsWith(rule.value);
    if (rule.type === 'file') return relRoot === rule.value;
    if (rule.type === 'folder') return relRoot.startsWith(rule.value.replace(/\/?$/, '/'));
    return false;
  });
}

function pagePathExists(path) {
  return PAGE_FILES.every((ext) => existsSync(join(MP, `${path}.${ext}`)));
}

function allPagePaths() {
  const pages = [...app.pages];
  for (const sub of app.subPackages || app.subpackages || []) for (const p of sub.pages) pages.push(posix.join(sub.root, p));
  return pages;
}

test('project.config.json points at an existing miniprogram root with an appid', () => {
  assert.ok(existsSync(MP) && statSync(MP).isDirectory(), `miniprogramRoot ${projectConfig.miniprogramRoot} must exist`);
  assert.ok(existsSync(join(MP, 'app.json')) && existsSync(join(MP, 'app.js')));
  assert.equal(projectConfig.compileType, 'miniprogram');
  assert.ok(projectConfig.appid && typeof projectConfig.appid === 'string');
  assert.ok(existsSync(join(MP, app.sitemapLocation)), 'sitemapLocation must exist');
  const sitemap = readJson(join(MP, app.sitemapLocation));
  assert.ok(Array.isArray(sitemap.rules));
});

test('app.json: every page exists with js, json, wxml and wxss, with no duplicates', () => {
  const pages = allPagePaths();
  assert.ok(app.pages.length > 0);
  assert.equal(new Set(pages).size, pages.length, 'duplicate page path');
  for (const p of pages) {
    assert.ok(!p.startsWith('/') && !p.endsWith('/'), `page path must be relative: ${p}`);
    assert.ok(pagePathExists(p), `page ${p} is missing one of ${PAGE_FILES.join('/')}`);
  }
});

test('app.json: subpackages have a unique existing root, at least one page, and do not nest', () => {
  const subs = app.subPackages || app.subpackages || [];
  const roots = subs.map((s) => s.root);
  assert.equal(new Set(roots).size, roots.length);
  const names = subs.filter((s) => s.name).map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
  for (const sub of subs) {
    assert.match(sub.root, /^[^/][^]*[^/]$/, `root must not start or end with a slash: ${sub.root}`);
    assert.ok(statSync(join(MP, sub.root)).isDirectory(), `subpackage root ${sub.root} must exist`);
    assert.ok(Array.isArray(sub.pages) && sub.pages.length > 0, `subpackage ${sub.root} must declare at least one page`);
    for (const other of roots) {
      if (other !== sub.root) assert.ok(!other.startsWith(sub.root + '/'), `subpackage roots must not nest: ${sub.root} / ${other}`);
    }
    for (const mainPage of app.pages) assert.ok(!mainPage.startsWith(sub.root + '/'), `main package page ${mainPage} lives inside subpackage ${sub.root}`);
  }
});

test('app.json: preloadRule keys are real pages and packages are subpackage roots (or names)', () => {
  const subs = app.subPackages || app.subpackages || [];
  const known = new Set(['__APP__', ...subs.map((s) => s.root), ...subs.filter((s) => s.name).map((s) => s.name)]);
  const pages = new Set(allPagePaths());
  for (const [page, rule] of Object.entries(app.preloadRule || {})) {
    assert.ok(pages.has(page), `preloadRule page ${page} is not a declared page`);
    assert.ok(['wifi', 'all'].includes(rule.network ?? 'wifi'), `preloadRule network: ${rule.network}`);
    assert.ok(Array.isArray(rule.packages) && rule.packages.length > 0);
    for (const pkg of rule.packages) {
      assert.ok(known.has(pkg), `preloadRule package "${pkg}" matches no subpackage root or name`);
      // DevTools 2.02.x resolves entries as roots; use the root so it works with or without name support.
      assert.ok(pkg === '__APP__' || subs.some((s) => s.root === pkg), `preloadRule package "${pkg}" should be a subpackage root`);
    }
  }
});

test('usingComponents paths resolve to complete components', () => {
  const jsons = walk(MP)
    .filter((f) => f.endsWith('.json') && !f.endsWith('app.json') && !f.endsWith('sitemap.json'))
    .concat([join(MP, 'app.json')]);
  for (const file of jsons) {
    const cfg = readJson(file);
    const dir = posix.dirname('/' + posixRel(file));
    for (const [tag, path] of Object.entries(cfg.usingComponents || {})) {
      const abs = path.startsWith('/') ? path : posix.normalize(posix.join(dir, path));
      for (const ext of ['js', 'json', 'wxml']) {
        assert.ok(existsSync(join(MP, `${abs}.${ext}`)), `${posixRel(file)}: component <${tag}> -> ${path} is missing .${ext}`);
      }
      assert.equal(readJson(join(MP, `${abs}.json`)).component, true, `${abs}.json must set "component": true`);
    }
  }
});

test('every component directory is a complete component', () => {
  const dir = join(MP, 'components');
  for (const name of readdirSync(dir)) {
    for (const ext of PAGE_FILES) assert.ok(existsSync(join(dir, name, `index.${ext}`)), `components/${name}/index.${ext}`);
    assert.equal(readJson(join(dir, name, 'index.json')).component, true);
  }
});

test('uploaded files only use extensions WeChat keeps, and no .bin/.zst', () => {
  for (const file of walk(MP)) {
    if (isPackIgnored(file)) continue;
    const ext = file.slice(file.lastIndexOf('.')).toLowerCase();
    assert.ok(UPLOAD_EXT.has(ext), `${posixRel(file)} has extension ${ext} that WeChat drops or rejects; ignore it in packOptions or rename it`);
  }
});

test('markdown notes and typings are excluded from the package', () => {
  assert.ok(isPackIgnored(join(MP, 'data', 'README.md')));
  assert.ok(isPackIgnored(join(MP, 'types', 'contracts.d.ts')));
  assert.ok(isPackIgnored(join(MP, 'types', 'runtime.d.ts')));
});

test('each package stays under the 2MB limit', () => {
  const subRoots = (app.subPackages || app.subpackages || []).map((s) => s.root);
  const sizes = new Map([['main', 0], ...subRoots.map((r) => [r, 0])]);
  for (const file of walk(MP)) {
    if (isPackIgnored(file)) continue;
    const rel = posixRel(file);
    const owner = subRoots.find((r) => rel.startsWith(r + '/')) || 'main';
    sizes.set(owner, sizes.get(owner) + statSync(file).size);
  }
  for (const [pkg, bytes] of sizes) assert.ok(bytes <= PACKAGE_LIMIT, `package ${pkg} is ${bytes} bytes, over 2MB`);
});

test('require.async targets live in a declared subpackage', () => {
  const subRoots = (app.subPackages || app.subpackages || []).map((s) => s.root);
  let found = 0;
  for (const file of walk(MP).filter((f) => f.endsWith('.js'))) {
    for (const m of readFileSync(file, 'utf8').matchAll(/require\.async\('([^']+)'\)/g)) {
      found++;
      const target = posix.relative(posixRel(MP), posix.join(dirname(posixRel(file)), m[1]));
      assert.ok(subRoots.some((r) => target.startsWith(r + '/')), `${posixRel(file)}: ${m[1]} is not inside a subpackage root`);
    }
  }
  assert.ok(found >= 4, `${found} require.async calls`);
});

test('every require into pkg-data or data points at a file that exists after a clone (committed) or after npm run build:data (generated)', async () => {
  const tracked = new Set(execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean));
  const build = readFileSync(join(ROOT, 'pipeline/src/build.mjs'), 'utf8');
  const generated = new Set(
    [...build.match(/GENERATED_JS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].flatMap((m) => [`miniprogram/data/${m[1]}`, `miniprogram/pkg-data/${m[1]}`])
  );
  // The relation edges are written by pipeline/src/relations/generate.mjs and committed.
  const { RELATIONS_JS } = await import('../pipeline/src/relations/generate.mjs');
  assert.equal(relative(ROOT, RELATIONS_JS).split(sep).join('/'), 'miniprogram/pkg-data/relations.js');
  assert.ok(tracked.has('miniprogram/pkg-data/relations.js'));
  const subRoots = (app.subPackages || app.subpackages || []).map((p) => p.root);
  assert.ok(subRoots.includes('pkg-data'));
  let checked = 0;
  for (const file of walk(MP).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/require(?:\.async)?\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)) {
      const raw = relative(ROOT, join(dirname(file), m[1])).split(sep).join('/');
      const target = raw.endsWith('.js') ? raw : `${raw}.js`;
      if (!/^miniprogram\/(pkg-data|data)\//.test(target)) continue;
      checked++;
      const where = `${relative(ROOT, file)} requires ${m[1]}`;
      assert.match(m[1], /^\.{1,2}\//, `${where}: a relative path with ./ or ../`);
      assert.ok(tracked.has(target) || generated.has(target), `${where}: ${target} is neither committed nor produced by npm run build:data`);
      // Exact case: on a case-insensitive disk a wrong-case name would work locally and fail on the phone.
      if (existsSync(join(ROOT, target))) assert.ok(readdirSync(dirname(join(ROOT, target))).includes(target.split('/').pop()), `${where}: file name case`);
    }
  }
  assert.ok(checked >= 8, `${checked} requires checked`);
  // A subpackage file may only be reached from outside through a path that stays inside the subpackage root.
  for (const t of tracked) if (t.startsWith('miniprogram/pkg-data/') && t.endsWith('.js') && !t.includes('placeholder')) assert.ok(!/miniprogram\/(?!pkg-data)/.test(t.slice('miniprogram/pkg-data/'.length)));
});


test('galaxy page has no stale references into the filter module', () => {
  // The page mixes in filter.js; it must not reach for the `sel` alias that only
  // filter.js defines. v2 once shipped such a line and the loading spinner hung forever
  // on devices that started in 诗 mode with no downloaded dynasties.
  const page = readFileSync(join(MP, 'pages/galaxy/index.js'), 'utf8');
  assert.doesNotMatch(page, /\bsel\./, 'use C.ALL_DYNASTY_MASK, as filter.js does');
  assert.match(page, /retryInit/, 'the error overlay must offer a retry');
});
