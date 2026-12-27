import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  applyUpdate,
  checkForUpdates,
  cjkScriptVariants,
  compareSemver,
  discoverAndVerify,
  extractAudioAndLinksFromHtml,
  extractStructuredQueriesFromTask,
  foldLatinAndCleanConnectors,
  formatM3u8,
  isAudioContentType,
  isCoverOrDerivativeTrack,
  isNonMusicTrack,
  listWebdavInboxOnce,
  loadSeedCatalog,
  lookupBuiltinArtistAliases,
  normalizeUploaderTrack,
  parseM3u8,
  probeStream,
  processInboxOnce,
  rankAndDeduplicateTracks,
  sampleSeedCatalog,
  sanitizeFilename,
  searchByokApiSeeds,
  searchSeedCatalog,
  sha256Hex,
  toSimplifiedCjk,
  toTraditionalCjk,
  tokenize,
  uploadWebdav,
  writeWebdavOutboxReceipt,
} from '../scripts/audio_playlist_cli.mjs';

function makeResponse(status, body = '', headers = {}) {
  const h = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: h,
    url: headers['x-final-url'] || '',
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
    async json() { return typeof body === 'string' ? JSON.parse(body) : body; },
    async arrayBuffer() {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    body: { async cancel() {} },
  };
}

test('foldLatinAndCleanConnectors & sanitizeFilename', () => {
  assert.equal(foldLatinAndCleanConnectors('Rosé feat. Bruno Mars & Friends'), 'Rose Bruno Mars Friends');
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd.m3u8');
  assert.equal(sanitizeFilename('Rainy Night: Jazz/2026.m3u8'), '2026.m3u8');
  assert.equal(sanitizeFilename('Rainy Night Jazz'), 'Rainy-Night-Jazz.m3u8');
  assert.equal(sanitizeFilename('my-list.ext.m3u8'), 'my-list.ext.m3u8');
});

