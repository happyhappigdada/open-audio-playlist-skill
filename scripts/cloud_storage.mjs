/**
 * Zero-dependency Multi-Cloud Auto-Detection, Configuration & Upload Engine
 * for open-audio-playlist-skill (Node.js >= 20).
 *
 * Supported providers:
 *   1. webdav     - Jianguoyun (Nutstore), OpenList/AList, Nextcloud, Koofr, InfiniCLOUD, Synology/NAS
 *   2. baidu      - Baidu Netdisk Open Platform OAuth2 (precreate -> superfile2 -> create)
 *   3. dropbox    - Dropbox API v2 (/2/files/upload with non-ASCII header escaping)
 *   4. quark      - Quark Drive (pre -> hash rapid-upload -> OSS PUT -> finish)
 *   5. onedrive   - Microsoft Graph OneDrive (/me/drive/root:/...:/content)
 *   6. local-sync - Local synced cloud folders (iCloud, Baidu Sync, Nutstore, Dropbox, OneDrive, Google Drive)
 *   7. rclone     - Any remote configured in local `rclone` (70+ cloud storage providers)
 */

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const CLOUD_USER_AGENT =
  'OpenAudioPlaylistSkill/1.1 (+https://github.com/happyhappigdada/open-audio-playlist-skill)';

export const DEFAULT_CONFIG_PATH = path.join(
  os.homedir(),
  '.config',
  'open-audio-playlist-skill',
  'config.json',
);

export const WEBDAV_PRESETS = {
  jianguoyun: {
    label: 'Jianguoyun / Nutstore (坚果云)',
    baseUrl: 'https://dav.jianguoyun.com/dav',
    defaultFolder: 'playlists',
    help: 'Create an app-specific password under Account Info -> Security -> Third-party Apps.',
  },
  nutstore: {
    label: 'Jianguoyun / Nutstore (坚果云)',
    baseUrl: 'https://dav.jianguoyun.com/dav',
    defaultFolder: 'playlists',
    help: 'Create an app-specific password under Account Info -> Security -> Third-party Apps.',
  },
  openlist: {
    label: 'Local OpenList / AList',
    baseUrl: 'http://127.0.0.1:5244/dav',
    defaultFolder: 'playlists',
    help: 'Mount Baidu/Aliyun/Quark/NAS inside OpenList (http://127.0.0.1:5244/@manage/storages).',
  },
  alist: {
    label: 'Local AList / OpenList',
    baseUrl: 'http://127.0.0.1:5244/dav',
    defaultFolder: 'playlists',
    help: 'Mount cloud drives inside AList and point remoteFolder to your mounted storage path.',
  },
  koofr: {
    label: 'Koofr WebDAV',
    baseUrl: 'https://app.koofr.net/dav/Koofr',
    defaultFolder: 'playlists',
    help: 'Create an app password in Koofr Preferences -> Password -> App Passwords.',
  },
  infinicloud: {
    label: 'InfiniCLOUD WebDAV',
    baseUrl: 'https://infini-cloud.net/dav',
    defaultFolder: 'playlists',
    help: 'Enable Apps Connection in InfiniCLOUD My Page to obtain your WebDAV URL and app password.',
  },
};

