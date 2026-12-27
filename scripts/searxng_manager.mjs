/**
 * Automated local SearXNG deployment & lifecycle manager for open-audio-playlist-skill.
 * Zero npm dependencies; binds strictly to 127.0.0.1 (localhost-only) with JSON API enabled.
 */

import crypto from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { DEFAULT_CONFIG_PATH, loadCloudConfig } from './cloud_storage.mjs';

const execFileAsync = promisify(execFile);

export const DEFAULT_SEARXNG_PORT = 18888;
export const DEFAULT_SEARXNG_CONTAINER = 'oaps-searxng';
export const DEFAULT_SEARXNG_IMAGE = 'docker.io/searxng/searxng:latest';
export const DEFAULT_SEARXNG_CONFIG_DIR = path.join(
  os.homedir(),
  '.config',
  'open-audio-playlist-skill',
  'searxng',
);
export const DEFAULT_SEARXNG_VENV_DIR = path.join(
  os.homedir(),
  '.config',
  'open-audio-playlist-skill',
  'searxng-venv',
);
export const DEFAULT_SEARXNG_SRC_DIR = path.join(
  os.homedir(),
  '.config',
  'open-audio-playlist-skill',
  'searxng-src',
);
export const DEFAULT_SEARXNG_PID_FILE = path.join(
  os.homedir(),
  '.config',
  'open-audio-playlist-skill',
  'searxng.pid',
);
export const SEARX_SPACE_INSTANCES_URL = 'https://searx.space/data/instances.json';

export function findContainerRuntime() {
  const candidates = [
    process.env.OAPS_DOCKER_BIN,
    path.join(os.homedir(), '.docker', 'bin', 'docker'),
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    '/usr/bin/docker',
    '/opt/homebrew/bin/podman',
    '/usr/local/bin/podman',
    '/usr/bin/podman',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fsSync.existsSync(bin)) return bin;
  }
  for (const name of ['docker', 'podman']) {
    const res = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (res.status === 0 && res.stdout.trim()) {
      const first = res.stdout.trim().split(/\r?\n/)[0].trim();
      if (first && fsSync.existsSync(first)) return first;
    }
  }
  return null;
}

export function buildSearxngSettingsYaml({ secretKey, proxyUrl = '' } = {}) {
  const key = secretKey || crypto.randomBytes(24).toString('hex');
  const proxyBlock = proxyUrl
    ? `  proxies:\n    all://:\n      - ${proxyUrl}\n`
    : '';
  return [
    'use_default_settings: true',
    'general:',
    '  instance_name: "OpenAudioPlaylist Local SearXNG"',
    '  debug: false',
    'search:',
    '  safe_search: 0',
    '  autocomplete: ""',
    '  default_lang: "zh-CN"',
    '  formats:',
    '    - html',
    '    - json',
    'server:',
    `  secret_key: "${key}"`,
    '  limiter: false',
    '  image_proxy: false',
    '  public_instance: false',
    '  bind_address: "0.0.0.0"',
    '  port: 8080',
    'outgoing:',
    '  request_timeout: 6.0',
    '  max_request_timeout: 12.0',
    '  enable_http2: true',
    proxyBlock.trimEnd(),
  ]
    .filter((line) => line !== '')
    .join('\n') + '\n';
}

export async function writeSearxngSettings({
  configDir = DEFAULT_SEARXNG_CONFIG_DIR,
  proxyUrl = '',
  force = false,
} = {}) {
  await fs.mkdir(configDir, { recursive: true });
  const settingsPath = path.join(configDir, 'settings.yml');
  if (!force && fsSync.existsSync(settingsPath)) {
    const existing = await fs.readFile(settingsPath, 'utf8');
    if (existing.includes('- json') && existing.includes('limiter: false')) {
      return { settingsPath, created: false };
    }
  }
  const yaml = buildSearxngSettingsYaml({ proxyUrl });
  await fs.writeFile(settingsPath, yaml, { encoding: 'utf8', mode: 0o600 });
  return { settingsPath, created: true };
}

