# 诗云宇宙 接口契约

应用名「诗云宇宙」，口号「点亮三千年的诗人星空」。

本文件是五路并行开发之间的唯一约定。每一路只依赖这里写明的格式和接口，不需要读别人的代码。

契约在代码里的对应物：

| 内容 | 文件 |
|---|---|
| 枚举、编码、存储键 | [`miniprogram/shared/constants.js`](../miniprogram/shared/constants.js) |
| 二进制布局（偏移计算函数） | [`miniprogram/shared/formats.js`](../miniprogram/shared/formats.js) |
| 全部 TypeScript 类型（数据结构、引擎 API、服务 API、组件事件） | [`miniprogram/types/contracts.d.ts`](../miniprogram/types/contracts.d.ts) |
| manifest JSON Schema | [`pipeline/schema/manifest.schema.json`](../pipeline/schema/manifest.schema.json) |
| manifest 示例（被测试校验） | [`docs/examples/manifest.example.json`](examples/manifest.example.json) |
| 契约自检测试 | [`test/contracts.test.mjs`](../test/contracts.test.mjs) |

文字和代码冲突时以代码为准，并且要把文字改正。

---

## 0. 通用约定

- 整数一律**小端序**；文本一律 **UTF-8**；每个 typed array 段都从 **4 字节对齐**的位置开始。
- 所有文字（诗人名、诗题、正文、小传）在构建期统一**转成简体**（OpenCC t2s）。客户端不做繁简转换，只对搜索输入做单字繁转简。
- **dataVersion**：一次完整数据构建的版本号，当前为 `2`（`constants.DATA_VERSION`）。主包里的内置数据、服务器上的 `v{dataVersion}/` 目录、本地缓存目录三者的 dataVersion 必须一致，否则客户端拒绝读取（错误码 `VERSION`）。数据有任何变化都要升版本、发新目录、同时发新版小程序，旧目录不改不删。
- **formatVersion**：单个文件格式的版本，写在各文件头里（`formats.FORMAT_VERSION`）。读取方遇到不认识的版本直接报 `CORRUPT`。
- 压缩：zstd，固定压缩级别 19，每个 frame 独立、**带 content size**（解压前即可知道原始大小）。客户端用 fzstd 解压。
- **内置数据以 JS 模块形式入包**：微信上传代码包时只保留白名单后缀（json、png、wasm 等），`.bin` / `.zst` 会被静默丢弃。所以 pipeline 把每个内置文件写成 `module.exports = "<base64>"` 的 `.js`，客户端 base64 解码后再 zstd 解压。服务器上的 `embedded/*.zst` 是同样的字节，用于预览页和校验。
- **主包与数据分包**：主包只放 `data/search-meta.js`（约 83KB）；星表 `pkg-data/stars.js`、小传 `pkg-data/bios.js` 和内置名家精选包 `pkg-data/famous-selected.js`（合计约 1.37MB）放在纯数据分包 `pkg-data`（root 就是 `pkg-data`，没有 `name`；DevTools 要求分包至少有一个页面，所以放了一个不会被打开的占位页 `pkg-data/placeholder/index`），诗签绘图（`pkg-data/poster-draw.js`）、捞诗的字符索引（`pkg-data/fishing.js`）和卡片取景（`pkg-data/frame.js`）也在这个子包里，用到时才加载。用 `require.async` 加载。`app.json` 的 `preloadRule` 用 root `pkg-data` 引用它（不要用 name，开发者工具 2.02.x 按 root 匹配），星图页打开时预下载。读取入口统一是 [`miniprogram/data/index.js`](../miniprogram/data/index.js)：`loadStars()`、`getBios()`、`getSelectedPack()` 返回 Promise，`getStars()` 只在加载完成后返回星表（未完成时为 null），`getSearchMeta()` 同步。星表在 v2 从主包搬到 `pkg-data`：扩充后它翻了一倍（base64 约 164KB），主包预算 600KB 放不下了。`app.js` 启动即调用 `loadStars()`，星图页在 `status: 'loading'` 遮罩里等待，搜索页 `onLoad` 也先 await。

## 1. 标识符

| 名称 | 类型 | 稳定性 | 说明 |
|---|---|---|---|
| `poetIndex` | 整数 0..N-1 | 仅在同一 dataVersion 内 | `stars.bin` 的行号，所有数组的下标 |
| `poetId` | 7 位 base36 字符串 | 跨版本稳定 | 不透明 ID，用于 URL 和缓存文件名 |
| `poetIdHash` | u32 | 跨版本稳定 | 与 `poetId` 一一对应：`formats.poetIdFromHash` / `hashFromPoetId` |
| `poemIndex` | 整数 0..poemCount-1 | 仅在同一 dataVersion 内 | 该诗人**完整**诗作列表里的位置 |

- `poetIdHash` = FNV-1a 32 位哈希，输入为诗人身份键（归一化后的简体名，同名不同人时由 pipeline 追加消歧后缀）。客户端从不计算哈希，只做转换。
- 哈希冲突由 pipeline 检测并加后缀重算，客户端可以假设不冲突。
- 诗人排序（即 poetIndex 的顺序）：作品数降序，再按朝代编码升序，再按名字码点升序。所以**前 K 颗星就是最亮的 K 颗**，引擎降级时可以直接只画前 K 个。
- 诗作排序（即 poemIndex 的顺序）：按文集固定顺序（全唐诗、宋词、五代诗词、元曲、诗经、楚辞、曹操诗集、纳兰性德，最后是扩充文集 Werneror），再按源文件名，再按文件内顺序。
- 朝代 code（`DYNASTIES`，只增不改）：0 先秦、1 汉魏、2 唐、3 五代、4 宋、5 元、6 清、7 明。`dataVersion 2` 追加了 7 明，1..7 的含义与 v1 完全一致。**code 不是时间顺序**：所有展示（朝代条、进度环、搜索筛选、离线包列表、星系半径带）一律按 `constants.DYNASTY_ORDER = [0,1,2,3,4,5,7,6]`（……元、明、清）排列，`DYNASTIES_BY_TIME` 是按此顺序取出的列表；数组下标和存储仍然是 code。
- 诗人身份是「姓名 + 朝代族」：同姓名的诗落进同一族（同朝代，或相邻两代：汉魏/唐、唐/五代、五代/宋、宋/元、元/明、明/清）才算同一个人，否则追加 `#1` 后缀另起一星。这样王翰（唐/明）、章甫（宋/清）分开，方回（宋末元初）、杨维桢（元末明初）、元好问（金末元初）仍是一人。
- 诗人「朝代」取该诗人作品数最多的朝代；扩充进已有诗人的作品不会改变其朝代。

## 2. stars.bin（数据分包 `miniprogram/pkg-data/stars.js`，服务器 `embedded/stars.bin.zst`）

zstd 解压后的布局。偏移量一律用 `formats.starsLayout(count, overrideCount)` 计算。

文件头 32 字节：

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | char[4] | magic `SYXT` |
| 4 | u16 | formatVersion = 1 |
| 6 | u16 | 保留，0 |
| 8 | u32 | count（诗人数 N，≤ 65535） |
| 12 | u32 | dataVersion |
| 16 | u32 | namesBytes（名字区字节数） |
| 20 | u32 | overrideCount |
| 24..31 | | 保留，0 |

之后按顺序排列的列（每列 4 字节对齐）：

| 列 | 类型 | 说明 |
|---|---|---|
| poemCounts | Uint32 × N | 作品数 |
| dynasty | Uint8 × N | 朝代编码 |
| flags | Uint8 × N | `POET_FLAG` 位 |
| overrides | (Uint32 poetIndex, Uint32 hash) × overrideCount | 哈希冲突时 pipeline 加了后缀的诗人，其 poetIdHash 不等于 `fnv1a32(名字)` |
| names | UTF-8 | 全部名字用 `\n` 连接 |

**坐标、尺寸、闪烁种子、poetIdHash 都不存储**，由 `parseStars` 用 [`shared/layout.js`](../miniprogram/shared/layout.js) 推导：`poetIdHash = fnv1a32(name)`（被 overrides 覆盖的除外），`layoutStar(hash, dynasty, poemCount, flags)` 给出坐标、尺寸和种子。布局规则：朝代决定半径带（先秦在中心，向外依次为汉魏、唐、五代、宋、元、明、清；半径带按 code 下标存放，时间顺序见 `constants.DYNASTY_ORDER`），加高斯展宽、4 条螺旋臂、中心鼓包；尺寸 `1.4 + 0.45 * log2(1 + poemCount)`，名家 ×2，夹在 1.2 到 20。这样 stars 只有约 55KB。

## 3. bios.bin（数据分包，`miniprogram/pkg-data/bios.js`，服务器 `embedded/bios.bin.zst`）

zstd 解压后：16 字节文件头（magic `SYBI`、u16 formatVersion、u16 保留、u32 count、u32 dataVersion），然后 `Uint32 offsets[count+1]`，然后 UTF-8 正文区。偏移用 `formats.biosLayout(count)` 计算。

- count 等于 stars 的 count，**行顺序与 stars 相同**。
- `offsets[i] === offsets[i+1]` 表示没有小传，卡片隐藏简介区。

## 4. search-meta.json（主包内置，`miniprogram/data/search-meta.js`，服务器 `embedded/search-meta.json.zst`）

zstd 压缩的 UTF-8 JSON，结构见 `SearchMeta` 类型：

- `aliases`：别名到 poetIndex 列表。包括从小传里用严格正则抽出的「字」「号」，以及人工别名表（人工优先）；不包含诗人本名。
- `t2s`：繁转简单字表，码点两两交替（繁、简、繁、简……）。只用于搜索输入归一。
- `cipai`：词牌名，下标即 `cipaiId`，按全库出现次数降序；`cipaiCounts` 是对应次数。`cipaiId` 0xFFFF（`NO_CIPAI`）表示不是词。

## 5. 离线包、诗人 frame、单诗人文件、catalog

### 5.1 离线包文件（`.bin`，整体不压缩）

用 `fs.open` + `fs.read(position, length)` 随机读取，**不要把整个包读进内存**。

文件头 32 字节：

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | char[4] | magic `SYPK` |
| 4 | u16 | formatVersion = 1 |
| 6 | u16 | `PACK_FLAG` 位：bit0 有 catalog，bit1 complete |
| 8 | u32 | poetCount |
| 12 | u32 | dataVersion |
| 16 | u32 | indexOffset（= 32） |
| 20 | u32 | catalogOffset（无 catalog 时为 0） |
| 24 | u32 | catalogBytes |
| 28 | u32 | poemCount |

索引区：poetCount 项，每项 16 字节，**按 poetIdHash 升序**，可二分查找：

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | u32 | poetIdHash |
| 4 | u32 | frameOffset（从文件头算起的绝对偏移） |
| 8 | u32 | frameBytes |
| 12 | u32 | rawBytes（解压后字节数） |

然后是各诗人的独立 zstd frame，最后是一个 catalog zstd frame。

读取一位诗人：读文件头和索引区（32 + 16 × poetCount 字节），按 poetIdHash 二分，读出 `[frameOffset, frameOffset + frameBytes)`，解压，`JSON.parse`。

### 5.2 诗人 frame（PoetFrame JSON）

```json
{
  "v": 1,
  "id": "0abc123",
  "n": "李白",
  "d": 2,
  "complete": true,
  "poems": [
    { "i": 0, "t": "静夜思", "p": ["床前明月光，疑是地上霜。", "举头望明月，低头思故乡。"], "g": 1, "f": 1, "fl": 5 }
  ]
}
```

字段定义见 `PoetFrame` / `Poem` 类型。要点：

- `complete: true` 时 `poems[k].i === k`。`famous-selected` 包的 frame 是 `complete: false`，只含选本里的诗，但每首的 `i` 仍是完整列表里的 poemIndex。
- 词：`t` 是自有标题，没有就用词牌名；`r` 是词牌名；`pr` 是词序。
- 校验：解压后 `JSON.parse` 成功；complete frame 的 `poems.length === stars.poemCounts[poetIndex]`。

### 5.3 单诗人文件

