# open-audio-playlist-skill

> **An open Agent Skill (`SKILL.md`) for discovering public web audio, verifying playable streams, and generating standards-compliant `#EXTM3U` / `.m3u8` playlists directly to local storage or WebDAV.**

Works out of the box with **Claude Code**, **Codex**, **Antigravity**, **Cursor**, **OpenClaw**, and any [Agent Skills](https://agentskills.io)-compatible runtime — with **zero npm dependencies** (Node.js >= 20) and an updatable bundled **7,844-track gzipped Seed Catalog** (`references/seed_catalog.json.gz`).

---

## ⚠️ Known Limitations & Recommended Upgrade: [`open-audio-finder`](https://github.com/happyhappigdada/open-audio-finder)

To be completely transparent about this project's structural trade-offs: **`open-audio-playlist-skill` is intentionally constrained by its zero-dependency Node.js Agent Skill architecture**, which creates real ceiling limits on web audio recall:

1. **Plain Node.js `fetch` TLS/HTTP2 fingerprints**: Without native TLS-impersonating HTTP clients, many public music catalogs and web search endpoints rate-limit, degrade, or reset connections compared to real browser fingerprints.
2. **Static HTML parsing only (no dynamic audio sniffer)**: Zero-dependency Node.js crawling cannot render modern JS music players or intercept live `audio/*` XHR/Fetch streams loaded at runtime.
3. **Single-song & East-Asian (especially J-Pop) recall ceiling**: Although the `search_intelligence.mjs` upgrade improved our 1980–2025 5-region benchmark accuracy from 43.4% to ~85.5% (merged), niche single-song queries still rely heavily on running a local Docker SearXNG instance or BYOK search APIs.

### 👉 Recommended Alternative: [`open-audio-finder`](https://github.com/happyhappigdada/open-audio-finder)

If your primary goal is **maximum audio search recall and zero-friction standalone CLI usage**, we strongly recommend switching to our dedicated Python successor: **[`happyhappigdada/open-audio-finder`](https://github.com/happyhappigdada/open-audio-finder)**.

- **Higher recall out of the box**: Ports all multi-script search intelligence & strict anti-cover/anti-artist-mismatch scoring to **Python + Scrapling** (Chrome TLS/HTTP2 impersonation, direct public catalog connectors, plus optional persistent Playwright dynamic audio sniffing) — achieving **88.2% (67/76) single-pass accuracy** on the 1980–2025 5-region benchmark (US 100%, KR 93.3%, LATAM 93.3%, Artist 96%, Album 96%, zero cover/wrong-artist false positives).
- **One-click cross-platform installers** for macOS, Linux, and Windows (no manual Python setup required).
- **Built-in self-update & versioned Seed Catalog management**: `open-audio-finder update` and `open-audio-finder seed update`.

> **When to stay on `open-audio-playlist-skill`**: Keep using this repo if you specifically need a zero-dependency Node.js `SKILL.md` skill drop-in or its built-in 7-provider cloud drive auto-upload / `/inbox/` mailbox watcher. For stronger audio discovery, use **[open-audio-finder](https://github.com/happyhappigdada/open-audio-finder)**.

---

## Features

- **Standard `SKILL.md` + Zero-Dependency CLI**: Works both declaratively (pure Markdown instructions) and at full speed via `scripts/audio_playlist_cli.mjs`.
- **Bundled Gzipped Seed Catalog (7,844 tracks, ~537 KB)**: Sub-50ms local lookup with automatic mirror failover for instant out-of-the-box playlist curation.
- **Keyless Open Public Audio APIs**: Queries **Internet Archive**, **Audius**, **HearThis.at**, **Wikimedia Commons**, **Radio Browser**, plus **iTunes / Deezer / LRCLIB** for artist/album/lyric/cross-script expansion.
- **Mandatory Stream Playability Verification**: Runs concurrent `HEAD` / `Range: bytes=0-1023` probing with smart `Referer` handling to filter out dead links, HTML pages, and non-audio URLs.
- **Music-First Quality Filtering**: Excludes VOA/news, language-learning clips, dictionary pronunciations, 30-second commercial store previews, and audiobooks (unless explicitly requested).
- **Standards-Compliant `#EXTM3U` / `.m3u8` Output**: Plays natively in VLC, mpv, foobar2000, Infuse, Kodi, and WebDAV/cloud-drive players, with optional extended JSON metadata comments (`--profile extended`).
- **Multi-Cloud Auto-Detection & Upload (7 Providers)**: Automatically detects local cloud sync folders (Baidu Netdisk Sync, iCloud Drive, Nutstore/Jianguoyun, Dropbox, OneDrive, Google Drive), running OpenList/AList daemons, and `rclone` remotes; natively uploads to **WebDAV** (recursive `MKCOL` + presets), **Baidu Netdisk**, **Dropbox**, **OneDrive**, **Quark Drive**, **Local Sync**, and **`rclone`**, with persisted `0600` config (`detect` / `configure` / `build --upload`).
- **Built-in Version Discovery & Auto-Update**: Checks upstream `manifest.json` (24-hour cached, non-blocking) and supports atomic SHA-256-verified self-updates (`update` or `update --seed-only`).

---

## Installation

### Option 1 · Install as a Standalone Zero-Token CLI (Auto-deploys Local SearXNG)

```bash
# One-step install (links CLI into ~/.local/bin + auto-deploys local SearXNG on 127.0.0.1:18888):
bash scripts/install.sh

# Or via npm global install (postinstall automatically runs `setup`):
npm install -g git+https://github.com/happyhappigdada/open-audio-playlist-skill.git

# Manage local SearXNG anytime:
open-audio-playlist searxng status
open-audio-playlist searxng start
open-audio-playlist searxng stop

# Process a single cloud WebDAV /inbox/ task directly (0 tokens, deterministic):
open-audio-playlist watch --cloud --once --request-id <requestId>

# Or run as a continuous cloud mailbox daemon:
open-audio-playlist watch --cloud --interval 5000
```

> **Automatic Local Search Engine (Zero CAPTCHA, Zero API Key)**: `scripts/install.sh` and `open-audio-playlist setup` automatically write a localhost-only JSON-enabled SearXNG config (`~/.config/open-audio-playlist-skill/searxng/settings.yml`), launch Docker container `oaps-searxng` on `127.0.0.1:18888`, and save `search.searxngUrl` into `~/.config/open-audio-playlist-skill/config.json`. You can also optionally export `TAVILY_API_KEY`, `SERPER_API_KEY`, or `BRAVE_API_KEY` as additional seed sources.

### Option 2 · Clone directly into your Agent Skills directory

```bash
# Claude Code (global)
git clone https://github.com/happyhappigdada/open-audio-playlist-skill.git \
  ~/.claude/skills/open-audio-playlist

# Project-local (.agents/skills)
git clone https://github.com/happyhappigdada/open-audio-playlist-skill.git \
  .agents/skills/open-audio-playlist
```

No `npm install` or build step required (Node.js >= 20 recommended for CLI acceleration).

---

## Usage Examples

### 1. Ask your AI Agent naturally
- *"Build a 12-track late night jazz `.m3u8` playlist from public audio sources and save it to `./late-night-jazz.m3u8`."*
- *"Expand Miles Davis tracks, verify every stream is playable, and upload the playlist to my WebDAV folder."*
- *"Audit `./favorites.m3u8` and remove any dead links."*
- *"Check if there is a newer seed catalog version and update it."*

### 2. Direct CLI Commands

```bash
# Instant seed catalog stats & sampling
node scripts/audio_playlist_cli.mjs seed-stats --sample "Jazz" --limit 8

# Search bundled seed catalog + live public catalogs with HEAD/Range verification
node scripts/audio_playlist_cli.mjs search --query "Chopin Nocturne" --limit 10

# Build a verified .m3u8 playlist
node scripts/audio_playlist_cli.mjs build \
  --query "Miles Davis" \
  --intent artist \
  --name "Miles Davis Essentials" \
  --limit 12 \
  --out ./miles-davis.m3u8

# Fast offline/seed-only curation
node scripts/audio_playlist_cli.mjs build \
  --query "Teresa Teng" \
  --intent artist \
  --seed-only --trust-seed \
  --out ./teresa-teng.m3u8

# Audit an existing .m3u8 file (removes broken links)
node scripts/audio_playlist_cli.mjs audit --in ./my-list.m3u8 --out ./my-list-clean.m3u8

# Auto-detect local cloud drives (Baidu Sync / iCloud / Nutstore / OpenList / rclone)
node scripts/audio_playlist_cli.mjs detect

# One-time setup (choose any: webdav / baidu / dropbox / onedrive / quark / local-sync / rclone)
node scripts/audio_playlist_cli.mjs configure --preset jianguoyun --user "alice@example.com" --pass "<app-pass>" --folder "playlists"
node scripts/audio_playlist_cli.mjs configure --provider baidu --token "<baidu-access-token>" --folder "/apps/MyApp/playlists"
node scripts/audio_playlist_cli.mjs configure --provider local-sync --sync-dir "$HOME/BaiduNetdisk" --folder "playlists"

# One-step build + upload to configured/auto-detected cloud drive
node scripts/audio_playlist_cli.mjs build --query "Miles Davis" --intent artist --limit 12 --upload

# Upload an existing .m3u8 file
node scripts/audio_playlist_cli.mjs upload --file ./miles-davis.m3u8

# Watch a shared cloud-drive /inbox/ directory for async playlist requests
node scripts/audio_playlist_cli.mjs watch --dir /path/to/shared-cloud-folder --interval 5000

# Version check & SHA-256 verified auto-update
node scripts/audio_playlist_cli.mjs version
node scripts/audio_playlist_cli.mjs check-update --force
node scripts/audio_playlist_cli.mjs update             # full skill + seed catalog
node scripts/audio_playlist_cli.mjs update --seed-only # seed catalog only
```

---

## Repository Structure

```text
open-audio-playlist-skill/
├── manifest.json                  # Skill & seed catalog version metadata + SHA-256 checksum
├── SKILL.md                       # Agent Skill specification (YAML frontmatter + full workflow)
├── references/
│   ├── seed_catalog.json.gz       # 7,844 pre-verified public audio entries (gzipped, updatable)
│   ├── cloud-storage.md           # Auto-detection & 7-provider cloud upload guide
│   ├── m3u8-format.md             # Standard #EXTM3U & extended metadata format reference
│   └── inbox-protocol.md          # Cloud-drive inbox/ & outbox/ async automation protocol
├── scripts/
│   ├── audio_playlist_cli.mjs     # Zero-dependency Node.js (>=20) CLI & reusable module
│   └── cloud_storage.mjs          # Zero-dependency 7-provider cloud auto-detect & upload engine
├── test/
│   └── audio_playlist_cli.test.mjs # Offline unit test suite (node --test)
├── LICENSE                        # MIT License
└── README.md
```

---

## Running Tests

```bash
node --test test/audio_playlist_cli.test.mjs
```

---

## 中文简介

**`open-audio-playlist-skill`** 是一个遵循官方 Agent Skills（`SKILL.md`）标准的免费开源技能包，面向 Claude Code、Codex、Antigravity、Cursor、OpenClaw 等主流 AI Agent：

- **内置可更新种子曲库**：随仓打包 7,844 条公开音频 URL 压缩种子库（`references/seed_catalog.json.gz`，约 537 KB），50ms 内秒出命中并支持多镜像容灾；
- **免 Key 公开音频 API + 实测探测**：聚合 Internet Archive、Audius、HearThis.at、Wikimedia Commons、Radio Browser 与 iTunes/Deezer/LRCLIB，内置 `HEAD` / `Range` 音频流可播性探测与非音乐过滤；
- **标准 `#EXTM3U` / `.m3u8` 输出与 WebDAV 推送**：兼容 VLC、mpv、foobar2000 及各类支持 WebDAV 歌单同步的播放器，并支持共享网盘 `/inbox/` → `/playlists/` + `/outbox/` 异步任务监听；
- **版本发现与自动更新**：内置 `check-update` 与带 SHA-256 校验的原子化 `update` / `update --seed-only`，后续只需更新仓库中的 `seed_catalog.json.gz` 与 `manifest.json`，用户端即可自动发现并一键同步最新种子库。

> **坦白说明与升级推荐**：受限于本仓库“零依赖纯 Node.js Agent Skill”的固有架构，原生 `fetch` 的 TLS 指纹在访问部分公开音乐目录与搜索引擎时容易被限流或降级，且无法对纯 JS 动态播放页做实时音频流嗅探，导致冷门单曲（尤其是部分日韩老歌）召回率存在天花板。  
> 如果你追求更高的全网搜歌命中率与更省心的独立命令行体验，**强烈推荐直接使用我们的 Python + Scrapling 升级版 CLI 项目：[`open-audio-finder`](https://github.com/happyhappigdada/open-audio-finder)**（同等 1980–2025 五大地区 76 条基准单轮直跑 **88.2%**、零翻唱/错位歌手误报，支持 macOS / Linux / Windows 一键安装、CLI 自更新与独立 Seed 种子库热更新）。

---

## Disclaimer & License

This project is an open-source technical utility for discovering publicly accessible audio streams and managing standard `#EXTM3U` playlist files. It does not host, store, proxy, or redistribute any audio files. Users are solely responsible for complying with applicable copyright laws and terms of service of any public audio sources they access.

Licensed under the [MIT License](./LICENSE).