export async function saveSearchConfig(
  searchPatch,
  configPath = DEFAULT_CONFIG_PATH,
) {
  let existing = {};
  try {
    existing = (await loadCloudConfig(configPath)) || {};
  } catch {
    existing = {};
  }
  const merged = {
    version: 1,
    updatedAt: new Date().toISOString(),
    ...(existing.cloud ? { cloud: existing.cloud } : {}),
    search: {
      ...(existing.search || {}),
      ...searchPatch,
    },
  };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, `${JSON.stringify(merged, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return merged;
}

export async function isContainerDaemonReady(runtimeBin) {
  try {
    await execFileAsync(runtimeBin, ['info', '--format', '{{.ServerVersion}}'], {
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

export async function ensureContainerDaemonRunning(runtimeBin, { waitTimeoutMs = 45000 } = {}) {
  if (await isContainerDaemonReady(runtimeBin)) return { ready: true, startedDaemon: false };

  // On macOS, automatically start Docker Desktop in background if installed
  if (process.platform === 'darwin' && path.basename(runtimeBin) === 'docker') {
    if (fsSync.existsSync('/Applications/Docker.app')) {
      try {
        await execFileAsync('open', ['-g', '-a', 'Docker'], { timeout: 8000 });
      } catch { /* ignore */ }
      const deadline = Date.now() + waitTimeoutMs;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        if (await isContainerDaemonReady(runtimeBin)) {
          return { ready: true, startedDaemon: true };
        }
      }
    }
  }
  return { ready: false, startedDaemon: false };
}

export async function probeSearxngHealth(
  baseUrl,
  { timeoutMs = 4000, fetchImpl = fetch } = {},
) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  if (!clean) return { healthy: false, status: 0 };
  try {
    const resp = await fetchImpl(`${clean}/search?q=music&format=json`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return { healthy: false, status: resp.status };
    const data = await resp.json();
    const ok = Array.isArray(data?.results);
    return { healthy: ok, status: resp.status, resultCount: ok ? data.results.length : 0 };
  } catch (err) {
    return { healthy: false, status: 0, error: String(err?.message || err) };
  }
}

/**
 * Installs (or starts) the local localhost-only SearXNG Docker container,
 * waits for JSON search API readiness, and persists `search.searxngUrl`
 * into `~/.config/open-audio-playlist-skill/config.json`.
 */
export async function ensureLocalSearxng({
  port = DEFAULT_SEARXNG_PORT,
  containerName = DEFAULT_SEARXNG_CONTAINER,
  image = DEFAULT_SEARXNG_IMAGE,
  configDir = DEFAULT_SEARXNG_CONFIG_DIR,
  configPath = DEFAULT_CONFIG_PATH,
  proxyUrl = '',
  startDaemon = true,
  fetchImpl = fetch,
} = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;

  // Fast path: already healthy on localhost
  const preHealth = await probeSearxngHealth(baseUrl, { timeoutMs: 2500, fetchImpl });
  if (preHealth.healthy) {
    await saveSearchConfig({ searxngUrl: baseUrl }, configPath);
    return {
      ok: true,
      alreadyRunning: true,
      searxngUrl: baseUrl,
      containerName,
      configPath,
    };
  }

  const runtimeBin = findContainerRuntime();
  if (!runtimeBin) {
    return {
      ok: false,
      error: 'No Docker or Podman binary found. Install Docker Desktop (or Colima/Podman) or configure TAVILY_API_KEY / SERPER_API_KEY / BRAVE_API_KEY.',
      searxngUrl: baseUrl,
    };
  }

  const daemon = startDaemon
    ? await ensureContainerDaemonRunning(runtimeBin)
    : { ready: await isContainerDaemonReady(runtimeBin), startedDaemon: false };
  if (!daemon.ready) {
    return {
      ok: false,
      error: `Container daemon (${runtimeBin}) is not running. Start Docker Desktop and re-run \`open-audio-playlist setup\`.`,
      searxngUrl: baseUrl,
    };
  }

  // Write JSON-enabled SearXNG settings.yml (proxy inside Docker uses host.docker.internal if loopback)
  const rawProxy = proxyUrl || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
  const dockerProxy = rawProxy.replace(/127\.0\.0\.1|localhost/gi, 'host.docker.internal');
  await writeSearxngSettings({ configDir, proxyUrl: dockerProxy, force: true });

  // Check if container already exists
  let containerState = '';
  try {
    const { stdout } = await execFileAsync(
      runtimeBin,
      ['inspect', '-f', '{{.State.Status}}', containerName],
      { timeout: 5000 },
    );
    containerState = stdout.trim().toLowerCase();
  } catch {
    containerState = '';
  }

  if (containerState === 'running') {
    // Recreate only if settings changed and it wasn't healthy
    try {
      await execFileAsync(runtimeBin, ['restart', containerName], { timeout: 15000 });
    } catch { /* ignore */ }
  } else if (containerState) {
    await execFileAsync(runtimeBin, ['start', containerName], { timeout: 15000 });
  } else {
    const runArgs = [
      'run',
      '-d',
      '--name',
      containerName,
      '--restart',
      'unless-stopped',
      '-p',
      `127.0.0.1:${port}:8080`,
      '-v',
      `${configDir}:/etc/searxng:rw`,
      '-e',
      `SEARXNG_BASE_URL=${baseUrl}/`,
      ...(process.platform === 'linux' ? ['--add-host=host.docker.internal:host-gateway'] : []),
      image,
    ];
    await execFileAsync(runtimeBin, runArgs, { timeout: 180000 });
  }

  // Wait up to 30s for SearXNG JSON API to become healthy
  const deadline = Date.now() + 30000;
  let lastHealth = { healthy: false, status: 0 };
  while (Date.now() < deadline) {
    lastHealth = await probeSearxngHealth(baseUrl, { timeoutMs: 3000, fetchImpl });
    if (lastHealth.healthy) break;
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!lastHealth.healthy) {
    return {
      ok: false,
      error: `SearXNG container started but health check failed at ${baseUrl} (HTTP ${lastHealth.status || 0}).`,
      searxngUrl: baseUrl,
      containerName,
    };
  }

  await saveSearchConfig({ searxngUrl: baseUrl }, configPath);
  return {
    ok: true,
    alreadyRunning: false,
    startedDaemon: daemon.startedDaemon,
    searxngUrl: baseUrl,
    containerName,
    configDir,
    configPath,
    sampleResultCount: lastHealth.resultCount ?? 0,
  };
}