服务器路径 `poets/{dynastySlug}/{poetId}.zst`，用 `formats.singlePoetPath(dynasty, poetId)` 生成。内容就是该诗人在朝代包里的那个 zstd frame，**逐字节相同**，永远是 complete。下载后校验：能解压、`frame.id` 等于请求的 poetId、`poems.length === stars.poemCounts[poetIndex]`。

解码函数都在 [`miniprogram/data/loader.js`](../miniprogram/data/loader.js)：`decodePackHeader`（32 字节）、`decodePackHead`（头 + 索引，返回 `find(poetIdHash)`）、`decodePoetFrame`、`decodeCatalog`。`decodeCatalog` 返回列式结构：`poetIndex`/`poemIndex`/`cipaiId`（Uint16Array）、`genreForm`/`flags`（Uint8Array）、全部诗题拼成的 `text` 和 `textOffsets`（UTF-16 偏移），以及 `refAt(k)`、`titleAt(k)`、`refIndexAtChar(pos)`。整库子串搜索就是在 `text` 上循环 `indexOf`。

### 5.4 catalog（搜索目录）

每个包末尾一个 zstd frame，解压后布局（`formats.catalogLayout(refCount)`）：

- 文件头 16 字节：magic `SYML`、u16 formatVersion、u16 保留、u32 refCount、u32 titlesBytes。
- refs：refCount 项，每项 12 字节，按 (poetIndex, poemIndex) 升序：

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | u16 | poetIndex |
| 2 | u16 | poemIndex |
| 4 | u16 | cipaiId（`NO_CIPAI` 表示不是词） |
| 6 | u8 | `(genre << 4) \| form`，用 `formats.packGenreForm` / `unpackGenreForm` |
| 7 | u8 | `POEM_FLAG` 位 |
| 8 | u32 | titleOffset（相对诗题区起点） |

- titles：UTF-8，第 k 条诗题是 `[titleOffset_k, titleOffset_{k+1})`，最后一条到 titlesBytes 结束。
- 诗题内容：词为 `词牌·首句`（首句取到第一个标点为止），其他为诗题。这样搜「水调歌头」和「明月几时有」都能命中。
- 同一首诗可能同时出现在 `famous-full` 和朝代包的 catalog 里，搜索按 (poetIndex, poemIndex) 去重。

## 6. 分类规则（pipeline 实现，搜索使用）

### 6.1 朝代与体裁

| 文集 | 朝代 | 体裁 |
|---|---|---|
| 全唐诗 `poet.tang.*` | 唐 | 诗 |
| 全唐诗 `poet.song.*` | 宋 | 诗 |
| 宋词 | 宋 | 词 |
| 五代诗词（花间集、南唐） | 五代 | 词 |
| 元曲 | 元 | 曲 |
| 诗经 | 先秦 | 诗经 |
| 楚辞 | 先秦 | 楚辞 |
| 曹操诗集 | 汉魏 | 诗 |
| 纳兰性德 | 清 | 词 |

一位诗人出现在多个文集时，诗人朝代取他作品最多的那个文集的朝代，相同时取较早的朝代。一位诗人的全部诗作只进他所属朝代的包。

### 6.2 格律（只对体裁「诗」）

1. 把所有段落连起来，按 `，。！？；：、,.!?;:` 切成句，每句只保留汉字（去掉 □ 等符号），丢弃空句。设句数为 n，句长集合为 L。
2. L 只有一个值 5 或 7（下面记作「五言」或「七言」）：
   - n = 4：绝句
   - n = 8：律诗
   - n 为偶数且 8 < n ≤ 40：长篇
   - 其他：古诗
3. L 只有一个值 4：四言。
4. 句长不一：杂言。没有任何句子：其他。

只看句式，**不校验平仄和押韵**。

### 6.3 其他字段

- 词牌：宋词取 `rhythmic`，五代词取 `rhythmic`，纳兰取标题；按 `·` 或 `・` 切开取前半，转简体后去空白。
- `POEM_FLAG.TANG300` / `SONG300`：源数据 tags 含「唐诗三百首」/「宋词三百首」。
- 选本标记：tags 含「唐诗三百首」「宋词三百首」「古诗三百首」「小学古诗」「初中古诗」「高中古诗」之一。
- 名家（`POET_FLAG.FAMOUS`）：至少有一首诗带选本标记（实测 240 位）。扩充朝代没有选本标记，按诗作数量补：`pipeline/famous-expansion.json` 给汉魏 40、元 60、明 120、清 150 位配额，取该朝代作品最多的前 N 位（v2 共 610 位）。他们只影响亮度、标签和「名家」徽章，**不进名家包**——否则两个包各涨一倍。
- `famous-selected` 包：名家诗人 × 带选本标记的诗（实测 865 首）；`famous-full` 包：名家诗人的全部诗作（实测 106826 首，仍是那 240 位）。

## 7. 服务器目录与 manifest

服务器根地址 `POETRY_BASE_URL`（例如 `https://poetry.example.com/poetry`；`miniprogram/config.js` 默认为空，真实地址放在被 `.gitignore` 忽略的 `miniprogram/config.local.js`，模板 `miniprogram/config.local.example.js`），数据目录 `${POETRY_BASE_URL}/v${dataVersion}/`，用 `formats.dataBaseUrl()` 拼接。

```
v1/  v2/
  manifest.json
  embedded/stars.bin.zst  bios.bin.zst  search-meta.json.zst   与主包内置文件相同
  packs/famous-selected.bin  famous-full.bin
  packs/dynasty/{xianqin,hanwei,tang,wudai,song,yuan,qing,ming}.bin
  poets/{dynastySlug}/{poetId}.zst
```

- 版本目录并存：v1 是 chinese-poetry 的 13,441 位诗人 / 344,991 首；v2 追加了 Werneror 的明清元金汉魏六朝作品，28,721 位 / 753,591 首。v1 的每一位诗人、每一首诗在 v2 里 poetId 与 poemIndex 都不变（`test/expansion.test.mjs` 守着）。
- 扩充朝代的归并：辽、金、金末元初 并入 `song`；汉、魏晋、南北朝、隋、隋末唐初 并入 `hanwei`；元、宋末元初 入 `yuan`，明 单独成 code 7，清 不变。
- 扩充来的诗人没有小传，`HAS_BIO` 为 0，面板显示「暂无小传」；名家标记目前只有原有 240 位（阶段 C 再补明清的亮星）。

- manifest 结构见 `Manifest` 类型和 JSON Schema。所有 `path` 都相对 manifest 所在目录。
- 版本目录内容**不可变**：nginx 对 `packs/`、`poets/`、`embedded/` 发长期 immutable 缓存，对 `manifest.json` 发 `no-cache`。
- 上传顺序：先传其他所有文件，**最后传 manifest.json**。
- 服务器必须支持 `Range` 并返回 206，且对 `.bin` / `.zst` 关闭 gzip。
- 客户端只请求与主包 dataVersion 相同的目录，没有 `latest.json`。

## 8. 本地存储

文件放在 `${wx.env.USER_DATA_PATH}/syu/v{dataVersion}/` 下，相对路径与服务器一致（`packs/...`、`poets/...`）。下载中的文件加 `.part` 后缀，校验通过后重命名。总配额 200MB。

`wx.setStorage` 键（定义在 `constants.STORAGE_KEYS`）：

| 键 | 值 | 写入方 | 读取方 |
|---|---|---|---|
| `syu.settings` | `Settings` | 页面（c 路） | 全部 |
| `syu.offline.v{n}` | 各包下载状态与已下载字节，结构由 d 路自定 | 离线服务（d 路） | 仅 d 路 |
| `syu.singles.v{n}` | 单诗人文件 LRU 索引，结构由 d 路自定 | 离线服务（d 路） | 仅 d 路 |

| `shiyun:progress:v1` | 读过的诗人与诗作、连续天数、皮肤、游戏统计（见 10.4） | `services/progress.js` | 星图页、游戏页、各视图 |
| `shiyun:filter:v1` | `{ mask }`：星图当前显示的朝代（7 位掩码，缺省或异常值都当作全选） | `services/filterPrefs.js` | 星图页（`pages/galaxy/filter.js`） |

只有 `syu.settings` 和 `shiyun:progress:v1`（经 `progress.js`）是跨路共享的；其他键只能通过 `OfflineStore` 接口访问。

## 9. 渲染引擎 API（`miniprogram/engine/`）

朝代半径带在 `shared/layout.js` 的 `BANDS`：每个朝代一段 `[r0, r1]`，宽度按该朝代诗人数排布（v2 是 11 / 785 / 3551 / 3 / 9887 / 1221 / 8802 / 4461，半径 113）。`test/dynasty-bands.test.mjs` 保证段落连续、只有八段，且没有哪一段的面密度超过最稀一段的 4 倍——重排带宽时先跑它。

签名见 `Engine`、`EngineHost`、`EngineOptions`、`CreateEngine` 类型。入口：

```js
const { createEngine } = require('../../engine/index');
const engine = createEngine(host, { width, height, pixelRatio, stars });
```

约束：

- 引擎代码**不允许出现 `wx`、`window`、`document`**。宿主通过 `EngineHost` 注入 GL 上下文、`requestAnimationFrame` 和时钟，这样同一份引擎能在浏览器预览页里跑。
- 坐标都是 **CSS 像素**，相对 canvas 左上角；`pixelRatio` 由宿主封顶到 2。
- 手势由引擎处理：单指旋转，双指缩放和平移，未移动的短按触发 `tap` 事件。宿主只负责把 touch 事件原样转给 `handleTouch`。
- 拾取在 CPU 上做（按当前视图投影矩阵投影全部星，取 12 像素内最近的可见星），不使用 `readPixels`。
- `flyTo` 被用户触摸打断时也要 resolve。
- `setDynastyHighlight(mask)`：第 i 位为 1 的朝代正常亮度，其他朝代压暗（仍显示、仍可点）。初始值 0x7f（全亮）。页面用它表示「哪些朝代的诗作已下载」，与下面的朝代星图互不影响，两者叠加。
- **朝代星图**（按朝代重新排布整幅星图，由 `setDynastyFilter` 加 `setLayout` 两步组成，页面一起调用）：
  - `setDynastyFilter(mask, { immediate? })`：第 i 位为 1 的朝代才绘制、才能拾取，其他朝代约 0.5 秒柔和淡出；`0` 当作全选；星尘不受影响。`getDynastyFilter()` 返回 `{ mask, show[7] }`（每个朝代此刻的不透明度），`isPoetVisible(i)` 判断一位诗人此刻是否显示。
  - `setLayout(positions | null, { immediate?, starScale? })`：`positions` 是每颗星 3 个 float（顺序同 `stars.positions`）；星在约 `layoutMs`（1.3 秒）内从当前位置**在 GPU 上飞**到新位置，每颗星按种子错开一点出发，不是整体平移；`null` 回到默认的全景布局。`starScale` 放大小星（默认 1），一幅更稀疏的星图用它不显得空，随星一起过渡，同时背景星尘按 1/starScale³ 退后。诗云模式下一律用默认布局，退出后飞回所选布局。飞行中拾取暂停（`pick`、`tap` 返回 -1），`project`、`pick`、`flyTo`、`revealAbove`、关系连线用的都是星**正在飞往**的位置。
  - **实现**：星着色器多一个 `aPosTo` 属性和 `uMorph`、`uMul` 两个 uniform，位置是 `mix(aPos, aPosTo, k)`，`k` 是 `uMorph` 按种子错开后的缓动（`engine/morph.js` 在 CPU 上用同一条曲线）；切换布局时 CPU 把「现在画着的位置」（飞行中途改主意也从当前位置接续）和新位置各上传一次（两次 `bufferData`，各 28721×3 个 float），之后每帧只多两个 float 的 uniform，没有缓冲区重建、没有逐帧上传，页面也没有逐帧 `setData`。朝代的淡入淡出是另一个 `uShow[8]` 数组，`engine/dynastyFilter.js` 在 CPU 上每帧对 7 个浮点做指数缓动（时间常数 170ms）；被隐藏的星降到约 0 时顶点直接移出裁剪空间。拾取先跳过「目标为隐藏或还没淡入到 35%」的朝代；选中环在所属朝代被隐藏时不画。
  - **诗云模式**：打开时整片天空都显示，并回到默认布局（粒子本来就从默认位置出发）；选择保留，退出后星飞回所选布局、被筛掉的朝代重新淡出。
  - **给叠加层（如诗人关系连线）的约定**：被隐藏朝代的诗人不画。线的两端各自按所属朝代读 `getDynastyFilter().show[d]`（或在着色器里复用 `uShow[8]`，`aDyn` 当下标），透明度乘两端的较小值；线的端点用 `setLinks` 当下的布局位置（`morph.pos()`，即星正在飞往的位置），所以必须在 `setLayout` 之后再调用 `setLinks`；页面的 `flyAndOpen` 保证了这个顺序。点击和拾取用 `isPoetVisible(i)`。