test('isNonMusicTrack rejects VOA, previews, pronunciations, but honors explicit spoken query', () => {
  assert.equal(isNonMusicTrack({ title: 'VOA Special English News', artist: 'VOA', audioUrl: 'https://example.com/news.mp3' }), true);
  assert.equal(isNonMusicTrack({ title: 'Preview', artist: 'Artist', audioUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a' }), true);
  assert.equal(isNonMusicTrack({ title: 'LL-Q1860-eng-hello', artist: 'Wikimedia', audioUrl: 'https://upload.wikimedia.org/en-us-hello.ogg' }), true);
  assert.equal(isNonMusicTrack({ title: 'Nocturne Op.9 No.2', artist: 'Chopin', audioUrl: 'https://archive.org/download/chopin/nocturne.mp3' }), false);
  assert.equal(
    isNonMusicTrack({ title: 'VOA Special English', artist: 'VOA', audioUrl: 'https://voanews.com/a.mp3' }, { userQuery: 'VOA podcast' }),
    false,
  );
});

test('bundled seed_catalog.json.gz loads 7844 clean entries and supports instant search & sampling', async () => {
  const entries = await loadSeedCatalog();
  assert.equal(entries.length, 7844);
  for (const e of entries) {
    assert.ok(/^https?:\/\//i.test(e.track.audioUrl), 'every seed entry must have a valid http(s) audio URL');
    if (e.track.audioUrl.includes('api.audius.co')) {
      assert.ok(e.track.audioUrl.includes('app_name=OpenAudioPlaylistSkill'), 'audius URLs should use neutral app_name');
    }
  }
  const hits = await searchSeedCatalog('Bad Bunny', { intent: 'artist', limit: 5 });
  assert.ok(hits.length >= 1, 'expected seed hits for Bad Bunny');
  assert.equal(hits[0].fromSeed, true);

  const sampled = await sampleSeedCatalog('Pop', { limit: 6 });
  assert.equal(sampled.length, 6);
});

test('probeStream handles HEAD 200, HEAD 405 -> Range 206, 403 Referer retry, and HTML rejection', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers });
    if (url.includes('ok-head.mp3')) {
      return makeResponse(200, '', { 'content-type': 'audio/mpeg', 'content-length': '4200000' });
    }
    if (url.includes('range-only.mp3')) {
      if (opts.method === 'HEAD') return makeResponse(405);
      assert.equal(opts.headers.Range, 'bytes=0-1023');
      return makeResponse(206, '', { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-1023/5242880' });
    }
    if (url.includes('need-ref.mp3')) {
      if (!opts.headers.Referer) return makeResponse(403);
      return makeResponse(200, '', { 'content-type': 'audio/mpeg' });
    }
    if (url.includes('fake.mp3')) {
      return makeResponse(200, '<html>not audio</html>', { 'content-type': 'text/html; charset=utf-8' });
    }
    return makeResponse(404);
  };

  const r1 = await probeStream('https://cdn.example.com/ok-head.mp3', { fetchImpl: fakeFetch });
  assert.equal(r1.playable, true);
  assert.equal(r1.contentLength, 4200000);

  const r2 = await probeStream('https://cdn.example.com/range-only.mp3', { fetchImpl: fakeFetch });
  assert.equal(r2.playable, true);
  assert.equal(r2.contentLength, 5242880);

  const r3 = await probeStream('https://cdn.example.com/need-ref.mp3', {
    referer: 'https://page.other.com/song/1',
    fetchImpl: fakeFetch,
  });
  assert.equal(r3.playable, true);

  const r4 = await probeStream('https://cdn.example.com/fake.mp3', { fetchImpl: fakeFetch });
  assert.equal(r4.playable, false);

  assert.equal(isAudioContentType('application/octet-stream', 'https://a.com/x.flac'), true);
  assert.equal(isAudioContentType('text/html', 'https://a.com/x.mp3'), false);
});

test('discoverAndVerify falls over to seed mirrorAudioUrls when primary URL fails', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-seed-'));
  try {
    const seedPayload = {
      schemaVersion: 1,
      items: [
        {
          url: 'https://dead.example.com/primary.mp3',
          directAudioUrl: 'https://dead.example.com/primary.mp3',
          mirrorAudioUrls: ['https://alive.example.com/mirror.mp3'],
          title: 'Moonlight Sonata',
          artist: 'Beethoven',
          album: 'Classical',
          sourceHost: 'archive.org',
        },
      ],
    };
    const seedPath = path.join(tmpDir, 'seed.json.gz');
    await fs.writeFile(seedPath, zlib.gzipSync(JSON.stringify(seedPayload)));

    const fakeFetch = async (url) => {
      if (url.includes('dead.example.com')) return makeResponse(404);
      if (url.includes('alive.example.com')) return makeResponse(200, '', { 'content-type': 'audio/mpeg', 'content-length': '3500000' });
      return makeResponse(404);
    };

    const res = await discoverAndVerify({
      query: 'Beethoven Moonlight',
      seedOnly: true,
      seedPath,
      fetchImpl: fakeFetch,
    });
    assert.equal(res.tracks.length, 1);
    assert.equal(res.tracks[0].audioUrl, 'https://alive.example.com/mirror.mp3');
    assert.equal(res.tracks[0].verifiedPlayable, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('formatM3u8 & parseM3u8 round-trip standard and extended profiles', () => {
  const tracks = [
    {
      id: 'trk_1',
      title: 'Blue in Green',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      genre: 'Jazz',
      durationMs: 325000,
      fileSizeBytes: 7800000,
      coverUrl: 'https://archive.org/services/img/demo',
      sourceName: 'Internet Archive',
      audioUrl: 'https://archive.org/download/demo/blue.mp3',
    },
    {
      // Duplicate URL should be deduplicated
      id: 'trk_dup',
      title: 'Blue in Green Dup',
      artist: 'Miles Davis',
      audioUrl: 'https://archive.org/download/demo/blue.mp3',
    },
  ];

  const std = formatM3u8({ name: 'Late Night Jazz', tracks, profile: 'standard' });
  assert.ok(std.startsWith('#EXTM3U\n#PLAYLIST:Late Night Jazz\n'));
  const parsedStd = parseM3u8(std);
  assert.equal(parsedStd.name, 'Late Night Jazz');
  assert.equal(parsedStd.tracks.length, 1);
  assert.equal(parsedStd.tracks[0].artist, 'Miles Davis');
  assert.equal(parsedStd.tracks[0].title, 'Blue in Green');

  const ext = formatM3u8({ name: 'Late Night Jazz', tracks, profile: 'extended' });
  assert.ok(ext.includes('#EXT-PLAYLIST-META:'));
  assert.ok(ext.includes('#EXT-AUDIO-META:'));
  const parsedExt = parseM3u8(ext);
  assert.equal(parsedExt.name, 'Late Night Jazz');
  assert.equal(parsedExt.tracks.length, 1);
  assert.equal(parsedExt.tracks[0].album, 'Kind of Blue');
  assert.equal(parsedExt.tracks[0].coverUrl, 'https://archive.org/services/img/demo');
});

test('rankAndDeduplicateTracks prefers full-sized matched tracks', () => {
  const ranked = rankAndDeduplicateTracks([
    { title: 'Tiny Clip', artist: 'Miles Davis', audioUrl: 'https://a.com/1.mp3', fileSizeBytes: 80_000 },
    { title: 'Blue in Green', artist: 'Miles Davis', audioUrl: 'https://a.com/2.mp3', fileSizeBytes: 5_200_000 },
  ], 'Miles Davis Blue', { limit: 5 });
  assert.equal(ranked[0].title, 'Blue in Green');
});

test('uploadWebdav sends MKCOL + PUT with Basic auth and sanitized filename', async () => {
  const seen = [];
  const fakeFetch = async (url, opts) => {
    seen.push({ url, method: opts.method, auth: opts.headers.Authorization });
    return makeResponse(opts.method === 'MKCOL' ? 405 : 201);
  };
  const res = await uploadWebdav({
    baseUrl: 'https://dav.example.com/Music/playlists/',
    remoteFilename: '../evil/jazz.m3u8',
    content: '#EXTM3U\n',
    user: 'alice',
    pass: 'secret',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.filename, 'jazz.m3u8');
  assert.equal(res.targetUrl, 'https://dav.example.com/Music/playlists/jazz.m3u8');
  assert.equal(seen[1].method, 'PUT');
  assert.equal(seen[1].auth, `Basic ${Buffer.from('alice:secret').toString('base64')}`);
});

test('processInboxOnce processes request idempotently and writes playlist + outbox receipt', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-inbox-'));
  try {
    const inboxDir = path.join(tmpDir, 'inbox');
    await fs.mkdir(inboxDir, { recursive: true });
    await fs.writeFile(
      path.join(inboxDir, 'req_001.json'),
      JSON.stringify({
        protocol: 'open.playlist.task.v1',
        requestId: 'req_001',
        query: 'Bad Bunny',
        intent: 'artist',
        limit: 2,
        output: { suggestedFilename: '../../escape/bad-bunny.m3u8' },
      }),
    );

    const fakeFetch = async (url, opts) => {
      if (opts?.method === 'HEAD') {
        return makeResponse(200, '', { 'content-type': 'audio/mpeg', 'content-length': '4000000' });
      }
      return makeResponse(404);
    };

    const run1 = await processInboxOnce(tmpDir, { fetchImpl: fakeFetch });
    assert.equal(run1.length, 1);
    assert.equal(run1[0].status, 'done');
    assert.equal(run1[0].playlistPath, 'playlists/bad-bunny.m3u8');
    assert.ok(run1[0].trackCount >= 1);

    const m3uText = await fs.readFile(path.join(tmpDir, 'playlists', 'bad-bunny.m3u8'), 'utf8');
    assert.ok(m3uText.startsWith('#EXTM3U'));

    // Second run must skip already-done request
    const run2 = await processInboxOnce(tmpDir, { fetchImpl: fakeFetch });
    assert.equal(run2.length, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('checkForUpdates & applyUpdate detect version/seed updates, verify SHA-256, and reject corrupted downloads', async () => {
  assert.equal(compareSemver('1.1.0', '1.0.0'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0', '2.0.0'), -1);

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-upd-'));
  try {
    await fs.mkdir(path.join(tmpRoot, 'references'), { recursive: true });
    const oldSeed = zlib.gzipSync(JSON.stringify({ schemaVersion: 1, items: [] }));
    const newSeed = zlib.gzipSync(JSON.stringify({
      schemaVersion: 1,
      items: [{ url: 'https://example.com/a.mp3', directAudioUrl: 'https://example.com/a.mp3', title: 'New Song', artist: 'A' }],
    }));
    const oldSha = sha256Hex(oldSeed);
    const newSha = sha256Hex(newSeed);

    await fs.writeFile(path.join(tmpRoot, 'references', 'seed_catalog.json.gz'), oldSeed);
    await fs.writeFile(
      path.join(tmpRoot, 'manifest.json'),
      JSON.stringify({
        name: 'open-audio-playlist',
        version: '1.0.0',
        seedVersion: '2026.12.26',
        seedCount: 0,
        seedSha256: oldSha,
        rawBaseUrl: 'https://raw.example.com/repo/main',
        files: ['manifest.json', 'references/seed_catalog.json.gz'],
      }),
    );

    const remoteManifest = {
      name: 'open-audio-playlist',
      version: '1.0.1',
      seedVersion: '2026.12.27',
      seedCount: 1,
      seedSha256: newSha,
      rawBaseUrl: 'https://raw.example.com/repo/main',
      files: ['manifest.json', 'references/seed_catalog.json.gz'],
    };

    const fakeFetch = async (url) => {
      if (url.endsWith('/manifest.json')) return makeResponse(200, remoteManifest);
      if (url.endsWith('/references/seed_catalog.json.gz')) return makeResponse(200, newSeed);
      return makeResponse(404);
    };

    const cachePath = path.join(tmpRoot, 'cache.json');
    const check = await checkForUpdates({ skillRoot: tmpRoot, fetchImpl: fakeFetch, force: true, cachePath });
    assert.equal(check.updateAvailable, true);
    assert.equal(check.skillUpdated, true);
    assert.equal(check.seedUpdated, true);

    // Cached second call should not hit network
    const cachedCheck = await checkForUpdates({
      skillRoot: tmpRoot,
      fetchImpl: async () => { throw new Error('should use cache'); },
      force: false,
      cachePath,
    });
    assert.equal(cachedCheck.fromCache, true);
    assert.equal(cachedCheck.updateAvailable, true);

    // Corrupted download must fail SHA-256 verification without touching existing seed
    await assert.rejects(
      () => applyUpdate({
        skillRoot: tmpRoot,
        seedOnly: true,
        fetchImpl: async (url) => {
          if (url.endsWith('/manifest.json')) return makeResponse(200, remoteManifest);
          return makeResponse(200, Buffer.from('corrupted-bytes'));
        },
      }),
      /SHA-256 mismatch/,
    );

    // Valid --seed-only update succeeds and updates seed + seedVersion while preserving skill version 1.0.0
    const applied = await applyUpdate({ skillRoot: tmpRoot, seedOnly: true, fetchImpl: fakeFetch });
    assert.equal(applied.updated, true);
    assert.deepEqual(applied.updatedFiles.sort(), ['manifest.json', 'references/seed_catalog.json.gz']);
    const updatedManifest = JSON.parse(await fs.readFile(path.join(tmpRoot, 'manifest.json'), 'utf8'));
    assert.equal(updatedManifest.version, '1.0.0');
    assert.equal(updatedManifest.seedVersion, '2026.12.27');
    assert.equal(updatedManifest.seedSha256, newSha);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('extractAudioAndLinksFromHtml parses CJK artist/title, APlayer API & next-hop links while skipping challenges', async () => {
  const html = `
    <html>
      <head>
        <title>李圣杰《痴心绝对》MP3下载</title>
        <meta property="og:image" content="https://img.example.com/cover.jpg" />
      </head>
      <body>
        <script>
          window.play_id = 'abc123456789';
          window.mp3_id = '56227227';
          window.mp3_type = '0';
        </script>
        <a href="/song/85452002/">李圣杰 手放开</a>
      </body>
    </html>
  `;
  const fakeFetch = async (url, opts) => {
    if (url.endsWith('/api/music') && opts?.method === 'POST') {
      return makeResponse(200, { data: { url: 'https://cdn.example.com/chixin.mp3' } });
    }
    return makeResponse(404);
  };

  const out = await extractAudioAndLinksFromHtml('https://music.example.com/song/56227227', html, {
    queryTokens: ['李圣杰', '痴心绝对', '手放开'],
    fetchImpl: fakeFetch,
  });
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].artist, '李圣杰');
  assert.equal(out.candidates[0].title, '痴心绝对');
  assert.equal(out.candidates[0].audioUrl, 'https://cdn.example.com/chixin.mp3');
  assert.equal(out.nextLinks.length, 1);
  assert.equal(out.nextLinks[0].url, 'https://music.example.com/song/85452002/');

  // Challenge page must return empty cleanly
  const chal = await extractAudioAndLinksFromHtml('https://music.example.com/blocked', '<div class="cf-turnstile"></div>', {
    queryTokens: ['李圣杰'],
  });
  assert.equal(chal.candidates.length, 0);
  assert.equal(chal.nextLinks.length, 0);
});

test('rankAndDeduplicateTracks rejects unrelated noise and short previews by default', () => {
  const tracks = [
    {
      title: 'Somebody To Love',
      artist: 'Jimmy Vivino',
      album: 'Live',
      genre: 'Blues',
      audioUrl: 'https://archive.org/download/a/love.flac',
      durationMs: 350000,
      fileSizeBytes: 32000000,
    },
    {
      title: '痴心绝对',
      artist: '李圣杰',
      album: '痴心绝对',
      genre: 'Pop',
      audioUrl: 'https://cdn.example.com/preview.m4a',
      durationMs: 30000,
      fileSizeBytes: 510000,
    },
    {
      title: '痴心绝对',
      artist: '李圣杰',
      album: '痴心绝对',
      genre: 'Pop',
      audioUrl: 'https://cdn.example.com/full.aac',
      durationMs: 265000,
      fileSizeBytes: 5600000,
    },
  ];
  const ranked = rankAndDeduplicateTracks(tracks, '李圣杰 痴心绝对', {
    aliases: ['Sam Lee Devotion Love'],
    requireRelevance: true,
    allowPreviews: false,
  });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].audioUrl, 'https://cdn.example.com/full.aac');
});

test('listWebdavInboxOnce & writeWebdavOutboxReceipt preserve .json filenames on WebDAV', async () => {
  const stored = new Map();
  const fakeFetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'PROPFIND' && url.includes('/inbox/')) {
      return makeResponse(207, '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/baidu/MZBox/inbox/req_42.json</d:href></d:response></d:multistatus>');
    }
    if (method === 'PROPFIND' && url.includes('/outbox/')) {
      return makeResponse(207, '<d:multistatus xmlns:d="DAV:"></d:multistatus>');
    }
    if (method === 'GET' && url.endsWith('/inbox/req_42.json')) {
      return makeResponse(200, JSON.stringify({ requestId: 'req_42', prompt: '李圣杰 痴心绝对' }));
    }
    if (method === 'MKCOL') return makeResponse(201);
    if (method === 'PUT') {
      stored.set(url, opts.body);
      return makeResponse(201);
    }
    return makeResponse(404);
  };

  const explicit = { provider: 'webdav', baseUrl: 'http://127.0.0.1:5244/dav', remoteFolder: 'baidu/MZBox/playlists', user: 'admin', pass: 'pw' };
  const listing = await listWebdavInboxOnce({ explicit, fetchImpl: fakeFetch });
  assert.equal(listing.pendingCount, 1);
  assert.equal(listing.tasks[0].requestId, 'req_42');

  const out = await writeWebdavOutboxReceipt({
    requestId: 'req_42',
    status: 'done',
    playlistPath: '/MZBox/playlists/sam.mzlist.m3u8',
    trackCount: 5,
    message: 'ok',
    explicit,
    fetchImpl: fakeFetch,
  });
  assert.equal(out.ok, true);
  assert.equal(out.remotePath, '/baidu/MZBox/outbox/req_42.json');
  assert.ok(stored.has('http://127.0.0.1:5244/dav/baidu/MZBox/outbox/req_42.json'));
});

test('extractStructuredQueriesFromTask & searchByokApiSeeds enable zero-LLM standalone CLI mode', async () => {
  assert.deepEqual(
    extractStructuredQueriesFromTask({ songs: ['李圣杰 痴心绝对', '李圣杰 手放开'] }),
    ['李圣杰 痴心绝对', '李圣杰 手放开'],
  );
  assert.deepEqual(
    extractStructuredQueriesFromTask({
      prompt: '整理歌手「李圣杰」的代表作，包含《痴心绝对》《手放开》《最近》',
    }),
    ['李圣杰 痴心绝对', '李圣杰 手放开', '李圣杰 最近'],
  );

  const seeds = await searchByokApiSeeds('李圣杰 痴心绝对', {
    env: { SEARXNG_URL: 'http://127.0.0.1:8888' },
    fetchImpl: async () =>
      makeResponse(200, {
        results: [
          { url: 'https://music.example.com/song/1', title: '李圣杰 痴心绝对 MP3' },
          { url: 'https://baike.baidu.com/item/x', title: 'Blocked Baike' },
        ],
      }),
  });
  assert.equal(seeds.length, 1);
  assert.equal(seeds[0].url, 'https://music.example.com/song/1');
});

test('CJK Traditional<->Simplified normalization matches Traditional seed entries and live tracks from Simplified queries', async () => {
  assert.equal(toSimplifiedCjk('優客李林 認錯'), '优客李林 认错');
  assert.equal(toSimplifiedCjk('李聖傑 癡心絕對 張國榮 周華健 巫啟賢 葉蒨文 黃鶯鶯 庾澄慶'), '李圣杰 痴心绝对 张国荣 周华健 巫启贤 叶倩文 黄莺莺 庾澄庆');
  assert.equal(toTraditionalCjk('优客李林 认错'), '優客李林 認錯');
  assert.deepEqual(cjkScriptVariants('优客李林'), ['优客李林', '優客李林']);
  assert.equal(foldLatinAndCleanConnectors('李聖傑 feat. 張國榮'), '李圣杰 张国荣');
  assert.equal(isNonMusicTrack({ title: '美國之音慢速英語聽力', artist: 'VOA', audioUrl: 'https://example.com/a.mp3' }), true);

  // Real bundled seed_catalog.json.gz recall across Traditional entries (excluding piano instrumental covers by default)
  const easonHits = await searchSeedCatalog('陈奕迅 陀飞轮', { limit: 5 });
  assert.ok(easonHits.length >= 1, 'Simplified "陈奕迅 陀飞轮" should match Traditional seed entry');
  assert.ok(easonHits[0].title.includes('陀飛輪'));

  // Piano instrumental cover in seed catalog is rejected for vocal song query, but allowed when allowCovers=true
  const samVocal = await searchSeedCatalog('李圣杰 痴心绝对', { limit: 5 });
  assert.equal(samVocal.length, 0, 'Piano instrumental cover must not masquerade as original vocal song');
  const samPiano = await searchSeedCatalog('李圣杰 痴心绝对', { allowCovers: true, limit: 5 });
  assert.ok(samPiano.length >= 1, 'Allowing covers/instrumentals should return the Traditional piano instrumental');

  const ukHits = await searchSeedCatalog('优客李林', { intent: 'artist', limit: 5 });
  assert.ok(ukHits.length >= 1, 'Simplified "优客李林" should match Traditional seed entry');

  const leslieHits = await searchSeedCatalog('张国荣', { intent: 'artist', limit: 5 });
  assert.ok(leslieHits.length >= 2, 'Simplified "张国荣" should match Traditional 張國榮 seed entries');

  // rankAndDeduplicateTracks matches Simplified query against Traditional track and deduplicates Simp/Trad twin
  const ranked = rankAndDeduplicateTracks([
    {
      title: '痴心絕對',
      artist: '李聖傑',
      album: '癡心絕對',
      audioUrl: 'https://cdn.example.com/trad.mp3',
      durationMs: 265000,
      fileSizeBytes: 5_200_000,
    },
    {
      title: '痴心绝对',
      artist: '李圣杰',
      album: '痴心绝对',
      audioUrl: 'https://cdn.example.com/simp.mp3',
      durationMs: 265000,
      fileSizeBytes: 4_800_000,
    },
  ], '李圣杰 痴心绝对', { limit: 1, requireRelevance: true, allowPreviews: false });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].audioUrl, 'https://cdn.example.com/trad.mp3');
});

test('1980-2025 benchmark regression guards: anti-cover, anti-artist-mismatch, single-char CJK, album & uploader normalization', () => {
  // 1. Preserve 1-char CJK/Kana tokens ("嵐") so single-char artists never fall back to unconstrained matching
  assert.deepEqual(tokenize('嵐'), ['岚']);
  assert.ok(lookupBuiltinArtistAliases('嵐', toSimplifiedCjk).includes('Arashi'));
  assert.ok(lookupBuiltinArtistAliases('邓丽君', toSimplifiedCjk).includes('Teresa Teng'));

  // 2. Cover / Remix / Karaoke / Ringtone / underscore _Rmx_ rejection (unless explicitly requested)
  assert.equal(isCoverOrDerivativeTrack({ title: 'Blinding Lights (Remix)', artist: 'DJ X', audioUrl: 'https://x/a.mp3' }, { userQuery: 'The Weeknd Blinding Lights' }), true);
  assert.equal(isCoverOrDerivativeTrack({ title: '陈奕迅_陀飞轮(Jacky11_Bounce_Rmx_粤语)', artist: 'Unknown', audioUrl: 'https://x/a.mp3' }, { userQuery: '陳奕迅 陀飛輪' }), true);
  assert.equal(isCoverOrDerivativeTrack({ title: '陀飞轮 陈奕迅铃声', artist: 'Unknown', audioUrl: 'https://x/a.mp3' }, { userQuery: '陳奕迅 陀飛輪' }), true);
  assert.equal(isCoverOrDerivativeTrack({ title: 'Blinding Lights (Remix)', artist: 'DJ X', audioUrl: 'https://x/a.mp3' }, { userQuery: 'The Weeknd Blinding Lights remix' }), false);

  // 3. Strict artist anti-mismatch: searching "邓丽君" must NEVER return "蔡琴" even if URL mentions 邓丽君
  const teresaRanked = rankAndDeduplicateTracks([
    { title: '恰似你的温柔', artist: '蔡琴', album: '经典合集', audioUrl: 'https://archive.org/download/deng-lijun-collection/caiqin.mp3', fileSizeBytes: 4_500_000 },
    { title: '月亮代表我的心', artist: '邓丽君', album: '岛国之情歌', audioUrl: 'https://archive.org/download/teresa/moon.mp3', fileSizeBytes: 4_200_000 },
  ], '邓丽君', { intent: 'artist', requireRelevance: true });
  assert.equal(teresaRanked.length, 1);
  assert.equal(teresaRanked[0].artist, '邓丽君');

  // 4. Repeated-word artist & short-article title guard ("José José El Triste" rejects single "Jose" & unrelated "triste" sentences)
  const joseRanked = rankAndDeduplicateTracks([
    { title: 'El Triste (Revisitado)', artist: 'José José', album: 'El Triste', audioUrl: 'https://archive.org/download/jj/el-triste.mp3', fileSizeBytes: 4_500_000 },
    { title: '219 - Tan triste y tan lejos de Dios', artist: 'Jose', album: 'Audius', audioUrl: 'https://api.audius.co/v1/tracks/1/stream', fileSizeBytes: 4_500_000 },
  ], 'José José El Triste', { intent: 'song', requireRelevance: true });
  assert.equal(joseRanked.length, 1);
  assert.equal(joseRanked[0].artist, 'José José');

  // 5. Ambiguous 3-word English song ("Blondie Call Me") accepts exact original track
  const blondieRanked = rankAndDeduplicateTracks([
    { title: 'Call Me', artist: 'Blondie', album: 'Best of Blondie', audioUrl: 'https://archive.org/download/blondie/call-me.mp3', fileSizeBytes: 5_000_000 },
  ], 'Blondie Call Me', { intent: 'song', requireRelevance: true });
  assert.equal(blondieRanked.length, 1);

  // 6. Archive album description (`_archiveContext`) helps artist matching without false-matching sibling song titles
  const siblingCheck = rankAndDeduplicateTracks([
    { title: '月亮代表我的心', artist: '邓丽君', album: '精选', audioUrl: 'https://archive.org/download/tt/moon.mp3', fileSizeBytes: 4_500_000, _archiveContext: '邓丽君 月亮代表我的心 路边的野花不要采' },
    { title: '路边的野花不要采', artist: '邓丽君', album: '精选', audioUrl: 'https://archive.org/download/tt/flower.mp3', fileSizeBytes: 4_500_000, _archiveContext: '邓丽君 月亮代表我的心 路边的野花不要采' },
  ], '邓丽君 月亮代表我的心', { intent: 'song', requireRelevance: true });
  assert.equal(siblingCheck.length, 1);
  assert.equal(siblingCheck[0].title, '月亮代表我的心');

  // 7. Uploader normalization (`Title / Artist` and `Artist - Title`)
  const normKo = normalizeUploaderTrack(
    { title: '15.창밖의 여자 / 조용필', artist: '포에버뮤직카페 김현우', sourceName: 'Internet Archive', audioUrl: 'https://archive.org/download/x/a.mp3' },
    { userQuery: '조용필 창밖의 여자', toSimplifiedFn: toSimplifiedCjk },
  );
  assert.equal(normKo.artist, '조용필');
  assert.equal(normKo.title, '15.창밖의 여자');

  // 8. Album intent accepts expanded tracklist tracks and rejects unrelated artists
  const albumRanked = rankAndDeduplicateTracks([
    { title: '海阔天空', artist: 'Beyond', album: '乐与怒', audioUrl: 'https://archive.org/download/b/1.mp3', fileSizeBytes: 5_000_000 },
    { title: 'Legends From Beyond The Galactic Terrorvortex', artist: 'Gloryhammer', album: 'Gloryhammer', audioUrl: 'https://hearthis.at/2.mp3', fileSizeBytes: 5_000_000 },
  ], 'Beyond Beyond The Legend', {
    intent: 'album',
    expandedTrackTitles: ['海阔天空', '光辉岁月'],
    requireRelevance: true,
  });
  assert.equal(albumRanked.length, 1);
  assert.equal(albumRanked[0].artist, 'Beyond');
});