export function sanitizeAnyFilename(raw, fallback = 'file.txt') {
  const base = path.basename(String(raw ?? '').trim());
  const cleaned = base
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

export function sanitizeCloudFilename(raw, fallback = 'playlist.m3u8') {
  const base = path.basename(String(raw ?? '').trim());
  const cleaned = base
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  if (!cleaned) return fallback;
  if (/\.m3u8?$/i.test(cleaned)) return cleaned;
  return `${cleaned}.m3u8`;
}

export function normalizeRemoteFolder(folder) {
  const parts = String(folder ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/');
}

export function md5Hex(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

export function sha1Hex(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

export function encodeDropboxHeaderArg(obj) {
  const raw = JSON.stringify(obj);
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code > 127) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += raw[i];
    }
  }
  return out;
}

export function buildWebdavAuthHeader({ user = '', pass = '', bearerToken = '' } = {}) {
  if (bearerToken && String(bearerToken).trim()) {
    return `Bearer ${String(bearerToken).trim()}`;
  }
  if (!user && !pass) return null;
  const token = Buffer.from(`${user ?? ''}:${pass ?? ''}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

export function redactCloudConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const copy = { ...cfg };
  for (const secretKey of ['pass', 'password', 'accessToken', 'bearerToken', 'cookie']) {
    if (copy[secretKey]) copy[secretKey] = '***configured***';
  }
  return copy;
}

// ---------------------------------------------------------------------------
// Config Persistence (~/.config/open-audio-playlist-skill/config.json, 0600)
// ---------------------------------------------------------------------------

export async function loadCloudConfig(configPath = DEFAULT_CONFIG_PATH) {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveCloudConfig(cloudConfig, configPath = DEFAULT_CONFIG_PATH) {
  const existing = (await loadCloudConfig(configPath)) || {};
  const merged = {
    ...existing,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    cloud: {
      ...(existing.cloud || {}),
      ...cloudConfig,
    },
  };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const tmpPath = `${configPath}.tmp.${Date.now()}`;
  await fs.writeFile(tmpPath, `${JSON.stringify(merged, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmpPath, configPath);
  try {
    await fs.chmod(configPath, 0o600);
  } catch { /* non-POSIX platforms */ }
  return merged;
}

// ---------------------------------------------------------------------------
// Zero-Friction Environment & Local Cloud Storage Auto-Discovery
// ---------------------------------------------------------------------------

async function dirExists(dirPath) {
  try {
    const st = await fs.stat(dirPath);
    return st.isDirectory();
  } catch {
    return false;
  }
}

export async function detectCloudTargets({
  homeDir = os.homedir(),
  env = process.env,
  configPath = DEFAULT_CONFIG_PATH,
  fetchImpl = fetch,
  runCommandImpl = spawnSync,
  probeLocalOpenList = true,
} = {}) {
  const detected = [];

  // 1. Saved user config (highest priority)
  const saved = await loadCloudConfig(configPath);
  if (saved?.cloud?.provider) {
    detected.push({
      source: 'saved_config',
      priority: 100,
      ready: true,
      provider: saved.cloud.provider,
      label: `Saved ${saved.cloud.provider} target`,
      config: redactCloudConfig(saved.cloud),
      configPath,
    });
  }

  // 2. Environment variables
  if (env.WEBDAV_URL) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: true,
      provider: 'webdav',
      label: `WebDAV (${env.WEBDAV_URL})`,
      config: { provider: 'webdav', baseUrl: env.WEBDAV_URL, hasAuth: Boolean(env.WEBDAV_USER || env.WEBDAV_PASS || env.WEBDAV_TOKEN) },
    });
  }
  if (env.BAIDU_ACCESS_TOKEN) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: true,
      provider: 'baidu',
      label: 'Baidu Netdisk (BAIDU_ACCESS_TOKEN)',
      config: { provider: 'baidu', remoteFolder: env.BAIDU_REMOTE_FOLDER || '/playlists' },
    });
  }
  if (env.DROPBOX_ACCESS_TOKEN) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: true,
      provider: 'dropbox',
      label: 'Dropbox (DROPBOX_ACCESS_TOKEN)',
      config: { provider: 'dropbox', remoteFolder: env.DROPBOX_REMOTE_FOLDER || '/playlists' },
    });
  }
  if (env.QUARK_COOKIE) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: true,
      provider: 'quark',
      label: 'Quark Drive (QUARK_COOKIE)',
      config: { provider: 'quark', remoteFolder: env.QUARK_PDIR_FID || '0' },
    });
  }
  if (env.ONEDRIVE_ACCESS_TOKEN) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: true,
      provider: 'onedrive',
      label: 'OneDrive (ONEDRIVE_ACCESS_TOKEN)',
      config: { provider: 'onedrive', remoteFolder: env.ONEDRIVE_REMOTE_FOLDER || 'playlists' },
    });
  }
  if (env.CLOUD_SYNC_DIR) {
    detected.push({
      source: 'env',
      priority: 90,
      ready: await dirExists(env.CLOUD_SYNC_DIR),
      provider: 'local-sync',
      label: `Local Sync Dir (${env.CLOUD_SYNC_DIR})`,
      config: { provider: 'local-sync', syncDir: env.CLOUD_SYNC_DIR },
    });
  }

  // 3. Well-known local cloud-sync folders (zero credentials required!)
  const syncCandidates = [
    { label: 'Baidu Netdisk Sync (百度网盘同步空间)', dir: path.join(homeDir, 'BaiduNetdisk') },
    { label: 'Baidu Netdisk Sync (百度网盘)', dir: path.join(homeDir, '百度网盘') },
    { label: 'Baidu Netdisk Sync (Documents)', dir: path.join(homeDir, 'Documents', 'BaiduNetdisk') },
    { label: 'iCloud Drive', dir: path.join(homeDir, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') },
    { label: 'Nutstore / Jianguoyun (坚果云)', dir: path.join(homeDir, 'Nutstore Files') },
    { label: 'Nutstore / Jianguoyun (坚果云)', dir: path.join(homeDir, '坚果云') },
    { label: 'Dropbox', dir: path.join(homeDir, 'Dropbox') },
    { label: 'OneDrive', dir: path.join(homeDir, 'OneDrive') },
    { label: 'Google Drive', dir: path.join(homeDir, 'Google Drive') },
  ];

  // Also scan macOS ~/Library/CloudStorage/* (OneDrive, Dropbox, GoogleDrive, Baidu, Aliyun, etc.)
  const cloudStorageRoot = path.join(homeDir, 'Library', 'CloudStorage');
  if (await dirExists(cloudStorageRoot)) {
    try {
      const entries = await fs.readdir(cloudStorageRoot);
      for (const name of entries) {
        if (name.startsWith('.')) continue;
        syncCandidates.push({
          label: `macOS CloudStorage (${name})`,
          dir: path.join(cloudStorageRoot, name),
        });
      }
    } catch { /* ignore */ }
  }

  const seenDirs = new Set();
  for (const cand of syncCandidates) {
    const resolved = path.resolve(cand.dir);
    if (seenDirs.has(resolved)) continue;
    if (await dirExists(resolved)) {
      seenDirs.add(resolved);
      detected.push({
        source: 'local_sync_scan',
        priority: 75,
        ready: true,
        provider: 'local-sync',
        label: cand.label,
        config: { provider: 'local-sync', syncDir: resolved, remoteFolder: 'playlists' },
      });
    }
  }

  // 4. Local OpenList / AList WebDAV daemon (http://127.0.0.1:5244/dav/)
  if (probeLocalOpenList) {
    try {
      const resp = await fetchImpl('http://127.0.0.1:5244/dav/', {
        method: 'OPTIONS',
        headers: { 'User-Agent': CLOUD_USER_AGENT },
        signal: AbortSignal.timeout(800),
      });
      if (resp.status === 200 || resp.status === 401 || resp.status === 204 || resp.status === 405) {
        detected.push({
          source: 'local_daemon',
          priority: 80,
          ready: false,
          provider: 'webdav',
          label: 'Local OpenList / AList WebDAV (127.0.0.1:5244)',
          config: { provider: 'webdav', baseUrl: 'http://127.0.0.1:5244/dav', remoteFolder: 'playlists' },
          needsCredentials: resp.status === 401,
        });
      }
    } catch { /* not running locally */ }
  }

  // 5. Local rclone remotes (70+ cloud drives if rclone is installed & configured)
  try {
    const r = runCommandImpl('rclone', ['listremotes'], { encoding: 'utf8', timeout: 2000 });
    if (r && r.status === 0 && r.stdout) {
      const remotes = r.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.endsWith(':'));
      for (const remote of remotes) {
        detected.push({
          source: 'rclone',
          priority: 70,
          ready: true,
          provider: 'rclone',
          label: `rclone remote (${remote})`,
          config: { provider: 'rclone', remote, remoteFolder: 'playlists' },
        });
      }
    }
  } catch { /* rclone not installed */ }

  detected.sort((a, b) => b.priority - a.priority);
  return {
    configPath,
    hasSavedConfig: Boolean(saved?.cloud?.provider),
    detected,
    recommended: detected.find((d) => d.ready) || detected[0] || null,
    availablePresets: Object.keys(WEBDAV_PRESETS),
  };
}