- **关系连线**（`setLinks(vertices, halo)`、`clearLinks()`、`getLinkState()`、`revealAbove(i, screenY)`、`linkSettleMs`；数据与规则见第 13 节）：选中一位诗人时，页面用 `index.links(poetIndex, stars)`（在数据分包里，见第 13.5 节）算出线的顶点和要加光环的邻居星，交给引擎，从这颗星向相关诗人星画细弧线（最多 24 条）：每条线 12 段弧，亮度从起点（约 0.9）向终点（约 0.34）渐弱并带缓慢的流光，起点处先出现、随淡入向终点「长」出去（约 1.1 秒，淡出约 0.5 秒），颜色是各关系类型的淡色，权重越大越亮；加性混合，画在星、云之后、选中环之前，不被遮住。已有一组线可见时，新的一组等旧的淡出后再画。
  - **为什么是细带不是 `gl.LINES`**：真机上 `gl.LINES` 固定约 1 个设备像素宽（高分屏上不到半个 CSS 像素），又细又淡，几乎看不见。每段弧是一个屏幕空间的四边形（顶点着色器按投影后的方向把两侧各推开 1.15 个 CSS 像素，宽度与缩放无关），片元按到中线的距离柔和衰减，看起来是约一个像素宽的亮线。顶点着色器用 `highp`（`mediump` 在手机上会让线和星错位几个像素）。
  - **实现**：`engine/links.js` 的第三个程序，顶点（每段 6 个顶点，每顶点 15 个 float）由数据分包里的 `relations-lib.js` 一次生成，引擎一次 `bufferData`，之后每帧只有几个 uniform 和一次 `drawArrays(TRIANGLES)`，**没有 `setData`，也没有逐帧上传缓冲区**；淡入淡出是 CPU 上的一个浮点数。`getLinkState()` 返回 `{ vertices, fade, visible, drawn, glError }`：`vertices` 为 0 表示没有上传任何线，`drawn` 是画过的次数，`glError` 是第一次画完后读到的 GL 错误（0 = 无）。
  - **真机着色器规则**：顶点着色器 `highp`、片元 `mediump`；**不对 uniform 数组做动态下标**（有的 GPU 会让整个 pass 的 alpha 变 0），朝代星图的可见度作为 `uShowA`、`uShowB` 两个 `vec4` 传入，用 `if` 链按朝代号取值；没有三目运算、循环、纹理；6 个 attribute、2 个 varying；画完关闭自己开的 attribute 数组。
  - **邻居光环**：线之外，每颗相关星周围还画一圈柔和的呼吸光环（复用选中环的程序，每颗一次 `drawArrays(POINTS, n, 1)`，亮度跟随线的淡入淡出、朝代星图和诗云模式），所以即使某块 GPU 上线着色器不工作，也能看到「相关的星亮了」。
  - **与其他层**：着色器复用朝代星图的 `uShow[8]`，每个顶点带两端的朝代号，透明度乘较小值，所以不在当前星图里的诗人不画线、切换星图时线跟着淡出；诗云模式下线随云的过渡淡出，不显示；选中诗人所在朝代被隐藏时线随之消失。
  - **把星抬到卡片上方**：诗人卡片占下面 64% 的屏幕，被点的星常常正好在它下面，线也就看不见。`revealAbove(i, screenY)` 只移动相机目标（缩放和角度不变）让这颗星出现在 `screenY` 处；页面取顶栏下沿和卡片上沿（36%）的中间，打开卡片时调用，约 0.7 秒。
  - **渲染暂停**：卡片打开后页面会停掉渲染循环；要等星抬完（0.7 秒）和线淡入完（`linkSettleMs`，约 1.7 秒，覆盖旧线淡出加新线淡入）再停，线停在最后一帧。关系数据在卡片打开之后才到（子包还没下载好）时，页面会重新 `start()` 并在 `linkSettleMs` 后再停。卡片关闭时页面 `clearLinks()` 并 `start()`，线自然淡出。
- `setLitStars(flags)`：`flags[i] = 1` 的星画得更亮、略大，其余压暗到 0.55（不是全黑）；传 `null` 关闭这个效果，所有星正常亮度（默认）。`lightUp(i)`：把第 i 颗星在约 1.4 秒内从暗渐亮，每帧只更新这一颗的一个 float（`bufferSubData`），渲染循环暂停时不会推进，所以星图页在卡片关闭后才调用。`setSkin({ tint, clear })`：`tint`（rgb 0..1）乘到所有星和星尘的颜色上，`clear` 是背景色，传 `null` 恢复默认。星尘不受点亮影响。
- `setMemberStars(flags)`：选本 / 主题的成员保持原亮度，`flags[i] = 0` 的星压暗到 12%（`DIM_LEVEL`），星尘不动；传 `null` 取消。和 `setLitStars`（读过的诗人）、朝代星图互相独立、可叠加。见第 15 节。
- **诗云模式**（致敬刘慈欣的《诗云》，不引用原文）：`setCloudMode(true)` 把星图散成一片缓缓盘旋的汉字云，诗人星保留并更亮（星色 ×1.45）；`false` 则聚拢回星图。过渡约 2.6 秒，进度按时钟线性推进，缓动和逐粒错开在着色器里完成，中途反向从当前进度继续。`setCloudAtlas(atlas)` 传入字形图集（原始 RGBA 字节，alpha 即字形，`cols × rows` 个格子，最常见的字在前）；没有图集时退化成柔和的光点。`getCloudState()` 返回 `{ on, progress, particles, atlas }`，`fps` 事件多一个 `cloudParticles`。
  - **实现**：星图就绪后分帧绘制字形图集，上传时一并准备粒子缓冲；若提前点击，先补齐剩余字形再开始计时。粒子属性由 `shared/cloud.js` 确定性生成，随机顺序，所以取任意前缀都是均匀的稀释。第二个点精灵程序（`CLOUD_VS/FS`）跳过尚未起飞的粒子。每个粒子从一颗真实星的位置出发，滑向以相机目标为中心、半径随相机距离变化的缓慢旋转的壳层；顶点着色器里每粒子带一点倾斜，形成立体的旋涡。模式关闭且过渡结束后整层不绘制，保留图集和粒子缓冲供下次使用。
  - **预算与降级**：粒子上限 4000，降级档位 4000 → 2500 → 1200；云完全成形后若每秒帧率低于 42 就降一档（不会升回来），`quality: 'low'` 直接从 1200 起步。
  - **图集为什么是原始字节**：小程序里用 `wx.createOffscreenCanvas({ type: '2d' })` 画 256 个字（1024×1024，每格 64px，`shared/cloudAtlas.js`），再用 `getImageData` 取出字节，通过 `texImage2D(…, UNSIGNED_BYTE, pixels)` 上传。不把 canvas 或图片当纹理源，因为那是各端实现差异最大的地方；字节数组到处都能用。图集拿不到（没有离屏 canvas）时云照样工作，只是画光点。
  - **汉字来源**：`pipeline/src/cloud-chars.mjs`（`npm run build:cloud-chars`）统计锁定语料中频率最高的 256 个汉字（占全部字数的 48.5%），写入入库的 `miniprogram/shared/cloud-chars.js`，只在 `source.lock.json` 变化时需要重新生成。
- **点字（从云里捞诗）**：云基本成形（进度 ≥ 0.6）且有字形图集时可以拾取汉字。`pickCloud(x, y, radiusPx = 22)` 返回最近的粒子下标或 -1；`tap` 事件的载荷多了 `cloudIndex`（点中汉字时 ≥ 0，否则 -1）。诗云模式开启期间诗人星不可点：`poetIndex` 恒为 -1，只有汉字响应点击，空白处点击由页面用来收起卡片；关闭诗云模式后星恢复原来的行为。`cloudGlyphAt(i)` 给出该粒子在图集里的字形号（对应图集渲染时的字符序），`projectCloud(i)` 给出屏幕位置，`highlightCloud(i)` 放大并镀金这个字、邻近的字轻轻让开、漩涡的时钟几乎停下，同时星图亮度降低约 42%、其他汉字的透明度降低约 55%（`uCalm` 约 0.4 秒缓入缓出，被点的字不受影响），为的是卡片上的字能读清（`-1` 全部恢复）。
  - **拾取**：CPU 上用和着色器相同的公式（`shared/cloud.js` 的 `particlePosition`）算出每个粒子当前的世界位置，再用和选星相同的投影、取手指半径内最近的；太靠近相机、在相机后面或还没离开星图的粒子被跳过，更大更近的粒子在并列时优先。只在点击时算一次（最多 4000 个粒子，测试里每次不到 8ms），不是每帧。
  - **高亮**：着色器新增 `aId` 属性和 `uPick`、`uPickPos`、`uPickAmt`、`uPartRadius`、`uCloudTime`；被点的字在 ≈0.26 秒内放大 3.4 倍并变金，周围粒子沿远离它的方向让开；漩涡时钟 `uCloudTime` 在高亮期间降到原速的 15%，所以字停在你点的地方。顶点着色器改用 `highp`，粒子下标超过 2048 时 `mediump` 会分不出相邻的数。
- 无操作 5 秒后星系缓慢自转（有选中星时不转）。`cameraChange` 约 10Hz 节流，自转时 `auto: true`：宿主可以直接跟着移动标签，不必先隐藏。
- 自适应降级：前 2 秒平均帧率低于 45 时自动切到 low（只画前 K 颗星、关闭闪烁），通过 `fps` 事件报告。

## 10. 服务 API（`miniprogram/services/`）

### 10.1 离线服务 `offlineStore.js`

签名见 `OfflineStore` 类型。行为约定：

- `POETRY_BASE_URL` 为空时：`getManifest` 和 `download` 以 `NO_SERVER` 失败；`famous-selected` 作为内置包始终是 `ready`。
- 包体积小于 `config.SMALL_PACK_MAX_BYTES`（5MB）用 `wx.downloadFile`；否则用 `wx.request` 带 `Range`，每片 `config.RANGE_CHUNK_BYTES`（2MB）追加写入，支持暂停和断点续传。服务器返回 200（不支持 Range）时退化为整包下载。
- 下载完成后校验 manifest 里的 sha256，失败删除并报 `CHECKSUM`。
- `getPoetPoems` 查找顺序：已下载的 complete 包 > 单诗人缓存 > 网络拉单诗人文件（仅当 `allowNetwork` 为真）> 内置名家精选（`complete: false`）。都没有时以 `NETWORK` 或 `NO_SERVER` 失败。
- 单诗人缓存总量超过 `config.SINGLE_CACHE_LIMIT_BYTES`（30MB）时按最久未访问淘汰。离线包不自动删除。
- 错误统一抛 `{ code: OfflineErrorCode, message }`。

### 10.2 搜索 `search.js`

签名见 `SearchService` 类型。行为约定：

- `normalizeQuery`：去首尾空白，NFC，按 `t2s` 单字转简体。
- `searchPoets` 同步执行，只用内置数据。排序：完全匹配 > 前缀匹配 > 包含 > 别名匹配，同级按作品数降序。
- `searchPoems` 只扫描**设备上已有的包**的 catalog（包括内置名家精选）。先按筛选条件过滤 refs，再对诗题做子串匹配；关键词为空时就是按分类浏览。按 (poetIndex, poemIndex) 去重，结果按 poetIndex 升序（即作品多的诗人在前），同一诗人内按 poemIndex。
- 筛选里包含未下载的朝代时，把这些朝代放进 `missingDynasties`。
- catalog 第一次使用时读入并解压，之后缓存在内存；搜索页 `onHide` / `onUnload` 调 `releaseCatalogs()`。

