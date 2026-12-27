---
name: open-audio-playlist
description: Discover publicly accessible web audio tracks from keyless open catalogs (Internet Archive, Audius, HearThis.at, Wikimedia Commons, Radio Browser, LRCLIB, iTunes metadata), verify stream playability with HTTP HEAD/Range probing, filter out non-music speech/previews, and generate standards-compliant #EXTM3U / .m3u8 playlists to local folders or WebDAV cloud storage. Use whenever the user asks to find public audio streams, build a music or radio playlist file (.m3u8), verify/audit existing .m3u8 links, or publish playlists to a WebDAV/cloud drive folder.
---

# Open Audio Playlist Skill

This skill turns any AI coding or personal agent into an end-to-end **open public audio discovery, verification, and `#EXTM3U` / `.m3u8` playlist publisher**, bundled with an updatable gzipped **Seed Catalog (`references/seed_catalog.json.gz`, 7,844 pre-verified public audio URLs)** for instant out-of-the-box curation.

It works in two modes:
1. **Accelerated CLI mode (recommended when shell + Node.js >= 20 is available)**: Use the bundled zero-dependency script `scripts/audio_playlist_cli.mjs` for sub-30ms local seed catalog lookup, parallel public API querying, concurrent `HEAD`/`Range` stream probing (with automatic mirror failover), `.m3u8` generation, WebDAV upload, `/inbox/` polling, and automatic version/seed updates.
2. **Pure declarative mode (no script execution)**: Follow the exact HTTP API endpoints, filtering rules, probing logic, and playlist format below using your built-in HTTP / web tools.

---

## Core Principles

1. **Seed-first speed + live-catalog breadth**: Always check `references/seed_catalog.json.gz` first for instant high-confidence hits (with mirror failover), then fan out to live open public APIs when more or newer tracks are needed.
2. **Verify every stream before writing**: Never emit an unverified or guessed audio URL into a playlist. Every candidate URL MUST pass an HTTP `HEAD` or `Range: bytes=0-1023` audio stream probe (`HTTP 200/206` + valid audio `Content-Type`), unless the user explicitly passes `--trust-seed` for instant offline curation from the pre-verified seed catalog.
3. **Honest fallback**: If no verified playable stream is found, state clearly that no verified public stream was found rather than fabricating URLs or falling back to HTML webpages.
4. **Music-first quality filtering**: Automatically exclude spoken-word news (VOA, NPR), English-learning clips, dictionary pronunciations, 30-second commercial store previews, audiobooks (LibriVox), and multi-hour talk broadcasts unless the user explicitly asks for spoken-word/podcasts.
5. **Standards-first output**: Always emit valid UTF-8 `#EXTM3U` playlists (`.m3u8`) playable in any standard media player (VLC, mpv, foobar2000, WebDAV/cloud players). See `references/m3u8-format.md`.
6. **Stay up to date**: Check `manifest.json` against the upstream repository periodically (`check-update` / `update`) so users automatically benefit from refreshed seed catalogs and improved discovery rules.

---

## Quick Start (Zero-Dependency CLI)

Run from the skill root directory (requires Node.js >= 20, zero `npm install`):

