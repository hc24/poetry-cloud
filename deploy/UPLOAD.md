# 把诗文数据上传到 https://do3x.com（通俗版）

> **浏览器下载大文件会失败**（单个约 100 MB 的 `shiyun-data-do3x.tar.gz` / `.zip` 会提示 too large to download in the browser）。请改用下面的**分卷包**：6 个 zip，每个 10~36 MB，全部解压到同一个目录就是完整数据。分卷包放在同目录的 `parts/` 里。

你拿到的数据解压后只有一个 `poetry/` 文件夹。把它放到网站根目录下，小程序就会从 `https://do3x.com/poetry/v1/...` 读取诗文。服务器不需要数据库，也不需要运行任何程序，只要一个能提供静态文件的 nginx。

小程序里的数据地址已经配好：`miniprogram/config.js` 中 `POETRY_BASE_URL = 'https://do3x.com/poetry'`。

## 0. 分卷包清单

6 个 zip 互不重复、互不冲突，**顺序无所谓**，全部解压合并到同一个目录后得到完整结构（共 13,455 个文件）。每个 zip 里面都已经带着 `poetry/v1/...` 路径，不要自己再套文件夹。

| 文件名 | 大小 | 内容 | 文件数 |
|---|---|---|---|
| `shiyun-data-do3x-part01-base.zip` | 14.8 MB | `SHA256SUMS.txt`、`manifest.json`、`embedded/`、`famous-selected.bin`、`famous-full.bin` | 7 |
| `shiyun-data-do3x-part02-dynasty-packs-except-song.zip` | 10.0 MB | 唐、元、先秦、汉魏、五代、清的朝代包 `packs/dynasty/*.bin` | 6 |
| `shiyun-data-do3x-part03-dynasty-pack-song.zip` | 35.6 MB | 宋代朝代包 `packs/dynasty/song.bin` | 1 |
| `shiyun-data-do3x-part04-poets-tang-yuan-and-others.zip` | 9.8 MB | `poets/` 里除宋以外所有朝代的诗人文件 | 3,800 |
| `shiyun-data-do3x-part05-poets-song-1of2.zip` | 17.0 MB | `poets/song/` 前半 | 4,618 |
| `shiyun-data-do3x-part06-poets-song-2of2.zip` | 17.1 MB | `poets/song/` 后半 | 5,023 |

> 宋代朝代包 `song.bin` 本身是一个 35.8 MB 的已压缩文件，不能在保持文件完整的前提下再拆小，所以 part03 约 36 MB。如果浏览器连这一个也下不下来，用 `parts/fallback/` 里的备用拆分（第 0.1 节）。

### 合并解压步骤

**Windows（资源管理器）**

