# 诗云宇宙

中国古诗词的三维星图，原生微信小程序。每位诗人是一颗星，作品越多越大越亮；点一颗星看诗人小传和他的诗。

- 数据来自 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)：约 34.5 万首、1.34 万位诗人，唐、宋、五代、元、先秦、汉魏、清。
- 诗人数据（坐标、名字、小传）预压缩后内置在小程序主包里，打开就能看星图。
- 诗作按朝代分类，放在你自己的静态文件服务器上（不用数据库、不用服务端代码），按「地图离线包」的方式下载到手机后可以完全离线阅读和搜索。

**当前状态：第 1 步，骨架与接口契约。** 业务功能还没有实现，下面五路可以并行开工。

## 快速开始

```bash
npm ci
npm test          # 契约自检
npm run typecheck # 用 miniprogram/types/contracts.d.ts 检查 JS
```

在微信开发者工具里打开仓库根目录（`project.config.json` 指向 `miniprogram/`），可以用游客 AppID。数据构建（`npm run build:data`）由 a 路实现后才可用；之后每次 clone 都要先跑一次，因为诗词数据不入库。

## 接口契约

**先读 [`docs/contracts.md`](docs/contracts.md)。** 五路之间只通过契约协作：

| 契约 | 文件 |
|---|---|
| 枚举与编码（朝代、体裁、格律、标记位、存储键） | [`miniprogram/shared/constants.js`](miniprogram/shared/constants.js) |
| 二进制布局（stars、bios、离线包、catalog 的偏移计算） | [`miniprogram/shared/formats.js`](miniprogram/shared/formats.js) |
| 全部类型：数据结构、引擎 API、离线与搜索服务、组件属性与事件 | [`miniprogram/types/contracts.d.ts`](miniprogram/types/contracts.d.ts) |
| manifest JSON Schema 与示例 | [`pipeline/schema/manifest.schema.json`](pipeline/schema/manifest.schema.json)、[`docs/examples/manifest.example.json`](docs/examples/manifest.example.json) |

改契约要单独提交（提交信息以 `contract:` 开头）并通知受影响的路，`npm test` 必须保持通过。

## 目录

```
miniprogram/
  app.js app.json app.wxss config.js   入口与配置（POETRY_BASE_URL 等）
  shared/      契约代码：constants.js、formats.js（两端共用，pipeline 也引用）
  types/       contracts.d.ts
  data/        内置数据（构建产物，不入库）+ loader.js 解码函数
  vendor/      第三方库（fzstd）
  engine/      星图渲染引擎，平台无关
  services/    offlineStore.js 离线包与缓存、search.js 搜索
  pages/       galaxy 星图、search 搜索、offline 离线诗库与设置
  components/  poet-sheet 诗人卡片、poem-item 诗作条目、offline-card 离线包卡片
pipeline/      数据构建（Node），产出 dist/poetry/v1/（不入库）
  source.lock.json  锁定的上游 commit
  schema/      manifest JSON Schema
deploy/        nginx 配置、上传脚本
manifests/     已发布版本的 manifest 副本
.github/workflows/  CI
docs/          契约与示例
test/          契约自检测试
```

## 五路并行分工

每一路只改自己负责的目录。需要别人的东西时，按契约写一个本地假实现（mock）先开发，不要等。

### a. pipeline 数据构建

- **负责目录**：`pipeline/`、`miniprogram/data/loader.js`、`miniprogram/vendor/`、`manifests/v*.json`
- **输入**：`pipeline/source.lock.json` 锁定的 chinese-poetry 原始 JSON。
- **输出**：
  - `dist/poetry/v1/`：`manifest.json`、`embedded/`、`packs/`（含 catalog 段）、`poets/{朝代}/{poetId}.zst`
  - 复制到 `miniprogram/data/`：`stars.bin.zst`、`bios.bin.zst`、`search-meta.json.zst`、`famous-selected.bin`
  - `miniprogram/data/loader.js` 的全部解码函数（纯函数，供 b、c、d 使用）和 `miniprogram/vendor/fzstd.js`
  - 一个**小样本数据集**（例如每个朝代取前 20 位诗人），给其他路做本地联调
- **验收**：
  - `npm run build:data && npm run verify` 全部通过，检查项见 [`pipeline/README.md`](pipeline/README.md)
  - 同一 commit 构建两次，输出 sha256 完全相同
  - manifest 通过 JSON Schema；主包内置数据合计不超过 1.1MB
  - 繁简变体已合并（陆游、苏轼各只有一颗星），诗人数约 13440

### b. 星图渲染引擎 engine