```bash
# 1. Search local seed catalog + live open public APIs, probe streams, and print JSON
node scripts/audio_playlist_cli.mjs search --query "Chopin Nocturne" --limit 10

# 2. Instant offline/fast seed-only curation (uses bundled 7,844-track seed_catalog.json.gz)
node scripts/audio_playlist_cli.mjs build \
  --query "Teresa Teng" \
  --intent artist \
  --seed-only --trust-seed \
  --name "Teresa Teng Classics" \
  --out ./teresa-teng.m3u8

# 3. Search seed + live catalogs and build a live-verified .m3u8 playlist
node scripts/audio_playlist_cli.mjs build \
  --query "Miles Davis Jazz" \
  --name "Late Night Jazz" \
  --limit 12 \
  --out ./late-night-jazz.m3u8

# 4. Probe candidate URLs or audit an existing .m3u8 file (removes dead links)
node scripts/audio_playlist_cli.mjs audit --in ./my-list.m3u8 --out ./my-list-clean.m3u8

# 5. Auto-detect available cloud drives (local sync folders, OpenList/AList, rclone, env, saved config)
node scripts/audio_playlist_cli.mjs detect

# 6. One-time cloud setup (supports webdav, baidu, dropbox, onedrive, quark, local-sync, rclone)
node scripts/audio_playlist_cli.mjs configure --preset jianguoyun --user "alice@example.com" --pass "<app-pass>" --folder "playlists"
# Or zero-password local sync folder (Baidu Sync / iCloud / Nutstore / Dropbox / OneDrive):
node scripts/audio_playlist_cli.mjs configure --provider local-sync --sync-dir "$HOME/BaiduNetdisk" --folder "playlists"

# 7. Build and upload directly to configured / auto-detected cloud storage
node scripts/audio_playlist_cli.mjs build --query "Miles Davis" --intent artist --limit 12 --upload

# 8. Upload any existing .m3u8 file (auto-uses saved config or auto-detected target)
node scripts/audio_playlist_cli.mjs upload --file ./late-night-jazz.m3u8

# 9. Watch a WebDAV (`--cloud`) or local `/inbox/` directory for async playlist requests
node scripts/audio_playlist_cli.mjs inbox --include-done
node scripts/audio_playlist_cli.mjs watch --cloud --once
node scripts/audio_playlist_cli.mjs write-outbox --request-id req_123 --status done --playlist-path "/MZBox/playlists/out.mzlist.m3u8" --track-count 8 --message "Done"
node scripts/audio_playlist_cli.mjs watch --dir /path/to/cloud/playlists-root --once

# 10. Multi-hop Web Audio Crawler (Bing/DDG seeds + headless Chrome fallback + 3-hop HTML/APlayer extractor)
node scripts/audio_playlist_cli.mjs crawl --query "Artist Song" --max-hops 3 --limit 8
node scripts/audio_playlist_cli.mjs crawl --query "Artist Song" --seed "https://example.org/song/123" --max-hops 3

# 11. Version discovery & self-update (full skill or --seed-only with SHA-256 verification)
node scripts/audio_playlist_cli.mjs check-update --force
node scripts/audio_playlist_cli.mjs update
node scripts/audio_playlist_cli.mjs update --seed-only
```

---

## Automatic Cloud Drive Detection & Configuration (UX Rule)

When a user asks to save or upload a playlist to their cloud drive, **always run `node scripts/audio_playlist_cli.mjs detect` first** before asking for credentials or URLs. See `references/cloud-storage.md` for full provider details (`webdav`, `baidu`, `dropbox`, `onedrive`, `quark`, `local-sync`, `rclone`) and built-in presets (`jianguoyun`, `openlist`, `alist`, `koofr`, `infinicloud`).
- If `detect` finds a ready target (saved config, local cloud-sync folder such as Baidu Netdisk Sync / iCloud / Nutstore / Dropbox / OneDrive, or `rclone` remote), use or confirm it immediately and persist via `configure`.
- Never echo or commit user credentials; `configure` writes exclusively to `~/.config/open-audio-playlist-skill/config.json` with `0600` permissions.

---

## Version Discovery & Auto-Update Rules

- Local version metadata lives in `manifest.json` (`version`, `seedVersion`, `seedCount`, `seedSha256`, `rawBaseUrl`, `files`).
- `search` and `build` automatically perform a lightweight, non-blocking, **24-hour cached** check against upstream `manifest.json` (opt out via `--no-update-check`) and include an `updateNotice` field whenever a newer `version` or `seedVersion` is published.
- When `updateNotice` appears—or whenever the user asks to refresh the seed catalog or update the skill—run `node scripts/audio_playlist_cli.mjs update` (or `update --seed-only` to refresh only `references/seed_catalog.json.gz`).
- Updates verify the SHA-256 checksum of `references/seed_catalog.json.gz` and write atomically via temp-file rename so interrupted downloads never corrupt local files.

---

## End-to-End Discovery Workflow (Declarative Specification)

Follow these 5 stages when fulfilling a user's playlist request (or when running without the CLI):

### Stage 1 · Intent Analysis & Metadata Expansion

Classify the request into one of: `song`, `artist`, `album`, `genre`, `lyrics`, or `radio`.

1. **Normalize query**:
   - Trim noise words (`mp3`, `download`, `免费听`, `高清`).
   - Fold Latin diacritics (`Rosé -> Rose`) and replace collaboration connectors (`feat.`, `ft.`, `&`, `with`) with spaces for better global catalog recall.
   - For CJK queries, generate both Simplified and Traditional variants when applicable, and use your multilingual knowledge (plus the keyless APIs below) to add Romanized / English artist or title aliases.
