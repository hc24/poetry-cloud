# miniprogram/data

| 文件 | 入库 | 说明 |
|---|---|---|
| `index.js` | 是 | 读取入口：`getSearchMeta()` 同步；`loadStars()`、`getBios()`、`getSelectedPack()` 返回 Promise（星表和小传在分包 `pkg-data`），`getStars()` 在加载完成后返回星表 |
| `loader.js` | 是 | 全部格式的纯解码函数，见 docs/contracts.md |
| `search-meta.js` | 否 | 构建产物：`module.exports = "<base64 of search-meta.json.zst>"` |

为什么是 `.js` 而不是 `.bin`：微信上传代码包时只保留白名单后缀，`.bin` / `.zst` 会被静默丢弃。

clone 之后先在仓库根目录执行 `npm run build:data` 生成这些文件。