### 10.4 进度服务 `progress.js`

纯本地（`wx` 存储键 `shiyun:progress:v1`），没有服务器。纯 JS，存储和时钟可注入：`createProgress({ storage, now })`；`require('.../progress')` 上的同名函数代理到共享实例（`getProgress()`）。日期一律是本地日历日 `YYYY-MM-DD`。

| 函数 | 说明 |
|---|---|
| `markPoetRead(poetId)` | 看过诗人的诗作后调用，幂等，记录首次阅读日期。返回 `{ newlyLit, count, milestone }`（`milestone` 为刚达到的 10/50/100，否则 null）。同时计入当天活跃 |
| `recordActivity(kind, date?)` | `kind` 为 `'read' \| 'daily' \| 'game'`。每个自然日最多推进一次连续天数：隔天 +1，断天重置为 1，日期早于上次活跃日（时钟回拨）忽略。返回 `{ changed, streak, unlocked }` |
| `recordGameResult({ correct, total, date? })` | 累计游戏统计（局数、答对、总题数、最佳正确率、按日记录），并计入当天活跃，所以游戏侧调这个即可，再调 `recordActivity('game')` 也不会重复计数 |
| `getSummary()` | `{ litCount, poemsRead, firstReadDate, milestones, streak: { current, best, lastActiveDate, activeToday, history }, skins: { unlocked, selected, next }, game: { plays, correct, total, bestRate, lastDate, today } }`。`streak.current` 是展示值：断了一天就是 0 |
| `markPoemRead(poetId, poemIndex)` | 打开（展开）一首诗时调用，每首只记一次，同时计入当天活跃。返回 `{ newlyRead, count }`；最多记 3 万首 |
| `addFavorite(entry)` / `removeFavorite(id)` / `toggleFavorite(entry)` / `isFavorite(id)` / `getFavorites()` | 收藏的诗句。`entry` 为 `{ id, poetId, poemIndex?, title?, poet?, dynasty?, lines[], ch? }`，带着文字所以不用加载诗作就能显示；`id` 是诗句的稳定标识（`诗人下标:诗作号:联序号`）。`add` 对重复或无效的返回 false，最多 200 条（超出丢弃最旧的），`getFavorites()` 最新的在前、返回副本，事件 `{ type: 'favorite', id, on, count }`；`getSummary().favorites` 是条数 |
| `isPoetLit(poetId)` | 是否读过 |
| `litCountByDynasty(stars)` | `[{ code, lit, total }]`，按朝代编码 0..6 |
| `litFlags(stars)` | 每颗星一个字节（1 = 点亮）的 `Uint8Array`，进度不变时是同一个数组 |
| `selectSkin(id)` | 只能选已解锁的皮肤，选择会持久化 |
| `subscribe(cb)` | 返回取消函数。事件 `{ type }`：`poet`、`activity`、`game`、`skin`、`unlock`（`skins`）、`milestone`、`reload`、`reset`。订阅者抛错不影响写入 |

皮肤解锁按累计读过的不同诗作数：`aurora` 10 首，`ember` 30 首，`violet` 100 首，`midnight` 默认。达到即永久解锁，已有进度会自动迁移；连续天数仍只用于星轨展示。

### 10.5 每日之星 `daily.js`

纯函数加一小段本地状态（键 `shiyun:daily:v1`，只记「今天是否已自动展示」）。

- `dailyPool(stars)`：带 `FAMOUS | IN_SELECTED` 标记的诗人，按 `poetId` 排序，所以不依赖星的下标顺序。
- `dailyOrder(dateKey, n)`：从 `fnv1a32('poet:'+date) % n` 开始往后依次尝试。
- `pickPoem(poems, dateKey, poetId)`：只在唐诗三百首 / 宋词三百首（`fl & (TANG300 | SONG300)`）里选，且开头 2 句以上、每句不超过 14 字；按 poemIndex 排序后取 `fnv1a32('poem:'+date+':'+poetId) % n`。内置精选包和完整包都含这些诗，所以选择与用户下载了什么无关。
- `resolveDaily({ stars, getPoems, dateKey })`：异步，从当天起点开始，第一个有可用诗的诗人胜出，所有设备结果一致。返回 `{ dateKey, poetIndex, poetId, name, dynasty, poemCount, title, lines, line }`；`line` 是按日期选的一句轻声的话。
- `createDailyState().shownOn(dateKey) / markShown(dateKey)`。

### 10.6 捞诗 `fishing.js`

`buildSelectedFishIndex({ stars, chars })` 通过 `getSelectedPack()` 直读内置名家精选，不跟随离线下载切换到全集。首次飞字结束后开始建索引；若提前点字则立即开始，后续复用。`createFishIndex(chars)` / `buildFishIndex({ stars, getPoems, chars })` 每 12 位诗人让出一次事件循环，建「字 → 诗句」索引，只收录云里能出现的 256 个字；句子是一联（两个分句，每个分句不超过 14 个字符）。`pickLine(index, ch, { dateKey, tap, recent })`：同一个字的候选按名气排序（唐诗三百首 / 宋词三百首 +3，五言七言 +1，短诗 +1，同分按 id），取前 12 条成环，起点由日期和字决定，加上这个字已被点的次数 `tap`，所以结果可复现、连续点同一个字会依次换不同的诗句，并跳过 `recent` 里刚出现过的。`pickLines(index, ch, opts)` 返回这个字的整圈候选（最多 12 句）：第一句就是 `pickLine` 会给的那句，其余按环的顺序，去掉措辞相同的，刚出现过的挪到最后。`highlightParts(text, ch)` 把一行拆成带高亮标记的片段。`createFishPrefs()`：轻震的开关（键 `shiyun:fish:v1`，默认开）。

## 11. 页面、组件与数据流

```mermaid
flowchart LR
  galaxy["pages/galaxy 星图页"] -->|"poetIndex"| sheet["components/poet-sheet"]
  sheet -->|"getPoetPoems"| store["services/offlineStore"]
  galaxy -->|"navigateTo with events"| search["pages/search"]
  search -->|"EventChannel openPoet"| galaxy
  search -->|"searchPoets / searchPoems"| searchSvc["services/search"]
  searchSvc -->|"catalog reads"| store
  galaxy -->|"navigateTo"| offline["pages/offline 离线诗库与设置"]
  offline -->|"download / pause / remove"| store
  store -->|"dynastymask event"| galaxy
  galaxy -->|"setDynastyHighlight / flyTo / setSelected"| engine["engine"]
```

- **星图页打开诗人**：引擎 `tap` 事件给出 poetIndex，星图页调 `engine.setSelected(i)`，把卡片的 `poetIndex` 属性设为 i，并暂停渲染循环；卡片 `close` 事件后恢复。
- **从搜索页跳回**：星图页用 `wx.navigateTo({ url: '/pages/search/index', events: { openPoet(payload) {...} } })` 打开搜索页；搜索页选中结果后 `this.getOpenerEventChannel().emit('openPoet', payload)`，然后 `wx.navigateBack()`。payload 为 `OpenPoetPayload`。星图页收到后先 `flyTo`，再打开卡片并设置 `focusPoemIndex`。
- **诗人卡片的三档高度、星图可操作、取景**（`components/poet-sheet`、`pages/galaxy/relations.js`）：
  - **三档**（`shared/sheetTiers.js`）：收起约 32% 屏高（姓名、名家标签、作品数、分享、诗友一行）、半屏约 46%（默认，上方星图至少留出 54% 屏高）、全屏 85%。卡片本身是全屏档的高度，各档靠 `translateY` 滑下去；`drag.wxs`（渲染线程）负责跟手和吸附：拖小横条、姓名行或诗友行（整个顶部「拖拽区」）上下移动，松手按速度吸附到最近的档位；只有在最低档继续往下拖超过 56px（或快速下滑）才关闭，从其他档不会一次关闭；超过全屏档有强阻尼。下面的内容区是独立的 `scroll-view`（收起档不可滚动，其余档可滚动），所以滚动和拖拽不冲突；内容区底部有等于「屏幕下方被挤出部分」的内边距，保证滚到底仍然能看全。关闭后再打开回到半屏档；同一次打开期间换诗人保持当前档位，也不重播弹出动画。档位变化通过 `tier` 事件（`{ tier, visible }`）告诉页面。
  - **星图可操作**：不再有全屏遮罩，卡片以外的触摸直接到画布，上半区域能拖动、缩放、点其他星（点另一颗星时卡片内容原地切换，`flyAndOpen` 在卡片已打开时也不再先关闭再弹出）；轻点空白处关闭卡片。卡片打开时渲染不再一直停掉：展示动画结束后空闲一阵才暂停，任何触摸都会唤醒并在抬手 4 秒后再暂停。
  - **取景**：打开卡片、换诗人、换档位时，相机自动取景，让选中诗人和它的诗友落进「顶栏之下、卡片之上」的那条区域（`mapRect`，含边距）：保持当前方位角和俯仰角，只改目标点和距离（不近于 60，不远于相机上限 420）。计算在数据子包的 `pkg-data/frame.js` 里按需加载（不占主包）：先试着框住全部诗友，放不下就依次只框最强的 12、8、6、4、2 位（诗友分布在整个朝代环上，常常放不下全部）；没有诗友时只把星滑进区域，缩放不变。关系数据晚到时会补一次取景；用户手动拖动或缩放之后不再强行取景，直到换诗人。取景失败时退回 `engine.revealAbove` 把星提到卡片上方。
