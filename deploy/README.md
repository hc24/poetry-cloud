# deploy（e 路：部署与 CI）

本目录和 `.github/workflows/` 由 e 路负责。目标：把 `dist/poetry/` 原样发布到你自己的静态文件服务器，不需要数据库，也不需要服务端代码。

## 待交付文件

| 文件 | 内容 |
|---|---|
| `deploy/nginx.conf` | `location /poetry/` 示例：`.bin`/`.zst` 关闭 gzip、`Accept-Ranges bytes`、`application/octet-stream`；`v*/packs|poets|embedded/` 发 `Cache-Control: public, max-age=31536000, immutable`；`manifest.json` 发 `no-cache`；TLS 1.2+ |
| `deploy/sync.sh` | rsync 上传：先传 `embedded/`、`packs/`、`poets/`，**最后传 `manifest.json`**；不对已发布版本目录用 `--delete`；带重试；结束后 curl 线上 manifest 复核 sha256 |
| `.github/workflows/deploy-data.yml` | 仅 `workflow_dispatch`：构建、校验、调用 sync.sh；密钥走 GitHub Secrets |

## GitHub Secrets（deploy-data.yml 使用）

| 名称 | 内容 |
|---|---|
| `DEPLOY_SSH_KEY` | 专用部署账号的私钥（该账号只对 `/var/www/poetry/` 有写权限） |
| `DEPLOY_HOST` | 服务器地址 |
| `DEPLOY_USER` | 部署账号 |
| `DEPLOY_PATH` | 例如 `/var/www/poetry` |
| `DEPLOY_KNOWN_HOSTS` | 服务器 host key，避免首次连接交互 |
| `POETRY_PUBLIC_URL` | 例如 `https://poetry.example.com/poetry`，用于上线后复核 |

## 上线前提（微信规定）

- 域名已完成 ICP 备案，使用系统信任的 HTTPS 证书（iOS 不接受自签名），TLS 1.2 及以上。
- 小程序后台「开发管理 - 开发设置 - 服务器域名」里，同一域名同时加入 **request 合法域名** 和 **downloadFile 合法域名**。
- 仓库公开或私有不影响白名单；不要用 GitHub 的任何域名托管诗作文件。
