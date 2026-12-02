# manifests

每次发布到服务器的 `manifest.json` 都在这里留一份副本，文件名 `v{dataVersion}.json`，由 `pipeline` 的 publish 阶段写入并提交。

作用：仓库里不存诗词数据，但可以凭这份副本和 `pipeline/source.lock.json` 核对服务器上的文件是不是这一版代码构建出来的（同一 commit 构建结果逐字节相同）。

格式：[`pipeline/schema/manifest.schema.json`](../pipeline/schema/manifest.schema.json)，示例：[`docs/examples/manifest.example.json`](../docs/examples/manifest.example.json)。