export async function stopLocalSearxng({
  containerName = DEFAULT_SEARXNG_CONTAINER,
  pidFile = DEFAULT_SEARXNG_PID_FILE,
} = {}) {
  const stopped = [];
  const runtimeBin = findContainerRuntime();
  if (runtimeBin) {
    try {
      await execFileAsync(runtimeBin, ['stop', containerName], { timeout: 15000 });
      stopped.push(`docker:${containerName}`);
    } catch { /* ignore if not running */ }
  }
  if (fsSync.existsSync(pidFile)) {
    try {
      const pid = Number((await fs.readFile(pidFile, 'utf8')).trim());
      if (pid > 0) {
        process.kill(pid, 'SIGTERM');
        stopped.push(`python-pid:${pid}`);
      }
    } catch { /* already exited */ }
    await fs.rm(pidFile, { force: true }).catch(() => {});
  }
  return stopped.length > 0
    ? { ok: true, stopped }
    : { ok: false, error: 'No running local SearXNG container or process found' };
}

/** Finds Python >= 3.10 for L2 zero-Docker native SearXNG deployment. */
export function findPython3Binary() {
  const candidates = [
    process.env.OAPS_PYTHON_BIN,
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
  ].filter(Boolean);
  const checkBin = (bin) => {
    const res = spawnSync(bin, ['-c', 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}")'], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (res.status !== 0) return false;
    const [maj, min] = res.stdout.trim().split('.').map(Number);
    return maj === 3 && min >= 10;
  };
  for (const bin of candidates) {
    if (fsSync.existsSync(bin) && checkBin(bin)) return bin;
  }
  const whichRes = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['python3'], {
    encoding: 'utf8',
    timeout: 3000,
  });
  if (whichRes.status === 0 && whichRes.stdout.trim()) {
    const first = whichRes.stdout.trim().split(/\r?\n/)[0].trim();
    if (first && fsSync.existsSync(first) && checkBin(first)) return first;
  }
  return null;
}