- **小传的收缩与展开**（`components/poet-sheet`）：小传默认收缩成 3 行加省略号，只有文字确实超过 3 行才出现「展开」按钮，短小传整段显示、没有按钮。高度用一个隐藏的、不截断的副本量出来（`shared/bioClamp.js` 的 `bioLayout`，量不到时按字数估算）；展开/收起是 `.bio-clip` 的 `max-height` CSS 过渡（0.42 秒 ease-out，只在点击时 `setData` 一次，没有逐帧更新），省略号靠 `-webkit-line-clamp: 3`：展开时立即关掉，收起的过渡结束后再打开。按钮是独立的 88rpx 高的可点区域（展开后变「收起」，箭头翻转），点击事件绑在按钮上；文字只在展开后才可选择（`user-select`），避免可选择文字吞掉收缩状态下的点击，也不再把 `-webkit-line-clamp` 加在 `<text>` 上（它在 `<text>` 上不可靠，是之前「点了没用、默认全展开」的根因）。切换诗人时恢复收缩。小传在内容区的 `scroll-view` 里随内容滚动，只有拖小横条才会关闭卡片。
- **卡片属性与事件**：见 `PoetSheetProps`、`PoetSheetEvents` 类型。卡片头部（名字、朝代、作品数、小传）只用内置数据，立刻渲染；诗作列表通过 `offlineStore.getPoetPoems` 加载，`allowNetwork = settings.mode === 'poems'`。卡片需要下载包或切换模式时只发事件，由页面处理。头部下面有「诗友」一行（第 13 节），点芯片发 `openpoet`，由页面飞过去。
- **朝代星图**（`pages/galaxy/filter.js`、`components/dynasty-filter`、`shared/dynastySelect.js`、`services/filterPrefs.js`、`services/viewLayout.js`、子包 `pkg-data/view-layout.js`）：选一个朝代，星图就只用这个朝代的诗人**重新排布成一幅铺满整片星空的完整星云**（旋臂、层次、疏密），像一个独立的小宇宙；选多个朝代时把它们的诗人合并成一幅；「全部」回到全景星图。不是把其他朝代藏起来：同一朝代的星在全景里本来就聚在一圈带里，只藏其他的会剩一小团。
  - **三层概念，互不混淆**：① **朝代星图**（本条）——星图由所选朝代的诗人组成，其余淡出、不可点；② **朝代亮度**（`setDynastyHighlight`，页面里 `highlightMask()`）——「诗作模式」下按已下载的朝代压暗，没下载的星仍显示、可点，与①叠加；③ **星云皮肤**（`setSkin`、进度面板「星云」）——整片星空的色调，与朝代无关，并不存在「星云选中」式的朝代选择。进度面板里原有的朝代图例本来只是展示，现在是**同一份选择的第二个入口**：轻点标签等同轻点条上的胶囊，不在当前星图里的标签变暗，点完面板下方提示一句「唐星图 · 3,551 位诗人 · 56,946 首」（面板盖住了顶部计数）。面板布局和高度不变。
  - **布局算法**（`pkg-data/view-layout.js` 的 `layoutView(stars, mask)`，运行时确定性计算，不存储，种子是 `poetIdHash`；放在数据子包里按需 `require.async`，**不占主包**，约 28721 颗星一次计算在几毫秒到十几毫秒）：成员按星的原顺序（作品数降序）排名；排名决定半径 `r = R·(0.05 + 0.95·√u)`，`u` 是 `(排名+0.5)/人数` 加一点噪声，所以最有名的诗人靠近核心并略微散开、长尾向外铺满整个圆盘，疏密从中心向外渐淡；旋臂数随人数取 4/3/2 条，每位诗人落在哪条臂由哈希决定，臂上的星更多、亮星更倾向在臂上，臂外的是弥散的星；圆盘厚度中心厚、外缘薄，与全景布局一致。**数据里没有朝代内的分期字段（初盛中晚、北宋南宋等），所以不按分期分臂，也不虚构**；若以后数据有了分期，可以把分期作为臂的分区。星图半径随人数变化：`R = 100·min(1, 0.5 + 0.5·√(人数/3000))`（唐、宋和多选约 100，元约 64，先秦约 53），相机距离 `max(130, min(250, 2.5R))`；人数少于全库时小星放大 `starScale = min(2.2, √(全库/人数))`（人数少于 100 时最多 1.8）。不在所选朝代的诗人保持默认位置（他们已淡出）。
  - **过渡**：改变选择后，页面在 0.22 秒内的连续点击合并成一次；条和顶部计数立刻变，引擎随后一次完成：淡出其他朝代、星在 GPU 上飞向新布局、相机同时缓动到新布局的合适视角（目标不变 `[0, -6, 0]`，只改距离，被触摸打断），时长都是 `layoutMs`；诗人卡片、诗云模式打开时相机不动；进度面板打开时引擎是暂停的，所以整个切换等面板关闭后再做；退出诗云模式时星飞回所选布局，相机也跟过去。第一次加载布局子包可能需要一点时间（预下载通常已完成），此间星图保持原样。
  - **状态**：一个 7 位掩码（`filterMask`），默认全选 `0x7f`，永不为空。页面持有它，条、面板图例、顶部计数、引擎都从它派生。每次变化写入 `shiyun:filter:v1`；下次进入星图页时直接应用（不飞），相机放到该星图的视角。
  - **入口**：顶栏下方（见下）一条横向可滑动的朝代胶囊，第一个是「全部」，接着是 小学 / 初中 / 高中 三个选本芯片，再往后每个朝代一个（先秦到清，时间顺序）：小圆点（朝代色）加名称，右边缘有渐隐提示还能滑动。默认时所有胶囊同样安静地亮着；选了星图后，所选胶囊描上朝代色的边并略发光，其余变暗、圆点缩小；条下面浮现一行「唐星图」「唐、宋星图」「4 个朝代星图」和「回到全部」。有诗人卡片、进度面板、诗签、收藏、诗云模式时淡出并停用触摸。
  - **位置**：条的位置不写死，由 `shared/topbar.js` 的 `computeTopbar` 按胶囊安全区算出：`stripTop` = 胶囊行底 + 标题下计数行（`22rpx` 字号 1.5 倍行高）+ 6px 空气，`stripBottom = stripTop + 118rpx`（条 76rpx 加状态行 42rpx），`stripLeft` / `stripRight` = 安全边距 16px（左右都拉满屏幕，不再给右侧图标留位置，仍可横向滚动）。诗云图标和收藏入口单独占条下面的一行：`cloudTop = stripBottom + 6px`。星名标签出现在 `stripBottom + 12` 以下，并避开图标。375×667（statusBar 20，胶囊 26–58）：counters 在 58 下，`stripTop` 83、`stripBottom` 142、`cloudTop` 148。条的高度和行数没有因为选本芯片而增加：四个芯片在同一条横向滚动里。
  - **选择规则**：条上的所有胶囊互斥、单选：「全部」（默认选中，代表没有筛选）、小学、初中、高中（见第 15 节）、先秦…清（按时间顺序）。点一个朝代 = 只看它的星图（原有的重新排布），再点同一个 = 回到全部；点小学 / 初中 / 高中 = 先回到全部朝代的布局，再点亮成员、压暗其他；切换时先清掉另一类状态（朝代 → 小学：回全景再点亮；小学 → 朝代：撤掉点亮）；点「全部」清掉两者。以前保存的多朝代选择仍能读出，下一次点击变成单选。进度面板的朝代图例是同一份选择的第二个入口，规则相同。
  - **顶部计数**：顶栏的「N 位诗人 · M 首」随星图变化：单个朝代是该朝代的诗人数和诗作数，多个朝代是它们之和，全部是全库 28,721 位 / 753,591 首（v2 清单）。数字走原来的 `count-up` 滚动，从**屏幕上当前显示的数**滚到新值：切得很快时从中间值接续，不回零、不闪；`setData` 只在选择改变时发生一次（两个数），没有逐帧更新。按朝代的数字来自星数据本身（诗人数和 `poemCounts` 之和，`sel.statsByDynasty`），与 manifest 里各朝代包的 `poets`、`poems` 完全一致（有测试对照），所以没有新增任何数据文件。
  - **星名标签**：只从当前星图的诗人里挑（最有名的在前，一幅星图里名家不足 40 位时用其他诗人补），避开条和状态行（`labelTop()`）；星在飞行时标签隐藏，到位后再出现。
  - **搜索、深链、每日之星、捞诗、收藏**：凡是要打开一位不在当前星图里的诗人（搜索结果、`?poet=` 深链、「诗人」按钮、收藏里点一句、点诗云里捞到的句子、关系「诗友」芯片），`flyAndOpen` 先把他的朝代加入选择并保存，等新布局应用后再选中、画关系线、把相机飞到他的新位置，并轻声提示「星图已加入「宋」」。每日之星在不属于当前星图的朝代时，**自动弹出跳过**（否则每天都会悄悄改写用户的选择，也不记为已展示），点底部「今日之星」则加入该朝代并展示。搜索页本身不受影响，仍搜全库。
  - **统计**：点亮数、进度面板的环、里程碑都是全库口径，不随星图变化；点亮状态照常保存，读新诗人时仍会点亮（不在当前星图里的诗人不画，也不可能被点开）。
  - **关系连线**：见第 9 节「给叠加层的约定」。
- **下载状态体现在星空里**：星图页 `onShow` 时订阅 `offlineStore` 的 `dynastymask` 事件并调用 `engine.setDynastyHighlight`，`onHide` 时退订。
- **模式**：首次启动弹出选择「只看诗人 / 诗作都要看」，写入 `syu.settings`。`poets` 模式下任何模块都不发网络请求；切到 `poems` 模式时提示下载「名家全作」，用户确认后才下载。
- **顶栏与胶囊**：星图页自定义顶栏，用 `wx.getMenuButtonBoundingClientRect()` 定位（`shared/topbar.js`）：控件与胶囊垂直对齐，右端停在胶囊左侧 10px；取不到胶囊时按状态栏高度估算。同一个函数还给出朝代条的 `stripTop` / `stripBottom`（见「朝代星图」）。搜索页、离线页使用原生导航栏，不会和胶囊重叠。
- **诗人卡片拖拽**：抓手（`handle-row`）由 `components/poet-sheet/drag.wxs` 驱动，跟手位移在渲染线程完成，不走 `setData`。下拽超过 96px（或卡片高度的 30%）或速度 ≥ 0.55px/ms 时收起并回调 `onDragClosed`，否则弹回。`open` 变化时 WXS 会清掉内联样式，交还给样式表。
- **搜索页滑动切换**：`swiper` 两页（诗人 / 诗作），各自一份结果和分页状态（`poets`、`poems`）；`pages/search/tabs.wxs` 根据 `bindtransition` 的偏移量移动下划线并渐变标签颜色，点击标签通过 `current` 触发同样的动画。不在屏幕上的那一页在被显示时才重新搜索（`dirty`）。
- **分享**：`shared/share.js` 生成分享卡片。星图页同时支持发给朋友（`onShareAppMessage`）和朋友圈（`onShareTimeline`）；搜索页、离线页只支持发给朋友，落地页都是星图页。卡片打开了诗人卡片时，分享内容带 `?poet=<poetId>`（朋友圈用 `query: 'poet=<poetId>'`），星图页 `onLoad(options.poet)` 用 `stars.indexOfPoetId` 找到诗人，引擎就绪后飞过去并打开卡片；`poetId` 跨数据版本稳定，非法 id 直接忽略。封面是主包里的 `assets/share-cover.jpg`（5:4）。
- **统计数字滚动**：`components/count-up` 把数字从 0 滚动到 `value`（`shared/countup.js`：ease-out cubic、整数、千分位）。`ready` 为真时才开始；`value` 不变不重跑；不可见（`ready` 为假）时直接落在终值，下次出现不同的值再从 0 开始。单个定时器（约 30 次/秒），进度按时钟计算，卡顿时跳数而不是拖长；`setData` 只发生在组件自身，不会触发页面和 WebGL 画布重渲染。固定宽度靠一份隐藏的终值文本占位，加 `font-variant-numeric: tabular-nums`。星图页顶部的诗人数、诗作数（1.5s、1.8s）和诗人卡片的作品数（1.2s）使用它；`animated="{{false}}"` 直接显示终值。

- **每日游戏「真诗还是云诗」**（`pages/game`，致敬「诗云」的构想）：每天 5 题，题目由本地日期（`progress.dateKey`）确定，同一天所有人相同。每题两句同形（五言或七言）的诗，一句是内置名家精选包（`getSelectedPack`，不联网）里的真句（优先唐诗三百首的五七言绝句、律诗），另一句是「云句」：按阅读节奏（五言 2+3，七言 4+3 或 2+2+3）从同长度真句里按原位置拼接字词，末字取自同一联位置（出句或对句）的句末字，作为没有平仄表时对声调的近似；云句保证不等于也不包含在语料的任何一句里。含生僻字（全库出现少于 3 次）的句子、佚名作者不出题。纯逻辑在 `services/gameCore.js`（种子、出题、云句、评分，有单测），读包在 `services/gameData.js`，页面只做展示：动画全部是 CSS transform / opacity，作答和揭晓各一次 `setData`。每天第一次完成调用 `progress.recordGameResult({correct, total, date})`，同一天重玩视为练习，不再计入；分享卡片「我在诗云里找到了 N/5 首真诗，你能分辨吗？」落地页是游戏页。星图页底部星坞的「真诗还是云诗」进入（`goGame`）。

