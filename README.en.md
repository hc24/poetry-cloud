# Poetry Cloud · 诗云宇宙

> Lighting up three thousand years of poets as one sky

[简体中文](README.md) | English

[![GitHub](https://img.shields.io/badge/GitHub-hc24%2Fpoetry--cloud-181717?logo=github&logoColor=white)](https://github.com/hc24/poetry-cloud)
[![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-f3d58a)](LICENSE)
[![H5](https://img.shields.io/badge/online-shi.zergen.cc-4c8bf5)](https://shi.zergen.cc/)

<div align="center">

### Scan to open in WeChat

<img src="brand/miniprogram-qrcode.png" alt="Poetry Cloud WeChat Mini Program QR code" width="200" />

Or open it in a desktop browser: **[shi.zergen.cc](https://shi.zergen.cc/)** (GitHub Pages with a custom domain; `hc24.github.io/poetry-cloud` redirects here)

</div>

A 3D star map of classical Chinese poetry, built as a native WeChat Mini Program (and a browser H5 site). Every poet is a star — the more poems, the bigger and brighter; tap a star to read the poet's short biography and poems.

- About 754k poems and 28.7k poets (v2 manifest: 753,591 poems, 28,721 poets), spanning Pre-Qin, Han–Wei, Tang, Five Dynasties, Song, Yuan, Ming and Qing.
- The poet roster, biographies and a curated selection of famous works ship inside the mini program, so it opens without a network; the full corpus is split by dynasty and downloaded like offline maps.

> **Before you use it**: the original code is under a noncommercial source-available license — free for study, research and noncommercial use, **commercial use is not allowed**. See “License and data sources” below.

## Features

- **Star map**: every poet drawn with plain WebGL; one-finger rotate, pinch zoom/pan, tap a star for a poet card (bio, genre mix, favourite characters, courtesy name and hometown, poet friends, poems).
- **Dynasty and anthology filters**: a horizontally scrolling pill bar “All · Primary · Middle · High · Pre-Qin … Qing”, single-select. Picking a dynasty re-lays out only that dynasty's poets as a full nebula; picking Primary / Middle / High (the national textbook required list) lights up the selected poets, dims the rest, and limits the poet card to selected poems, with a “show all” toggle.
- **Search**: poet names, courtesy names and art names (“东坡” finds 苏轼, traditional characters also work), poem titles and ci tune patterns, filterable by dynasty, genre, metre, tune and anthology; also finds **anthologies** (Three Hundred Tang Poems, Three Hundred Song Ci…) and **themes** (farewell, homesickness, frontier…), and selecting one lights up the matching poets. Themes are tagged from title keywords — precision first, recall limited; rules in [`docs/contracts.md`](docs/contracts.md) section 15.
- **Poet relation arcs**: tapping a poet draws faint arcs for teacher, friend, correspondence, kinship, colleague and rival, plus a “poet friends” row in the card. Currently about 4,849 edges over 3,400 poets.
- **Poetry cloud mode**: a nod to Liu Cixin's *Poetry Cloud* (no quoted text) — the star map scatters into a slowly revolving cloud of Chinese characters; tap a character to fish a line of poetry out of the cloud.
- **Daily star**: one “star of the day”, poets you read stay lit forever, reading 10 / 30 / 100 poems unlocks new nebula palettes, active streaks are drawn as star trails; a daily “real poem or cloud poem” game. Progress is stored locally on the phone only.
- **Offline**: on first launch choose “poets only” (no network) or “poems too” (fetch on demand or download a whole dynasty), then read and search fully offline.

See [`docs/contracts.md`](docs/contracts.md) for details and interface contracts.

## Quick start

To just look at it, scan the QR code above or open the [H5 site](https://hc24.github.io/poetry-cloud/). To run locally you need Node 22 (see `.nvmrc`).

```bash
npm ci
npm ci --prefix pipeline
npm run build:data    # download upstream data and build, ~1.5 min (run npm run werneror once first, see below)
npm run verify        # verify build output and package sizes
npm test              # contract, service, page and data-drift tests
npm run doctor        # check the files the mini program needs at runtime
```

Poetry data is not committed, so **you must build once after cloning**: first `npm run werneror` (reads the expansion corpus, once only, memory heavy — `NODE_OPTIONS=--max-old-space-size=8192` helps), then `npm run build:data`. It produces `miniprogram/data/`, `miniprogram/pkg-data/` and `dist/poetry/v2/`. Relation edges, poet facts, anthologies and themes (`pkg-data/relations.js`, `poet-facts.js`, `collections.js`) are committed and available right after clone; `git pull && npm run doctor` tells you what is missing and how to rebuild it.

### Open in WeChat DevTools

1. Open the **repository root** (`project.config.json` already points at `miniprogram/`). Without an AppID you can use guest mode; with your own AppID change it in DevTools and **never commit the real AppID** (`git update-index --skip-worktree project.config.json`).
2. It runs without a data endpoint: star map, search, biographies and the built-in famous selection all work.

### Local configuration

The mini program does not hardcode its data endpoint; it reads a local file ignored by git:

```bash
cp miniprogram/config.local.example.js miniprogram/config.local.js
# point POETRY_BASE_URL at a data server, e.g.
#   http://<LAN IP of your computer>:4317/poetry   the local web server
```

Without this file `POETRY_BASE_URL` is empty: the mini program does not connect to a remote data service, and `npm test`, `npm run doctor` and the build still pass. For local development point it at the static server started by `npm run web` (`http://<LAN IP>:4317/poetry`) and tick “do not verify legal domains” in DevTools → Details → Local settings.

### Browser access (H5)

The same rendering engine, decoders, search and anthology services run in a desktop browser. The site source lives in `web/` and is hosted on GitHub Pages:

- Online: <https://shi.zergen.cc/> (rebuilt and published by `.github/workflows/deploy-pages.yml` on every push to `main`; the default Pages host `hc24.github.io/poetry-cloud` 301-redirects to the custom domain)
- Local server: `npm run web` → <http://127.0.0.1:4317/>
- Static build: `npm run build:web` → `web/dist` (copies `dist/poetry/v2` in automatically)

Only v2 data is published. All assets use relative paths (`document.baseURI`), so the project site works under the `/poetry-cloud/` subpath. In the repository settings, Pages → Source must be **GitHub Actions**. Data is not committed: the workflow runs `werneror` + `build:data` and then builds the site, about 190 MB per deployment.

## Data pipeline

```mermaid
flowchart LR
  upstream["chinese-poetry + Werneror/Poetry (pinned commits)"] --> pipeline["pipeline: build and verify"]
  pipeline --> mainPkg["main package: search metadata"]
  pipeline --> subPkg["data subpackage pkg-data: star table, bios, famous selection, relations, anthologies and themes"]
  pipeline --> dist["dist/poetry/v2: offline packs + per-poet files + manifest"]
```

| Stage | What it does |
|---|---|
| `fetch` / `normalize` / `classify` / `aggregate` | Download the pinned upstream files, convert to simplified Chinese, detect genre, metre and ci tune, merge poets (traditional/simplified, dynasty families), biographies and aliases |
| `encode` / `build` | Encode the star table, bios, offline packs and per-poet files; write `dist/poetry/v2/`, `miniprogram/data|pkg-data/*.js` and `manifests/v2.json` |
| `relations/`, `poet-facts`, `collections/` | Relation edges, poet facts, anthologies and themes, each generating a committed `pkg-data` module and a report |
| `verify` | Manifest, size and sha256 of every file, sample read-back, package sizes (main package ≤ 600 KB, data subpackage ≤ 1900 KB) |

## How it works and how big it is

- **Tiny main package**: star coordinates and sizes are not stored but derived deterministically from a hash of the name; larger data (star table, bios) lives in a page-less data subpackage preloaded in the background by the star map, and all heavy logic (dynasty layouts, anthologies and themes, relation arcs) loads on demand from that subpackage.
- **Offline packs**: each poet is an independent zstd frame with a hash-sorted index in the header, so reading one poet reads only that slice; the pack ends with a search catalogue for offline title search. Large packs resume in 2 MB chunks over HTTP Range and are verified with SHA-256.
- **WeChat packaging limits**: uploads keep only whitelisted file extensions, so built-in data ships as `.js` modules holding base64 strings.

| Content | Size |
|---|---|
| Mini program main package (code + search metadata) | ~535 KB (limit 600 KB) |
| Data subpackage | ~1.78 MB (limit 1.9 MB) |
| Full works of 240 famous poets (106,826 poems) | 13.3 MB |
| Tang / Song / Yuan / Ming / Qing | 7.8 / 36.7 / 7.1 / 30.7 / 17.4 MB |
| Per-poet files (28,721) | 92.4 MB total |

The phone-side storage cap is 200 MB; downloading every dynasty takes about 101 MB.

## Repository layout

```
miniprogram/   mini program (miniprogramRoot)
  app.* config.js        entry and config (data endpoint comes from the ignored config.local.js)
  config.local.example.js  template for the local data endpoint (copy to config.local.js)
  shared/ engine/ data/ services/ pages/ components/ vendor/ assets/ types/
  pkg-data/              data subpackage: generated files (stars, bios, famous-selected), committed data modules and their libraries
pipeline/      data build and verification (Node), pinned upstream commits; data/ holds curated relations and anthology lists, reports/ the build reports
web/           H5 site: page, styles, main logic, bundler (build:web) and a Range-capable local static server (npm run web)
docs/          interface contracts (contracts.md) and examples
test/          contract, service, page and data-drift tests
brand/         mini program avatar and QR code (outside miniprogram/, so they cost no package size)
manifests/     manifest copies
```

## Tests

`npm test` covers contracts (encoding, binary layout, manifest schema, “no poem data in the repository”), services (real downloads, resume, verification and search against the local Range server), pages (every page and component loaded with a minimal runtime), the engine and interactions, data baselines (locking every poet and poem id and order) and drift of committed data (regenerate and compare byte by byte). CI (`.github/workflows/ci.yml`) builds the data, verifies it and runs the full test suite on every push; `.github/workflows/deploy-pages.yml` rebuilds the data, builds `web/` and publishes to GitHub Pages from `main`.

## Known limitations

- WeChat DevTools and real devices cannot run in CI or a sandbox; frame rate, same-layer rendering, filesystem behaviour and WXS gestures need on-device checks.
- Metre detection only looks at line patterns, without tone or rhyme validation; poem search covers only downloaded offline packs and the built-in famous selection, with no full-text index.
- Theme tags only look at title keywords (plus one body-text rule for frontier poetry), so recall is low; the textbook required list is incomplete.
- Biographies come from upstream data and some are classical Chinese originals.

## Notice

This is a personal learning and technical-exchange project, **for study, research and noncommercial use only**; it is not affiliated with WeChat, and the mini program name and icon are used for display only.

Author: [hc24](https://github.com/hc24) · Repository: [github.com/hc24/poetry-cloud](https://github.com/hc24/poetry-cloud) · Live: [shi.zergen.cc](https://shi.zergen.cc/)

Poetry data comes from third-party public datasets, with rights held by their respective owners; licenses and attribution are in [`NOTICE`](NOTICE). If you believe content, attribution or licensing is wrong, please open an issue; I will do my best but cannot promise a response time. For legal questions about license compatibility, patents or trademarks, consult a lawyer; this document is not legal advice.

## License and data sources

The original code in this repository is under the [PolyForm Noncommercial License 1.0.0](LICENSE): a **noncommercial source-available license** (not an OSI-approved open source license) that allows study, research, modification, copying and noncommercial distribution, and **forbids commercial use**; redistribution must include the license terms (or an official link) and the `Required Notice:` statement. The repository owner reserves the right to grant a separate commercial license. See [`NOTICE`](NOTICE) for the full statement.

The license covers original code only; upstream data, derived build artifacts and third-party dependencies keep their own terms and are not restricted to noncommercial use:

- Poems and biographies come from [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry) (MIT, Copyright (c) 2016 JackeyGao), pinned in `pipeline/source.lock.json`; expanded Ming, Qing, Yuan, Jin and Han–Wei–Six Dynasties works come from [Werneror/Poetry](https://github.com/Werneror/Poetry) (MIT, Copyright (c) 2018 Werner). **Poem data itself is not committed** — it is downloaded at build time, and derived artifacts are distributed under the same MIT terms.
- Traditional/simplified conversion uses OpenCC (Apache-2.0); zstd decompression uses fzstd (MIT).
- Poet relations combine four sources without noncommercial restrictions: title mining (MIT), curated data in this project ([`pipeline/data/poet-relations.curated.json`](pipeline/data/poet-relations.curated.json)), [literati-circle-graph](https://github.com/dora-ljh/literati-circle-graph) (MIT, license text in `pipeline/data/LICENSE.literati-circle-graph`) and Wikidata (CC0).
- Anthologies: the tables of contents of Three Hundred Tang Poems, Three Hundred Song Ci and Thousand Poets' Poems come from chinese-poetry (MIT); the primary/middle/high school required lists and Nineteen Old Poems are curated by hand from curriculum appendices and textbooks, keeping only poems we are sure about and fewer than the official counts; sources and edition years are recorded in `pipeline/data/collections/*.json`. No dataset under a noncommercial license is used.
