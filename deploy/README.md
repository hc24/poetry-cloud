# deploy：把诗作发布到你自己的静态服务器

服务器只需要一个静态文件服务（nginx），**不需要数据库、不需要任何服务端代码**。

| 文件 | 作用 |
|---|---|
| [`UPLOAD.md`](UPLOAD.md) | **给 do3x.com 的通俗上传说明**：目录结构、宝塔/scp/rsync 三种上传方法、响应头、小程序后台域名、上线后的 curl 验证 |
| [`nginx.conf`](nginx.conf) | 站点配置示例：`.bin`/`.zst` 关闭 gzip、支持 Range（206）、版本目录长期 immutable 缓存、`manifest.json` 不缓存、隐藏上传中的临时文件、TLS 1.2+、HTTP 跳 HTTPS |
| [`sync.sh`](sync.sh) | rsync 上传：先传数据，**最后原子替换 `manifest.json`**；可断点续传、可重复执行、不删除已发布文件；`DRY_RUN=1` 只预览 |
| [`check-live.mjs`](check-live.mjs) | 上线复核：线上 manifest 与本地一致、每个包大小、Range 返回 206 且无压缩、缓存头；`--full` 时逐个校验 sha256 |
| [`../.github/workflows/deploy-data.yml`](../.github/workflows/deploy-data.yml) | 可选的 CI 发布：仅手动触发（默认 dry run），构建、校验、上传、复核 |

这三样都在本仓库的环境里实测过：nginx 1.24 加载 `nginx.conf` 后用 `check-live.mjs --full` 全部通过；`sync.sh` 通过 SSH 上传 13454 个文件后逐个比对 sha256 一致，重复执行只传输约 320KB 的文件清单。

## 手动发布（默认）

```bash
npm run build:data && npm run verify
DEPLOY_HOST=poetry.example.com DEPLOY_USER=deploy DEPLOY_PATH=/var/www/poetry \
POETRY_PUBLIC_URL=https://poetry.example.com/poetry ./deploy/sync.sh
```

可选变量：`DEPLOY_PORT`（默认 22）、`DEPLOY_SSH_KEY`（私钥路径）、`DATA_VERSION`（默认取 dist 里最新版本）、`DRY_RUN=1`。

服务器上的目录结构：

```
/var/www/poetry/v1/
  manifest.json
  embedded/   stars.bin.zst  bios.bin.zst  search-meta.json.zst
  packs/      famous-selected.bin  famous-full.bin  dynasty/{xianqin,hanwei,tang,wudai,song,yuan,qing}.bin
  poets/      {朝代}/{poetId}.zst   共 13441 个
```

合计约 102MB（离线包约 60MB，含名家全作与朝代包的重叠部分；单诗人文件约 42MB）。

数据有任何变化都发到新目录 `v2/`，不要覆盖 `v1/`：正在下载旧版本的用户不受影响，新版小程序只读 `v2/`。

## CI 发布（可选）

在仓库 Settings → Secrets and variables → Actions 里配置：

| Secret | 内容 |
|---|---|
| `DEPLOY_SSH_KEY` | 专用部署账号的私钥（该账号只对 `/var/www/poetry/` 有写权限） |
| `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan -p <端口> <服务器>` 的输出，避免首次连接交互 |
| `DEPLOY_HOST` / `DEPLOY_USER` / `DEPLOY_PATH` | 服务器地址、部署账号、数据根目录（如 `/var/www/poetry`） |
| `DEPLOY_PORT` | 可选，默认 22 |
| `POETRY_PUBLIC_URL` | 如 `https://poetry.example.com/poetry`，用于上线复核 |

然后在 Actions 页面手动运行 `deploy-data`，先保持 `dry_run` 勾选看一遍，再取消勾选正式发布。GitHub 的机器在境外，连境内服务器偶尔较慢，`sync.sh` 自带重试和断点续传。

## 上线前提（微信规定，无法绕过）

- 域名完成 **ICP 备案**（新备案域名 24 小时后才能填进后台），不能用 IP。
- **系统信任的 HTTPS 证书**，信任链完整；iOS 不接受自签名证书；TLS 1.2 及以上。
- 小程序后台「开发管理 → 开发设置 → 服务器域名」：同一域名同时加入 **request 合法域名** 和 **downloadFile 合法域名**。
- 然后把 `miniprogram/config.js` 的 `POETRY_BASE_URL` 改成 `https://你的域名/poetry`（本仓库已设为 `https://do3x.com/poetry`，目录与网址一一对应：`<网站根>/poetry/v1/...` ↔ `https://do3x.com/poetry/v1/...`）。
- 小程序后台填的是域名本身 `https://do3x.com`，不带 `/poetry` 路径。逐步操作见 [`UPLOAD.md`](UPLOAD.md)。
- 响应头要点：`.bin`/`.zst` 已是 zstd 压缩，必须关闭 gzip、不加 `Content-Encoding`；支持 Range（206）；`manifest.json` 用 `no-cache`，其余用 immutable 长缓存；小程序请求不需要 CORS。
- 仓库公开或私有不影响白名单；不要用 GitHub 的任何域名托管诗作文件。