1. 把 6 个 zip 下载到同一个文件夹，比如 `D:\shiyun\`，并新建一个空文件夹 `D:\shiyun\out\`。
2. 对第一个 zip 右键 →「全部解压缩…」，目标选 `D:\shiyun\out\`，点「解压缩」。
3. 对其余 5 个重复第 2 步，目标仍然是同一个 `D:\shiyun\out\`。因为文件不重复，不会出现「替换文件」的提示；如果真的弹出，说明某个 zip 解压了两次，选「跳过」即可。
4. 全部完成后应有 `D:\shiyun\out\poetry\v1\manifest.json`。

**Windows（7-Zip，更快）**

1. 全选 6 个 zip → 右键 → 7-Zip →「提取到当前位置」旁边的「提取文件…」。
2. 目标目录填 `D:\shiyun\out`，**取消勾选「提取到 <文件夹名>」**（也就是不要为每个 zip 单独建子文件夹），点确定。
3. 7-Zip 对多个选中的 zip 会依次解压到同一个目录，即合并。

**Mac / Linux**

```bash
mkdir out && for z in shiyun-data-do3x-part0*.zip; do unzip -q -o "$z" -d out; done
```

### 合并后校验

每个文件的 sha256 都在 `poetry/SHA256SUMS.txt` 里（路径相对 `poetry/` 目录），共 13,454 行。

**Windows PowerShell**（在 `poetry` 文件夹里运行）：

```powershell
cd D:\shiyun\out\poetry
$bad = 0
Get-Content SHA256SUMS.txt | ForEach-Object {
  $hash, $path = $_ -split '  ', 2
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLower() -ne $hash) { Write-Host "BAD: $path"; $bad++ }
}
if ($bad -eq 0) { "全部正确" } else { "$bad 个文件不对" }
(Get-ChildItem -Recurse -File).Count   # 应为 13455
```

**Linux / Mac / 服务器**：

```bash
cd out/poetry        # 服务器上则是 /www/wwwroot/do3x.com/poetry
sha256sum -c SHA256SUMS.txt --quiet && echo 全部正确
find . -type f | wc -l     # 应为 13455
```

另外，下载下来的 6 个 zip 本身也可以对照同目录的 `SHA256SUMS`（`parts/SHA256SUMS`）检查，确认下载没坏：

```powershell
cd D:\shiyun
Get-Content SHA256SUMS | ForEach-Object { $h, $f = $_ -split '  ', 2; "{0}  {1}" -f ((Get-FileHash -Algorithm SHA256 $f).Hash.ToLower() -eq $h), $f }
```

```bash
sha256sum -c SHA256SUMS
```

### 0.1 备用：把 song.bin 再拆成两半

只有 part03 下不来时才用。不要下载 part03，改下 `parts/fallback/` 里的两个 zip（各 17.9 MB），其余 5 个不变：

- `shiyun-data-do3x-part03-song-pack-split-1of2.zip`（含 `song.bin.part1`）
- `shiyun-data-do3x-part03-song-pack-split-2of2.zip`（含 `song.bin.part2`）

照常解压合并后，在 `poetry/v1/packs/dynasty/` 里把两半拼回 `song.bin` 并删掉两半：

```bat
cd D:\shiyun\out\poetry\v1\packs\dynasty
copy /b song.bin.part1+song.bin.part2 song.bin
del song.bin.part1 song.bin.part2
```

```bash
cd poetry/v1/packs/dynasty && cat song.bin.part1 song.bin.part2 > song.bin && rm song.bin.part1 song.bin.part2
```

拼好后同样用 `SHA256SUMS.txt` 校验，应通过。

## 1. 目录结构

合并解压后（共 13,455 个文件：13,454 个数据文件 + 1 个校验清单，约 99 MB）：

```
poetry/
  SHA256SUMS.txt                  每个文件的校验和，用来确认上传完整
  v1/                             数据版本 1（以后数据更新会发布到 v2/，v1 不要改不要删）
    manifest.json                 清单：列出所有包的大小和 sha256，小程序先读它
    embedded/
      stars.bin.zst               星图（约 55 KB）
      bios.bin.zst                诗人小传（约 721 KB）
      search-meta.json.zst        搜索用的别名/词牌（约 62 KB）
    packs/
      famous-selected.bin         名家精选（240 位诗人 / 865 首）
      famous-full.bin             名家全作（240 位 / 104,414 首）
      dynasty/                    按朝代的离线包（共 13,441 位诗人 / 344,991 首）
        xianqin.bin  hanwei.bin  tang.bin  wudai.bin  song.bin  yuan.bin  qing.bin
    poets/                        每位诗人一个文件，按朝代分目录（共 13,441 个）
      xianqin/ hanwei/ tang/ wudai/ song/ yuan/ qing/
        {诗人ID}.zst
```

各朝代数量：先秦 11 位 / 汉魏 1 位 / 唐 3,551 位 / 五代 3 位 / 宋 9,641 位 / 元 233 位 / 清 1 位。

最终网址对应关系（目录和网址一一对应）：

| 服务器上的位置（相对网站根） | 访问网址 |
|---|---|
| `poetry/v1/manifest.json` | https://do3x.com/poetry/v1/manifest.json |
| `poetry/v1/packs/dynasty/tang.bin` | https://do3x.com/poetry/v1/packs/dynasty/tang.bin |
| `poetry/v1/poets/tang/001ev8x.zst` | https://do3x.com/poetry/v1/poets/tang/001ev8x.zst |

## 2. 上传步骤（三选一）

先在电脑上按第 0 节把分卷包合并解压成一个 `poetry/` 文件夹（也可以不解压，直接把 zip 传到服务器再解压，见下面方法 A）。

### 方法 A：宝塔面板上传（最省事）

1. 登录宝塔 → 左侧「文件」→ 进入网站根目录，一般是 `/www/wwwroot/do3x.com/`。
2. 点「上传」，把 6 个分卷 zip 传上去（每个 10~36 MB，网页上传更稳）。
3. 在文件列表里对**每个** zip 右键 →「解压」，都解压到当前目录。完成后应该有 `/www/wwwroot/do3x.com/poetry/v1/manifest.json`。
4. 解压完删掉这 6 个 zip。
5. 配置 nginx 响应头（见第 3 节），保存并重载。

### 方法 B：scp（Mac / Linux / Windows 自带的 PowerShell 都有）

```bash
# 电脑上：传 6 个分卷包（把 root 和路径换成你自己的）
scp shiyun-data-do3x-part0*.zip root@do3x.com:/tmp/

