# 诗云宇宙

> 点亮三千年的诗人星空

中国古诗词的三维星图，原生微信小程序。每位诗人是一颗星，作品越多越大越亮；轻点一颗星，看诗人小传和他的全部诗作。

- 数据来自 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)：344991 首、13441 位诗人，覆盖先秦、汉魏、唐、五代、宋、元、清。繁简异写的同一诗人已合并（如「陸游」和「陆游」）。
- **诗人数据内置在小程序里**：星图、名字、字号、小传打开即用，不需要联网。
- **诗作放在你自己的静态服务器上**，按朝代分包，像地图 App 的离线城市包一样下载到手机，之后完全离线阅读和搜索。服务器只需要 nginx，不需要数据库，也不需要服务端代码。
- 首次打开可以选择「只看诗人」（不联网）或「诗作都要看」（按需取回，或下载整个朝代）。
- 每日游戏「真诗还是云诗」：每天 5 题，两句同形的诗里找出真诗，另一句是用语料字词拼成的「云句」；星图页底部星坞的「真诗还是云诗」进入，成绩记入本地进度，可分享。
- 搜索：诗人名字和字号（输入「东坡」找到苏轼，繁体也能搜），诗题和词牌；可按朝代、体裁（诗、词、曲、诗经、楚辞）、格律（五绝、七律等）、词牌、选本（唐诗三百首、宋词三百首）筛选，不输入关键词就是分类浏览。

## 快速开始

需要 Node 22（版本见 `.nvmrc`）。

```bash
npm ci
npm ci --prefix pipeline
npm run build:data    # 下载上游数据并构建，约 35 秒
npm run verify        # 校验构建结果
npm test              # 契约、服务、页面测试
```

诗词数据不入库，所以 **clone 之后必须先跑一次 `npm run build:data`**，它会生成 `miniprogram/data/stars.js`、`search-meta.js`、`miniprogram/pkg-data/bios.js`、`famous-selected.js` 和服务器目录 `dist/poetry/v1/`。诗人关系数据 `pkg-data/relations.js` 和诗人小信息 `pkg-data/poet-facts.js` 已经入库，不需要构建（见下一节）；`build:data` 会顺带重算 `poet-facts.js`，并按朝代打印覆盖率。

### 拉取（git pull）之后需要做什么

一句话：`git pull && npm run doctor`。`doctor` 逐个检查小程序运行需要的文件，缺什么、怎么补会直接告诉你，并打印开发版/体验版真机星图左下角应显示的指纹。

| 文件 | 来源 | 拉取后 |
|---|---|---|
| `miniprogram/pkg-data/relations.js`（关系边，约 4KB）、`relations-lib.js`、`view-layout.js`、`poet-facts.js`（体裁分布、常写字、字号籍贯，约 145KB）、`poet-facts-lib.js` | **已入库** | 拉取即有，不需要构建；`npm run doctor` 会检查它们都在 |
| `miniprogram/data/stars.js`、`search-meta.js`，`miniprogram/pkg-data/bios.js`、`famous-selected.js` | 构建产物（来自上游诗词，按许可和体积不入库） | 第一次 clone 后跑 `npm ci && npm ci --prefix pipeline && npm run build:data`；之后只在 `pipeline/source.lock.json` 或编码格式变了才需要重跑 |
| `dist/poetry/v1/`、`manifests/` | 构建产物 | 只有部署诗库服务器时需要 |

关系边由 `npm run build:relations`（或 `npm run build:data`）从人工整理文件、排除清单和诗题挖掘重新生成并**提交**；`npm test` 会检查入库的 `relations.js` 与重新生成的结果逐字节一致，改了输入忘记重新生成会测试失败。构建不会删除它。

