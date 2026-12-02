# miniprogram/data

构建产物目录，**不入库**（见根目录 `.gitignore`）。由 `npm run build:data` 生成并复制到这里：

| 文件 | 格式 |
|---|---|
| `stars.bin.zst` | docs/contracts.md 第 2 节 |
| `bios.bin.zst` | 第 3 节 |
| `search-meta.json.zst` | 第 4 节 |
| `famous-selected.bin` | 第 5 节（内置离线包，complete = false） |

解析这些文件的读取函数放在 `data/loader.js`（a 路负责，供 b、c、d 路调用）：
`parseStars`、`parseBios`、`parseSearchMeta`、`decodePackHead`、`decodeCatalog`、`decodePoetFrame`，输入均为字节（zstd 帧需先解压）。这些都是纯函数，不碰文件系统；读文件和下载由 d 路负责。

zstd 解压器 fzstd 放在 `miniprogram/vendor/fzstd.js`（a 路引入，固定版本，所有路共用）。
