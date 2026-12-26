import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  detectCloudTargets,
  encodeDropboxHeaderArg,
  loadCloudConfig,
  redactCloudConfig,
  resolveEffectiveCloudConfig,
  saveCloudConfig,
  uploadBaiduPan,
  uploadDropbox,
  uploadLocalSync,
  uploadOneDrive,
  uploadPlaylistToCloud,
  uploadQuark,
  uploadRclone,
  uploadWebdav,
} from '../scripts/cloud_storage.mjs';

function makeResponse(status, body = '', headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    async json() { return typeof body === 'string' ? JSON.parse(body) : body; },
  };
}

test('uploadWebdav performs recursive MKCOL for nested remoteFolder + PUT with auth', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, auth: opts.headers.Authorization });
    return makeResponse(opts.method === 'MKCOL' ? 201 : 204);
  };
  const res = await uploadWebdav({
    baseUrl: 'https://dav.jianguoyun.com/dav/',
    remoteFolder: '/Music/playlists/',
    remoteFilename: 'rainy.m3u8',
    content: '#EXTM3U\n',
    user: 'alice@example.com',
    pass: 'app-pass',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.provider, 'webdav');
  assert.equal(res.remotePath, '/Music/playlists/rainy.m3u8');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].method, 'MKCOL');
  assert.equal(calls[0].url, 'https://dav.jianguoyun.com/dav/Music/');
  assert.equal(calls[1].method, 'MKCOL');
  assert.equal(calls[1].url, 'https://dav.jianguoyun.com/dav/Music/playlists/');
  assert.equal(calls[2].method, 'PUT');
  assert.equal(calls[2].url, 'https://dav.jianguoyun.com/dav/Music/playlists/rainy.m3u8');
});