诊断**默认关闭**（任何版本都一样）：不再弹「关系:…」提示，星图左下角没有指纹，诗人卡片没有「诗友」一行时也不会出灰色小字；`console` 日志照常写。需要排查时打开开关（比如在连着手机的调试控制台里执行）：`wx.setStorageSync('shiyun:debug:v1', 'on')`，打开后点诗人会弹「关系:…」提示（ok、无边、缺少 `pkg-data/relations.js`、setLinks 异常、GL 错误……），星图左下角出现很小的指纹 `build r7 · rel 835#2a4b93`（代码修订号、边数和数据哈希，应与 `npm run doctor` 打印的一致），卡片里没有「诗友」一行时用灰色小字说明原因。关掉：`wx.setStorageSync('shiyun:debug:v1', 'off')` 或删掉这个键。只有恰好是 `'on'` 才算打开。

### 在微信开发者工具里打开

1. 用开发者工具打开**仓库根目录**（`project.config.json` 已指向 `miniprogram/`），没有 AppID 可以选游客模式。
2. 不配置服务器也能跑：星图、搜索诗人、小传，以及内置的 865 首名家精选都可用。
3. 想连诗库：在本机运行 `HOST=0.0.0.0 npm run preview`（会同时提供 `dist/poetry` 静态目录，支持 Range），把 `miniprogram/config.js` 的 `POETRY_BASE_URL` 设为 `http://<电脑局域网 IP>:4317/poetry`，并在开发者工具「详情 → 本地设置」勾选「不校验合法域名」。手机预览时手机和电脑需在同一局域网。

### 浏览器预览

```bash
npm run preview       # http://127.0.0.1:4317/
```

预览页直接运行小程序的渲染引擎、解码器和搜索服务（esbuild 打包），用来在电脑上看星图效果、点星读诗、试搜索。它不是产品的一部分。

## 发布

1. **诗作数据 → 你的服务器**：`deploy/sync.sh` 用 rsync 上传 `dist/poetry/`，最后才替换 `manifest.json`；也可以在 GitHub Actions 手动触发 `deploy-data`。nginx 配置、密钥清单和上线复核见 [`deploy/README.md`](deploy/README.md)。
2. **小程序后台**：域名需 ICP 备案、HTTPS（TLS 1.2+，iOS 不接受自签名证书），加入 **request** 和 **downloadFile** 两类合法域名；然后确认 `config.js` 的 `POETRY_BASE_URL`（当前为 `https://do3x.com/poetry`，填 `''` 则不连服务器）。给 do3x.com 上传数据的通俗步骤见 [`deploy/UPLOAD.md`](deploy/UPLOAD.md)。
3. **小程序代码**：用微信开发者工具上传。

数据更新时（例如升级上游 commit），`DATA_VERSION` 加一、发布到新目录 `v2/`、同时发布新版小程序；旧目录不改不删。

## 工作原理

```mermaid
flowchart LR
  upstream["chinese-poetry 锁定 commit"] --> pipeline["pipeline: 构建与校验"]
  pipeline --> mainPkg["主包 data: 星图名单 55KB + 搜索元数据 62KB"]
  pipeline --> subPkg["数据分包 pkg-data: 小传 + 名家精选 + 诗人关系"]
  pipeline --> dist["dist/poetry/v1: 离线包 + 单诗人文件 + manifest"]
  dist --> server["你的 nginx"]
  server -->|"downloadFile / Range 分片"| phone["手机本地 USER_DATA_PATH"]
  phone -->|"fs 按偏移读取一位诗人"| sheet["诗人卡片"]
```

- **星图**：裸 WebGL，13441 颗星一次绘制（加 6000 粒星尘），CPU 投影拾取，单指旋转、双指缩放平移；帧率不足时自动只画最亮的 4000 颗并关闭闪烁。
- **主包很小**：主包约 300KB（代码 + 数据）。星的坐标、大小不存储，而是由名字哈希确定性推导；小传等较大的数据放在没有页面的分包里，星图页打开时后台预下载。
- **离线包**：每位诗人是一个独立的 zstd 帧，包头带按哈希排序的索引；读一位诗人只读他的那一段字节，宋代 36MB 的包也不需要整个读进内存。包末尾带一个搜索目录（catalog），用于离线搜诗题和分类浏览。
- **下载**：小于 5MB 的包整个下载；大包按 2MB 分片用 Range 续传，可暂停，杀进程后重进能从断点继续；完成后做 SHA-256 校验。
- **微信打包限制**：上传时只保留白名单后缀的文件，所以内置数据以 base64 字符串的 `.js` 模块入包。