2. **Optional keyless metadata expansion**:
   - **Artist -> Top songs & international aliases**:
     `GET https://itunes.apple.com/search?term={artist}&media=music&entity=song&country={cn|tw|us}&limit=25`
     Use returned `trackName` values (strip `(Live)` / `(Remastered)` / `伴奏`) to fan out into individual track queries, and collect distinct `artistName` aliases.
   - **Album -> Official tracklist**:
     1. `GET https://itunes.apple.com/search?term={query}&media=music&entity=album&limit=8` -> pick highest-matching full album (`trackCount >= 4`, skip `- Single` and karaoke/instrumental).
     2. `GET https://itunes.apple.com/lookup?id={collectionId}&entity=song` -> extract track titles and fan out.
   - **Cross-script alias lookup (JP / KR / CN -> Romaji / English / Hangul)**:
     - `GET https://api.deezer.com/search?q={query}&limit=3`
     - `GET https://en.wikipedia.org/w/api.php?action=query&titles={artist}&redirects=1&prop=langlinks&lllang=ko&format=json`
   - **Lyrics snippet -> Song title & artist**:
     `GET https://lrclib.net/api/search?q={lyric_snippet}` -> use `trackName` + `artistName` as the normalized search query.

> Note: Never use `previewUrl` from iTunes or Deezer (`audio-ssl.itunes.apple.com`, `cdns-preview-*.dzcdn.net`) as playlist tracks — those are 30-second commercial previews, not full tracks.

---

### Stage 2 · Parallel Open Public Audio Catalog Discovery

Query the following keyless, open public APIs in parallel (all accept standard HTTP `GET` with `User-Agent: OpenAudioPlaylistSkill/1.0`):

1. **Internet Archive (`archive.org`)** — strong for classical, jazz, vintage, folk, global archives, and live concerts:
   - Search endpoint:
     `GET https://archive.org/advancedsearch.php?q={lucene_query}&fl[]=identifier,title,creator,subject,collection&rows=20&page=1&output=json`
   - Lucene query construction (precision AND + spoken-word exclusion):
     ```text
     (title:("token1" AND "token2") OR ("token1" AND "token2"))
     AND mediatype:(audio)
     AND -collection:(librivoxaudio OR audio_bookspoetry OR podcasts OR oldtimeradio OR newsandpublicaffairs OR audio_religion OR audio_tech OR audio_foreign OR audio_news OR radioprograms)
     AND -creator:("Voice of America" OR VOA)
     AND -title:(VOA OR "Voice of America" OR "Special English" OR podcast OR audiobook OR lecture OR sermon)
     ```
   - For each returned `identifier`, fetch its file manifest:
     `GET https://archive.org/metadata/{identifier}`
   - Pick audio files ending in `.mp3`, `.flac`, `.m4a`, `.ogg` (prefer `.mp3` over derivative duplicates of the same stem; skip `*_64kb.mp3`, `*sample*`, and files shorter than 25 seconds).
   - Rank files inside multi-track items by token overlap with the user's query (weighting song title tokens higher than artist tokens).
   - Direct stream URL: `https://archive.org/download/{identifier}/{url_encoded_file_name}`
   - Cover URL: `https://archive.org/services/img/{identifier}`

2. **Audius Open Music API (`api.audius.co`)** — strong for indie, electronic, pop, lo-fi, remixes, covers:
   - `GET https://api.audius.co/v1/tracks/search?query={q}&limit=12&app_name=OpenAudioPlaylistSkill`
   - Direct stream URL: `https://api.audius.co/v1/tracks/{id}/stream?app_name=OpenAudioPlaylistSkill`
   - Metadata fields: `title`, `user.name`, `genre`, `duration` (seconds), `artwork['480x480']`.

3. **HearThis.at (`api-v2.hearthis.at`)** — strong for electronic, pop, covers, indie:
   - `GET https://api-v2.hearthis.at/search/?t={q}&count=10`
   - Skip tracks with `duration >= 1200` seconds (20+ min DJ sets) unless the user requested a mix/set/live/symphony.
   - Stream URL: `stream_url`; metadata: `title`, `user.username`, `genre`, `duration`, `artwork_url`.

