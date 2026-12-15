# 诗云宇宙

> 点亮三千年的诗人星空

简体中文 | [English](README.en.md)

[![GitHub](https://img.shields.io/badge/GitHub-hc24%2Fpoetry--cloud-181717?logo=github&logoColor=white)](https://github.com/hc24/poetry-cloud)
[![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-f3d58a)](LICENSE)
[![H5](https://img.shields.io/badge/online-shi.zergen.cc-4c8bf5)](https://shi.zergen.cc/)

<div align="center">

### 微信扫码体验

<img src="brand/miniprogram-qrcode.png" alt="诗云宇宙小程序二维码" width="200" />

或者在电脑浏览器打开 **[shi.zergen.cc](https://shi.zergen.cc/)**（GitHub Pages，绑定了自定义域名；`hc24.github.io/poetry-cloud` 会跳过来）

</div>

中国古诗词的三维星图，原生微信小程序。每位诗人是一颗星，作品越多越大越亮；轻点一颗星，看诗人小传和他的诗作。

- 约 75.4 万首诗、约 2.87 万位诗人（v2 清单 753591 首、28721 位），覆盖先秦、汉魏、唐、五代、宋、元、明、清。
- 诗人名单、小传和一批名家精选内置在小程序里，打开即用、不需要联网；完整诗作按朝代分包，像离线地图一样下载到手机。

> **使用前须知**：原创代码采用非商业源码可用许可，仅供学习、研究与非商业使用，**禁止商业用途**；详见文末「许可与数据来源」。

## 功能

- **星图**：裸 WebGL 绘制全部诗人，单指旋转、双指缩放平移，点星看诗人卡片（小传、体裁分布、常写的字、字号籍贯、诗友、诗作）。
- **朝代与选本筛选**：顶栏下一条横向滑动的胶囊「全部 · 小学 · 初中 · 高中 · 先秦 … 清」，互斥单选。选朝代 = 只用这个朝代的诗人重新排布成一幅完整星云；选小学 / 初中 / 高中（部编版必背篇目）= 点亮入选诗人、压暗其他，诗人卡片里只列入选的诗，可「查看全部」。
- **搜索**：诗人名、字号（「东坡」找到苏轼，繁体也能搜）、诗题和词牌，可按朝代、体裁、格律、词牌、选本筛选；也能搜到 **选本**（唐诗三百首、宋词三百首……）和 **主题**（送别、思乡、边塞……），选中即在星图上点亮对应诗人。主题按题目关键词打标，精度优先、召回有限，规则见 [`docs/contracts.md`](docs/contracts.md) 第 15 节。
- **诗人关系连线**：点一颗诗人星，画出师、友、唱和、亲、僚、敌等淡淡的细弧线，卡片里有「诗友」一行。覆盖全库，目前约 4849 条边、3400 位诗人。
- **诗云模式**：致敬刘慈欣的《诗云》（不引用原文），把星图散成一片缓缓盘旋的汉字云，轻点一个字「从云里捞诗」。
- **每日诗云**：每天一颗「今日之星」，读过的诗人永久点亮，读满 10 / 30 / 100 首诗会解锁新的星云配色，连续活跃天数只画成星轨；每日游戏「真诗还是云诗」。进度只存在手机本地。
- **离线**：首次打开可选「只看诗人」（不联网）或「诗作都要看」（按需取回或下载整个朝代），之后完全离线阅读和搜索。

细节和接口约定见 [`docs/contracts.md`](docs/contracts.md)。

## 快速开始

只想先看看效果，可以扫上方二维码；想在本地跑，需要 Node 22（版本见 `.nvmrc`）。

```bash
npm ci
npm ci --prefix pipeline
npm run build:data    # 下载上游数据并构建，约 1.5 分钟（首次需先 npm run werneror，见下）
npm run verify        # 校验构建结果与包体积
npm test              # 契约、服务、页面、数据漂移测试
npm run doctor        # 检查小程序运行需要的文件
```

诗词数据不入库，所以 **clone 之后必须先构建一次**：先 `npm run werneror`（读取扩充数据，只需一次，占内存较多，可加 `NODE_OPTIONS=--max-old-space-size=8192`），再 `npm run build:data`。它生成 `miniprogram/data/`、`miniprogram/pkg-data/` 里的构建产物，以及 `dist/poetry/v2/` 下的构建产物。关系边、诗人小信息、选本与主题（`pkg-data/relations.js`、`poet-facts.js`、`collections.js`）已入库，拉取即有；`git pull && npm run doctor` 会逐个检查缺什么、怎么补。

### 在微信开发者工具里打开

1. 打开**仓库根目录**（`project.config.json` 已指向 `miniprogram/`）。没有 AppID 可以选游客模式；用自己的 AppID 时在开发者工具里改，**不要把真实 AppID 提交**（可以 `git update-index --skip-worktree project.config.json`）。
2. 不配置数据地址也能跑：星图、搜索、小传和内置名家精选都可用。

### 本地配置

小程序使用哪个数据服务地址不写在代码里，而是读取一个被 `.gitignore` 忽略的本地文件：

```bash
cp miniprogram/config.local.example.js miniprogram/config.local.js
# 把 POETRY_BASE_URL 改成数据服务地址，例如
#   http://<电脑局域网 IP>:4317/poetry   本机预览服务
```

没有这个文件时 `POETRY_BASE_URL` 为空：小程序不连接远程数据服务，`npm test`、`npm run doctor` 和构建照常通过。本机联调可以让它指向 `npm run web` 起的静态服务（`http://<电脑局域网 IP>:4317/poetry`，并在开发者工具「详情 → 本地设置」勾选「不校验合法域名」）。

### 浏览器访问（H5）

小程序同一套渲染引擎、解码器、搜索与选本服务，也能在电脑浏览器里跑，站点源码在 `web/`，静态托管在 GitHub Pages：

- 在线地址：<https://shi.zergen.cc/>（`main` 分支更新后由 `.github/workflows/deploy-pages.yml` 自动构建发布；GitHub Pages 默认域名 `hc24.github.io/poetry-cloud` 会 301 到自定义域名）
- 本地起服务：`npm run web` → <http://127.0.0.1:4317/>
- 打包出静态站点：`npm run build:web` → `web/dist`（会自动把 `dist/poetry/v2` 拷进去）

站点只发布 v2 数据；所有资源用相对路径（`document.baseURI`），因此项目站点挂在 `/poetry-cloud/` 子路径下也能用。Pages 的仓库设置里 Source 需要选 **GitHub Actions**。数据不入库，流水线现场跑 `werneror` + `build:data` 再打包，单次产物约 190MB。

## 数据管线

```mermaid
flowchart LR
  upstream["chinese-poetry + Werneror/Poetry（锁定 commit）"] --> pipeline["pipeline: 构建与校验"]
  pipeline --> mainPkg["主包: 搜索元数据"]
  pipeline --> subPkg["数据分包 pkg-data: 星表、小传、名家精选、关系、选本与主题"]
  pipeline --> dist["dist/poetry/v2: 离线包 + 单诗人文件 + manifest"]
```

| 阶段 | 说明 |
|---|---|
| `fetch` / `normalize` / `classify` / `aggregate` | 下载锁定提交的上游文件，统一为简体，判定体裁、格律、词牌，合并诗人（繁简、朝代族）、小传与别名 |
| `encode` / `build` | 编码星表、小传、离线包、单诗人文件，写出 `dist/poetry/v2/`、`miniprogram/data|pkg-data/*.js` 和 `manifests/v2.json` |
| `relations/`、`poet-facts`、`collections/` | 诗人关系边、诗人小信息、选本与主题，各自生成入库的 `pkg-data` 模块和报告 |
| `verify` | manifest、每个文件的大小和 sha256、抽样读回、包体积（主包 ≤ 600KB，数据分包 ≤ 1900KB） |

## 工作原理与体积

- **主包很小**：星的坐标、大小不存储，而是由名字哈希确定性推导；星表、小传等较大的数据放在没有页面的数据分包里，星图页打开时后台预下载，所有大块逻辑（朝代星图布局、选本与主题、关系线）都在分包里按需加载。
- **离线包**：每位诗人是一个独立的 zstd 帧，包头带按哈希排序的索引，读一位诗人只读他的那一段；包末带搜索目录用于离线搜诗题。大包按 2MB 分片用 Range 续传，完成后做 SHA-256 校验。
- **微信打包限制**：上传时只保留白名单后缀的文件，所以内置数据以 base64 字符串的 `.js` 模块入包。

| 内容 | 大小 |
|---|---|
| 小程序主包（代码 + 搜索元数据） | 约 535KB（上限 600KB） |
| 数据分包 | 约 1.78MB（上限 1.9MB） |
| 名家全作（240 位名家的 106826 首） | 13.3MB |
| 唐 / 宋 / 元 / 明 / 清 | 7.8 / 36.7 / 7.1 / 30.7 / 17.4MB |
| 单诗人文件（28721 个） | 合计 92.4MB |

手机本地上限 200MB，全部朝代下载完约 101MB。

## 目录结构

```
miniprogram/   小程序（miniprogramRoot）
  app.* config.js        入口与配置（数据地址来自被忽略的 config.local.js）
  config.local.example.js  数据地址本地配置模板（复制为 config.local.js）
  shared/ engine/ data/ services/ pages/ components/ vendor/ assets/ types/
  pkg-data/              数据分包：构建产物（stars、bios、famous-selected）、入库的数据模块与它们的库
pipeline/      数据构建与校验（Node），锁定上游提交；data/ 里是人工整理的关系与选本名单，reports/ 是构建报告
web/           H5 站点：页面、样式、主逻辑、打包脚本（build:web）与支持 Range 的本地静态服务（npm run web）
docs/          接口契约（contracts.md）与示例
test/          契约、服务、页面、数据漂移等测试
brand/         小程序头像和二维码（不在 miniprogram/ 里，不占主包体积）
manifests/     manifest 副本
```

## 测试

`npm test` 覆盖契约（编码、二进制布局、manifest Schema、「仓库里没有诗词数据」）、服务（本地 Range 服务器上的真实下载、续传、校验、搜索）、页面（用最小运行时加载每个页面和组件）、引擎与交互、数据基线（锁住每位诗人和每首诗的 id 与顺序）和入库数据的漂移（重新生成并逐字节比对）。CI（`.github/workflows/ci.yml`）每次 push 都会构建数据、校验并跑全部测试；`.github/workflows/deploy-pages.yml` 在 `main` 上重建数据、打包 `web/` 并发布到 GitHub Pages。

## 已知限制

- 无法在 CI 或沙箱里运行微信开发者工具和真机；真机帧率、同层渲染、文件系统行为和 WXS 手势需要在设备上确认。
- 格律只按句式判断，不校验平仄和押韵；诗作搜索只覆盖已下载的离线包和内置名家精选，不做全文检索。
- 主题标签只看题目关键词（边塞另有一条正文规则），召回很低；部编版必背名单不全。
- 小传来自上游数据，部分为文言原文。

## 声明

本项目是个人学习与技术交流作品，**仅供学习、研究与非商业使用**，与微信官方无关，小程序名称与图标仅用于展示。

作者：[hc24](https://github.com/hc24) · 仓库：[github.com/hc24/poetry-cloud](https://github.com/hc24/poetry-cloud) · 在线体验：[shi.zergen.cc](https://shi.zergen.cc/)

诗词数据均来自第三方公开数据集，权利归各自权利人所有，许可与署名见 [`NOTICE`](NOTICE)。如认为内容、署名或许可标注有误，欢迎通过 Issue 反馈；我会尽力处理，但不承诺响应时效。涉及许可兼容、专利或商标等法律问题请咨询专业律师，本文档不构成法律意见。

## 许可与数据来源

本仓库原创代码采用 [PolyForm Noncommercial License 1.0.0](LICENSE)：这是**非商业源码可用许可**（不是 OSI 认证的开源许可），允许学习、研究、修改、复制与非商业分发，**禁止商业用途**；分发时需随附许可条款（或官方链接）与 `Required Notice:` 声明。仓库所有方保留另行授予商业许可的权利。完整声明见 [`NOTICE`](NOTICE)。

许可证只覆盖原创代码；上游数据、派生构建产物和第三方依赖仍按各自条款分发，不受非商业限制：

- 诗词和小传来自 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)（MIT，Copyright (c) 2016 JackeyGao），锁定在 `pipeline/source.lock.json`；明、清、元、金、汉魏六朝的扩充作品来自 [Werneror/Poetry](https://github.com/Werneror/Poetry)（MIT，Copyright (c) 2018 Werner）。**诗词数据本身不入库**，构建时下载，派生构建产物按同样的 MIT 条款分发。
- 繁简转换用 OpenCC（Apache-2.0），zstd 解压用 fzstd（MIT）。
- 诗人关系数据综合四个没有非商业限制的来源：诗题挖掘（MIT）、本项目人工整理（[`pipeline/data/poet-relations.curated.json`](pipeline/data/poet-relations.curated.json)）、[literati-circle-graph](https://github.com/dora-ljh/literati-circle-graph)（MIT，许可文本见 `pipeline/data/LICENSE.literati-circle-graph`）、Wikidata（CC0）。
- 选本：唐诗三百首、宋词三百首、千家诗的篇目来自 chinese-poetry（MIT）；小学 / 初中 / 高中必背与古诗十九首据课标附录和教材手工整理，只收有把握的篇目、数量少于官方清单，来源与版本年份写在 `pipeline/data/collections/*.json`。不使用任何非商业许可的数据集。