- **每日诗云（星图页）**：逻辑放在 `pages/galaxy/journey.js`（混入 `Page`），页面文件只有几处调用。
  - **今日之星**：星图就绪后约 1.2 秒，若今天还没自动展示过，相机用 3.6 秒缓缓飞到当天的星，随后出现柔和的光晕（CSS 动画，约 8 秒后淡出，外围按连续天数画星轨）和底部的 `daily-card`（诗人、两句诗、一句轻话，渐次浮现）。触摸星空会收起光晕。每天自动展示一次，之后点底部星坞的「今日之星」才再次展示；展示即计入当天活跃（`recordActivity('daily')`）。开着诗人卡片、进度面板、诗签或首次引导时不打断。
  - **诗签**：`daily-card` 里点「诗签」，`poster-card` 用 canvas 2d 画 750×1100 的图（`shared/poster.js`：星空背景、星、诗句、诗人、日期、小程序名，配色跟当前星云），生成临时文件后作为分享封面：`onShareAppMessage` 在诗签打开时返回 `share.dailyMessage`（标题「今日之星 · 李白：「床前明月光」」，路径带 `?poet=`），也可以保存到相册。
  - **诗云模式**（`pages/galaxy/cloud.js` 和 `components/cloud-toggle`）：右侧一个很淡的点状云图标（顶栏布局：标题行与胶囊同高，其下是计数行，再下是横向铺满安全边距的朝代条；云图标单独占朝代条下方的一行，top 为 `computeTopbar().cloudTop`，所有值都由 `shared/topbar.js` 统一计算），轻点开关；前 3 次启动时跟在星坞引导之后脉冲一下并浮现「诗云」二字。开启后顶部居中出现一块安静的计数：「10 的 74 次方 种五言绝句」（`shared/quatrain.js`：词汇量 5000 时 5000^20 ≈ 9.5×10^73，取数量级 74）、「你已读过 N 首」（`progress.getSummary().poemsRead`，即展开过的不同诗作数）和一句随阅读量变化的话；数字用 `count-up` 滚动，每次开启重新从 0 数起，读新诗时实时更新。关闭时计数先淡出再移除。切换时诗人卡片会停掉渲染循环，云在关闭卡片后继续。
  - **从云里捞诗**（`pages/galaxy/cloud.js`、`components/fish-card`、`components/favorites-panel`）：诗云模式下轻点一个汉字，`engine.highlightCloud` 把它放大镀金，底部（星坞之上，不盖住星坞）安静地浮现一个固定大小的竖向滑动窗口（竖向 `swiper`，前后各留 84rpx 露出上一句和下一句），里面是带这个字的真诗，一次突出一联：当前这联全亮，邻近的更暗、更小（只是 CSS 过渡，没有逐帧 `setData`），字用金色，下面是诗人、朝代、《题目》，窗口下方有一个小小的「1 / N」；第一次出现多句时，计数位置会淡入「上下滑动，看更多」再淡去（只一次）。上下滑动卡片不会转动星图（卡片吞掉 `touchmove`，星图只响应画布上的触摸），点卡片外的空白处仍然收起卡片。操作是一排三个等宽、不换行的安静按钮，文字就是「收藏」「诗人」「分享」，各带一个细线小图标：收藏（存进 `progress` 的收藏夹，已收藏时图标变成金色实心）、诗人（相机飞到该诗人并打开诗人卡片，定位到这首诗）和分享（`open-type="share"`，标题「」里是上句，路径带 `?poet=`）。字符索引在第一次进入诗云模式时后台建好；「收藏」「诗人」「分享」始终作用于当前突出的那一句，诗人、题目、收藏图标随焦点切换（同一次点击内切换不会重新淡入，只有新的点击才会）。一句在焦点里停留约 0.6 秒才算读过（快速划过的不算），对它做了收藏、看诗人或分享也立即算；算读过时调用 `markPoemRead`，顶部「你已读过 N 首」实时更新，这句也加入卡片上方的淡淡一叠；成功捞到时轻震一次（`wx.vibrateShort({ type: 'light' })`，默认开，可在收藏面板里关）；在卡片里手指上下滑动、吸附到新的一句时（`swiper` 的 `change` 事件，`source` 为 `touch`）也轻震一次，同一个开关，120ms 内不重复，首次打开卡片和程序化切换不震。诗云模式里星和星名标签都不可点，轻点空白处收起卡片；底部提示改成「轻点汉字，从云里捞一句诗」，卡片出现时提示让位。卡片背后有一团羽化的暗色径向渐变（没有边框），正文更大更亮并带光晕，诗人和题目一行对比更高；诗云计数在卡片出现时收起最下面的一句话，卡片上方最多留两句旧的，免得在矮屏幕上碰到计数。第一次收藏时卡片下方浮现一行「已收藏，可在「我的收藏」查看」（只出现一次）。
    - **捞到的诗**：最近 5 句以淡淡的一叠留在卡片上方，点「分享这几句」会用 `poster-card` 画一张合并的卡片（`shared/poster.js` 的 `kind: 'fish'`）。
    - **收藏**：诗云模式里，开关下方有一个书签加星的图标，带数量角标和「收藏」二字（`components/fav-entry`）；不在诗云模式时，进度面板底部有一行「我的收藏 N ›」（面板仍然一屏放得下）。都打开同一个安静的全屏列表，点一句飞到这位诗人，「取消收藏」移除。
  - **点亮星图**：诗人卡片展示出诗作后触发 `viewed` 事件，星图页调用 `progress.markPoetRead`，卡片关闭后对这颗星 `engine.lightUp`；启动时 `engine.setLitStars(progress.litFlags(stars))`。读过的星常亮，没读过的压暗。
  - **里程碑**：点亮第 10、50、100 颗星时出现一圈缓慢扩散的光和一行字，不拦截操作。解锁新星云时也有一行同样的轻提示。
  - **进度面板**（底部星坞的「我的星图」）：`journey-panel`，七个朝代的同心弧环（`conic-gradient` + mask，错峰淡入），朝代图例是一两行紧凑的小标签（圆点、名称、点亮/总数）。整个面板在 667–915px 高的手机上一屏放下：环、星轨和色板的尺寸由 `shared/panelLayout.js` 按可用高度平滑缩放，空余高度均匀分配，只有更小的屏幕才退回滚动。星云色板每个都有自己的占位盒，选中环和光晕不会碰到下面的名称与「使用中」、中央的点亮总数（`count-up`）、10/50/100 里程碑、星轨（`orbit-ring`：每个连续活跃日一颗小星，每圈 30 天，最多 90 天，缓慢自转）和星云选择。面板打开时渲染循环暂停。
  - **星云皮肤**：`shared/skins.js`（`midnight` 默认，`aurora` 读满 10 首，`ember` 30 首，`violet` 100 首）。皮肤通过 `engine.setSkin` 改变星和星尘的色调与背景色，再叠一层 CSS 渐变星云；选择经 `progress.selectSkin` 持久化。

- **底部星坞**（`components/star-dock`，状态在 `services/dock.js`，键 `shiyun:dock:v1`）：「今日之星」「我的星图」「真诗还是云诗」三个入口放在底部居中的一排，各自一个细线发光图标（`assets/icon-dock-*.png`：地平线上的星、北斗形星座、环中的「云」），触控区 168×132rpx，背后有缓慢呼吸的光晕，没有边框和方块。
  - **前 3 次启动**：入口依次脉冲一下，名称在图标下方渐显，约 11 秒后一起淡去；第 4 次起不再出现。启动次数由 `dock.beginLaunch()` 计数。
  - **口号**：同样只在前 3 次启动、随名称一起出现：「点亮三千年的诗人星空」，细字、宽字距，位于屏幕上半部（距顶 30%，在顶栏之下、今日之星卡片和星坞之上），9 秒内淡入淡出，不拦截触摸。分享给朋友的标题也是这句口号（打开诗人时仍是诗人专属文案），朋友圈标题保持「每一位诗人都是一颗星，点亮你的诗云宇宙」。
  - **一次性提示**：「轻触下方的星，开始今天的诗云」只在第一次出现，9 秒后或第一次点击入口时淡出；出现时即记为已读。
  - **提示小点**：今日之星——卡片出现（自动弹出也算）即视为已看，当天小点熄灭，次日重新亮起；真诗还是云诗——直到当天完成一局（`progress.getSummary().game.today.plays > 0`）；我的星图——有新的里程碑或新解锁的星云，打开面板后清除。小点在页面 `onShow` 和进度事件时刷新。
  - **可见性**：星坞默认可见（样式里没有「先隐藏再显示」的状态），只有星图未就绪、诗人卡片、进度面板或诗签打开时才通过 `away` 淡出并停用点击；首次引导的遮罩、今日之星卡片、光晕都不会让它消失（今日之星卡片整体抬到星坞上方）。名称和提示用 `guide` 门控，等到没有引导遮罩和今日之星卡片时才开始播放。星坞在 DOM 里排在诗人卡片、今日之星卡片、面板之前，所以它们总是盖在星坞上面。顶栏在胶囊左侧，星坞在屏幕底部，互不重叠。

## 12. 修改契约

- 契约文件（本文、`constants.js`、`formats.js`、`contracts.d.ts`、`manifest.schema.json`）的改动必须单独提交，提交信息以 `contract:` 开头，并通知所有受影响的路。
- 改动数值编码或二进制布局时必须升 `DATA_VERSION` 或对应的 `FORMAT_VERSION`。
- `npm test` 里的契约测试必须保持通过。

## 13. 诗人关系（连线与「诗友」）

覆盖全库：凡是通过采纳规则的诗人对都保留，不再按诗作数量截断（早期版本的 `CORE_TOP` / `NODE_TOP` 已移除）。当前约 4849 条边、覆盖约 3400 位诗人，数据放在数据分包，主包不含解码和索引代码。总边数只影响分包体积和首次建索引；选中诗人时最多画 24 条线，所以每帧渲染开销不随总边数增长。

### 13.1 数据来源与许可

| 来源 | 内容 | 许可 | 位置 |
|---|---|---|---|
| 我们自己的诗题 | 「寄X」「和X」「次韵X」「挽X」「赠X」等；姓+字和全名，单独的字号只认白名单 | 上游 chinese-poetry 为 MIT，挖掘结果归本项目 | `pipeline/src/relations/mine-titles.mjs`，白名单 `pipeline/data/poet-relations.aliases.json` |
| 人工整理 | 名家之间的著名关系，每条带类型和简短依据，**需要人工审核** | 本项目 | `pipeline/data/poet-relations.curated.json` |
| literati-circle-graph | 诗人对和关系计数（不含诗文） | MIT，保留署名和 LICENSE | `pipeline/data/poet-relations.literati.json`、`pipeline/data/LICENSE.literati-circle-graph`，重新生成：`pipeline/scripts/extract-literati.mjs` |
| Wikidata | 师承、亲属、重要关系人 | CC0 | `pipeline/data/poet-relations.wikidata.json`，重新生成：`npm run relations:wikidata` |

自动来源里已知的误报（后人追和仰慕、同名异人、地名误配、传说）列在 `pipeline/data/poet-relations.exclude.json`，每条有理由；构建时丢弃，人工整理的条目永不被排除。

不使用任何有非商业限制的来源，仓库里也不放这类数据（`test/relations.test.mjs` 会扫描）。

### 13.2 关系类型

位掩码，一对诗人可以同时有多种类型。显示时取优先级最高的一种：师承 > 亲属 > 唱和 > 友 > 同僚 > 对手。

| 位 | 名称 | 芯片文字 | 线的颜色 |
|---|---|---|---|
| 1 | 师承 | 师 | 淡金 |
| 2 | 友（交往、赠答、送别、挽词） | 友 | 淡蓝 |
| 4 | 唱和（和、次韵、酬答） | 唱和 | 淡紫 |
| 8 | 亲属 | 亲 | 淡粉 |
| 16 | 同僚 | 僚 | 淡青绿 |
| 32 | 对手 | 敌 | 淡橙红 |

### 13.3 生成规则（`pipeline/src/relations/`）

- **诗题挖掘**：标题开头连续的触发词（和、次韵、酬、答、寄、赠、送、怀、哭、挽……）之后取最长的人名键；另有「X见寄」「X惠」等开头形式。键只有三种：全名（含去掉「释」的僧名）、姓+字（字取自小传里抽出的字号）、白名单里的单独字号；多个诗人共用一个键、或不在同一朝代组（先秦汉魏唐五代／宋元／清）时丢弃。「张监丞」这类官称截断也会丢弃。采纳规则：姓+字和三字以上全名一首即可，两字名需要两首，单独字号需要三首，双方互有诗则直接采纳。
- **合并**：无向去重，类型相或，权重取各来源最大值，每多一个来源加 6，上限 100；人工整理默认权重师承 80、友 72、唱和 72、亲属 80、同僚 56、对手 64，可用 `w` 覆盖。
- **排除**：合并后去掉 `poet-relations.exclude.json` 里的自动来源条目（人工整理的条目永不被排除），其余全部保留。
- **报告**：构建时打印每个来源的条数、各类型条数、有边诗人覆盖率（也写入 `pipeline/.cache/relations-report.json`）。二进制格式用 `u16` 存边数，超过 65535 条会在编码时报错。
- 人名对不上诗人表的人工整理条目会让构建失败，对不上的其他来源条目只打印。

### 13.4 二进制格式（`miniprogram/pkg-data/relations.js`，base64 of zstd）