4. **Wikimedia Commons (`commons.wikimedia.org`)** — strong for public-domain classical & folk recordings:
   - `GET https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch={q}+filetype:audio&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url|mime|extmetadata|size&format=json`
   - Keep only items where `mime` starts with `audio/` or equals `application/ogg`. Exclude pronunciation files matching `LL-Q\d+` or `^(en|zh|fr|de|es|ja|ko)-*.ogg`.

5. **Radio Browser (`de1.api.radio-browser.info`)** — use when `intent == radio`, `intent == genre`, or the user asks for live streams/stations:
   - `GET https://de1.api.radio-browser.info/json/stations/search?tag={genre_or_tag}&hidebroken=true&order=votes&reverse=true&limit=12` (or `name={q}` for station names).
   - Require `https://` direct stream (`url_resolved || url`), codecs in `{MP3, AAC*, M3U8, HLS}`, and exclude wrapper playlists (`.pls`, `.m3u`, `.asx`, `.ram`, `.xspf`).

6. **Multi-Hop Public Web Audio Extraction (`crawl` — up to 3–5 hops + Headless Browser Fallback)**:
   - When the seed catalog + keyless APIs do not return enough relevant full-length songs (e.g. specific Chinese pop artists), use your live **web search** tool (`"<artist> <song> mp3"`) to collect public song page URLs into `/tmp/seeds_<requestId>.json` (always include `<requestId>` in temp filenames so concurrent runs never collide!), then run:
     ```bash
     node scripts/audio_playlist_cli.mjs crawl --query "<artist> <song>" --seeds-file /tmp/seeds_<requestId>.json --max-hops 3 --limit 10
     ```
   - `crawl` performs Best-First multi-hop traversal (extracting `<audio src>`, `<source src>`, `<iframe>`, direct/escaped/base64 audio links, and APlayer `/api/music` endpoints, with local headless Chrome/Edge DOM rendering fallback for JS-driven pages), verifies every stream with `HEAD`/`Range` + `Referer`, rejects `< 60s` / `< 650 KB` short previews by default, and ranks by relevance + full-length file size (`1.5 MB – 60 MB`) + format quality.
   - Always skip any CAPTCHA/Cloudflare Turnstile challenge page cleanly and never crawl blocked storefront/social hosts (`spotify.com`, `music.apple.com`, `wikipedia.org`, `musicbrainz.org`, `youtube.com`, etc.).

## Async Cloud-Drive Inbox Workflow (OpenList / WebDAV `/MZBox/inbox/` -> `/outbox/`)
When asked to process an external helper task in `/MZBox/inbox/<requestId>.json`:
1. List pending tasks directly over configured WebDAV:
   `node scripts/audio_playlist_cli.mjs inbox --request-id <requestId> --include-done`
2. Run `search` (and/or live web search + `crawl --seeds-file /tmp/seeds_<requestId>.json --max-hops 3`) to gather verified full-length audio streams (`>= 650 KB` / `>= 60s`; never substitute 30-second store previews unless the task explicitly permits previews).
3. Format `#EXTM3U` with `#MZBOX-PLAYLIST:1` / `#MZBOX-META:` / `#EXT-MZBOX:` headers (see `references/m3u8-format.md`) and upload via:
   `node scripts/audio_playlist_cli.mjs upload --file /tmp/out_<requestId>.mzlist.m3u8 --remote-name <suggestedFilename>`
4. Write the completion receipt back to `/MZBox/outbox/<requestId>.json`:
   `node scripts/audio_playlist_cli.mjs write-outbox --request-id <requestId> --status done --playlist-path "/MZBox/playlists/<suggestedFilename>" --track-count <N> --message "<summary>"`
   (Or run `node scripts/audio_playlist_cli.mjs watch --cloud --once --request-id <requestId>` for one-shot automated execution.)

---

### Stage 3 · Non-Music Filtering & Relevance Ranking

Before probing, drop candidates matching any non-music filter (unless user explicitly requested spoken-word/podcasts):