# 登录服务器后：解压到网站根目录
ssh root@do3x.com
cd /www/wwwroot/do3x.com          # 不用宝塔就换成你的网站根，如 /var/www/html
for z in /tmp/shiyun-data-do3x-part0*.zip; do unzip -q -o "$z"; done
rm /tmp/shiyun-data-do3x-part0*.zip
```

### 方法 C：rsync（可断点续传，推荐网络不稳时用）

先在电脑上解压出 `poetry/` 文件夹，然后：

```bash
rsync -rlt --partial --info=progress2 poetry/ root@do3x.com:/www/wwwroot/do3x.com/poetry/
```

中断后重新执行同一条命令即可继续。如果用仓库里的 `deploy/sync.sh`，它会最后才替换 `manifest.json`，更安全（见 `deploy/README.md`）。

> 上传顺序的小提醒：`manifest.json` 是入口，应当最后出现。用解压方式一次性放好没有问题；用 rsync/FTP 逐个传时，请最后再传 `manifest.json`。

## 3. 服务器必须配置的响应头

这些数据文件**本身已经是 zstd 压缩过的**，所以：

| 要求 | 说明 |
|---|---|
| `.bin` / `.zst` 不要再压缩 | 关闭 gzip/brotli，**不要**加 `Content-Encoding`（也不要配置 zstd 的 Content-Encoding）。二次压缩会让文件变大、下载校验失败。 |
| 支持 `Range`，返回 206 | 大文件（>5 MB）会分片断点续传。nginx 静态文件默认支持；CDN 要开启「Range 回源 / 分片」。 |
| `Content-Type` | `manifest.json` 用 `application/json`；`.bin`、`.zst` 用 `application/octet-stream` 即可。 |
| 缓存 | `manifest.json`：`Cache-Control: no-cache`；`embedded/`、`packs/`、`poets/`：`public, max-age=31536000, immutable`（版本目录内容永不改变）。 |
| CORS | 小程序的 `wx.request` / `wx.downloadFile` 不受浏览器同源限制，**不需要** CORS 头。只有你想在电脑浏览器里直接用网页读取时才需要 `Access-Control-Allow-Origin`。 |
| HTTPS | 必须是 https，证书由公共 CA 签发、链完整（用「完整链」fullchain 文件），TLS 1.2 或更高；不能自签名证书（iOS 不接受）。 |
| 隐藏临时文件 | `.tmp`、`.part` 和以点开头的路径返回 404（可选，用 rsync/sync.sh 上传时有用）。 |

### nginx 示例配置

已有站点（宝塔：网站 → do3x.com → 设置 → 配置文件）只需在 `server { ... }` 里加一个 `location`，位置放在 `#SSL-START` 之前或任意 `location` 旁边均可：

```nginx
location /poetry/ {
    # Data files are already zstd-compressed: never gzip them and never send Content-Encoding.
    gzip off;
    default_type application/octet-stream;
    types {
        application/json json;
        application/octet-stream bin zst;
    }
    add_header Accept-Ranges bytes always;
    max_ranges 1;
    autoindex off;
    etag on;

    # Hide uploads in progress and dot files.
    location ~ (/\.|\.tmp$|\.part$) {
        return 404;
    }

    # Published versions never change.
    location ~ ^/poetry/v\d+/(packs|poets|embedded)/ {
        add_header Accept-Ranges bytes always;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        access_log off;
    }

    # The manifest is the only file clients re-check.
    location ~ ^/poetry/v\d+/manifest\.json$ {
        add_header Cache-Control "no-cache" always;
    }
}
```