小端。头 8 字节：`u8 version = 1`、`u8 0`、`u16 poetCount`、`u16 edgeCount`、`u16 0`；之后每条边 6 字节：`u16 a`、`u16 b`（`a < b`，`poetIndex`）、`u8 typeMask`、`u8 weight`（1–100）；按 `(a, b)` 排序且唯一。`poetCount` 必须等于星数，否则运行时当作没有关系数据。改布局要升 `FORMAT_VERSION`；`poetIndex` 随 `DATA_VERSION` 变化，升级数据时必须重建。

### 13.5 运行时

- `pkg-data/relations-lib.js`（入库，数据分包）：解码、类型常量、芯片文字和线色、邻接索引、线的顶点生成。`services/relations.js`（主包，很小）用 `require.async` 加载它和 `relations.js`：`loadRelations()` 得到索引或 `null`，`peekRelations()` 同步取已加载的索引，星图页启动时预加载。**真机上分包是异步下载的，第一次点击时可能还没就绪**，所以加载失败不会被缓存成「没有数据」：每次失败都 `console.warn('[relations] subpackage not ready (n/4): …')`，间隔 1.2、3、6 秒重试三次，全部失败返回 `null`，下一次调用从头再来；并发调用共用同一次加载。数据的星数与星表不符时只警告一次并关闭关系功能。`createRelationsLoader({ loadLib, decode, starCount, delay, warn })` 供测试注入。线的顶点生成（`buildLinks`，圆弧、四边形、最多 24 条）在数据分包里，不占主包。
- 索引 `neighbors(i)` 返回 `{ to, mask, weight, chip, rgb }[]`，权重从大到小；`links(i, stars)` 返回 `{ vertices, halo } | null`。
- **打包**：`relations.js`（关系边）和 `relations-lib.js` 都**入库**（`.gitignore` 里单独放行），拉取即有；`relations.js` 由 `npm run build:relations`（`build:data` 也会跑）从人工整理、排除清单和诗题挖掘生成并提交，构建的清理步骤不会删它，`test/relations.test.mjs` 检查入库的文件与重新生成的结果逐字节一致。其余构建产物（`data/stars.js`、`search-meta.js`、`pkg-data/bios.js`、`famous-selected.js`）不入库，`npm run doctor` 列出缺什么。`project.config.json` 的 `ignoreUploadUnusedFiles` 会丢掉没有被字面路径 `require` 的文件，所以 `services/relations.js` 同时写了 `require.async('../pkg-data/relations-lib.js')` 和 `require('../pkg-data/relations-lib.js')`，库里写 `require('./relations.js')`；`test/app-config.test.mjs` 检查所有指向 `pkg-data`、`data` 的 `require` 用相对路径、大小写正确、目标要么入库要么由构建产出。
- **诊断**：每次选中诗人（`openPoet` 唯一调用 `relationsOpen`，里面任何异常都变成一次报告，不会冒到点击处理里）都打一行日志，并在**诊断打开时**（默认关闭）弹一条 `wx.showToast`（无图标、约 2 秒）：「关系:ok 边8 顶点576」（约 0.9 秒后读引擎状态，`console.log` 带 draws 和 glError）、「关系:该诗人无边」（`console.warn`，卡片没有「诗友」行）、「关系:已显示」（同一位诗人再次选中）、「关系:缺少 pkg-data/relations.js」或「关系:缺少 pkg-data/relations-lib.js」（加载错误信息里点名了缺的文件）、「关系:子包未就绪」（其他加载失败，`console.error` 带完整错误）、「关系:setLinks异常 …」（带堆栈）、「关系:GL错误0x502」、「关系:已设线但未绘制」、「关系:未执行 …」（提前返回的原因）。**能不能弹由 `services/debug.js` 的 `diagnosticsOn()` 决定：只有存储开关 `shiyun:debug:v1` 恰好等于 `'on'` 才弹（任何版本，包括正式版），其他情况一律不弹（默认关闭，读存储抛异常也算关）**；打开方式：`wx.setStorageSync('shiyun:debug:v1', 'on')`。`console` 日志不受开关影响，一直写；`wx.showToast` 失败只记日志。
- **指纹**（诊断打开时才显示，默认隐藏）：星图页左下角一行很小的字 `build r7 · rel 4849#e0d6d4`：`r7` 是 `services/debug.js` 的 `CODE_REV`（每次改关系链路时加一，证明手机上跑的是新代码），`4849#e0d6d4` 是已加载的关系数据的边数和哈希（FNV-1a 前 6 位十六进制，证明数据真的打进了包）；数据没加载时显示 `✗pkg-data/relations.js`（缺的文件）或 `✗未加载`。`npm run doctor` 打印同一行，二者应一致。诗人卡片没有「诗友」行时，诊断打开才在原位显示灰色小字原因：「诗友: 缺少 pkg-data/relations.js」「诗友: 数据未加载」「诗友: 无记录」；默认整行不出现。
- 诗人卡片「诗友」一行（`components/poet-sheet`）：权重最大的最多 6 位，一行可横向滑动的小芯片（诗人名、朝代色点、关系文字），每个至少 64rpx 高、间距 16rpx，按下有高亮，点击带一次轻震（沿用捞诗的震动开关）。这一行在顶部拖拽区里，但 `drag.wxs` 只有在手指移动超过 8px 且以纵向为主时才接管手势，之前的 `touchstart` 一律 `return false` 会取消点击，是点芯片没反应的根因；横向滑动留给这一行自己的 `scroll-view`。点击触发 `openpoet { poetIndex }`，页面走 `flyAndOpen`，所以被筛掉朝代的诗人会先被加入显示，再飞过去。没有关系数据的诗人不显示这一行。

### 13.6 验证

`npm run verify` 解码生成的数据并检查：星数一致、边数在 1000–12000 之间、`a < b`、有序唯一、几对著名关系存在。`npm test` 覆盖编码、挖掘规则、人工整理文件格式、全量保留、引擎连线（假 WebGL）、页面混入和诗友芯片。

## 14. 诗人小信息（诗人卡片半屏档以上）

只用 chinese-poetry 的 8 个文集计算，不引入任何新数据源（不用任何有非商业限制的数据）。四项信息放在卡片内容区（`scroll-view`）顶部、小传之前，收起档不显示；顺序：排名 → 体裁条 → 常写字 → 字号籍贯；「诗友」一行仍在顶部拖拽区（收起档要看到）。这些元素只响应点击，拖拽手势只在顶部拖拽区。

### 14.1 诗作排名（运行时，不占数据）

`shared/poetRank.js`：按 `poemCount` 在星表里数，并列同名次、下一名跳号（1, 2, 2, 4）；「全库第 N 位 · 宋代第 M 位」，朝代名后加「代」，先秦、汉魏、五代不加。佚名等集体作者（`POET_FLAG.ANONYMOUS`）既不显示排名也不占名次。排名同步算出，不等数据分包。

### 14.2 体裁分布

`pipeline/src/poet-facts.mjs` 的 `genreBucket`，七类：五绝、七绝、五律、七律（体裁为「诗」且 6.2 的格律判别为五言/七言绝句/律诗，即**按句数 × 字数**）、词（文集体裁为词：宋词、五代诗词、纳兰性德）、曲（元曲）、其它（长篇、古诗、四言、杂言、诗经、楚辞等，其余一切）。**词牌不参与**判别，词一律按文集。诗作 **少于 5 首**的诗人不显示。显示：一条 8rpx 细的渐变色条（固定顺序，各段宽度正比于首数，柔和发光，色与朝代色协调），下面一行小字默认写最大的三类占比（「七律 46% · 五律 22% · 词 11%」）；**点按或长按**一段，改写为该类的全称、首数和占比（再点同一段回到默认），其余段变暗。每段的点按区高 36rpx。

### 14.3 常写的字

诗作 **少于 8 首**不显示。算法：按字统计每位诗人的字频（只数汉字；上游残留的异体字先归并，如 劒→剑、髪→发、窓→窗，`VARIANTS`），用 Monroe 等人的 informative-Dirichlet log-odds（z 值，先验强度 2000，基线是全库减去本人）相对全库的**显著度**排序，而不是纯频次；候选条件：本人用了至少 3 次、在全库字频前 2600 名之内（过滤剩余的生僻异体）、不在停用字表 `STOP_CHARS` 内（不 人 无 之 一 风 有 来 去 上 下 中 大 小 何 可 自 相 同 为 以 于 而 其 此 是 我 君 多 还 知 见 生 如 未 得 只 已 若 更 又 乃 所 者 也 矣 乎 焉 兮 耶 与，以及曲里的口语字 的 了 着 你 这 那 个）、不是诗人名字里的字；取前 5 个，不足 3 个则不显示。展示为一行大号小字，字用朝代色并带柔和发光。**目前只展示，不可点**：捞诗的字符索引只有云里的 256 个常用字、句子来自名家精选，而常写字多是「峡、巫、坡」这类不在其中的字，接上要另建索引，成本高，没有做。

### 14.4 字、号、籍贯

`parseIdentity(bio, name)`，保守，**宁缺毋滥**：只看小传的第一句（第一句不足 40 字时再加第二句，如「北宋文学家、书画家。」之后才是「字…号…」），按「，；」切成分句，只接受这几种整句形状：「字X」「号X」（含自/晚/又/别前缀、「X」取 1–3 / 2–6 个字，「、」后的别号不取）、「X人」「X（今Y）人」（X 为 2–7 个字；「今属」的「属」去掉）、以及本人姓名紧跟其前的写法（「白居易字乐天」）。拒绝：含「其先、居、徙、迁、籍、生于、者」等的分句，「诗人、词人、友人、后人、唐朝人」之类的 X人，「号称、号令」，含「才子、禅师、法师、沙门」的号，「初字」之类的复杂写法。展示一行小字（`字廷秀 · 号诚斋 · 吉州吉水（今江西）`），解析不出的项直接缺省，三项都没有就不显示；小传文字保持不变。各朝代覆盖率由 `npm run build:data` 打印（当前：唐 1308/2531 有小传的诗人，宋 5903/8846，元 6/8）。

### 14.5 数据与加载

- `miniprogram/pkg-data/poet-facts.js`（**入库**，约 145KB，`module.exports = "<base64 of zstd(JSON)>"`）：`{ v: 1, n: 诗人数, g: [index, 7 个计数, index, …], c: { index: "愁归江" }, b: [[index, 字, 号, 籍贯], …] }`，下标是 `poetIndex`（随 `DATA_VERSION` 变化，升级数据时必须重建）；`n` 必须等于星数，否则运行时关闭这几项（并警告一次）。`g` 只含 ≥5 首的诗人，`c` 只含 ≥8 首且有至少 3 个字的诗人。
- `pkg-data/poet-facts-lib.js`（入库的代码）：`createFacts(payload)` → `{ poetCount, get(i) → { genre, chars, ident } }`，`genreView`、`identText`；`services/poetFacts.js`（主包，约 1KB）用 `require.async` 加载并缓存，失败不缓存、下次打开卡片再试，返回 `null` 表示没有数据。数据晚到时卡片补一次 `setData`（排名一直在），换诗人后迟到的数据不会落到新诗人上。
- 卡片数据字段：`rankText`、`genre`（`{ total, segs[{k,n,name,full,color,pct}], top }` 或 `null`）、`genreSel`、`genreNote`、`chars`、`ident`。
- **打包**：`build:data` 重新生成 `poet-facts.js`（确定性，同一份上游数据结果相同）；`npm run doctor` 把它和 `poet-facts-lib.js` 列为「已入库」文件；`npm test` 核对它与星表的诗人数一致、每位诗人的体裁计数之和等于作品数。

## 15. 选本与主题（星图上的「必背」芯片与搜索条目）

地图上的星是诗人，所以一个选本或主题**点亮**一位诗人当且仅当他至少有一首诗在其中，并记下入选首数。全部逻辑和数据在数据子包 `pkg-data`，主包只有一个几百字节的加载器和接线。

