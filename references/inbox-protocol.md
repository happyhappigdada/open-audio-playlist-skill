# Cloud-Drive Mailbox Automation Protocol (`inbox/` & `outbox/`)

When a mobile or desktop media player shares a cloud-drive folder (WebDAV, Nextcloud, OpenList, NAS, iCloud, OneDrive) with a computer or server running an AI Agent, the shared folder itself can serve as a **zero-server, NAT-free asynchronous message bus**.

---

## 1. Directory Layout

```text
<shared_root>/
├── playlists/                       # Generated .m3u8 playlist files
│   └── rainy-night-jazz.m3u8
├── inbox/                           # Incoming JSON task requests written by any client
│   └── req_20261226_113000_a1b2.json
└── outbox/                          # Status & result receipts written by the agent/watcher
    └── req_20261226_113000_a1b2.json
```

---

## 2. Request Schema (`inbox/req_*.json`)

```json
{
  "protocol": "open.playlist.task.v1",
  "requestId": "req_20261226_113000_a1b2",
  "createdAt": "2026-12-26T03:30:00Z",
  "intent": "create_playlist",
  "prompt": "Calm acoustic jazz for a rainy late night",
  "query": "Bill Evans Miles Davis calm jazz",
  "limit": 15,
  "context": {
    "sceneId": "rainy_night",
    "weather": "rain",
    "localHour": 23
  },
  "output": {
    "targetDir": "playlists",
    "suggestedFilename": "rainy-night-jazz.m3u8",
    "profile": "standard"
  }
}
```

### Field Notes
- `requestId` (string, required): Unique identifier; matched 1:1 to `outbox/<requestId>.json`.
- `prompt` / `query` (string, at least one required): Natural language prompt or direct search query.
- `intent` (optional): `create_playlist` (default), `song`, `artist`, `album`, `genre`, `radio`, or `audit_playlist`.
- `limit` (optional, default `12`, max `50`): Target number of verified playable tracks.
- `output.suggestedFilename` (optional): Basename only — MUST be sanitized against directory traversal (`..`, leading `/`).
- `output.profile` (optional): `standard` or `extended`.

---

## 3. Receipt Schema (`outbox/<requestId>.json`)

Immediately upon picking up a request, write `"status": "processing"`; upon completion or failure, overwrite with `"done"` or `"error"`:

```json
{
  "protocol": "open.playlist.task.v1",
  "requestId": "req_20261226_113000_a1b2",
  "status": "done",
  "updatedAt": "2026-12-26T03:30:11Z",
  "playlistPath": "playlists/rainy-night-jazz.m3u8",
  "trackCount": 14,
  "probedCount": 22,
  "message": "Generated 14 verified tracks in playlists/rainy-night-jazz.m3u8"
}
```

### Idempotency & Safety Rules
1. **Skip already-processed tasks**: If `outbox/<requestId>.json` already exists with `status: "done"`, do not re-run.
2. **Path confinement**: Always resolve `suggestedFilename` using basename sanitization strictly inside `<shared_root>/playlists/`.
3. **Non-destructive**: Never delete user playlists; on error, write a clear `status: "error"` receipt with diagnostic `message`.
4. **Polling etiquette**: For WebDAV polling, use a polite interval (`>= 5s`) and exponential backoff on network errors. For locally mounted cloud drives, `watch` can run via cron, launchd, systemd, or the built-in `--interval` loop.