// ---------------------------------------------------------------------------
// Provider Upload Implementations (Zero Dependencies)
// ---------------------------------------------------------------------------

/** WebDAV upload with recursive MKCOL directory creation + Basic/Bearer auth. */
export async function uploadWebdav({
  baseUrl,
  remoteFolder = '',
  remoteFilename,
  content,
  contentType = 'application/vnd.apple.mpegurl; charset=utf-8',
  preserveExtension = false,
  user = '',
  pass = '',
  bearerToken = '',
  fetchImpl = fetch,
}) {
  const cleanBase = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!cleanBase.startsWith('http://') && !cleanBase.startsWith('https://')) {
    throw new Error('WebDAV baseUrl must start with http:// or https://');
  }
  const safeName = preserveExtension
    ? sanitizeAnyFilename(remoteFilename, 'file.json')
    : sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const auth = buildWebdavAuthHeader({ user, pass, bearerToken });
  const headers = {
    'User-Agent': CLOUD_USER_AGENT,
    ...(auth ? { Authorization: auth } : {}),
  };

  // Recursively MKCOL each path segment so nested folders (e.g. Music/playlists) never 409
  const segments = folder ? folder.split('/') : [];
  let cursor = cleanBase;
  if (segments.length === 0) {
    try {
      await fetchImpl(`${cleanBase}/`, {
        method: 'MKCOL',
        headers,
        signal: AbortSignal.timeout(8000),
      });
    } catch { /* best-effort; 405/409 means folder already exists */ }
  } else {
    for (const seg of segments) {
      cursor = `${cursor}/${encodeURIComponent(seg)}`;
      try {
        await fetchImpl(`${cursor}/`, {
          method: 'MKCOL',
          headers,
          signal: AbortSignal.timeout(8000),
        });
      } catch { /* best-effort; 405/409 means folder already exists */ }
    }
  }

  const targetUrl = `${cursor}/${encodeURIComponent(safeName)}`;
  const putResp = await fetchImpl(targetUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': contentType },
    body: content,
    signal: AbortSignal.timeout(20000),
  });
  if (!putResp.ok) {
    throw new Error(`WebDAV PUT failed with HTTP ${putResp.status} (${targetUrl})`);
  }
  return {
    provider: 'webdav',
    targetUrl,
    remotePath: folder ? `/${folder}/${safeName}` : `/${safeName}`,
    filename: safeName,
    status: putResp.status,
    bytesUploaded: Buffer.byteLength(content, 'utf8'),
  };
}