- **数据**：`pkg-data/collections.js`（**入库**，约 126KB，`module.exports = "<base64 of zstd(JSON)>"`）：`{ v: 2, n: 诗人数, sets: [{ id, kind: 'select'|'theme'|'festival', name, quick, aliases, poets, poems, d, m }] }`，`d` 是 `[诗人下标的差值, 入选首数, …]`（诗人下标升序），`m` 按同样的诗人顺序逐位诗人列出入选诗作的 `poemIndex`（诗人完整诗作列表里的位置，升序，按诗人做差分编码；「节令」没有 `m`，由各节日的并集得出）。v2 比 v1 多了 `m`，模块约 126KB（zstd 94KB），数据分包 1776KB / 1900KB。`pkg-data/collections-lib.js`（入库的代码）：`createCollections(payload, stars)` → `members(id)`（`flags` / `counts`）、`totals(id, mask)`（按朝代掩码统计诗人数与首数）、`searchItems(query)`、`mergeSearch(page, token)`、`apply(page, { id, force })`、`filterPoems(pick, poetIndex, poems, focus)`；`load()` 解码并校验诗人数与星表一致（不一致拒绝加载，并要求重新构建）。`services/collections.js`（主包，不到 0.6KB）用 `require.async` 加载并缓存，失败不缓存（并 `console.warn`）。**`require.async` 的路径必须是字符串字面量**：打包器按字面量静态解析，用变量时真机上永远加载不到、选本和主题整个不出现，只在 Node 里看不出来；`test/collections.test.mjs` 扫描全部 `require.async(` 守着这一点。
- **构建**：`pipeline/src/collections/`（`match.mjs` 匹配、`themes.mjs` 主题规则、`index.mjs` 生成）。`npm run build:data` 在小传之后重新生成 `collections.js` 以及 `pipeline/reports/collections.json`（匹配率、未匹配篇目、规则命中数、与上游标签的对照）和 `collections-themes.md`（每个主题的抽样，供人工抽查）；`npm run build:collections` 只重算它们。`npm run collections:extract`（`pipeline/scripts/extract-collections.mjs`）从锁定的 chinese-poetry 提交重建三份上游名单。`verify` 检查模块可解码、诗人数与星表一致、没有空集；`doctor` 把两个文件列为已入库；`test/collections.test.mjs` 守着匹配与主题规则、库、已入库数据与重新生成结果一致（漂移测试）。
- **名单**（`pipeline/data/collections/*.json`，每份 `{ id, name, source, count, items: [[题目, 作者, 首句, 别题?]] }`，首句只用来区分同题或同词牌的作品）：

| 选本 | 来源 | 条数 | 命中（题目） |
|---|---|---|---|
| 小学必背 | 部编版（统编版）小学语文教材（2016 年起使用）及《义务教育语文课程标准（2011 年版）》附录“优秀诗文背诵推荐篇目”（小学 75 首） | 79 | 74（94%） |
| 初中必背 | 部编版初中语文教材（2017 年起使用）及同一课标附录（初中 61 篇的诗词曲部分） | 53 | 50（94%） |
| 高中必背 | 部编版高中语文必修上下册、选择性必修（2019 年起使用）及《普通高中语文课程标准（2017 年版 2020 年修订）》附录“古诗文背诵推荐篇目”（72 篇）的诗词曲部分 | 30 | 29（97%） |
| 唐诗三百首 | chinese-poetry `蒙学/tangshisanbaishou.json`（MIT，上游收 320 首含补遗） | 320 | 317（99%） |
| 宋词三百首 | chinese-poetry `宋词/宋词三百首.json`（MIT，上游收 280 首，不足 300） | 280 | 275（98%） |
| 古诗十九首 | 萧统《文选》卷二十九，手工整理（首句即篇名） | 19 | 19（100%） |
| 千家诗 | chinese-poetry `蒙学/qianjiashi.json`（MIT，谢枋得、王相编） | 219 | 180（82%） |
| 诗经 / 楚辞 | 语料里的同名文集整体（305 首 / 65 首） | 305 / 65 | 100% |

  - **部编版三份是手工整理的**：离线没有可抓取的权威来源，名单凭课标附录与教材篇目整理，**只收有把握的篇目，数量少于官方清单**（小学 79 对官方 75 首加教材篇目，初中、高中明显偏少），每份文件的 `source.provenance` 写明了这一点；上游的 `小学古诗 / 初中古诗 / 高中古诗` 标签（47 / 58 / 12 首，来源年代不明）只作抽查，**没有并入**。要补全请直接编辑对应 JSON 再 `npm run build:collections`。其余手工项只有古诗十九首。
  - 不使用非商业许可的数据集；诗作本身是公有领域，三份上游名单是 MIT。
  - **匹配**（`match.mjs`）：按作者找到诗人（佚名对应全部佚名星），再依次用 ① 首句相同；② 首句前四字相同；③ 同长度的首句逐字相同比例 ≥ 70%（容忍 峰/烽 疎/疏 这类异文）；④ 题目归一化后相同且只对应一首（或首句最像的几首）。比较前全部转简体、去标点和括号、去掉「其二 / 二首 一」后缀。词的题目只是词牌，所以词只能靠首句匹配。非首句相同的命中（`fuzzy`）逐条记在报告里供抽查。
  - **未匹配**：小学 `江南 / 长歌行（佚名乐府）、夜宿山寺（李白）、清明（杜牧）、所见（袁枚）`；初中 `饮酒 / 归园田居（陶渊明）、式微`；高中 `归园田居`；唐诗三百首 `经邹鲁祭孔子而叹之、阙题、秋夜曲`；宋词三百首 5 首（同词牌异文）；千家诗 39 首（多为语料里没有或署名不同）。完整清单见 `pipeline/reports/collections.json`。
- **主题**（`themes.mjs`，只看语料文字；词的题目是词牌，所以把词序（prologue）并进题目文字）。**精度优先**：只在题目命中关键词时打标；唯一的正文规则是 边塞（至少 3 个**不同**的线索词，单个常见字或同一词重复都不算）。抽查中其余正文规则错得太多（顺带提到的节日或地名不是主题），已全部去掉。另有三条总规则：① 回应他人之作的题目（次韵 酬 答 依韵 用…韵 奉和 再用 步 追和 开头）不打；② 非词的题目超过 16 个汉字（咏物 9 个、山水田园 12 个）视为即事长题，不打；③ 每个主题有自己的排除（送春 送秋 不是送别，昭君出塞图 不是边塞，咏怀 咏史 不是咏物，山中秋夜 不是中秋，上元元年 是年号等）。

| 主题 | 题目关键词（举例） | 首数 / 诗人数 |
|---|---|---|
| 送别 | 送X、留别 赠别 惜别 饯别 离亭 折柳 渭城曲 阳关，送…之/归/赴/还/往/使/入/游/出 | 46,690 / 4,406 |
| 思乡 | 思乡 怀乡 乡思 乡愁 望乡 思归 归思 客思 旅思 羁旅 旅怀 归梦 思家 客中，…夜思 | 1,609 / 690 |
| 边塞 | 塞下 塞上 出塞 入塞 塞曲 从军 边词 征人 陇头 关山月 凉州 燕歌 战城南 玉门 横吹 雁门…；正文 ≥ 3 个不同线索词 | 3,796 / 995（正文 390） |
| 山水田园 | 田家 田园 村居 农家 渔父 渔歌 山居 山村；游/泛/望 + …山/湖/溪/泉/瀑布/岩/洞/峰/岭/潭/涧；登 + …山/峰/岭 | 7,852 / 2,333 |
| 咏史怀古 | 咏史 怀古 览古 读史 古迹 旧址 遗址 故宫 故垒 故城 古战场 赤壁 马嵬 铜雀 吊古；过…墓/祠/庙/故城；题…祠/庙/墓 | 5,993 / 1,772 |
| 咏物 | 咏X（不含 咏怀 咏史…）、或题目就是一个物名（梅 菊 蝉 雁 琴 剑 …） | 4,232 / 1,589 |
| 爱情 | 相思 闺怨 闺情 闺思 春怨 秋怨 怨情 寄内 赠内 悼亡 情诗 长相思 子夜歌 望夫 寄远 | 3,574 / 923 |
| 节令（并集） | 下面各节日的并集 | 16,236 / 2,956 |
| 春节 / 中秋 / 重阳 / 清明 | 除夕 元日 守岁 新年…；中秋 八月十五 十五夜；重阳 重九 九日（开头）茱萸；清明 寒食 上巳 踏青 扫墓 | 3,956 / 2,271 / 2,991 / 2,487 |
| 元宵 / 端午 / 七夕 | 元夕 上元 灯夕 观灯；端午 端阳 重五 竞渡 龙舟；七夕 乞巧 鹊桥 牛女 织女 | 1,867 / 1,142 / 1,602 |

  - **精度与召回**：精度估计来自对每个主题题目规则确定性抽样 12 首的人工核对（`collections-themes.md` 里可复核，24 首含正文规则）：送别、思乡、各节日约 95–100%；山水田园、咏史怀古、爱情、咏物约 90%；边塞约 85–90%（正文规则约 80%）；咏物加排除规则前抽样只有约 75%，错的多是「咏诸废宫」「咏…送…」一类，现已排除。每个主题只抽了 12 首，所以这些是量级而不是置信区间。另有一把独立的尺子：上游 全唐诗/宋词 有一部分诗带主题标签（`report.upstreamTagCheck`），在带这些标签的诗里规则命中的诗有多大比例同样带对应标签——送别 95%、咏史怀古 94%、咏物 93%、边塞 88%、思乡 88%、山水田园 80%、爱情 71%（上游标签本身不全，真实精度更高；这里只是下界）。**召回故意很低**（该子集里：送别 62%、边塞 56%、咏史怀古 24%、咏物 20%、山水田园 18%、爱情 7%、思乡 4%），因为不靠正文猜。明清诗题多以「送…」开头，所以送别量最大。
- **界面**：
  - 条：「全部 | 小学 | 初中 | 高中 | 先秦 … 清」在同一条横向滚动里（同一行，顶栏高度不变），全部互斥单选，「全部」默认亮着。选中小学 / 初中 / 高中后非成员的星压暗到 12% 亮度（`engine.setMemberStars(flags)`：每星一个 `aOff` 属性、着色器里 `1 - 0.88 * aOff`，星尘不受影响，不动 `uShowA/uShowB`），朝代回到全部布局（点亮只压暗，不重排，朝代星图与点亮互斥）；顶部「N 位诗人 · M 首」改成入选的诗人数和入选诗作数，星名标签只挑成员并在名字后带入选首数（如「李白 21」）；选中时轻提示「小学必背 · 40 位诗人 · 81 首」；点同一个再取消。唐诗三百首没有胶囊，只在搜索的选本里。加载失败时轻提示「选本暂时无法加载」。不持久化。
  - 搜索：诗人页输入关键词时，名称或别名包含它的选本和主题（按 选本、主题、节令 的顺序，最多 6 条，名称下一行写「选本 · 74 位诗人 · 344 首」）排在诗人结果上方；**输入为空时**（搜索框一打开就是聚焦且未输入）诗人列表上方列出全部入口，分「选本」「主题」两组（主题组含各节令）。点一条回到星图并应用同一个点亮筛选（不会切换成取消，也会先回到全部朝代布局）。别名例如：小学古诗、唐诗三百、离别、乡愁、元夕、扫墓。条目由 `collections-lib.js` 的 `mergeSearch` 在子包加载后并入，列表总数的摘要要减去这些行（`poets.extra`）。
- **诗人详情面板**（`components/poet-sheet`，属性 `collection` 由星图页传 `collectionId`）：选本 / 主题生效时，诗作列表只显示该诗人入选的诗（按 `poemIndex` 与 `m` 匹配；从搜索打开的那一首即使不在选本里也保留），列表头（诗作标题下、滚动区内，不在拖拽区）显示「小学必背 · 3 首」和「查看全部」按钮：点后显示全部，再点（按钮变成「只看入选」）回到只看入选；换诗人时回到只看入选；点「全部」或选了朝代后恢复原样（面板打开时选中搜索条目会立即生效）。选本数据没加载出来，或该诗人入选的诗都不在本机已有的诗作里（内置名家精选只有部分诗）时，面板照常显示全部，不会是空的。末行「共 N 首」数的是当前显示的。拖拽、层级逻辑没有改动。
- **主包体积**：新增的主包代码只有接线：引擎一个属性和一个方法、芯片模板、`services/collections.js`、搜索页合并几行；数据、规则和逻辑全在 `pkg-data`（`collections.js` 约 24KB zstd，base64 后约 32KB，数据分包 1681KB / 1900KB）。