test('uploadBaiduPan executes 3-step xpan precreate -> superfile2 -> create', async () => {
  const steps = [];
  const fakeFetch = async (url, opts) => {
    steps.push({ url, method: opts.method, ua: opts.headers['User-Agent'] });
    if (url.includes('method=precreate')) {
      return makeResponse(200, { errno: 0, uploadid: 'up_12345' });
    }
    if (url.includes('superfile2')) {
      assert.ok(url.includes('uploadid=up_12345'));
      assert.ok(url.includes('partseq=0'));
      return makeResponse(200, { md5: 'ok' });
    }
    if (url.includes('method=create')) {
      assert.ok(String(opts.body).includes('uploadid=up_12345'));
      return makeResponse(200, { errno: 0, path: '/apps/MyApp/playlists/jay.m3u8' });
    }
    return makeResponse(404);
  };

  const res = await uploadBaiduPan({
    accessToken: 'baidu_tok_xyz',
    remoteFolder: '/apps/MyApp/playlists',
    remoteFilename: 'jay.m3u8',
    content: '#EXTM3U\nhttps://example.com/a.mp3\n',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.provider, 'baidu');
  assert.equal(res.remotePath, '/apps/MyApp/playlists/jay.m3u8');
  assert.equal(steps.length, 3);
  assert.equal(steps[0].ua, 'pan.baidu.com');
  assert.equal(steps[1].ua, 'pan.baidu.com');
  assert.equal(steps[2].ua, 'pan.baidu.com');
});

test('uploadDropbox escapes non-ASCII characters in Dropbox-API-Arg header', async () => {
  let seenHeader = '';
  const fakeFetch = async (url, opts) => {
    assert.equal(url, 'https://content.dropboxapi.com/2/files/upload');
    seenHeader = opts.headers['Dropbox-API-Arg'];
    return makeResponse(200, { path_display: '/playlists/周杰伦.m3u8' });
  };
  const res = await uploadDropbox({
    accessToken: 'dbx_tok',
    remoteFolder: '/playlists',
    remoteFilename: '周杰伦.m3u8',
    content: '#EXTM3U\n',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.provider, 'dropbox');
  assert.equal(res.remotePath, '/playlists/周杰伦.m3u8');
  assert.ok(seenHeader.includes('\\u5468\\u6770\\u4f26'));
  assert.ok(/^[\x00-\x7F]+$/.test(seenHeader), 'Dropbox-API-Arg must be pure ASCII');
  assert.ok(encodeDropboxHeaderArg({ name: '中文' }).includes('\\u4e2d\\u6587'));
});

test('uploadQuark supports rapid hash finish and full OSS PUT + finish', async () => {
  // Rapid finish path
  const rapidRes = await uploadQuark({
    cookie: 'b-user-id=demo',
    remoteFolder: '0',
    remoteFilename: 'test.m3u8',
    content: '#EXTM3U\n',
    fetchImpl: async (url) => {
      if (url.includes('/upload/pre')) return makeResponse(200, { data: { task_id: 't1', obj_key: 'k1', upload_url: 'https://oss.example.com/put' } });
      if (url.includes('/update/hash')) return makeResponse(200, { data: { finish: true } });
      return makeResponse(404);
    },
  });
  assert.equal(rapidRes.provider, 'quark');
  assert.equal(rapidRes.rapidUploaded, true);

  // Full OSS PUT + finish path
  const seq = [];
  const fullRes = await uploadQuark({
    cookie: 'b-user-id=demo',
    remoteFolder: 'fid_99',
    remoteFilename: 'test.m3u8',
    content: '#EXTM3U\n',
    fetchImpl: async (url, opts) => {
      seq.push(`${opts.method}:${url}`);
      if (url.includes('/upload/pre')) return makeResponse(200, { data: { task_id: 't2', obj_key: 'k2', upload_url: 'https://oss.example.com/up2' } });
      if (url.includes('/update/hash')) return makeResponse(200, { data: { finish: false } });
      if (url === 'https://oss.example.com/up2') return makeResponse(200, '');
      if (url.includes('/upload/finish')) return makeResponse(200, { status: 200 });
      return makeResponse(404);
    },
  });
  assert.equal(fullRes.provider, 'quark');
  assert.equal(fullRes.remotePath, 'fid_99/test.m3u8');
  assert.equal(seq.length, 4);
});

test('uploadOneDrive uploads to Microsoft Graph root path', async () => {
  let hitUrl = '';
  const res = await uploadOneDrive({
    accessToken: 'ms_tok',
    remoteFolder: 'Music/playlists',
    remoteFilename: 'jazz.m3u8',
    content: '#EXTM3U\n',
    fetchImpl: async (url, opts) => {
      hitUrl = url;
      assert.equal(opts.method, 'PUT');
      assert.equal(opts.headers.Authorization, 'Bearer ms_tok');
      return makeResponse(201, { webUrl: 'https://onedrive.live.com/demo' });
    },
  });
  assert.equal(res.provider, 'onedrive');
  assert.equal(hitUrl, 'https://graph.microsoft.com/v1.0/me/drive/root:/Music/playlists/jazz.m3u8:/content');
  assert.equal(res.webUrl, 'https://onedrive.live.com/demo');
});

test('uploadLocalSync writes atomically into local cloud sync directory and blocks traversal', async () => {
  const tmpSync = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-sync-'));
  try {
    const res = await uploadLocalSync({
      syncDir: tmpSync,
      remoteFolder: '../../Music/playlists',
      remoteFilename: '../evil/jazz.m3u8',
      content: '#EXTM3U\nhttps://example.com/1.mp3\n',
    });
    assert.equal(res.provider, 'local-sync');
    assert.equal(res.remotePath, '/Music/playlists/jazz.m3u8');
    const written = await fs.readFile(res.targetPath, 'utf8');
    assert.ok(written.includes('https://example.com/1.mp3'));
  } finally {
    await fs.rm(tmpSync, { recursive: true, force: true });
  }
});

test('uploadRclone invokes rclone copyto cleanly', async () => {
  let calledArgs = null;
  const res = await uploadRclone({
    remote: 'baidu',
    remoteFolder: 'Music/playlists',
    remoteFilename: 'mix.m3u8',
    content: '#EXTM3U\n',
    runCommandImpl: (bin, args) => {
      assert.equal(bin, 'rclone');
      calledArgs = args;
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(res.provider, 'rclone');
  assert.equal(res.targetUrl, 'baidu:Music/playlists/mix.m3u8');
  assert.equal(calledArgs[0], 'copyto');
  assert.equal(calledArgs[2], 'baidu:Music/playlists/mix.m3u8');
});

test('detectCloudTargets auto-discovers Baidu Sync, OpenList daemon, rclone remotes & saved config', async () => {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-home-'));
  try {
    await fs.mkdir(path.join(tmpHome, 'BaiduNetdisk'), { recursive: true });
    const cfgPath = path.join(tmpHome, '.config', 'config.json');

    const scan1 = await detectCloudTargets({
      homeDir: tmpHome,
      env: {},
      configPath: cfgPath,
      fetchImpl: async () => makeResponse(401), // OpenList running locally with auth
      runCommandImpl: () => ({ status: 0, stdout: 'mybaidu:\ngdrive:\n' }),
    });
    assert.equal(scan1.hasSavedConfig, false);
    assert.ok(scan1.detected.some((d) => d.provider === 'local-sync' && d.label.includes('Baidu')));
    assert.ok(scan1.detected.some((d) => d.source === 'local_daemon' && d.needsCredentials === true));
    assert.ok(scan1.detected.some((d) => d.provider === 'rclone' && d.config.remote === 'mybaidu:'));
    // Ready local-sync should be recommended ahead of unauthenticated daemon
    assert.equal(scan1.recommended.provider, 'local-sync');

    // Auto-dispatch upload should seamlessly use detected BaiduNetdisk sync folder with ZERO config!
    const autoUpload = await uploadPlaylistToCloud({
      content: '#EXTM3U\n',
      remoteFilename: 'auto-test.m3u8',
      env: {},
      configPath: cfgPath,
      homeDir: tmpHome,
      runCommandImpl: () => ({ status: 1 }),
    });
    assert.equal(autoUpload.provider, 'local-sync');
    assert.ok(autoUpload.targetPath.endsWith(path.join('BaiduNetdisk', 'playlists', 'auto-test.m3u8')));

    // Save preset config and verify redaction & priority override
    await saveCloudConfig(
      await resolveEffectiveCloudConfig({
        explicit: { preset: 'jianguoyun', user: 'u@test.com', pass: 'top-secret' },
        env: {},
        configPath: cfgPath,
      }),
      cfgPath,
    );
    const loaded = await loadCloudConfig(cfgPath);
    assert.equal(loaded.cloud.baseUrl, 'https://dav.jianguoyun.com/dav');
    assert.equal(redactCloudConfig(loaded.cloud).pass, '***configured***');

    const scan2 = await detectCloudTargets({
      homeDir: tmpHome,
      env: {},
      configPath: cfgPath,
      probeLocalOpenList: false,
      runCommandImpl: () => ({ status: 1 }),
    });
    assert.equal(scan2.hasSavedConfig, true);
    assert.equal(scan2.recommended.source, 'saved_config');
    assert.equal(scan2.recommended.provider, 'webdav');
  } finally {
    await fs.rm(tmpHome, { recursive: true, force: true });
  }
});
