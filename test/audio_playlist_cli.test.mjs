import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  applyUpdate,
  checkForUpdates,
  compareSemver,
  discoverAndVerify,
  foldLatinAndCleanConnectors,
  formatM3u8,
  isAudioContentType,
  isNonMusicTrack,
  loadSeedCatalog,
  parseM3u8,
  probeStream,
  processInboxOnce,
  rankAndDeduplicateTracks,
  sampleSeedCatalog,
  sanitizeFilename,
  searchSeedCatalog,
  sha256Hex,
  uploadWebdav,
} from '../scripts/audio_playlist_cli.mjs';

function makeResponse(status, body = '', headers = {}) {
  const h = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: h,
    url: headers['x-final-url'] || '',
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