保存后重载：`nginx -t && nginx -s reload`（宝塔在配置文件页面点保存即可）。完整的 server 块（含 HTTPS、HTTP 跳转）见 `deploy/nginx.conf`，这份配置已在 nginx 1.24 上用完整数据实测通过。

如果 do3x.com 前面有 CDN：对 `/poetry/` 关闭压缩（gzip / brotli / zstd 自动压缩）、开启 Range、`manifest.json` 缓存时间设为 0 或很短，更新数据后刷新 CDN 缓存。

## 4. 微信小程序后台（域名白名单）

没有这一步，真机和正式版会请求失败（开发者工具里可以勾「不校验合法域名」绕过，真机不行）。

1. 打开 https://mp.weixin.qq.com，用小程序管理员账号登录。
2. 左侧「管理」→「开发管理」→「开发设置」（部分版本在「开发」→「开发管理」→「开发设置」）。
3. 找到「服务器域名」，点「开始配置」/「修改」，按提示用管理员微信扫码验证。
4. 在 **request 合法域名** 里填 `https://do3x.com`。
5. 在 **downloadFile 合法域名** 里填 `https://do3x.com`。
6. 保存。（其余项如 socket、uploadFile 不需要。）

注意：
- 域名必须已完成 **ICP 备案**（新备案的域名要等约 24 小时才能填进后台，具体以微信后台提示为准）；不能填 IP，不能带路径或端口（只填 `https://do3x.com`，不要写 `/poetry`）。
- 一个域名同时填进 request 和 downloadFile 两栏。
- 如果以后换域名，同步修改 `miniprogram/config.js` 的 `POETRY_BASE_URL`。

## 5. 上传后怎么验证

**① 清单和 HTTPS**

```bash
curl -I https://do3x.com/poetry/v1/manifest.json
```

应看到 `HTTP/2 200`（或 1.1 200）、`content-type: application/json`、`cache-control: no-cache`。

**② 大文件：Range 返回 206，无压缩**

```bash
curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip, zstd' -H 'Range: bytes=0-1023' \
  https://do3x.com/poetry/v1/packs/dynasty/song.bin
```

应看到 `HTTP/... 206`、`content-range: bytes 0-1023/35794336`，并且**没有** `content-encoding` 这一行。

**③ 缓存头与单个诗人文件**

```bash
curl -I https://do3x.com/poetry/v1/packs/dynasty/tang.bin
curl -I https://do3x.com/poetry/v1/poets/tang/001ev8x.zst
```

应为 200，带 `cache-control: public, max-age=31536000, immutable`；`tang.bin` 的 `content-length` 是 `7825387`。

**④ 数量与大小对不对**

```bash
curl -s https://do3x.com/poetry/v1/manifest.json | grep -A3 totals
```

应显示 `"poets": 13441`、`"poems": 344991`。

**⑤ 逐个文件校验（在服务器上）**

```bash
cd /www/wwwroot/do3x.com/poetry
sha256sum -c SHA256SUMS.txt --quiet && echo 全部正确
```

没有任何输出行、最后显示「全部正确」就说明 13,454 个文件都完整。

**⑥ 完整远程校验（在有 Node 22 的电脑上，使用本仓库）**

```bash
node deploy/check-live.mjs https://do3x.com/poetry/v1/ dist/poetry/v1/manifest.json --full
```

最后一行 `check-live: all checks passed` 即通过。（需要先在仓库里跑 `npm run build:data`，得到和压缩包相同的 `dist/`。）

**⑦ 小程序里**

在微信开发者工具里打开小程序 →「离线诗库」页：不再提示「还没有配置诗库服务器」，点任意朝代包能开始下载并显示进度；下载完成后包状态为已就绪。

## 6. 常见问题

- **点下载提示网络失败 / 域名不合法**：多半是第 4 节没配，或证书链不完整、证书过期。
- **下载到最后提示校验失败（CHECKSUM）**：服务器或 CDN 对 `.bin` / `.zst` 做了压缩或改写。关闭压缩后清掉缓存。
- **只有部分文件**：用 `sha256sum -c` 找出缺失文件，用 rsync 补传；不会影响已有文件。
- **以后数据更新**：新数据会放进 `v2/` 目录，与旧目录并存，不要覆盖或删除 `v1/`。
