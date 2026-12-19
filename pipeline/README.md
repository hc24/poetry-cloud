# pipeline：数据构建

把 chinese-poetry 原始 JSON 构建成小程序内置数据、服务器静态目录和 manifest。格式全部以 [`docs/contracts.md`](../docs/contracts.md) 为准；编码、偏移和星图布局从 [`src/contracts.mjs`](src/contracts.mjs) 引入与小程序共用的模块，不另存副本。

```bash
npm ci --prefix pipeline     # 一次
npm run build:data           # 约 35 秒（下载约 2 秒，之后走缓存）
npm run verify               # 约 1 秒
```

## 阶段

| 文件 | 输入 | 输出 |
|---|---|---|
| `fetch.mjs` | `source.lock.json` | `.cache/raw/<commit>/`：按锁定 commit 下载 356 个文件（147MB），已有文件跳过 |
| `normalize.mjs` | 原始文件 | 344991 首统一结构的诗作（简体），按文集→文件→记录顺序编号 |
| `classify.mjs` | 诗作 | 体裁、格律（按句式）、词牌（规则见契约第 6 节） |
| `aggregate.mjs` + `aliases.mjs` | 诗作、作者文件 | 13441 位诗人：繁简合并、朝代、名家标记、小传、字号别名 |
| `encode.mjs` | 以上 | stars / bios / 诗人 frame / 离线包 / catalog 的二进制编码 |
| `build.mjs` | 以上 | `dist/poetry/v1/`、`miniprogram/data/*.js`、`miniprogram/pkg-data/*.js`、`manifests/v1.json` |
| `relations/` + `data/` | 诗人（含全部诗题）、人工整理、两个许可宽松的快照 | `miniprogram/pkg-data/relations.js`；`npm run relations` 只重算它并打印报告；来源与规则见契约第 13 节，快照由 `scripts/extract-literati.mjs`、`npm run relations:wikidata` 重新生成 |
| `collections/` + `data/collections/` | 诗人（含全部诗题和诗句）、选本名单 | `miniprogram/pkg-data/collections.js`、`reports/collections.json`、`reports/collections-themes.md`；`npm run collections` 只重算它们；规则与来源见契约第 15 节，上游名单由 `npm run collections:extract` 重新生成 |
| `verify.mjs` | `dist/` | 见下 |
| `cloud-chars.mjs` | 语料 | `npm run build:cloud-chars`：统计频率最高的 256 个汉字，写入 `miniprogram/shared/cloud-chars.js`（入库；只在 `source.lock.json` 变化时需要重新生成） |

星图坐标、星等和闪烁种子不在 pipeline 里算，而是由 [`miniprogram/shared/layout.js`](../miniprogram/shared/layout.js) 在客户端从名字和作品数推导，所以 stars 只有约 55KB。

## 校验（verify）

- manifest 通过 JSON Schema，且与 `manifests/v1.json` 一致；每个文件的大小和 sha256 与 manifest 一致。
- 诗作 344991 首、诗人 13441 位；`poetIdHash` 无重复；陆游、苏轼、李白、杜甫各只有一颗星。
- 小传标记与小传内容一致；别名「东坡」指向苏轼。
- 每个包：头部与 manifest 一致、索引按哈希排序、catalog 一首一条；随机抽 50 位诗人按偏移读回、解压，与 stars 和 catalog 对照；单诗人文件与包内 frame 逐字节相同。
- 格律分布与规划时实测一致（七言绝句 83434、七言律诗 68587、五言律诗 60573、五言绝句 17137、四言 4989）。
- 主包（代码加数据）不超过 600KB，数据分包不超过 1900KB（微信上限各 2MB）。

同一 commit、同一 Node 版本（`.nvmrc`）构建两次，13454 个输出文件逐字节相同。