/**
 * L2 fallback: Deploys & starts SearXNG natively in an isolated Python venv
 * on `127.0.0.1:<port>` (zero Docker required!).
 */
export async function ensurePythonVenvSearxng({
  port = DEFAULT_SEARXNG_PORT,
  configDir = DEFAULT_SEARXNG_CONFIG_DIR,
  venvDir = DEFAULT_SEARXNG_VENV_DIR,
  srcDir = DEFAULT_SEARXNG_SRC_DIR,
  pidFile = DEFAULT_SEARXNG_PID_FILE,
  configPath = DEFAULT_CONFIG_PATH,
  proxyUrl = '',
  fetchImpl = fetch,
} = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const preHealth = await probeSearxngHealth(baseUrl, { timeoutMs: 2500, fetchImpl });
  if (preHealth.healthy) {
    await saveSearchConfig({ searxngUrl: baseUrl, tier: 'L2_python_local' }, configPath);
    return { ok: true, tier: 'L2_python_local', alreadyRunning: true, searxngUrl: baseUrl };
  }

  const pyBin = findPython3Binary();
  if (!pyBin) {
    return { ok: false, error: 'Python >= 3.10 not found for L2 native SearXNG.' };
  }

  const rawProxy = proxyUrl || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
  const { settingsPath } = await writeSearxngSettings({ configDir, proxyUrl: rawProxy, force: true });

  const venvPython = process.platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python');
  const venvPip = process.platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'pip.exe')
    : path.join(venvDir, 'bin', 'pip');

  try {
    if (!fsSync.existsSync(venvPython)) {
      await execFileAsync(pyBin, ['-m', 'venv', venvDir], { timeout: 60000 });
    }
    if (!fsSync.existsSync(path.join(srcDir, 'searx', 'webapp.py'))) {
      await fs.rm(srcDir, { recursive: true, force: true }).catch(() => {});
      await execFileAsync('git', ['clone', '--depth', '1', 'https://github.com/searxng/searxng.git', srcDir], {
        timeout: 120000,
      });
    }
    // Check if searx module is already importable inside venv
    const checkImport = spawnSync(venvPython, ['-c', 'import searx.webapp'], {
      cwd: srcDir,
      timeout: 5000,
    });
    if (checkImport.status !== 0) {
      await execFileAsync(venvPip, ['install', '--quiet', '--upgrade', 'pip', 'setuptools', 'wheel', 'pyyaml', 'msgspec'], {
        timeout: 120000,
      });
      await execFileAsync(venvPip, ['install', '--quiet', '--no-build-isolation', '-e', srcDir], {
        timeout: 180000,
      });
    }

    const child = spawn(venvPython, ['-m', 'searx.webapp'], {
      cwd: srcDir,
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        SEARXNG_SETTINGS_PATH: settingsPath,
        SEARXNG_BIND_ADDRESS: '127.0.0.1',
        SEARXNG_PORT: String(port),
        SEARXNG_BASE_URL: `${baseUrl}/`,
      },
    });
    child.unref();
    if (child.pid) {
      await fs.mkdir(path.dirname(pidFile), { recursive: true });
      await fs.writeFile(pidFile, `${child.pid}\n`, 'utf8');
    }
  } catch (err) {
    return { ok: false, error: `L2 native Python SearXNG install failed: ${err?.message || err}` };
  }

  const deadline = Date.now() + 25000;
  let lastHealth = { healthy: false, status: 0 };
  while (Date.now() < deadline) {
    lastHealth = await probeSearxngHealth(baseUrl, { timeoutMs: 2500, fetchImpl });
    if (lastHealth.healthy) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!lastHealth.healthy) {
    return { ok: false, error: `L2 Python SearXNG failed health check at ${baseUrl}.` };
  }

  await saveSearchConfig({ searxngUrl: baseUrl, tier: 'L2_python_local' }, configPath);
  return {
    ok: true,
    tier: 'L2_python_local',
    alreadyRunning: false,
    searxngUrl: baseUrl,
    venvDir,
    sampleResultCount: lastHealth.resultCount ?? 0,
  };
}