各模块之间的格式与接口定义在 [`docs/contracts.md`](docs/contracts.md)。

## 体积

| 内容 | 大小 |
|---|---|
| 小程序主包（代码 + 星图名单 + 搜索元数据） | 约 300KB |
| 数据分包（全部 11388 条小传 + 名家精选 865 首） | 约 1.2MB |
| 名家全作（240 位名家的 104414 首） | 13.2MB |
| 唐 / 宋 / 元 | 7.8MB / 35.8MB / 2.1MB |
| 先秦、汉魏、五代、清 | 合计约 0.2MB |
| 单诗人文件（13441 个，中位数几百字节） | 合计 41.9MB |

手机本地上限 200MB，全部朝代下载完约 46MB。

## 小程序头像

头像文件在 [`brand/`](brand/)：`avatar-1024.png`（1024×1024，约 1.6MB）、`avatar-512.png`、`avatar-144.png`，都是正方形 PNG，小于 2MB。主体（「诗」字和轨道）在圆形裁切的 84% 半径以内，圆形显示不会切到；`brand/avatar-circle-preview.png` 是不同尺寸、深浅底色下的圆形预览。上传方式：小程序后台（mp.weixin.qq.com）→ 设置 → 基本设置 → 头像，上传 `avatar-1024.png`（或 512 的那份）。

## 目录

```
miniprogram/
  app.js app.json app.wxss config.js   入口与配置（POETRY_BASE_URL 等）
  shared/      两端共用：常量与编码、二进制布局、星图布局、UTF-8、SHA-256；小程序侧的 topbar（胶囊定位）、share（分享卡片）、countup（数字滚动）
  types/       接口类型（contracts.d.ts）与运行时声明
  data/        内置数据读取（index.js、loader.js）；构建产物 stars.js、search-meta.js
  pkg-data/    数据分包；构建产物 bios.js、famous-selected.js；入库的 poet-facts.js（诗人小信息）、poet-facts-lib.js（它的解码与展示）、relations.js（关系边）、relations-lib.js（关系数据的解码与线的几何）、view-layout.js（按朝代排布星图的算法）
  assets/      图标和分享封面
  vendor/      fzstd（zstd 解压）
  engine/      星图渲染引擎（不依赖 wx，可在浏览器运行）
  services/    offlineStore 离线包与缓存、search 搜索、settings 设置、progress 本地进度（点亮、连续天数、皮肤、游戏统计）、daily 每日之星、gameCore / gameData 每日游戏
  pages/       galaxy 星图、search 搜索、offline 离线诗库与设置、game 每日游戏「真诗还是云诗」
  components/  poet-sheet 诗人卡片、offline-card 离线包卡片、dynasty-filter 朝代胶囊条
brand/         小程序头像（不在 miniprogram/ 里，不占主包体积）：`avatar-1024.png`、`avatar-512.png`、`avatar-144.png`（正方形 PNG，均小于 2MB）和圆形裁切预览 `avatar-circle-preview.png`
pipeline/      数据构建与校验（Node），锁定上游 commit
deploy/        nginx 配置、上传脚本、上线复核
preview/       浏览器预览与支持 Range 的静态服务器
manifests/     已发布版本的 manifest 副本
test/          契约、服务（端到端下载与搜索）、页面测试
docs/          接口契约与示例
```

## 测试

`npm test` 包含三组：

