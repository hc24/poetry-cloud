// npm run doctor: after a git pull, is everything the mini program needs on this machine? Prints what is missing and
// how to get it, and the fingerprint line a development / trial build shows in the bottom-left corner of the star map.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);

// Files the app needs at run time. `committed` ones come with git pull, `build` ones need npm run build:data.
export const REQUIRED = [
  { path: 'miniprogram/pkg-data/stars.js', how: 'build', note: '星图名单（数据分包）' },
  { path: 'miniprogram/data/search-meta.js', how: 'build', note: '搜索元数据（主包）' },
  { path: 'miniprogram/pkg-data/bios.js', how: 'build', note: '小传（数据分包）' },
  { path: 'miniprogram/pkg-data/famous-selected.js', how: 'build', note: '名家精选（数据分包）' },
  { path: 'miniprogram/pkg-data/relations.js', how: 'committed', note: '诗人关系边（数据分包）' },
  { path: 'miniprogram/pkg-data/relations-lib.js', how: 'committed', note: '关系数据的解码与线的几何（数据分包）' },
  { path: 'miniprogram/pkg-data/poet-facts.js', how: 'committed', note: '诗人小信息：体裁分布、常写字、字号籍贯（数据分包）' },
  { path: 'miniprogram/pkg-data/poet-facts-lib.js', how: 'committed', note: '小信息的解码与展示（数据分包）' },
  { path: 'miniprogram/pkg-data/collections.js', how: 'committed', note: '选本与主题名单（数据分包）' },
  { path: 'miniprogram/pkg-data/collections-lib.js', how: 'committed', note: '选本与主题的解码、搜索条目（数据分包）' },
  { path: 'miniprogram/pkg-data/view-layout.js', how: 'committed', note: '朝代星图的布局（数据分包）' },
];

export function checkFiles(root = ROOT) {
  return REQUIRED.map((f) => ({ ...f, present: existsSync(join(root, f.path)) }));
}

/** The line a phone shows (build <code rev> · rel <edges>#<hash>), computed from the committed data. */
export function expectedFingerprint(root = ROOT) {
  const { CODE_REV } = require(join(root, 'miniprogram/services/debug.js'));
  const lib = require(join(root, 'miniprogram/pkg-data/relations-lib.js'));
  const fzstd = require(join(root, 'miniprogram/vendor/fzstd.js'));
  const b64 = readFileSync(join(root, 'miniprogram/pkg-data/relations.js'), 'utf8').match(/"([^"]*)"/)[1];
  const bytes = fzstd.decompress(Buffer.from(b64, 'base64'));
  const edges = lib.decodeEdges(bytes);
  return { text: `build ${CODE_REV} · rel ${edges.count}#${lib.dataHash(bytes)}`, poetCount: edges.poetCount };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = checkFiles();
  for (const r of rows) console.log(`${r.present ? '  ok     ' : '  MISSING'} ${r.path}  (${r.how === 'build' ? '构建产物' : '已入库'}：${r.note})`);
  const missing = rows.filter((r) => !r.present);
  if (!existsSync(join(ROOT, 'miniprogram/config.local.js'))) console.log('\n  note: miniprogram/config.local.js 不存在（可选）：小程序不连诗库服务器，只能读内置数据；要连服务器见 README「本地配置」');
  if (missing.some((r) => r.how === 'build')) console.log('\n缺少构建产物：运行 npm ci && npm ci --prefix pipeline && npm run build:data（约 35 秒，需要联网下载上游诗词）');
  if (missing.some((r) => r.how === 'committed')) console.log('\n缺少已入库的文件：git pull（或 git checkout -- <文件>）');
  if (!missing.some((r) => r.path.endsWith('relations.js') || r.path.endsWith('relations-lib.js'))) {
    const { text } = expectedFingerprint();
    console.log(`\n打开诊断后（wx.setStorageSync('shiyun:debug:v1','on')）真机星图左下角应显示：${text}`);
  }
  process.exit(missing.length ? 1 : 0);
}
