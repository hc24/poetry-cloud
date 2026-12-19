// 生产构建：esbuild 打包 web/main.js，并把站点文件、许可与 dist/poetry/v2 合成一个可直接发布的
// 静态站点（默认 web/dist）。GitHub Pages 的发布工作流只需要 npm run build:web 的输出。
//
// 用法：
//   node web/build.mjs                # 组装 web/dist（含数据，约 190MB）
//   node web/build.mjs --no-data      # 只打包页面，复用已在站点里的数据（本地调试布局用）
//   node web/build.mjs --out=DIR      # 换输出目录
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const C = require('../miniprogram/shared/constants');

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const shim = join(here, 'shims', 'data-index.js');

// miniprogram/data/index.js reads embedded base64 modules that only exist inside the mini program
// package; the H5 site gets the same data over HTTP, so every import of it resolves to the shim.
const dataShim = {
  name: 'data-index-shim',
  setup(b) {
    b.onResolve({ filter: /(^|[\\/])data[\\/]index(\.js)?$/ }, (args) => {
      if (!/[\\/]miniprogram[\\/]/.test(args.importer)) return null;
      return { path: shim };
    });
  },
};

const argOf = (name) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
};
const out = resolve(root, argOf('out') || 'web/dist');
const withData = !process.argv.includes('--no-data');
const dataDir = join(root, 'dist', 'poetry', `v${C.DATA_VERSION}`);

async function copyInto(from, to, label) {
  if (!existsSync(from)) throw new Error(`缺少 ${label}：${from}`);
  await cp(from, to, { recursive: true });
}

async function dirSize(dir) {
  let bytes = 0;
  let files = 0;
  const walk = async (at) => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) await walk(path);
      else {
        bytes += (await stat(path)).size;
        files++;
      }
    }
  };
  await walk(dir);
  return { bytes, files };
}

console.log(`build:web → ${out}`);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

if (withData) {
  if (!existsSync(join(dataDir, 'manifest.json'))) {
    console.error(`缺少 ${join(dataDir, 'manifest.json')}：先运行 npm run build:data`);
    process.exit(1);
  }
  console.log(`数据：dist/poetry/v${C.DATA_VERSION} → poetry/v${C.DATA_VERSION}（只发布 v${C.DATA_VERSION}）`);
  await cp(dataDir, join(out, 'poetry', `v${C.DATA_VERSION}`), { recursive: true });
  for (const name of ['embedded', 'packs', 'poets']) {
    if (!existsSync(join(out, 'poetry', `v${C.DATA_VERSION}`, name))) throw new Error(`数据不完整：缺少 ${name}/`);
  }
}

await build({
  entryPoints: [join(here, 'main.js')],
  outfile: join(out, 'app.js'),
  bundle: true,
  format: 'iife',
  target: 'es2019',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  plugins: [dataShim],
});

for (const name of ['index.html', 'style.css']) await cp(join(here, name), join(out, name));
// app.js 带内容指纹：GitHub Pages 的 CDN 会缓存旧的 app.js，而数据版本随时可能变；
// 只给页面换 URL 不够，脚本本身也要换地址。
const bundleBytes = await readFile(join(out, 'app.js'));
const hash = createHash('sha256').update(bundleBytes).digest('hex').slice(0, 8);
const html = await readFile(join(out, 'index.html'), 'utf8');
await writeFile(join(out, 'index.html'), html.replace('./app.js', `./app.js?v=${hash}`));
await cp(join(root, 'LICENSE'), join(out, 'LICENSE.txt'));
await cp(join(root, 'NOTICE'), join(out, 'NOTICE.txt'));
// 桌面访客扫码去小程序：头部「小程序码」弹层用这张图。
await cp(join(root, 'brand', 'miniprogram-qrcode.png'), join(out, 'miniprogram-qrcode.png'));
// 站点图标：圆形、放大「诗」字，比整张星云方图在标签页里清楚。
await cp(join(root, 'brand', 'favicon-128.png'), join(out, 'favicon.png'));
await cp(join(root, 'brand', 'apple-touch-icon.png'), join(out, 'apple-touch-icon.png'));
// 512 方图继续给 og:image 用。
await cp(join(root, 'brand', 'avatar-512.png'), join(out, 'avatar-512.png'));
// GitHub Pages 默认跑 Jekyll；.nojekyll 让它原样发布（也避免下划线开头的文件被忽略）。
await writeFile(join(out, '.nojekyll'), '');

if (!withData) {
  await writeFile(join(out, '.no-data'), '');
  console.log('--no-data：站点里没有数据，需要从已发布的站点或 dist/ 里补 poetry/');
}

const { bytes, files } = await dirSize(out);
const version = JSON.parse(await readFile(join(root, 'manifests', `v${C.DATA_VERSION}.json`), 'utf8').catch(() => '{}'));
console.log(`完成：${files} 个文件，${(bytes / 1024 / 1024).toFixed(1)}MB${withData ? '' : '（未含数据）'}`);
if (version.totals) console.log(`数据版本 v${C.DATA_VERSION}：${version.totals.poets} 位诗人 · ${version.totals.poems} 首`);

