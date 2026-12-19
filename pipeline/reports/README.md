# pipeline/reports

`werneror.json` 是阶段 A（`npm run werneror`）的产物，用来人工核对扩充数据后再进阶段 B。
它由 `pipeline/src/werneror-report.mjs` 生成，原始 CSV 缓存在 `pipeline/.cache/werneror/`，
被接受的诗歌写在 `pipeline/.cache/werneror/poems.jsonl`（都进 `.gitignore`，只有这份报告入库）。

## 来源与范围

Werneror/Poetry，固定 commit 见 `pipeline/source.werneror.json`，MIT（Copyright (c) 2018 Werner）。
只取 1912 年以前的桶；`先秦` 已有（诗经、楚辞），宋、唐两桶我们比它全，`清末民国初` 之后
六个桶含在世作者版权，都不取。不取的理由逐条写在 `excludedBuckets` 里。

## 桶到朝代的映射

朝代先按 slug 落地，阶段 B 才换成 code；`ming` 是阶段 B 要新增的第 8 个 code。

| 桶 | slug | 说明 |
|---|---|---|
| 汉、魏晋、南北朝、隋、隋末唐初 | `hanwei` | 并入现有的「汉魏」壳 |
| 辽、金、金末元初 | `song` | 并入「宋」壳（辽、金不再单独成列） |
| 元、宋末元初 | `yuan` | |
| 明_1~4、元末明初 | `ming` | 新增朝代 |
| 清_1~2、明末清初 | `qing` | |

## 清洗规则

按顺序判定，命中的计入 `dropped`，每条记录只计一次：

| 规则 | 含义 |
|---|---|
| `empty` | 正文为空 |
| `dirty-name` | 作者名里有未修复的 `?`、`□`、`■`、括号、数字、`某氏` |
| `garbled` | 正文含缺字占位符 `?`、`□`/`■`、私用区字符或残留拉丁字母 |
| `too-short` | 去掉标点后不足 8 个汉字 |
| `duplicate-existing` | 与已有诗正文相同（去标点比较）且作者相同 |
| `attribution-conflict` | 与已有诗正文相同但作者不同（源数据归属有误或互见），整首丢弃 |
| `duplicate-in-source` | 本次导入里同作者重复出现 |
| `increment-skipped` | 已有诗人的新增诗：首批只收词，以及元、金、宋末元初桶 |

作者名以 `（` 截断的（`王佐（汝学`）会被修回本人（`王佐`），记在 `repairedNames`，不丢诗。
`aliases` 是「≥50% 诗作与已有诗人同文、且至少 2 首」判定的别名，合并到已有诗人。
数量远低于调研里的 265 位，因为那 265 位大部分在宋、唐桶里，而这两个桶我们不取。

## 已知噪声

- `汉` 桶里有几条宋诗被源数据标成「汉」（作者 `汉伦`/`汉孺`/`汉老`/`汉臣`，共 9 首），
  与已有诗重合的已按 `attribution-conflict` 丢弃，剩下的无法无损识别。
- 体裁靠题目的词牌/曲牌判断：词牌取自现有 1,476 个，曲牌取自元曲 1,072 个，判不出的按诗处理，
  所以少数词会被算作诗（`genre` 里的数字可以对照）。
- 源数据本身有归属错误（如汪广洋名下的《苏溪亭》），只能靠与已有诗同文这一层拦住一部分。

## 重新生成

```bash
npm run werneror
```

下载 18 个桶约 119MB，已缓存的不会重下；跑完读 `werneror.json` 的 `totals`、`byDynasty`、
`byBucket` 和抽样看 `poems.jsonl`，再决定是否进阶段 B。
