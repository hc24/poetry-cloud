# miniprogram/pkg-data（数据分包，只有一个占位页）

| 文件 | 说明 |
|---|---|
| `bios.js` | 构建产物：全部诗人小传（base64 of bios.bin.zst，约 960KB） |
| `famous-selected.js` | 构建产物：内置名家精选离线包（base64 of famous-selected.bin，约 250KB） |

两者都不入库，由 `npm run build:data` 生成。通过 `miniprogram/data/index.js` 的 `getBios()`、`getSelectedPack()` 用 `require.async` 加载；`app.json` 的 `preloadRule` 让星图页打开时就在后台预下载。

`placeholder/` 是入库的占位页：开发者工具要求每个分包至少声明一个页面，没有任何入口会跳到它。`preloadRule` 里必须写分包的 root（`pkg-data`），不是 name。
