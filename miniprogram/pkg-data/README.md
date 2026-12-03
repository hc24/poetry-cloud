# miniprogram/pkg-data（数据分包，只有一个占位页）

| 文件 | 说明 |
|---|---|
| `bios.js` | 构建产物：全部诗人小传（base64 of bios.bin.zst，约 960KB） |
| `famous-selected.js` | 构建产物：内置名家精选离线包（base64 of famous-selected.bin，约 250KB） |
| `relations.js` | **入库**：诗人关系边（base64 of zstd，约 4KB），由 `npm run build:relations` 生成并提交，格式见 docs/contracts.md 第 13 节 |
| `poet-facts.js` | **入库**：每位诗人的体裁分布、常写字、字号籍贯（JSON 经 zstd 再 base64，约 145KB），由 `npm run build:data` 生成并提交，规则见 docs/contracts.md 第 14 节 |
| `poet-facts-lib.js` | 入库的代码：小信息的解码和展示（体裁条分段、字号籍贯一行），由 `services/poetFacts.js` 用 `require.async` 加载 |
| `view-layout.js` | 入库的代码：按朝代把诗人重新排布成一幅完整星图的确定性算法，由 `services/viewLayout.js` 用 `require.async` 加载（不在主包里），见 docs/contracts.md 第 11 节「朝代星图」 |
| `relations-lib.js` | 入库的代码：关系数据的解码、类型常量和邻接索引，由 `services/relations.js` 用 `require.async` 加载（不在主包里） |

`bios.js` 和 `famous-selected.js` 是构建产物，不入库，由 `npm run build:data` 生成。通过 `miniprogram/data/index.js` 的 `getBios()`、`getSelectedPack()` 用 `require.async` 加载；`app.json` 的 `preloadRule` 让星图页打开时就在后台预下载。

`placeholder/` 是入库的占位页：开发者工具要求每个分包至少声明一个页面，没有任何入口会跳到它。`preloadRule` 里必须写分包的 root（`pkg-data`），不是 name。