- **契约**：编码、二进制布局、星图布局、manifest Schema，以及「仓库里没有诗词数据」的检查。不需要构建数据。
- **服务**：在本地起一个支持 Range 的服务器，用 Node 实现的 `wx` 接口跑真实下载——小包整包下载、大包分片、暂停后「重启」续传、服务器不支持 Range 时的退化、校验失败、单诗人缓存、搜索与筛选。
- **页面**：用一个最小的小程序运行时加载每个页面和组件，检查 WXML 里绑定的事件都有实现，并驱动搜索、诗人卡片、离线诗库的主要流程。
- **交互与配置**：在 Node 里执行两个 WXS 模块（卡片拖拽、搜索标签指示条）、胶囊布局和分享卡片；`test/progress.test.mjs`（连续天数边界、皮肤解锁、里程碑）、`test/daily.test.mjs`（每日之星的确定性、诗签绘制、星轨与皮肤）、`test/engine-light.test.mjs`（点亮与皮肤的引擎接口，用假 WebGL 上下文）；`test/dock.test.mjs`（星坞引导、提示小点状态）、`test/countup.test.mjs` 覆盖数字滚动的插值、格式化、定时器和组件；`test/dynasty-filter.test.mjs`（朝代星图：引擎的淡入淡出、布局飞行与拾取、诗云模式下的挂起，布局算法，选择规则与保存，胶囊条在各种手机上的位置、页面联动、顶部计数滚动和进度面板图例）；`test/app-config.test.mjs` 检查 app.json 的页面、分包、preloadRule 和包体积。

CI（`.github/workflows/ci.yml`）每次 push 都会构建数据、校验并跑全部测试。

## 诗云模式

致敬刘慈欣的《诗云》（不引用原文）。星图页胶囊下方的小图标可以把星图散成一片缓缓盘旋的汉字云（汉字取自语料里频率最高的 256 个），诗人星留作更亮的核；再点一下聚拢回星图。顶部的计数显示五言绝句总数的数量级和你读过的首数。字形用一张 1024 的图集由 GPU 点精灵绘制，粒子上限 4000，帧率不足时自动降到 2500、1200。浏览器预览里按 C 键也能切换。

在诗云模式里轻点一个字，可以「从云里捞诗」：这个字会放大发光、邻近的字让开，浮现一联带它的真诗（取自内置的名家精选，同一个字再点会换另一联），上下滑动可以翻看这个字的更多诗句（每滑到新的一句轻震一下，可在收藏面板里关），可以收藏、去看这位诗人、分享；最近捞到的五句还能合成一张卡片分享。每停留看过的一首都会计入「你已读过 N 首」。

## 按朝代看星图

星图页顶栏下方有一条横向可滑动的朝代胶囊（全部 · 先秦 · 汉魏 · 唐 · 五代 · 宋 · 元 · 清），默认全部。选一个朝代，星图就只用这个朝代的诗人**重新排布成一幅铺满整片星空的完整星云**（旋臂、核心、长尾），像一个独立的小宇宙；再点别的朝代是把它的诗人并进来，多选时合并成一幅，点「全部」「回到全部」回到全景。切换时星在 GPU 上从旧位置飞到新位置，其他朝代淡出，相机同步缓动到合适的视角，碰一下屏幕就中断；顶部的「N 位诗人 · M 首」也跟着变，并从当前数字平滑滚到新值。排布算法是运行时确定性的（按诗人 id 哈希、作品数排名；数据里没有朝代内分期，不虚构），放在数据子包里按需加载，不占主包。进度面板里的朝代图例是同一份选择的第二个入口。选择保存在 `shiyun:filter:v1`；诗云模式里仍显示整片天空，退出后飞回所选星图。搜索、深链、每日之星、从云里捞到的诗要打开不在当前星图里的诗人时，会自动把他的朝代并进来。细节与「朝代星图 / 朝代亮度 / 星云皮肤」三者的关系见 docs/contracts.md 第 9、11 节。

## 每日诗云