- **Blocked non-music hosts**: `voanews.com`, `51voa.com`, `librivox.org`, `npr.org`, `ted.com`, `forvo.com`, `dictionary.cambridge.org`, `merriam-webster.com`, `audio-ssl.itunes.apple.com`, `phobos.apple.com`, `cdns-preview-*.dzcdn.net`.
- **Blocked non-music path fragments**: `/audiopreview`, `/learningenglish/`, `/voa-special/`, `/audiobook/`, `/podcast/`, `/sermon/`, `/lecture/`, `/pronunciation/`, `/us_pron/`, `/uk_pron/`.
- **Blocked non-music keywords** (in title/metadata): `VOA`, `Voice of America`, `Special English`, `Learning English`, `LibriVox`, `audiobook`, `pronunciation`, `sermon`, `lecture`, `美国之音`, `英语听力`, `有声书`, `词典`, `单词发音`.
- **Oversized broadcast rejection**: Reject items with duration >= 45 min or size >= 100 MB whose title contains `show #`, `episode #`, `broadcast`, `radio show`, or `电台节目`.

Rank surviving candidates by:
1. **Query relevance**: Exact title+artist match > all query tokens matched > alias match > partial match.
2. **Track completeness (after probing)**: Full-length track sizes (`1.5 MB – 15 MB` for MP3/M4A, `15 MB – 60 MB` for lossless FLAC/WAV) rank ahead of tiny clips (`< 500 KB`) or unknown-size streams.
3. **Diversity**: For artist/album/genre queries, deduplicate by normalized `(title, artist)` so distinct songs appear before duplicate mirrors.

---

### Stage 4 · Mandatory Stream Playability Verification (`HEAD` + `Range` Probe)

Probe candidates concurrently (recommended batch size: 6–8, timeout: 7 seconds):

1. Send `HEAD {audioUrl}` with `User-Agent` and `Accept: audio/*, application/ogg, */*;q=0.5`.
   - **Smart Referer policy**: Do NOT send a cross-origin `Referer` on the first attempt (many CDNs return `403` on third-party referers). If `403` is returned and a `sourcePageUrl` exists, retry once with `Referer: {sourcePageUrl}`.
2. If `HEAD` returns `405`, `501`, `403`, or `400`, immediately fall back to `GET` with header `Range: bytes=0-1023`, read only the headers/first chunk, and abort the stream immediately (never download the whole file during probing).
3. Accept ONLY if:
   - HTTP status is `200` or `206`, AND
   - `Content-Type` starts with `audio/`, or equals `application/ogg` / `application/vnd.apple.mpegurl` / `application/x-mpegurl`, OR (`Content-Type` is empty / `application/octet-stream` AND the URL path ends with `.mp3|.m4a|.aac|.ogg|.opus|.flac|.wav|.m3u8`).
   - Explicitly reject `text/html`, `application/json`, `text/plain`, and `image/*`.
4. Record verified `contentType` and `contentLength` (from `Content-Length` or `Content-Range: bytes 0-1023/<total>`) for ranking and playlist metadata.

---

### Stage 5 · Playlist Output & Delivery

1. **Generate `#EXTM3U` / `.m3u8`**:
   - Follow `references/m3u8-format.md`.
   - Deduplicate tracks by canonical decoded audio URL.
   - Always include `#EXTM3U`, `#EXTINF:<durationSec>,<Artist> - <Title>`, and the verified URL.
   - Optionally include structured metadata comments (e.g. `--profile extended` or custom `--meta-prefix`) when requested by the user or target player.
2. **Deliver to Local Disk or Cloud Storage (7 Providers)**:
   - Local file: Write UTF-8 `.m3u8` to the requested path.
   - Cloud storage: Run `detect` first; upload via `build --upload` or `upload --file` supporting **WebDAV** (with recursive `MKCOL` & presets), **Baidu Netdisk** (`xpan` OAuth2 3-step upload), **Dropbox** (API v2), **OneDrive** (Microsoft Graph), **Quark Drive**, **Local Sync Folders** (Baidu Sync / iCloud / Nutstore / Dropbox / OneDrive / Google Drive), and **`rclone`** (70+ providers). See `references/cloud-storage.md`.
3. **Optional Cloud-Drive Inbox Automation**:
   - When handling async task files dropped into a shared cloud-drive `inbox/` directory, follow `references/inbox-protocol.md` to write the playlist and a matching JSON status receipt to `outbox/`.

---

## Response Format to the User

After generating or publishing a playlist, report concisely:
- Playlist name & output location (local path or WebDAV path)
- Total verified tracks (and how many candidates were probed/filtered)
- Track list summary (`#`, `Artist - Title`, duration, source)
- Any honest caveat (e.g., if fewer tracks than requested passed live verification).