/** Derives shared root folder from a configured playlists folder (e.g. `baidu/MZBox/playlists` -> `baidu/MZBox`). */
export function deriveWebdavSharedRoot(remoteFolder = '') {
  const clean = normalizeRemoteFolder(remoteFolder);
  if (!clean) return '';
  if (clean.toLowerCase() === 'playlists') return '';
  if (clean.toLowerCase().endsWith('/playlists')) {
    return clean.slice(0, -'/playlists'.length);
  }
  return clean;
}

/** Joins WebDAV baseUrl + encoded folder segments + optional filename. */
function buildWebdavUrl(baseUrl, remoteFolder = '', remoteFilename = '') {
  const cleanBase = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  const folder = normalizeRemoteFolder(remoteFolder);
  const segs = folder ? folder.split('/').map((s) => encodeURIComponent(s)) : [];
  if (remoteFilename) {
    segs.push(encodeURIComponent(sanitizeAnyFilename(remoteFilename, remoteFilename)));
  }
  return segs.length > 0 ? `${cleanBase}/${segs.join('/')}` : `${cleanBase}/`;
}

/** Lists filenames inside a WebDAV folder via PROPFIND Depth: 1. */
export async function listWebdavFolder({
  baseUrl,
  remoteFolder = '',
  user = '',
  pass = '',
  bearerToken = '',
  fetchImpl = fetch,
}) {
  const folderUrl = `${buildWebdavUrl(baseUrl, remoteFolder).replace(/\/+$/, '')}/`;
  const auth = buildWebdavAuthHeader({ user, pass, bearerToken });
  const resp = await fetchImpl(folderUrl, {
    method: 'PROPFIND',
    headers: {
      'User-Agent': CLOUD_USER_AGENT,
      Depth: '1',
      ...(auth ? { Authorization: auth } : {}),
    },
    signal: AbortSignal.timeout(12000),
  });
  if (resp.status === 404) return [];
  if (!resp.ok && resp.status !== 207) {
    throw new Error(`WebDAV PROPFIND failed with HTTP ${resp.status} (${folderUrl})`);
  }
  const xml = await resp.text();
  const folderPathNorm = new URL(folderUrl).pathname.replace(/\/+$/, '');
  const entries = [];
  const seen = new Set();
  const hrefRe = /<(?:[A-Za-z0-9_-]+:)?href>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?href>/gi;
  let m;
  while ((m = hrefRe.exec(xml)) !== null) {
    let rawHref = m[1].trim();
    try {
      if (rawHref.startsWith('http://') || rawHref.startsWith('https://')) {
        rawHref = new URL(rawHref).pathname;
      }
      rawHref = decodeURIComponent(rawHref);
    } catch { /* keep raw */ }
    const norm = rawHref.replace(/\/+$/, '');
    if (!norm || norm === folderPathNorm) continue;
    const name = norm.split('/').pop() || '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    entries.push({
      name,
      href: rawHref,
      isFolder: rawHref.endsWith('/'),
    });
  }
  return entries;
}

