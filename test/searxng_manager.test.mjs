import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildSearxngSettingsYaml,
  discoverPublicSearxngInstances,
  ensureLocalSearxng,
  ensureSearchBackendWithFallback,
  probeSearxngHealth,
  saveSearchConfig,
  writeSearxngSettings,
} from '../scripts/searxng_manager.mjs';

test('buildSearxngSettingsYaml enables JSON format, disables limiter, and supports proxy', () => {
  const yaml = buildSearxngSettingsYaml({
    secretKey: 'deadbeef1234',
    proxyUrl: 'http://host.docker.internal:9674',
  });
  assert.ok(yaml.includes('- json'));
  assert.ok(yaml.includes('limiter: false'));
  assert.ok(yaml.includes('secret_key: "deadbeef1234"'));
  assert.ok(yaml.includes('http://host.docker.internal:9674'));
});

test('writeSearxngSettings & saveSearchConfig preserve existing cloud config while saving searxngUrl', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-sx-'));
  try {
    const sxDir = path.join(tmp, 'searxng');
    const first = await writeSearxngSettings({ configDir: sxDir });
    assert.equal(first.created, true);
    const second = await writeSearxngSettings({ configDir: sxDir });
    assert.equal(second.created, false);

    const cfgPath = path.join(tmp, 'config.json');
    await fs.writeFile(
      cfgPath,
      JSON.stringify({ version: 1, cloud: { provider: 'webdav', baseUrl: 'http://127.0.0.1:5244/dav' } }),
    );
    const saved = await saveSearchConfig({ searxngUrl: 'http://127.0.0.1:18888' }, cfgPath);
    assert.equal(saved.cloud.provider, 'webdav');
    assert.equal(saved.search.searxngUrl, 'http://127.0.0.1:18888');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ensureLocalSearxng fast-paths when localhost SearXNG is already healthy', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-sx-fast-'));
  try {
    const cfgPath = path.join(tmp, 'config.json');
    const fakeFetch = async (url) => {
      if (url.includes('/search?q=music&format=json')) {
        return {
          ok: true,
          status: 200,
          async json() { return { results: [{ url: 'https://example.org/a' }] }; },
        };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    };
    const health = await probeSearxngHealth('http://127.0.0.1:18888', { fetchImpl: fakeFetch });
    assert.equal(health.healthy, true);
    assert.equal(health.resultCount, 1);

    const res = await ensureLocalSearxng({
      port: 18888,
      configPath: cfgPath,
      fetchImpl: fakeFetch,
    });
    assert.equal(res.ok, true);
    assert.equal(res.alreadyRunning, true);
    const stored = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
    assert.equal(stored.search.searxngUrl, 'http://127.0.0.1:18888');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('4-tier fallback degrades cleanly to L3 public SearXNG pool and L4 builtin when Docker/Python disabled', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-sx-tiers-'));
  try {
    const cfgPath = path.join(tmp, 'config.json');
    const fakeDirectory = {
      instances: {
        'https://fast.searx.example': { network_type: 'normal', http: { status_code: 200 }, uptime: { uptimeDay: 100 } },
        'https://nojson.searx.example': { network_type: 'normal', http: { status_code: 200 }, uptime: { uptimeDay: 99 } },
        'http://insecure.onion': { network_type: 'tor', http: { status_code: 200 }, uptime: { uptimeDay: 100 } },
      },
    };
    const fakeFetch = async (url) => {
      if (url.includes('instances.json')) {
        return { ok: true, status: 200, async json() { return fakeDirectory; } };
      }
      if (url.startsWith('https://fast.searx.example/search?')) {
        return { ok: true, status: 200, async json() { return { results: [{ url: 'https://song.example/1' }] }; } };
      }
      return { ok: false, status: 403, async json() { return {}; } };
    };

    const pub = await discoverPublicSearxngInstances({ fetchImpl: fakeFetch });
    assert.equal(pub.length, 1);
    assert.equal(pub[0].url, 'https://fast.searx.example');

    const l3 = await ensureSearchBackendWithFallback({
      configPath: cfgPath,
      allowDocker: false,
      allowPythonInstall: false,
      allowPublicPool: true,
      fetchImpl: fakeFetch,
    });
    assert.equal(l3.ok, true);
    assert.equal(l3.tier, 'L3_public_searxng_pool');
    assert.equal(l3.searxngUrl, 'https://fast.searx.example');

    const l4 = await ensureSearchBackendWithFallback({
      configPath: cfgPath,
      allowDocker: false,
      allowPythonInstall: false,
      allowPublicPool: false,
      fetchImpl: fakeFetch,
    });
    assert.equal(l4.ok, true);
    assert.equal(l4.tier, 'L4_byok_or_builtin');
    assert.equal(l4.degraded, true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
