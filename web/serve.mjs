// 本地预览：把 web/main.js 用 esbuild 打到 web/.out，再和 web/index.html、web/style.css 一起
// 由带 Range 支持的静态服务器发出去；数据直接从 dist/poetry 挂到 /poetry/，和线上目录结构一致。
//   npm run web      → http://127.0.0.1:4317/
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from './static-server.mjs';

const require = createRequire(import.meta.url);
const C = require('../miniprogram/shared/constants');

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const port = Number(process.env.PORT || 4317);
const host = process.env.HOST || '127.0.0.1';
const out = join(here, '.out');
const shim = join(here, 'shims', 'data-index.js');

// 见 web/build.mjs：把小程序里的 data/index 换成浏览器版本。
const dataShim = {
  name: 'data-index-shim',
  setup(b) {
    b.onResolve({ filter: /(^|[\\/])data[\\/]index(\.js)?$/ }, (args) => {
      if (!/[\\/]miniprogram[\\/]/.test(args.importer)) return null;
      return { path: shim };
    });
  },
};

await mkdir(out, { recursive: true });
await build({
  entryPoints: [join(here, 'main.js')],
  outfile: join(out, 'app.js'),
  bundle: true,
  format: 'iife',
  target: 'es2019',
  sourcemap: true,
  logLevel: 'warning',
  plugins: [dataShim],
});
for (const name of ['index.html', 'style.css']) await copyFile(join(here, name), join(out, name));
await copyFile(join(root, 'brand', 'miniprogram-qrcode.png'), join(out, 'miniprogram-qrcode.png'));
await copyFile(join(root, 'brand', 'favicon-128.png'), join(out, 'favicon.png'));
await copyFile(join(root, 'brand', 'apple-touch-icon.png'), join(out, 'apple-touch-icon.png'));
await copyFile(join(root, 'brand', 'avatar-512.png'), join(out, 'avatar-512.png'));
// 每次启动换一个脚本地址，改完代码刷新页面就能拿到新包，不会命中浏览器缓存。
const stamp = Date.now().toString(36);
const devHtml = await readFile(join(out, 'index.html'), 'utf8');
await writeFile(join(out, 'index.html'), devHtml.replace('./app.js', `./app.js?v=${stamp}`));

if (!existsSync(join(root, 'dist', 'poetry', `v${C.DATA_VERSION}`, 'manifest.json'))) {
  console.warn(`dist/poetry/v${C.DATA_VERSION} 不存在：先运行 npm run build:data。`);
}

const server = createStaticServer({
  mounts: {
    '/poetry/': join(root, 'dist', 'poetry'),
    '/': out,
  },
});

server.listen(port, host, () => console.log(`web: http://${host}:${port}/`));