/** Reads a UTF-8 text file from WebDAV (returns null on 404). */
export async function readWebdavText({
  baseUrl,
  remoteFolder = '',
  remoteFilename,
  user = '',
  pass = '',
  bearerToken = '',
  fetchImpl = fetch,
}) {
  const targetUrl = buildWebdavUrl(baseUrl, remoteFolder, remoteFilename);
  const auth = buildWebdavAuthHeader({ user, pass, bearerToken });
  const resp = await fetchImpl(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent': CLOUD_USER_AGENT,
      ...(auth ? { Authorization: auth } : {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`WebDAV GET failed with HTTP ${resp.status} (${targetUrl})`);
  }
  return resp.text();
}

/** Baidu Netdisk Open Platform OAuth2 3-step upload (precreate -> superfile2 -> create). */
export async function uploadBaiduPan({
  accessToken,
  remoteFolder = '/playlists',
  remoteFilename,
  content,
  fetchImpl = fetch,
}) {
  const token = String(accessToken ?? '').trim();
  if (!token) throw new Error('Baidu Netdisk requires accessToken (BAIDU_ACCESS_TOKEN)');

  const safeName = sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const remotePath = folder ? `/${folder}/${safeName}` : `/${safeName}`;
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');

  const sliceSize = 4 * 1024 * 1024;
  const slices = [];
  const md5List = [];
  for (let offset = 0; offset < buf.length; offset += sliceSize) {
    const chunk = buf.subarray(offset, Math.min(offset + sliceSize, buf.length));
    slices.push(chunk);
    md5List.push(md5Hex(chunk));
  }
  if (slices.length === 0) {
    const empty = Buffer.alloc(0);
    slices.push(empty);
    md5List.push(md5Hex(empty));
  }
  const blockListJson = JSON.stringify(md5List);

  // 1. Precreate
  const preUrl = new URL('https://pan.baidu.com/rest/2.0/xpan/file');
  preUrl.searchParams.set('method', 'precreate');
  preUrl.searchParams.set('access_token', token);
  const preResp = await fetchImpl(preUrl.toString(), {
    method: 'POST',
    headers: {
      'User-Agent': 'pan.baidu.com',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      path: remotePath,
      size: String(buf.length),
      isdir: '0',
      autoinit: '1',
      rtype: '3', // overwrite existing playlist cleanly
      block_list: blockListJson,
    }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  if (!preResp.ok) throw new Error(`Baidu Netdisk precreate failed (HTTP ${preResp.status})`);
  const preJson = await preResp.json();
  if (Number(preJson?.errno ?? 0) !== 0) {
    throw new Error(`Baidu Netdisk precreate errno=${preJson.errno}`);
  }
  const uploadId = String(preJson.uploadid ?? '').trim();

  // 2. Upload slices
  for (let i = 0; i < slices.length; i++) {
    const upUrl = new URL('https://d.pcs.baidu.com/rest/2.0/pcs/superfile2');
    upUrl.searchParams.set('method', 'upload');
    upUrl.searchParams.set('access_token', token);
    upUrl.searchParams.set('type', 'tmpfile');
    upUrl.searchParams.set('path', remotePath);
    upUrl.searchParams.set('uploadid', uploadId);
    upUrl.searchParams.set('partseq', String(i));

    const form = new FormData();
    form.append('file', new Blob([slices[i]], { type: 'application/octet-stream' }), safeName);

    const upResp = await fetchImpl(upUrl.toString(), {
      method: 'POST',
      headers: { 'User-Agent': 'pan.baidu.com' },
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    if (!upResp.ok) throw new Error(`Baidu Netdisk superfile2 slice ${i} failed (HTTP ${upResp.status})`);
  }

  // 3. Create final file
  const createUrl = new URL('https://pan.baidu.com/rest/2.0/xpan/file');
  createUrl.searchParams.set('method', 'create');
  createUrl.searchParams.set('access_token', token);
  const createResp = await fetchImpl(createUrl.toString(), {
    method: 'POST',
    headers: {
      'User-Agent': 'pan.baidu.com',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      path: remotePath,
      size: String(buf.length),
      isdir: '0',
      rtype: '3',
      uploadid: uploadId,
      block_list: blockListJson,
    }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  if (!createResp.ok) throw new Error(`Baidu Netdisk create failed (HTTP ${createResp.status})`);
  const createJson = await createResp.json();
  if (Number(createJson?.errno ?? 0) !== 0) {
    throw new Error(`Baidu Netdisk create errno=${createJson.errno}`);
  }

  return {
    provider: 'baidu',
    remotePath: createJson.path || remotePath,
    filename: safeName,
    bytesUploaded: buf.length,
    status: 200,
  };
}

/** Dropbox API v2 direct file upload. */
export async function uploadDropbox({
  accessToken,
  remoteFolder = '/playlists',
  remoteFilename,
  content,
  fetchImpl = fetch,
}) {
  const token = String(accessToken ?? '').trim();
  if (!token) throw new Error('Dropbox requires accessToken (DROPBOX_ACCESS_TOKEN)');

  const safeName = sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const remotePath = folder ? `/${folder}/${safeName}` : `/${safeName}`;
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');

  const resp = await fetchImpl('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': encodeDropboxHeaderArg({
        path: remotePath,
        mode: 'overwrite',
        autorename: false,
        mute: false,
      }),
    },
    body: buf,
    signal: AbortSignal.timeout(25000),
  });
  if (!resp.ok) throw new Error(`Dropbox upload failed (HTTP ${resp.status})`);
  const data = await resp.json();
  return {
    provider: 'dropbox',
    remotePath: data?.path_display || remotePath,
    filename: safeName,
    bytesUploaded: buf.length,
    status: resp.status,
  };
}

/** Quark Drive cookie-authenticated upload (pre -> hash check -> OSS PUT -> finish). */
export async function uploadQuark({
  cookie,
  remoteFolder = '0',
  remoteFilename,
  content,
  fetchImpl = fetch,
}) {
  const ck = String(cookie ?? '').trim();
  if (!ck) throw new Error('Quark Drive requires cookie (QUARK_COOKIE)');

  const safeName = sanitizeCloudFilename(remoteFilename);
  const pdirFid = (!remoteFolder || remoteFolder === '/') ? '0' : String(remoteFolder).trim();
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  const nowMs = Date.now();
  const baseHeaders = {
    Cookie: ck,
    Referer: 'https://pan.quark.cn/',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Content-Type': 'application/json',
  };

  // 1. Pre-flight
  const preResp = await fetchImpl('https://drive-pc.quark.cn/1/clouddrive/file/upload/pre?pr=ucpro&fr=pc', {
    method: 'POST',
    headers: baseHeaders,
    body: JSON.stringify({
      ccp_hash_update: true,
      dir_name: '',
      file_name: safeName,
      format_type: 'audio/x-mpegurl',
      l_created_at: nowMs,
      l_updated_at: nowMs,
      pdir_fid: pdirFid,
      size: buf.length,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!preResp.ok) throw new Error(`Quark pre-flight failed (HTTP ${preResp.status})`);
  const preJson = await preResp.json();
  const preData = preJson?.data ?? {};
  const taskId = String(preData.task_id ?? '');
  const uploadUrl = String(preData.upload_url ?? '').trim();
  if (!taskId) throw new Error('Quark pre-flight did not return task_id (cookie may be expired)');

  // 2. Hash check (rapid upload)
  const hashResp = await fetchImpl('https://drive-pc.quark.cn/1/clouddrive/file/update/hash?pr=ucpro&fr=pc', {
    method: 'POST',
    headers: baseHeaders,
    body: JSON.stringify({
      md5: md5Hex(buf),
      sha1: sha1Hex(buf),
      task_id: taskId,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (hashResp.ok) {
    const hashJson = await hashResp.json();
    if (hashJson?.data?.finish === true) {
      return {
        provider: 'quark',
        remotePath: `${pdirFid}/${safeName}`,
        filename: safeName,
        bytesUploaded: buf.length,
        rapidUploaded: true,
        status: 200,
      };
    }
  }

  // 3. Direct PUT to upload_url + finish
  if (!uploadUrl.startsWith('http')) {
    throw new Error('Quark did not return upload_url; consider mounting Quark via OpenList WebDAV');
  }
  const putResp = await fetchImpl(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'audio/x-mpegurl' },
    body: buf,
    signal: AbortSignal.timeout(25000),
  });
  if (!putResp.ok) throw new Error(`Quark OSS PUT failed (HTTP ${putResp.status})`);

  const finishResp = await fetchImpl('https://drive-pc.quark.cn/1/clouddrive/file/upload/finish?pr=ucpro&fr=pc', {
    method: 'POST',
    headers: baseHeaders,
    body: JSON.stringify({ obj_key: preData.obj_key || '', task_id: taskId }),
    signal: AbortSignal.timeout(15000),
  });
  if (!finishResp.ok) throw new Error(`Quark finish failed (HTTP ${finishResp.status})`);

  return {
    provider: 'quark',
    remotePath: `${pdirFid}/${safeName}`,
    filename: safeName,
    bytesUploaded: buf.length,
    status: finishResp.status,
  };
}

/** Microsoft Graph OneDrive upload. */
export async function uploadOneDrive({
  accessToken,
  remoteFolder = 'playlists',
  remoteFilename,
  content,
  fetchImpl = fetch,
}) {
  const token = String(accessToken ?? '').trim();
  if (!token) throw new Error('OneDrive requires accessToken (ONEDRIVE_ACCESS_TOKEN)');

  const safeName = sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const relPath = folder ? `${folder}/${safeName}` : safeName;
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const url = `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}:/content`;
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');

  const resp = await fetchImpl(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
    },
    body: buf,
    signal: AbortSignal.timeout(25000),
  });
  if (!resp.ok) throw new Error(`OneDrive upload failed (HTTP ${resp.status})`);
  const data = await resp.json().catch(() => ({}));
  return {
    provider: 'onedrive',
    remotePath: `/${relPath}`,
    webUrl: data?.webUrl || null,
    filename: safeName,
    bytesUploaded: buf.length,
    status: resp.status,
  };
}

/** Local cloud-sync folder atomic writer (iCloud, Baidu Sync, Nutstore, Dropbox, OneDrive, Google Drive). */
export async function uploadLocalSync({
  syncDir,
  remoteFolder = 'playlists',
  remoteFilename,
  content,
}) {
  const root = path.resolve(String(syncDir ?? '').trim());
  if (!root || !(await dirExists(root))) {
    throw new Error(`Local sync directory does not exist: ${syncDir}`);
  }
  const safeName = sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const destDir = folder ? path.resolve(root, folder) : root;
  if (destDir !== root && !destDir.startsWith(`${root}${path.sep}`)) {
    throw new Error('Unsafe remoteFolder outside syncDir');
  }
  await fs.mkdir(destDir, { recursive: true });
  const destPath = path.join(destDir, safeName);
  const tmpPath = `${destPath}.tmp.${Date.now()}`;
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  await fs.writeFile(tmpPath, buf);
  await fs.rename(tmpPath, destPath);
  return {
    provider: 'local-sync',
    targetPath: destPath,
    remotePath: folder ? `/${folder}/${safeName}` : `/${safeName}`,
    filename: safeName,
    bytesUploaded: buf.length,
    status: 200,
  };
}

/** rclone universal bridge (70+ cloud providers). */
export async function uploadRclone({
  remote,
  remoteFolder = 'playlists',
  remoteFilename,
  content,
  runCommandImpl = spawnSync,
}) {
  const cleanRemote = String(remote ?? '').trim().replace(/:*$/, '') + ':';
  if (cleanRemote === ':') throw new Error('rclone upload requires --remote <name:>');

  const safeName = sanitizeCloudFilename(remoteFilename);
  const folder = normalizeRemoteFolder(remoteFolder);
  const remoteTarget = folder ? `${cleanRemote}${folder}/${safeName}` : `${cleanRemote}${safeName}`;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-rclone-'));
  const tmpFile = path.join(tmpDir, safeName);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  try {
    await fs.writeFile(tmpFile, buf);
    const res = runCommandImpl('rclone', ['copyto', tmpFile, remoteTarget], {
      encoding: 'utf8',
      timeout: 30000,
    });
    if (!res || res.status !== 0) {
      throw new Error(`rclone copyto failed: ${res?.stderr || res?.error?.message || 'non-zero exit'}`);
    }
    return {
      provider: 'rclone',
      targetUrl: remoteTarget,
      remotePath: folder ? `/${folder}/${safeName}` : `/${safeName}`,
      filename: safeName,
      bytesUploaded: buf.length,
      status: 200,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Unified Auto-Resolving Upload Dispatcher
// ---------------------------------------------------------------------------

/**
 * Resolves cloud upload settings in priority order:
 *   explicit options -> saved config (~/.config/open-audio-playlist-skill/config.json)
 *   -> environment variables -> auto-detected ready local sync / rclone target.
 */
export async function resolveEffectiveCloudConfig({
  explicit = {},
  env = process.env,
  configPath = DEFAULT_CONFIG_PATH,
  homeDir = os.homedir(),
  fetchImpl = fetch,
  runCommandImpl = spawnSync,
} = {}) {
  const saved = (await loadCloudConfig(configPath))?.cloud || null;

  // Apply WebDAV preset if provided
  let presetDefaults = {};
  if (explicit.preset) {
    const p = WEBDAV_PRESETS[String(explicit.preset).toLowerCase()];
    if (!p) throw new Error(`Unknown preset "${explicit.preset}". Valid: ${Object.keys(WEBDAV_PRESETS).join(', ')}`);
    presetDefaults = { provider: 'webdav', baseUrl: p.baseUrl, remoteFolder: p.defaultFolder };
  }

  let provider = explicit.provider || presetDefaults.provider || '';
  if (!provider) {
    if (explicit.url || explicit.baseUrl) provider = 'webdav';
    else if (explicit.syncDir) provider = 'local-sync';
    else if (explicit.remote) provider = 'rclone';
    else if (saved?.provider) provider = saved.provider;
    else if (env.WEBDAV_URL) provider = 'webdav';
    else if (env.BAIDU_ACCESS_TOKEN) provider = 'baidu';
    else if (env.DROPBOX_ACCESS_TOKEN) provider = 'dropbox';
    else if (env.QUARK_COOKIE) provider = 'quark';
    else if (env.ONEDRIVE_ACCESS_TOKEN) provider = 'onedrive';
    else if (env.CLOUD_SYNC_DIR) provider = 'local-sync';
    else {
      const scan = await detectCloudTargets({
        homeDir,
        env,
        configPath,
        fetchImpl,
        runCommandImpl,
        probeLocalOpenList: false,
      });
      if (scan.recommended?.ready && scan.recommended?.config?.provider) {
        return {
          ...scan.recommended.config,
          ...(explicit.remoteFolder ? { remoteFolder: explicit.remoteFolder } : {}),
          _resolvedFrom: scan.recommended.source,
        };
      }
      throw new Error(
        'No cloud storage configured or auto-detected. Run "detect" to inspect available targets or "configure --provider <webdav|baidu|dropbox|quark|onedrive|local-sync|rclone> ..." to set one up.',
      );
    }
  }

  const base = saved && saved.provider === provider ? saved : {};
  return {
    ...base,
    ...presetDefaults,
    provider,
    baseUrl: explicit.url || explicit.baseUrl || presetDefaults.baseUrl || base.baseUrl || env.WEBDAV_URL || '',
    user: explicit.user ?? base.user ?? env.WEBDAV_USER ?? '',
    pass: explicit.pass ?? base.pass ?? env.WEBDAV_PASS ?? '',
    bearerToken: explicit.bearerToken ?? base.bearerToken ?? env.WEBDAV_TOKEN ?? '',
    accessToken:
      explicit.accessToken ??
      base.accessToken ??
      (provider === 'baidu'
        ? env.BAIDU_ACCESS_TOKEN
        : provider === 'dropbox'
          ? env.DROPBOX_ACCESS_TOKEN
          : provider === 'onedrive'
            ? env.ONEDRIVE_ACCESS_TOKEN
            : '') ??
      '',
    cookie: explicit.cookie ?? base.cookie ?? env.QUARK_COOKIE ?? '',
    syncDir: explicit.syncDir ?? base.syncDir ?? env.CLOUD_SYNC_DIR ?? '',
    remote: explicit.remote ?? base.remote ?? env.RCLONE_REMOTE ?? '',
    remoteFolder:
      explicit.remoteFolder ??
      base.remoteFolder ??
      presetDefaults.remoteFolder ??
      (provider === 'quark' ? (env.QUARK_PDIR_FID || '0') : 'playlists'),
  };
}

export async function uploadPlaylistToCloud({
  content,
  remoteFilename,
  explicit = {},
  env = process.env,
  configPath = DEFAULT_CONFIG_PATH,
  homeDir = os.homedir(),
  fetchImpl = fetch,
  runCommandImpl = spawnSync,
}) {
  const cfg = await resolveEffectiveCloudConfig({
    explicit,
    env,
    configPath,
    homeDir,
    fetchImpl,
    runCommandImpl,
  });

  switch (cfg.provider) {
    case 'webdav':
      return uploadWebdav({
        baseUrl: cfg.baseUrl,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        user: cfg.user,
        pass: cfg.pass,
        bearerToken: cfg.bearerToken,
        fetchImpl,
      });
    case 'baidu':
      return uploadBaiduPan({
        accessToken: cfg.accessToken,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        fetchImpl,
      });
    case 'dropbox':
      return uploadDropbox({
        accessToken: cfg.accessToken,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        fetchImpl,
      });
    case 'quark':
      return uploadQuark({
        cookie: cfg.cookie,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        fetchImpl,
      });
    case 'onedrive':
      return uploadOneDrive({
        accessToken: cfg.accessToken,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        fetchImpl,
      });
    case 'local-sync':
      return uploadLocalSync({
        syncDir: cfg.syncDir,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
      });
    case 'rclone':
      return uploadRclone({
        remote: cfg.remote,
        remoteFolder: cfg.remoteFolder,
        remoteFilename,
        content,
        runCommandImpl,
      });
    default:
      throw new Error(`Unsupported cloud provider: ${cfg.provider}`);
  }
}