/**
 * L3 fallback: Fetches official `searx.space` public directory, probes top
 * high-uptime HTTPS instances concurrently for `format=json` support & latency,
 * and returns the fastest verified JSON-enabled public SearXNG URLs.
 */
export async function discoverPublicSearxngInstances({
  limit = 4,
  maxProbe = 18,
  timeoutMs = 4500,
  instancesUrl = SEARX_SPACE_INSTANCES_URL,
  fetchImpl = fetch,
} = {}) {
  let directory;
  try {
    const resp = await fetchImpl(instancesUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'OpenAudioPlaylistSkill/1.1' },
      signal: AbortSignal.timeout(9000),
    });
    if (!resp.ok) return [];
    directory = await resp.json();
  } catch {
    return [];
  }

  const rawMap = directory?.instances;
  if (!rawMap || typeof rawMap !== 'object') return [];

  const candidates = [];
  for (const [rawUrl, meta] of Object.entries(rawMap)) {
    if (!rawUrl.startsWith('https://') || rawUrl.includes('.onion')) continue;
    if (meta?.network_type && meta.network_type !== 'normal') continue;
    if (meta?.http?.status_code && meta.http.status_code !== 200) continue;
    const uptime = Number(meta?.uptime?.uptimeDay ?? meta?.uptime?.uptimeMonth ?? 0);
    const respSec = Number(meta?.timing?.search?.all?.median ?? meta?.timing?.initial?.all?.median ?? 5);
    candidates.push({
      url: rawUrl.replace(/\/+$/, ''),
      score: uptime * 10 - respSec * 5,
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const toProbe = candidates.slice(0, maxProbe);

  const healthy = [];
  await Promise.all(
    toProbe.map(async (c) => {
      const t0 = Date.now();
      const h = await probeSearxngHealth(c.url, { timeoutMs, fetchImpl });
      if (h.healthy && (h.resultCount ?? 0) > 0) {
        healthy.push({
          url: c.url,
          latencyMs: Date.now() - t0,
          resultCount: h.resultCount,
        });
      }
    }),
  );

  healthy.sort((a, b) => a.latencyMs - b.latencyMs);
  return healthy.slice(0, limit);
}

/**
 * Full 4-Tier Automatic Search Backend Setup & Graceful Degradation:
 *   L1: Local Docker/Podman SearXNG (`127.0.0.1:18888`)
 *   L2: Local Native Python venv SearXNG (`127.0.0.1:18888`, zero Docker!)
 *   L3: Auto-probed Public JSON SearXNG pool via `searx.space` (zero install!)
 *   L4: BYOK Search API (Tavily/Serper/Brave) + 7,844 Seed Catalog + Keyless Open APIs
 */
export async function ensureSearchBackendWithFallback({
  port = DEFAULT_SEARXNG_PORT,
  containerName = DEFAULT_SEARXNG_CONTAINER,
  configDir = DEFAULT_SEARXNG_CONFIG_DIR,
  configPath = DEFAULT_CONFIG_PATH,
  proxyUrl = '',
  allowDocker = true,
  allowPythonInstall = true,
  allowPublicPool = true,
  fetchImpl = fetch,
} = {}) {
  const attempts = [];

  // L1: Local Containerized SearXNG (Docker / Podman)
  if (allowDocker) {
    const l1 = await ensureLocalSearxng({
      port,
      containerName,
      configDir,
      configPath,
      proxyUrl,
      fetchImpl,
    });
    if (l1.ok) {
      // Also opportunistically populate L3 public failover mirrors if none saved yet
      let fallbackUrls = [];
      if (allowPublicPool) {
        const pub = await discoverPublicSearxngInstances({ limit: 3, maxProbe: 10, fetchImpl }).catch(() => []);
        fallbackUrls = pub.map((p) => p.url);
        if (fallbackUrls.length > 0) {
          await saveSearchConfig({ searxngFallbackUrls: fallbackUrls, tier: 'L1_docker_local' }, configPath);
        }
      }
      return {
        ...l1,
        tier: 'L1_docker_local',
        fallbackUrls,
        attempts: [...attempts, { tier: 'L1_docker_local', ok: true }],
      };
    }
    attempts.push({ tier: 'L1_docker_local', ok: false, reason: l1.error });
  }

  // L2: Native Python venv Local SearXNG (zero Docker!)
  if (allowPythonInstall) {
    const l2 = await ensurePythonVenvSearxng({
      port,
      configDir,
      configPath,
      proxyUrl,
      fetchImpl,
    });
    if (l2.ok) {
      return {
        ...l2,
        tier: 'L2_python_local',
        attempts: [...attempts, { tier: 'L2_python_local', ok: true }],
      };
    }
    attempts.push({ tier: 'L2_python_local', ok: false, reason: l2.error });
  }

  // L3: Auto-probed Public JSON SearXNG Pool (zero Docker, zero Python, zero API Key!)
  if (allowPublicPool) {
    const pub = await discoverPublicSearxngInstances({ limit: 4, maxProbe: 18, fetchImpl });
    if (pub.length > 0) {
      const primary = pub[0].url;
      const fallbacks = pub.slice(1).map((p) => p.url);
      await saveSearchConfig(
        {
          searxngUrl: primary,
          searxngFallbackUrls: fallbacks,
          tier: 'L3_public_searxng_pool',
        },
        configPath,
      );
      return {
        ok: true,
        tier: 'L3_public_searxng_pool',
        searxngUrl: primary,
        fallbackUrls: fallbacks,
        probedPublicInstances: pub,
        configPath,
        attempts: [...attempts, { tier: 'L3_public_searxng_pool', ok: true, count: pub.length }],
      };
    }
    attempts.push({ tier: 'L3_public_searxng_pool', ok: false, reason: 'No public JSON-enabled SearXNG mirrors responded' });
  }

  // L4: BYOK Search API + Bundled 7,844 Seed Catalog + Keyless Open Audio APIs (always works!)
  let existingSearch = {};
  try {
    existingSearch = (await loadCloudConfig(configPath))?.search || {};
  } catch { /* ignore */ }
  const hasByok = Boolean(
    process.env.TAVILY_API_KEY ||
    process.env.SERPER_API_KEY ||
    process.env.BRAVE_API_KEY ||
    existingSearch.tavilyApiKey ||
    existingSearch.serperApiKey ||
    existingSearch.braveApiKey,
  );
  await saveSearchConfig({ tier: 'L4_byok_or_builtin' }, configPath);
  return {
    ok: true,
    degraded: true,
    tier: 'L4_byok_or_builtin',
    hasByokSearchApi: hasByok,
    message: hasByok
      ? 'Using configured BYOK search API + 7,844 bundled seed catalog + keyless open audio APIs.'
      : 'Degraded gracefully to 7,844 bundled seed catalog + 5 keyless open audio APIs. Optionally install Docker or set TAVILY_API_KEY / SERPER_API_KEY / BRAVE_API_KEY for full-web crawling.',
    configPath,
    attempts,
  };
}

export async function getLocalSearxngStatus({
  port = DEFAULT_SEARXNG_PORT,
  containerName = DEFAULT_SEARXNG_CONTAINER,
  configPath = DEFAULT_CONFIG_PATH,
  fetchImpl = fetch,
} = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const runtimeBin = findContainerRuntime();
  const daemonReady = runtimeBin ? await isContainerDaemonReady(runtimeBin) : false;
  let containerState = 'absent';
  if (runtimeBin && daemonReady) {
    try {
      const { stdout } = await execFileAsync(
        runtimeBin,
        ['inspect', '-f', '{{.State.Status}}', containerName],
        { timeout: 5000 },
      );
      containerState = stdout.trim() || 'absent';
    } catch {
      containerState = 'absent';
    }
  }
  const health = await probeSearxngHealth(baseUrl, { timeoutMs: 2500, fetchImpl });
  let savedUrl = '';
  try {
    const cfg = await loadCloudConfig(configPath);
    savedUrl = cfg?.search?.searxngUrl || '';
  } catch { /* ignore */ }
  return {
    runtimeBin,
    daemonReady,
    containerName,
    containerState,
    searxngUrl: baseUrl,
    savedSearxngUrl: savedUrl,
    healthy: health.healthy,
    sampleResultCount: health.resultCount ?? 0,
  };
}