全部只存在手机本地（`shiyun:progress:v1`、`shiyun:daily:v1`），没有服务器。星图页每天自动展示一次「今日之星」（所有人同一天看到同一颗），读过的诗人会永久点亮，连续活跃天数会画成星轨并解锁新的星云配色，底部居中的星坞放着今日之星、我的星图、真诗还是云诗三个入口（前 3 次启动有名称和脉冲引导，带提示小点）。细节见 docs/contracts.md 的 10.4、10.5 和第 11 节。

## 已知限制

- 无法在本环境运行微信开发者工具和真机；真机帧率、同层渲染与文件系统行为需要在设备上确认，WXS 手势（卡片拖拽、搜索标签跟手）、分享卡片和胶囊对齐也只在 Node 里做了逻辑测试。
- 格律只按句式判断（几句、每句几字），不校验平仄和押韵；超过 8 句的统一称「长篇」。
- 诗作搜索只覆盖已下载的离线包和内置名家精选，不做全文检索。
- 小传来自上游数据，部分为文言原文。

## 诗人关系连线

点一颗诗人星，星图上会从它向有关系的诗人星画出淡淡的细弧线（诗云模式里不显示，朝代筛选掉的诗人也不画），诗人卡片里有「诗友」一行，点芯片飞到那位诗人。第一版只覆盖热门诗人：诗作数量前 500 的诗人加全部名家，约 840 条边，类型有师、友、唱和、亲、僚、敌。

诗人小信息（`miniprogram/pkg-data/poet-facts.js`，约 145KB，在数据分包里）**入库**：诗人卡片半屏档以上的「诗作排名、体裁分布条、常写的字、字号籍贯」。排名在运行时由星表算，不占数据；其余只用 chinese-poetry 的 8 个文集由 `pipeline/src/poet-facts.mjs` 计算，规则见 `docs/contracts.md` 第 14 节。改了规则或升了 `DATA_VERSION` 后跑 `npm run build:data` 重新生成并提交（`npm test` 会核对它与星表的诗人数、各体裁数之和）。

关系数据（`miniprogram/pkg-data/relations.js`，约 4KB，在数据分包里，不占主包）**入库**，拉取即有。`npm run build:data` 会一并重算它，也可以只重算：`npm run build:relations`，会打印每个来源的条数、各类型条数和核心诗人里没有任何边的人数；结果没变时文件不会有差异。

数据来源和许可（都没有非商业限制）：

| 来源 | 内容 | 许可 |
|---|---|---|
| 我们自己的诗题 | 「寄X」「和X」「次韵X」「挽X」「赠X」等，姓+字或全名匹配，单独字号只认白名单 | chinese-poetry 的 MIT，挖掘结果归本项目 |
| 人工整理 | [`pipeline/data/poet-relations.curated.json`](pipeline/data/poet-relations.curated.json)：名家之间的著名关系，每条有类型和简短依据，**欢迎审核修改** | 本项目 |
| literati-circle-graph | 宋代诗人 113 位的往来关系（只取诗人对和计数） | MIT，© 2026 dora-ljh，见 [`pipeline/data/LICENSE.literati-circle-graph`](pipeline/data/LICENSE.literati-circle-graph) |
| Wikidata | 师承、亲属、重要关系人 | CC0 |

自动来源里已知的误报（后人追和仰慕、同名异人、传说）记在 [`pipeline/data/poet-relations.exclude.json`](pipeline/data/poet-relations.exclude.json)，构建时丢弃。

改人工整理文件后跑 `npm run build:relations` 看报告，`npm test` 会检查格式（类型、依据、重复、人名是否都在数据里）。格式、规则、渲染约定见 [`docs/contracts.md`](docs/contracts.md) 第 13 节。

## 数据与许可

诗词与小传来自 chinese-poetry（MIT 许可），详见 [`NOTICE`](NOTICE)。诗词数据本身不存放在本仓库。诗人关系数据的来源和许可见上一节和 [`NOTICE`](NOTICE)。