- **负责目录**：`miniprogram/engine/`、`preview/`（浏览器预览页，新建）
- **输入**：`StarsData`（契约第 2 节）、`EngineHost`。a 路数据就绪前用随机生成的 `StarsData` 开发。
- **输出**：`createEngine(host, options)`，实现 `Engine` 接口的全部方法和事件（契约第 9 节）。
- **验收**：
  - 目录内没有 `wx`、`window`、`document`；同一份代码在 `preview/` 的浏览器页面里能跑
  - 13440 颗星一次 draw call；中端手机 60fps 目标，低于 45fps 自动降级并发出 `fps` 事件
  - 拾取在 CPU 上完成，单次不超过 3ms，12 像素命中半径
  - 单指旋转、双指缩放平移、短按 `tap`；`flyTo` 被触摸打断时 resolve
  - `dispose` 后释放全部 GL 资源

### c. 小程序页面与组件

- **负责目录**：`miniprogram/pages/`、`miniprogram/components/`、`miniprogram/app.*`
- **输入**：`Engine`、`OfflineStore`、`SearchService` 接口（契约第 9、10 节）。在它们就绪前，用按契约写的假实现开发。
- **输出**：星图页（canvas 同层渲染、DPR 封顶、触摸转发、选中态、下载状态高亮）、诗人卡片（小传、作品数、诗作列表、点击展开全文）、搜索页（诗人和诗作两个页签、朝代/体裁/格律/词牌筛选、空关键词浏览、分页）、离线诗库与设置页（包列表、进度、暂停、删除、模式切换、首次启动的模式选择）。
- **验收**：
  - 页面之间的数据流完全按契约第 11 节（EventChannel `openPoet`、卡片属性与事件、`dynastymask` 订阅）
  - 空状态、加载中、出错（无服务器、无网络、校验失败）都有对应界面
  - `poets` 模式下没有任何网络请求
  - 在微信开发者工具和至少一台 iOS、一台 Android 真机上走通：点星、看诗、搜索、下载

### d. 离线包下载、本地缓存与搜索

- **负责目录**：`miniprogram/services/`
- **输入**：manifest 与服务器目录（契约第 7 节）、离线包与 catalog 格式（第 5 节）、`loader.js` 解码函数、`search-meta`（第 4 节）。
- **输出**：`OfflineStore` 与 `SearchService` 的完整实现（契约第 8、10 节）。
- **验收**：
  - 小包用 `downloadFile`，大包用 Range 分片续传；杀进程后重进能从断点继续；服务器不支持 Range 时自动整包下载
  - sha256 校验失败会删除文件并报 `CHECKSUM`；超出配额报 `QUOTA`
  - 读取一位诗人只读他的 frame（`fs.read` 按偏移），不把整个包读进内存
  - 搜索用例：「东坡」「蘇軾」命中苏轼，「静夜思」命中李白，「唐 / 七言绝句」「宋 / 水调歌头」数量与 catalog 一致，只装名家精选时结果只来自该包
  - 用 a 路的小样本数据集加本地静态服务器（`python3 -m http.server`）跑通全部流程

### e. 部署与 CI

- **负责目录**：`deploy/`、`.github/workflows/`
- **输入**：`dist/poetry/`（a 路产出）、服务器信息（GitHub Secrets）。
- **输出**：`deploy/nginx.conf`、`deploy/sync.sh`、`.github/workflows/deploy-data.yml`，以及扩展后的 `ci.yml`。具体要求见 [`deploy/README.md`](deploy/README.md)。
- **验收**：
  - nginx 对 `.bin` 返回 206、关闭 gzip、缓存头正确（用 curl 验证）
  - `sync.sh` 最后上传 manifest，失败可重跑，不删除已发布的版本目录
  - `deploy-data.yml` 只能手动触发，密钥全部来自 Secrets，上线后复核线上 sha256
  - push 时 CI 跑 typecheck 和契约测试

## 发布流程

1. a 路构建：`npm run build:data && npm run verify`。
2. 上传服务器：默认手动执行 `deploy/sync.sh`；也可以在 GitHub Actions 里手动触发 `deploy-data`。
3. 小程序：用微信开发者工具上传代码，在小程序后台把服务器域名加入 request 和 downloadFile 合法域名。

## 仓库规则

- **诗词数据不入库**：`dist/`、`pipeline/.cache/`、`miniprogram/data/` 下的数据文件、任何 `.bin` / `.zst` 都被 `.gitignore` 排除，契约测试也会检查。
- 不入库的还有：`project.private.config.json`、AppSecret、SSH 私钥。密钥放 GitHub Secrets。
- 数据来源与许可见 [`NOTICE`](NOTICE)。
