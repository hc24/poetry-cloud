# pipeline（a 路：数据构建）

把 chinese-poetry 原始 JSON 构建成主包内置数据、服务器静态目录和 manifest。格式全部以 [`docs/contracts.md`](../docs/contracts.md) 为准，编码和偏移从 `src/contracts.mjs` 引入，不要自己复制常量。

## 阶段

| 阶段 | 输入 | 输出 |
|---|---|---|
| fetch | `source.lock.json` | `.cache/raw/`（按锁定 commit 下载，可断点续传） |
| normalize | `.cache/raw/` | 统一的诗作记录：文集、朝代、体裁、标题、词牌、段落、tags，全部转简体 |
| aggregate | 诗作记录、authors 文件 | 诗人列表：身份键、poetId、朝代、作品数、名家标记、小传、字号别名 |
| classify | 诗作记录 | 每首的 genre、form、cipaiId、flags（规则见契约第 6 节） |
| layout | 诗人列表 | 每位诗人的坐标、尺寸、种子（确定性） |
| pack-embedded | 以上 | `dist/poetry/v1/embedded/`：`stars.bin.zst`、`bios.bin.zst`、`search-meta.json.zst` |
| pack-poems | 以上 | `dist/poetry/v1/packs/**.bin`（含 catalog 段）、`dist/poetry/v1/poets/**.zst` |
| publish | 以上 | `dist/poetry/v1/manifest.json`、复制内置文件到 `miniprogram/data/`、复制 manifest 到 `manifests/v1.json` |

`npm run build:data`（根目录）跑完全部阶段；`npm run verify` 跑校验。

## 校验（verify）

- 诗作总数、诗人总数与上一次构建一致（预期 344991 / 13440 量级，差异要能解释）。
- 同一 commit 构建两次，所有输出 sha256 相同。
- 每个包随机抽 50 位诗人：按索引偏移读回、解压，与原始数据逐首比对。
- 单诗人文件与朝代包里对应 frame 逐字节相同，大小等于 `stars.frameBytes`。
- catalog 每条 ref 都能定位到真实诗作。
- 格律分布与规划时的实测一致：七言绝句 83436、七言律诗 68590、五言律诗 60573、五言绝句 17134、四言 4986（同一 commit 下应完全相同）。
- manifest 通过 `schema/manifest.schema.json`，所有 sha256 与文件一致。
- 主包内置文件合计不超过 1.1MB。
