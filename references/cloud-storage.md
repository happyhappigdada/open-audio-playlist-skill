# Cloud Storage Auto-Configuration & Upload Reference

This skill supports **7 cloud storage delivery modes** with **automatic local discovery** and **persisted configuration** (`~/.config/open-audio-playlist-skill/config.json`, stored with `0600` user-only permissions).

---

## 1. Agent Auto-Configuration Workflow (Zero-Friction UX)

Whenever the user asks to save or upload a playlist to their cloud drive, **DO NOT immediately interrogate them for raw WebDAV URLs or API credentials**. Follow this sequence:

1. **Auto-detect first**:
   ```bash
   node scripts/audio_playlist_cli.mjs detect
   ```
   This automatically inspects:
   - Saved default target (`~/.config/open-audio-playlist-skill/config.json`)
   - Environment variables (`WEBDAV_URL`, `BAIDU_ACCESS_TOKEN`, `DROPBOX_ACCESS_TOKEN`, `QUARK_COOKIE`, `ONEDRIVE_ACCESS_TOKEN`, `CLOUD_SYNC_DIR`)
   - Local cloud-sync folders (**Baidu Netdisk Sync**, **iCloud Drive**, **Nutstore/Jianguoyun**, **Dropbox**, **OneDrive**, **Google Drive**, macOS `~/Library/CloudStorage/*`) — zero credentials needed!
   - Running local **OpenList / AList** WebDAV daemon (`http://127.0.0.1:5244/dav/`)
   - Configured **`rclone`** remotes (supports 70+ cloud providers)

2. **Use what is already ready**:
   - If `recommended.ready === true` (e.g., saved config, local sync folder, or `rclone` remote), confirm once with the user and persist it as their default via `configure` so future runs are 1-click automatic.
3. **If no cloud target is ready yet**, offer the simplest setup matching the user's cloud drive:

---

## 2. Supported Providers & One-Time Setup Commands

### A. Local Sync Folder (`local-sync` — easiest, zero passwords!)
Works with **Baidu Netdisk Sync**, **iCloud Drive**, **Nutstore/Jianguoyun**, **Dropbox**, **OneDrive**, or **Google Drive** desktop clients:
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider local-sync \
  --sync-dir "$HOME/BaiduNetdisk" \
  --folder "Music/playlists"
```

### B. WebDAV (`webdav` — Jianguoyun / OpenList / AList / Koofr / InfiniCLOUD / Nextcloud / NAS)
Supports built-in presets (`--preset jianguoyun|openlist|alist|koofr|infinicloud`) and recursive `MKCOL` folder creation:
```bash
# Preset example: Jianguoyun / Nutstore
node scripts/audio_playlist_cli.mjs configure \
  --preset jianguoyun \
  --user "alice@example.com" \
  --pass "<app-specific-password>" \
  --folder "Music/playlists"

# Custom WebDAV / NAS / Nextcloud
node scripts/audio_playlist_cli.mjs configure \
  --provider webdav \
  --url "https://nas.example.com/dav" \
  --user "alice" \
  --pass "<password>" \
  --folder "Music/playlists"
```

### C. Baidu Netdisk Open Platform OAuth2 (`baidu`)
Uses standard 3-step `xpan` upload (`precreate` -> `superfile2` -> `create` with overwrite):
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider baidu \
  --token "<baidu-oauth2-access-token>" \
  --folder "/apps/YourApp/playlists"
```
> Note: If the user prefers not to obtain a Baidu OAuth2 token directly, recommend either mounting Baidu Netdisk in **OpenList** (`--preset openlist`) or enabling the Baidu desktop sync folder (`--provider local-sync`).

### D. Dropbox (`dropbox`)
Uses Dropbox API v2 `/2/files/upload` with automatic non-ASCII UTF-8 path escaping:
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider dropbox \
  --token "<dropbox-access-token>" \
  --folder "/playlists"
```

### E. OneDrive (`onedrive`)
Uses Microsoft Graph `/me/drive/root:/...:/content`:
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider onedrive \
  --token "<graph-access-token>" \
  --folder "Music/playlists"
```

### F. Quark Drive (`quark`)
Uses cookie-scoped upload (`pre` -> hash rapid-upload -> OSS `PUT` -> `finish`):
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider quark \
  --cookie "<quark-cookie>" \
  --folder "0"
```

### G. `rclone` Universal Bridge (`rclone` — 70+ cloud providers)
```bash
node scripts/audio_playlist_cli.mjs configure \
  --provider rclone \
  --remote "mydrive:" \
  --folder "Music/playlists"
```

---

## 3. One-Step Build & Upload

Once configured (or when an auto-detected local sync / `rclone` target exists):
```bash
# Build playlist and upload directly to configured cloud drive
node scripts/audio_playlist_cli.mjs build \
  --query "Miles Davis" \
  --intent artist \
  --limit 12 \
  --out ./miles-davis.m3u8 \
  --upload

# Or upload any existing .m3u8 file
node scripts/audio_playlist_cli.mjs upload --file ./miles-davis.m3u8
```
