#!/usr/bin/env node
/**
 * Zero-dependency CLI & library for open-audio-playlist-skill.
 * Requires Node.js >= 20 (built-in fetch, node:zlib, node:crypto, AbortSignal.timeout).
 *
 * Subcommands:
 *   search        --query <q> [--intent song|artist|album|genre|lyrics|radio] [--limit 12] [--seed-only] [--no-seed] [--no-probe] [--trust-seed]
 *   seed-stats    [--limit 10] [--sample <prompt>]
 *   probe         <url1> [url2 ...]
 *   build         --query <q> --out <file.m3u8> [--name <title>] [--intent ...] [--limit 12] [--profile standard|extended] [--seed-only] [--trust-seed]
 *   audit         --in <in.m3u8> [--out <out.m3u8>]
 *   upload        --file <local.m3u8> [--remote-name <name.m3u8>]
 *   watch         --dir <shared-root> [--once] [--interval 5000]
 *   version       (show local skill & seed catalog version)
 *   check-update  [--force]
 *   update        [--seed-only] [--check-only]
 */

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  DEFAULT_CONFIG_PATH,
  WEBDAV_PRESETS,
  buildWebdavAuthHeader,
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
} from './cloud_storage.mjs';

export {
  DEFAULT_CONFIG_PATH,
  WEBDAV_PRESETS,
  buildWebdavAuthHeader,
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
};

export const USER_AGENT = 'OpenAudioPlaylistSkill/1.0 (+https://github.com/happyhappigdada/open-audio-playlist-skill)';
export const APP_NAME = 'OpenAudioPlaylistSkill';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_SKILL_ROOT = path.resolve(__dirname, '..');

const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wav', '.weba', '.m3u8'];

const LATIN_DIACRITICS = {
  á: 'a', à: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a',
  é: 'e', è: 'e', ê: 'e', ë: 'e',
  í: 'i', ì: 'i', î: 'i', ï: 'i',
  ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o',
  ú: 'u', ù: 'u', û: 'u', ü: 'u',
  ñ: 'n', ç: 'c', ý: 'y', ÿ: 'y',
  Á: 'A', À: 'A', Â: 'A', Ä: 'A', Ã: 'A', Å: 'A',
  É: 'E', È: 'E', Ê: 'E', Ë: 'E',
  Í: 'I', Ì: 'I', Î: 'I', Ï: 'I',
  Ó: 'O', Ò: 'O', Ô: 'O', Ö: 'O', Õ: 'O',
  Ú: 'U', Ù: 'U', Û: 'U', Ü: 'U',
  Ñ: 'N', Ç: 'C',
};

const BLOCKED_SPOKEN_HOSTS = [
  'voanews.com', 'voachinese.com', '51voa.com', 'tingvoa.com', 'chinavoa.com',
  'voaenglish.com', 'voaspecialenglish.com', 'kekenet.com', 'tingroom.com',
  'hujiang.com', 'elllo.org', 'eslpod.com', 'englishclub.com',
  'dictionary.cambridge.org', 'cambridge.org', 'oxfordlearnersdictionaries.com',
  'merriam-webster.com', 'collinsdictionary.com', 'forvo.com', 'howjsay.com',
  'wiktionary.org', 'librivox.org', 'npr.org', 'ted.com', 'c-span.org',
  'sermonaudio.com', 'podcasts.apple.com', 'anchor.fm', 'podbean.com',
  'buzzsprout.com', 'libsyn.com', 'megaphone.fm',
  'audio-ssl.itunes.apple.com', 'phobos.apple.com',
];

const BLOCKED_SPOKEN_PATHS = [
  '/audiopreview', '/learningenglish/', '/special-english/', '/special_english/',
  '/voa-special/', '/voa-standard/', '/english-listening/',
  '/audiobook/', '/audiobooks/', '/podcast/', '/podcasts/',
  '/sermon/', '/sermons/', '/lecture/', '/lectures/',
  '/us_pron/', '/uk_pron/', '/pronunciation/', '/dictvoice',
];

const EXPLICIT_SPOKEN_RE =
  /(?:\b(?:voa|voice\s+of\s+america|podcast|podcasts|audiobook|audiobooks|librivox|speech|speeches|lecture|lectures|sermon|ted\s*talk|news|interview|pronunciation|esl|ielts|toefl)\b|美国之音|慢速英语|常速英语|英语听力|英语新闻|播客|有声书|有聲書|评书|相声|广播剧|脱口秀|访谈|讲座|公开课|朗读|朗诵|新闻)/i;

const NON_MUSIC_TEXT_RE =
  /(?:\b(?:voa|v\.o\.a\.|voice\s+of\s+america|special\s+english|learning\s+english|bbc\s+learning\s+english|esl\s*pod|ielts|toefl|ted\s*talks?|npr\s+news|podcast|podcasts|audiobook|audiobooks|librivox|spoken\s+word|spoken\s+wikipedia|pronunciation|dictation|cambridge\s+dictionary|oxford\s+(?:learner|english)?\s*dictionary|merriam[\s-]webster|how\s+to\s+pronounce|sermon|sermons|lecture|lectures|news\s+broadcast|english\s+lesson|listening\s+practice|oral\s+history|radio\s+drama|old\s+time\s+radio)\b|美国之音|慢速英语|常速英语|英语听力|英语学习|英语新闻|播客|有声书|有聲書|评书|相声|脱口秀|讲座|公开课|讲道|新闻联播|单词发音|词典)/i;

const PRONUNCIATION_FILE_RE =
  /(?:\bll-q\d+\b|(?:^|[\s/_-])(?:en|zh|fr|de|es|ja|ko|ru|it|pt)(?:-[a-z]{2,4})?-[a-z0-9]{2,32}\.(?:ogg|oga|mp3|wav)$)/i;

const STRICT_CATALOG_SPOKEN_RE =
  /\b(?:librivoxaudio|audio_bookspoetry|oldtimeradio|newsandpublicaffairs|audio_religion|audio_tech|audio_foreign|radio_shows|podcasts|spoken|speech|speeches|interview|talk\s*show|talk\s*radio|news|public\s+affairs|language\s+learning|education|religion|politics|documentary)\b/i;

const ARCHIVE_MUSIC_EXCLUSIONS =
  '-collection:(librivoxaudio OR audio_bookspoetry OR podcasts OR oldtimeradio OR newsandpublicaffairs OR audio_religion OR audio_tech OR audio_foreign OR audio_news OR radioprograms) ' +
  'AND -creator:("Voice of America" OR VOA) ' +
  'AND -title:(VOA OR "Voice of America" OR "Special English" OR podcast OR audiobook OR lecture OR sermon)';

const CJK_GENRE_TO_RADIO_TAG = {
  爵士: 'jazz', 爵士乐: 'jazz', 古典: 'classical', 古典音乐: 'classical',
  摇滚: 'rock', 流行: 'pop', 民谣: 'folk', 蓝调: 'blues',
  电子: 'electronic', 电音: 'electronic', 嘻哈: 'hiphop', 说唱: 'rap',
  轻音乐: 'ambient', 纯音乐: 'instrumental', 钢琴: 'piano', 钢琴曲: 'piano',
  乡村: 'country', 金属: 'metal', 独立: 'indie', 原声: 'soundtrack',
  氛围: 'ambient', 拉丁: 'latin', 世界音乐: 'world',
};

// ---------------------------------------------------------------------------
// Text & URL helpers
// ---------------------------------------------------------------------------

export function foldLatinAndCleanConnectors(input) {
  if (!input) return '';
  let out = '';
  for (const ch of String(input)) {
    out += LATIN_DIACRITICS[ch] ?? ch;
  }
  return out
    .replace(/\b(?:and|featuring|feat|ft|with|vs)\b\.?/gi, ' ')
    .replace(/&/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanTrackTitle(raw) {
  return String(raw ?? '')
    .replace(/\.(?:mp3|m4a|flac|ogg|opus|wav|aac)$/i, '')
    .replace(/\s*[\(\[（【][^)\]）】]*(?:official|hd|hq|audio|lyrics|remastered|live)[^)\]）】]*[\)\]）】]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSearchText(raw) {
  return foldLatinAndCleanConnectors(raw)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(input) {
  return normalizeSearchText(input)
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function canonicalAudioUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    u.hash = '';
    return decodeURI(u.toString()).replace(/(?<!:)\/{2,}/g, '/');
  } catch {
    return trimmed;
  }
}

export function sanitizeFilename(raw, fallback = 'playlist.m3u8') {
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

export function slugify(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return s || `playlist-${Date.now()}`;
}

export function queryRequestsSpokenWord(query) {
  return EXPLICIT_SPOKEN_RE.test(String(query ?? ''));
}

export function isBlockedSpokenUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    const host = u.host.toLowerCase();
    const pathname = u.pathname.toLowerCase();
    if (host.startsWith('cdns-preview-') && host.endsWith('.dzcdn.net')) return true;
    if (BLOCKED_SPOKEN_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) return true;
    if (BLOCKED_SPOKEN_PATHS.some((frag) => pathname.includes(frag))) return true;
    return false;
  } catch {
    return false;
  }
}

export function isNonMusicTrack(track, { userQuery = '', extraMetadata = [] } = {}) {
  if (queryRequestsSpokenWord(userQuery)) return false;
  if (isBlockedSpokenUrl(track.audioUrl)) return true;
  if (track.sourcePageUrl && isBlockedSpokenUrl(track.sourcePageUrl)) return true;

  let decodedUrl = track.audioUrl || '';
  try { decodedUrl = decodeURIComponent(decodedUrl); } catch { /* ignore */ }

  const combined = [
    track.title, track.artist, track.album, track.genre,
    decodedUrl, ...extraMetadata,
  ].filter(Boolean).join(' ');

  if (NON_MUSIC_TEXT_RE.test(combined) || NON_MUSIC_TEXT_RE.test(combined.replace(/_/g, ' '))) {
    return true;
  }
  if (PRONUNCIATION_FILE_RE.test(combined)) return true;

  const durationMin = track.durationMs ? track.durationMs / 60000 : 0;
  const sizeBytes = track.fileSizeBytes ?? 0;
  if ((durationMin >= 45 || sizeBytes >= 100 * 1024 * 1024) &&
      /(?:\b(?:show\s*#?\d+|episode\s*#?\d+|broadcast|radio\s*show)\b|电台节目|广播录播)/i.test(`${track.title} ${decodedUrl}`)) {
    return true;
  }

  const src = String(track.sourceName ?? '').toLowerCase();
  if (src.includes('internet archive') || src.includes('wikimedia') || src.includes('radio browser')) {
    const catalogMeta = [track.artist, track.genre, track.album, ...extraMetadata].filter(Boolean).join(' ');
    if (STRICT_CATALOG_SPOKEN_RE.test(catalogMeta)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Concurrency helper
// ---------------------------------------------------------------------------

export async function mapConcurrent(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < items.length) {
        const i = nextIdx++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

// ---------------------------------------------------------------------------
// Bundled Gzipped Seed Catalog Engine (references/seed_catalog.json.gz)
// ---------------------------------------------------------------------------

const seedCacheByPath = new Map();

export async function loadSeedCatalog({
  skillRoot = DEFAULT_SKILL_ROOT,
  seedPath = null,
} = {}) {
  const resolvedPath = seedPath || path.join(skillRoot, 'references', 'seed_catalog.json.gz');
  if (seedCacheByPath.has(resolvedPath)) {
    return seedCacheByPath.get(resolvedPath);
  }
  try {
    const gzBytes = await fs.readFile(resolvedPath);
    const raw = zlib.gunzipSync(gzBytes).toString('utf8');
    const decoded = JSON.parse(raw);
    const list = Array.isArray(decoded) ? decoded : (Array.isArray(decoded?.items) ? decoded.items : []);
    const indexed = [];
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (!row || typeof row !== 'object') continue;
      const audioUrl = String(row.directAudioUrl || row.url || '').trim();
      if (!audioUrl.startsWith('http://') && !audioUrl.startsWith('https://')) continue;
      const title = String(row.title ?? '').trim();
      const artist = String(row.artist ?? '').trim();
      const album = String(row.album ?? '').trim();
      const relatedQuery = String(row.relatedQuery ?? '').trim();
      const sourceHost = String(row.sourceHost ?? '').trim() || (() => {
        try { return new URL(audioUrl).host; } catch { return 'seed'; }
      })();
      const mirrorAudioUrls = Array.isArray(row.mirrorAudioUrls)
        ? row.mirrorAudioUrls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
        : [];
      indexed.push({
        track: {
          id: `seed_${i}_${slugify(title).slice(0, 18)}`,
          title: cleanTrackTitle(title) || title || 'Seed Track',
          artist: artist || 'Unknown Artist',
          album: album || 'Curated Seed Catalog',
          genre: '',
          audioUrl,
          mirrorAudioUrls,
          coverUrl: row.coverUrl || null,
          durationMs: Number.isFinite(Number(row.durationMs)) ? Number(row.durationMs) : null,
          fileSizeBytes: Number.isFinite(Number(row.fileSizeBytes)) ? Number(row.fileSizeBytes) : null,
          sourceName: `Seed Catalog · ${sourceHost}`,
          sourcePageUrl: row.url && row.url !== audioUrl ? row.url : null,
          fromSeed: true,
        },
        titleNorm: normalizeSearchText(title),
        artistNorm: normalizeSearchText(artist),
        albumNorm: normalizeSearchText(album),
        queryNorm: normalizeSearchText(relatedQuery),
        sourceHost,
      });
    }
    seedCacheByPath.set(resolvedPath, indexed);
    return indexed;
  } catch {
    return [];
  }
}

export async function searchSeedCatalog(
  rawQuery,
  {
    intent = 'auto',
    limit = 20,
    aliases = [],
    skillRoot = DEFAULT_SKILL_ROOT,
    seedPath = null,
  } = {},
) {
  const entries = await loadSeedCatalog({ skillRoot, seedPath });
  if (entries.length === 0) return [];

  const qNorm = normalizeSearchText(rawQuery);
  if (qNorm.length < 2) return [];
  const tokens = tokenize(rawQuery);
  const aliasNorms = aliases.map(normalizeSearchText).filter((a) => a.length >= 2);
  if (tokens.length === 0 && aliasNorms.length === 0) return [];

  const scored = [];
  for (const e of entries) {
    const hay = `${e.artistNorm} ${e.titleNorm} ${e.albumNorm} ${e.queryNorm}`;
    let rel = 0;

    if (intent === 'artist') {
      if (e.artistNorm === qNorm || aliasNorms.includes(e.artistNorm)) rel = 96;
      else if (e.artistNorm.includes(qNorm) || aliasNorms.some((a) => e.artistNorm.includes(a))) rel = 88;
      else if (tokens.length > 0 && tokens.every((t) => e.artistNorm.includes(t) || e.queryNorm.includes(t))) rel = 84;
    } else if (intent === 'album') {
      if (e.albumNorm.includes(qNorm) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)))) rel = 86;
    } else {
      if (e.titleNorm === qNorm || e.queryNorm === qNorm) {
        rel = 98;
      } else if (tokens.length >= 2 && tokens.every((t) => hay.includes(t))) {
        const artHit = tokens.some((t) => e.artistNorm.includes(t));
        const titleHit = tokens.some((t) => e.titleNorm.includes(t));
        rel = artHit && titleHit ? 95 : 86;
      } else if (tokens.length === 1 && (e.titleNorm === tokens[0] || e.artistNorm === tokens[0])) {
        rel = 90;
      } else if (tokens.length === 1 && tokens[0].length >= 2 && (e.titleNorm.includes(tokens[0]) || e.artistNorm.includes(tokens[0]))) {
        rel = 82;
      } else if (aliasNorms.length > 0 && aliasNorms.some((a) => hay.includes(a))) {
        rel = 85;
      }
    }

    if (rel >= 78) {
      scored.push({ rel, track: e.track });
    }
  }

  scored.sort((a, b) => b.rel - a.rel);
  const seenSongs = new Set();
  const out = [];
  for (const s of scored) {
    const k = `${normalizeSearchText(s.track.title)}|${normalizeSearchText(s.track.artist)}`;
    if (seenSongs.has(k)) continue;
    seenSongs.add(k);
    out.push({ ...s.track, seedScore: s.rel });
    if (out.length >= limit) break;
  }
  return out;
}

export async function sampleSeedCatalog(
  prompt = '',
  { limit = 12, skillRoot = DEFAULT_SKILL_ROOT, seedPath = null } = {},
) {
  const entries = await loadSeedCatalog({ skillRoot, seedPath });
  if (entries.length === 0) return [];
  const tokens = tokenize(prompt);
  const scored = entries.map((e, idx) => {
    const hay = `${e.artistNorm} ${e.titleNorm} ${e.albumNorm} ${e.queryNorm}`;
    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) score += 10;
    }
    return { score, idx, track: e.track };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const out = [];
  const picked = new Set();
  for (const s of scored.filter((x) => x.score > 0).slice(0, Math.ceil(limit / 2))) {
    picked.add(s.track.audioUrl);
    out.push(s.track);
  }
  if (out.length < limit) {
    const step = Math.max(1, Math.floor(scored.length / Math.max(1, limit - out.length)));
    for (let i = 0; i < scored.length && out.length < limit; i += step) {
      const t = scored[i].track;
      if (!picked.has(t.audioUrl)) {
        picked.add(t.audioUrl);
        out.push(t);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Version Discovery & Auto-Update Engine (manifest.json)
// ---------------------------------------------------------------------------

export function compareSemver(a, b) {
  const pa = String(a ?? '0.0.0').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b ?? '0.0.0').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

export async function readLocalManifest(skillRoot = DEFAULT_SKILL_ROOT) {
  const manifestPath = path.join(skillRoot, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf8');
  return JSON.parse(raw);
}

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function checkForUpdates({
  skillRoot = DEFAULT_SKILL_ROOT,
  fetchImpl = fetch,
  force = false,
  cachePath = null,
  cacheTtlMs = 24 * 60 * 60 * 1000,
} = {}) {
  const local = await readLocalManifest(skillRoot);
  const resolvedCache = cachePath || path.join(os.homedir(), '.cache', 'open-audio-playlist-skill', 'update-check.json');

  if (!force) {
    try {
      const cached = JSON.parse(await fs.readFile(resolvedCache, 'utf8'));
      if (cached && cached.checkedAt && (Date.now() - Date.parse(cached.checkedAt)) < cacheTtlMs &&
          cached.localVersion === local.version && cached.localSeedVersion === local.seedVersion) {
        return { ...cached, fromCache: true };
      }
    } catch { /* cache miss */ }
  }

  const rawBase = String(local.rawBaseUrl ?? '').replace(/\/+$/, '');
  if (!rawBase) {
    return { updateAvailable: false, reason: 'No rawBaseUrl configured in manifest.json' };
  }

  let remote = null;
  try {
    remote = await fetchJson(`${rawBase}/manifest.json`, { fetchImpl, timeoutMs: 8000 });
  } catch (err) {
    return { updateAvailable: false, localVersion: local.version, localSeedVersion: local.seedVersion, error: String(err?.message || err) };
  }
  if (!remote || typeof remote !== 'object') {
    return { updateAvailable: false, localVersion: local.version, localSeedVersion: local.seedVersion, error: 'Failed to fetch remote manifest.json' };
  }

  const skillUpdated = compareSemver(remote.version, local.version) > 0;
  const seedUpdated =
    Boolean(remote.seedSha256 && local.seedSha256 && remote.seedSha256 !== local.seedSha256) ||
    String(remote.seedVersion ?? '') > String(local.seedVersion ?? '');

  const result = {
    checkedAt: new Date().toISOString(),
    updateAvailable: skillUpdated || seedUpdated,
    skillUpdated,
    seedUpdated,
    localVersion: local.version,
    remoteVersion: remote.version,
    localSeedVersion: local.seedVersion,
    remoteSeedVersion: remote.seedVersion,
    localSeedCount: local.seedCount ?? null,
    remoteSeedCount: remote.seedCount ?? null,
    remoteSeedSha256: remote.seedSha256 ?? null,
    rawBaseUrl: remote.rawBaseUrl || rawBase,
    fromCache: false,
  };

  try {
    await fs.mkdir(path.dirname(resolvedCache), { recursive: true });
    await fs.writeFile(resolvedCache, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  } catch { /* ignore cache write errors */ }

  return result;
}

export async function applyUpdate({
  skillRoot = DEFAULT_SKILL_ROOT,
  seedOnly = false,
  checkOnly = false,
  fetchImpl = fetch,
} = {}) {
  const local = await readLocalManifest(skillRoot);
  const rawBase = String(local.rawBaseUrl ?? '').replace(/\/+$/, '');
  if (!rawBase) throw new Error('manifest.json missing rawBaseUrl');

  const remote = await fetchJson(`${rawBase}/manifest.json`, { fetchImpl, timeoutMs: 10000 });
  if (!remote || typeof remote !== 'object') {
    throw new Error(`Could not fetch remote manifest from ${rawBase}/manifest.json`);
  }

  const skillUpdated = compareSemver(remote.version, local.version) > 0;
  const seedUpdated =
    Boolean(remote.seedSha256 && local.seedSha256 && remote.seedSha256 !== local.seedSha256) ||
    String(remote.seedVersion ?? '') > String(local.seedVersion ?? '');

  const summary = {
    updateAvailable: skillUpdated || seedUpdated,
    skillUpdated,
    seedUpdated,
    fromVersion: local.version,
    toVersion: remote.version,
    fromSeedVersion: local.seedVersion,
    toSeedVersion: remote.seedVersion,
    fromSeedCount: local.seedCount ?? null,
    toSeedCount: remote.seedCount ?? null,
  };

  if (checkOnly || (!skillUpdated && !seedUpdated)) {
    return { updated: false, updatedFiles: [], ...summary };
  }

  const remoteFiles = Array.isArray(remote.files) && remote.files.length > 0
    ? remote.files
    : ['manifest.json', 'SKILL.md', 'references/seed_catalog.json.gz', 'scripts/audio_playlist_cli.mjs'];

  const targetFiles = seedOnly
    ? remoteFiles.filter((f) => f === 'references/seed_catalog.json.gz' || f === 'manifest.json')
    : remoteFiles;

  const resolvedRoot = path.resolve(skillRoot);
  const updatedFiles = [];

  for (const relPath of targetFiles) {
    // Prevent path traversal from any malformed manifest
    if (relPath.startsWith('/') || relPath.includes('..')) {
      throw new Error(`Unsafe file path in remote manifest: ${relPath}`);
    }
    const destPath = path.resolve(resolvedRoot, relPath);
    if (!destPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error(`Refusing to write outside skill root: ${relPath}`);
    }

    const resp = await fetchImpl(`${rawBase}/${relPath}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(25000),
    });
    if (!resp.ok) {
      throw new Error(`Failed to download ${relPath} (HTTP ${resp.status})`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());

    if (relPath === 'references/seed_catalog.json.gz' && remote.seedSha256) {
      const actualSha = sha256Hex(buf);
      if (actualSha !== remote.seedSha256) {
        throw new Error(`SHA-256 mismatch for ${relPath}: expected ${remote.seedSha256}, got ${actualSha}`);
      }
    }

    // If --seed-only, only update seed metadata fields in manifest.json without overwriting local skill version
    let finalBuf = buf;
    if (seedOnly && relPath === 'manifest.json') {
      const merged = {
        ...local,
        seedVersion: remote.seedVersion ?? local.seedVersion,
        seedCount: remote.seedCount ?? local.seedCount,
        seedSha256: remote.seedSha256 ?? local.seedSha256,
      };
      finalBuf = Buffer.from(`${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    }

    await fs.mkdir(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.tmp.${Date.now()}`;
    await fs.writeFile(tmpPath, finalBuf);
    await fs.rename(tmpPath, destPath);
    updatedFiles.push(relPath);
  }

  seedCacheByPath.clear();
  return { updated: true, updatedFiles, ...summary };
}

// ---------------------------------------------------------------------------
// Keyless Metadata Expanders (iTunes, Deezer, LRCLIB)
// ---------------------------------------------------------------------------

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = 9000, headers = {} } = {}) {
  const resp = await fetchImpl(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) return null;
  return resp.json();
}

export async function expandArtistItunes(artist, { limit = 10, fetchImpl = fetch } = {}) {
  const trimmed = String(artist ?? '').trim();
  if (!trimmed) return { songTitles: [], artistAliases: [] };
  const hasCjk = /[\u4e00-\u9fff]/.test(trimmed);
  const countries = hasCjk ? ['tw', 'cn'] : ['us'];
  const batches = await Promise.all(
    countries.map(async (country) => {
      try {
        const u = new URL('https://itunes.apple.com/search');
        u.searchParams.set('term', trimmed);
        u.searchParams.set('media', 'music');
        u.searchParams.set('entity', 'song');
        u.searchParams.set('country', country);
        u.searchParams.set('limit', String(Math.min(40, limit * 2)));
        const data = await fetchJson(u.toString(), { fetchImpl });
        return Array.isArray(data?.results) ? data.results : [];
      } catch {
        return [];
      }
    }),
  );
  const rows = batches.flat();
  const seen = new Set();
  const songTitles = [];
  const artistAliases = new Set();
  const normTarget = trimmed.toLowerCase();

  for (const r of rows) {
    const rawTitle = String(r.trackName ?? '').trim();
    const rawArtist = String(r.artistName ?? '').trim();
    if (rawArtist && rawArtist.toLowerCase() !== normTarget && !rawArtist.includes(',') && !rawArtist.includes('&')) {
      artistAliases.add(rawArtist);
    }
    if (!rawTitle || rawTitle.includes('伴奏') || rawTitle.includes('演奏版')) continue;
    const base = rawTitle.replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim() || rawTitle;
    const key = base.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      songTitles.push(base);
      if (songTitles.length >= limit) break;
    }
  }
  return { songTitles, artistAliases: [...artistAliases].slice(0, 3) };
}

export async function expandAlbumItunes(query, { limit = 12, fetchImpl = fetch } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return { albumName: '', albumArtist: '', tracks: [] };
  try {
    const u = new URL('https://itunes.apple.com/search');
    u.searchParams.set('term', trimmed);
    u.searchParams.set('media', 'music');
    u.searchParams.set('entity', 'album');
    u.searchParams.set('limit', '8');
    const data = await fetchJson(u.toString(), { fetchImpl });
    const albums = Array.isArray(data?.results) ? data.results : [];
    const best = albums
      .filter((a) => a.collectionId && Number(a.trackCount ?? 0) >= 3)
      .sort((a, b) => Number(b.trackCount ?? 0) - Number(a.trackCount ?? 0))[0] ?? albums[0];
    if (!best?.collectionId) return { albumName: '', albumArtist: '', tracks: [] };

    const lookup = new URL('https://itunes.apple.com/lookup');
    lookup.searchParams.set('id', String(best.collectionId));
    lookup.searchParams.set('entity', 'song');
    const trackData = await fetchJson(lookup.toString(), { fetchImpl });
    const items = Array.isArray(trackData?.results) ? trackData.results : [];
    const seen = new Set();
    const tracks = [];
    for (const item of items) {
      if (item.wrapperType !== 'track') continue;
      const rawTitle = String(item.trackName ?? '').trim();
      if (!rawTitle || /伴奏|演奏版|instrumental/i.test(rawTitle)) continue;
      const cleanTitle = rawTitle.replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim() || rawTitle;
      const k = cleanTitle.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      tracks.push({
        title: cleanTitle,
        artist: String(item.artistName ?? best.artistName ?? '').trim(),
      });
      if (tracks.length >= limit) break;
    }
    return {
      albumName: String(best.collectionName ?? '').trim(),
      albumArtist: String(best.artistName ?? '').trim(),
      tracks,
    };
  } catch {
    return { albumName: '', albumArtist: '', tracks: [] };
  }
}

export async function lookupLyricsLrclib(query, { fetchImpl = fetch } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return [];
  try {
    const u = new URL('https://lrclib.net/api/search');
    u.searchParams.set('q', trimmed);
    const list = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 6000 });
    if (!Array.isArray(list)) return [];
    return list
      .slice(0, 5)
      .map((item) => ({
        trackName: String(item.trackName ?? '').trim(),
        artistName: String(item.artistName ?? '').trim(),
        albumName: String(item.albumName ?? '').trim(),
      }))
      .filter((x) => x.trackName);
  } catch {
    return [];
  }
}

export async function resolveCrossScriptAliases(query, { isArtist = false, fetchImpl = fetch } = {}) {
  const clean = String(query ?? '').trim();
  if (!clean) return [];
  const out = new Set();
  const asciiRe = /[A-Za-z]{2,}/;

  await Promise.all([
    (async () => {
      try {
        const u = new URL('https://itunes.apple.com/search');
        u.searchParams.set('term', clean);
        u.searchParams.set('media', 'music');
        u.searchParams.set('entity', isArtist ? 'musicArtist' : 'song');
        u.searchParams.set('country', 'us');
        u.searchParams.set('limit', '4');
        const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 6000 });
        for (const r of data?.results ?? []) {
          const a = String(r.artistName ?? '').trim();
          const t = String(r.trackName ?? '').replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim();
          if (isArtist && asciiRe.test(a)) out.add(a);
          else if (!isArtist && asciiRe.test(t) && !/karaoke/i.test(t)) {
            out.add(asciiRe.test(a) ? `${a} ${t}` : t);
          }
        }
      } catch { /* ignore */ }
    })(),
    (async () => {
      try {
        const u = new URL(`https://api.deezer.com/${isArtist ? 'search/artist' : 'search'}`);
        u.searchParams.set('q', clean);
        u.searchParams.set('limit', '3');
        const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 6000 });
        for (const r of data?.data ?? []) {
          if (isArtist) {
            const name = String(r.name ?? '').trim();
            if (asciiRe.test(name)) out.add(name);
          } else {
            const t = String(r.title ?? '').replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim();
            const a = String(r.artist?.name ?? '').trim();
            if (asciiRe.test(t) && !/karaoke/i.test(t)) {
              out.add(asciiRe.test(a) ? `${a} ${t}` : t);
            }
          }
        }
      } catch { /* ignore */ }
    })(),
  ]);

  return [...out].filter((x) => x.toLowerCase() !== clean.toLowerCase()).slice(0, 3);
}

// ---------------------------------------------------------------------------
// Open Public Audio Catalog Connectors
// ---------------------------------------------------------------------------

function stringifyField(val) {
  if (val == null) return '';
  return Array.isArray(val) ? val.map(String).join(' ') : String(val);
}

export async function searchInternetArchive(
  query,
  { limit = 8, page = 1, maxTracksPerItem = 4, fetchImpl = fetch } = {},
) {
  const sanitized = foldLatinAndCleanConnectors(String(query ?? '').replace(/["\\]/g, ' '));
  if (!sanitized) return [];
  const wantSpoken = queryRequestsSpokenWord(sanitized);
  const tokens = sanitized.split(/\s+/).filter((t) => t.length >= 2);
  const andExpr = tokens.length >= 2 ? tokens.map((t) => `"${t}"`).join(' AND ') : `"${sanitized}"`;

  const clauses = [`(title:(${andExpr}) OR (${andExpr}))`, 'mediatype:(audio)'];
  if (!wantSpoken) clauses.push(ARCHIVE_MUSIC_EXCLUSIONS);

  const searchUrl = new URL('https://archive.org/advancedsearch.php');
  searchUrl.searchParams.set('q', clauses.join(' AND '));
  searchUrl.searchParams.set('fl[]', 'identifier,title,creator,subject,collection');
  searchUrl.searchParams.set('rows', String(limit * 2));
  searchUrl.searchParams.set('page', String(Math.max(1, page)));
  searchUrl.searchParams.set('output', 'json');

  let docs = [];
  try {
    const data = await fetchJson(searchUrl.toString(), { fetchImpl, timeoutMs: 10000 });
    docs = (data?.response?.docs ?? []).filter((d) => {
      const id = String(d.identifier ?? '').trim();
      if (!id) return false;
      if (wantSpoken) return true;
      const meta = [id, stringifyField(d.title), stringifyField(d.creator), stringifyField(d.subject), stringifyField(d.collection)].join(' ');
      return !NON_MUSIC_TEXT_RE.test(meta) && !STRICT_CATALOG_SPOKEN_RE.test(meta);
    });
  } catch {
    return [];
  }

  const resolved = await mapConcurrent(docs.slice(0, limit), 4, async (doc) => {
    const identifier = String(doc.identifier).trim();
    try {
      const meta = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
        fetchImpl,
        timeoutMs: 8000,
      });
      const files = Array.isArray(meta?.files) ? meta.files : [];
      const metaObj = meta?.metadata ?? {};
      const byStem = new Map();
      for (const f of files) {
        const name = String(f.name ?? '').trim();
        const lower = name.toLowerCase();
        if (!/\.(?:mp3|ogg|m4a|flac)$/.test(lower)) continue;
        if (lower.includes('_64kb.mp3') || lower.includes('sample')) continue;
        const lenSec = Number.parseFloat(String(f.length ?? ''));
        if (Number.isFinite(lenSec) && lenSec > 0 && lenSec < 25) continue;
        const stem = lower.replace(/\.(?:mp3|ogg|m4a|flac)$/, '').replace(/_vbr$/, '');
        const existing = byStem.get(stem);
        if (!existing || (lower.endsWith('.mp3') && !String(existing.name ?? '').toLowerCase().endsWith('.mp3'))) {
          byStem.set(stem, f);
        }
      }
      if (byStem.size === 0) return [];

      const qTokens = tokenize(sanitized);
      const rankedFiles = [...byStem.values()].sort((a, b) => {
        const score = (f) => {
          const hay = foldLatinAndCleanConnectors(`${f.name ?? ''} ${f.title ?? ''} ${f.artist ?? ''}`).toLowerCase();
          let s = 0;
          qTokens.forEach((tok, idx) => {
            if (hay.includes(tok)) s += idx === qTokens.length - 1 && qTokens.length >= 2 ? 30 : 15;
          });
          return s;
        };
        return score(b) - score(a);
      });

      const itemTitle = Array.isArray(doc.title) ? String(doc.title[0]) : String(doc.title ?? identifier);
      const itemArtist = Array.isArray(doc.creator) ? String(doc.creator[0]) : String(doc.creator ?? 'Internet Archive');
      const itemGenre = Array.isArray(doc.subject) ? String(doc.subject[0]) : String(doc.subject ?? 'Open Audio');
      const extraMeta = [
        stringifyField(doc.collection), stringifyField(doc.subject),
        stringifyField(metaObj.collection), stringifyField(metaObj.description),
      ];
      const multi = byStem.size > 1;
      const out = [];

      for (const f of rankedFiles.slice(0, maxTracksPerItem)) {
        const fileName = String(f.name);
        const encodedPath = fileName.split('/').map(encodeURIComponent).join('/');
        const audioUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
        const lenSec = Number.parseFloat(String(f.length ?? ''));
        const fileSizeBytes = Number.parseInt(String(f.size ?? ''), 10);
        const fileStem = fileName.split('/').pop().replace(/\.(?:mp3|ogg|m4a|flac)$/i, '').replace(/_/g, ' ').trim();
        const track = {
          id: `ia_${identifier}_${fileStem.slice(0, 24)}`,
          title: cleanTrackTitle(String(f.title ?? '').trim() || (multi && fileStem.length >= 3 ? fileStem : itemTitle)),
          artist: String(f.artist ?? f.creator ?? itemArtist).trim() || 'Internet Archive',
          album: String(f.album ?? itemTitle).trim() || 'Internet Archive',
          genre: itemGenre.trim(),
          audioUrl,
          coverUrl: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
          durationMs: Number.isFinite(lenSec) && lenSec > 0 ? Math.round(lenSec * 1000) : null,
          fileSizeBytes: Number.isFinite(fileSizeBytes) && fileSizeBytes > 0 ? fileSizeBytes : null,
          sourceName: 'Internet Archive',
          sourcePageUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
        };
        if (!isNonMusicTrack(track, { userQuery: sanitized, extraMetadata: extraMeta })) {
          out.push(track);
        }
      }
      return out;
    } catch {
      return [];
    }
  });

  return resolved.flat();
}

export async function searchAudius(query, { limit = 10, fetchImpl = fetch } = {}) {
  const clean = foldLatinAndCleanConnectors(query);
  if (!clean) return [];
  try {
    const u = new URL('https://api.audius.co/v1/tracks/search');
    u.searchParams.set('query', clean);
    u.searchParams.set('limit', String(Math.min(25, Math.max(1, limit))));
    u.searchParams.set('app_name', APP_NAME);
    const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 8000 });
    const rows = Array.isArray(data?.data) ? data.data : [];
    const out = [];
    for (const r of rows) {
      const id = String(r.id ?? '').trim();
      const title = String(r.title ?? '').trim();
      if (!id || !title) continue;
      const durSec = Number(r.duration ?? 0);
      const track = {
        id: `audius_${id}`,
        title: cleanTrackTitle(title),
        artist: String(r.user?.name ?? '').trim() || 'Audius Artist',
        album: 'Audius Open Music',
        genre: String(r.genre ?? '').trim() || 'Public Audio',
        audioUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=${APP_NAME}`,
        coverUrl: r.artwork?.['480x480'] || r.artwork?.['150x150'] || null,
        durationMs: durSec > 0 ? Math.round(durSec * 1000) : null,
        fileSizeBytes: null,
        sourceName: 'Audius',
        sourcePageUrl: r.permalink ? `https://audius.co${r.permalink}` : 'https://audius.co',
      };
      if (!isNonMusicTrack(track, { userQuery: clean, extraMetadata: [String(r.description ?? ''), track.genre] })) {
        out.push(track);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchHearThis(query, { limit = 8, fetchImpl = fetch } = {}) {
  const clean = foldLatinAndCleanConnectors(query);
  if (!clean) return [];
  const allowLongMix = /\b(mix|set|dj|podcast|live|symphony|concerto)\b/i.test(clean);
  try {
    const u = new URL('https://api-v2.hearthis.at/search/');
    u.searchParams.set('t', clean);
    u.searchParams.set('count', String(Math.min(15, Math.max(1, limit))));
    const list = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 9000 });
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const r of list) {
      const streamUrl = String(r.stream_url ?? '').trim();
      const title = String(r.title ?? '').trim();
      if (!streamUrl.startsWith('http') || !title) continue;
      const durSec = Number.parseInt(String(r.duration ?? ''), 10);
      if (!allowLongMix && Number.isFinite(durSec) && durSec >= 1200) continue;
      const track = {
        id: `ht_${r.id ?? out.length}`,
        title: cleanTrackTitle(title),
        artist: String(r.user?.username ?? '').trim() || 'HearThis Artist',
        album: String(r.genre ?? '').trim() || 'HearThis',
        genre: String(r.genre ?? '').trim() || 'Public Audio',
        audioUrl: streamUrl,
        coverUrl: String(r.artwork_url ?? '').startsWith('http') ? r.artwork_url : null,
        durationMs: Number.isFinite(durSec) && durSec > 0 ? durSec * 1000 : null,
        fileSizeBytes: null,
        sourceName: 'HearThis.at',
        sourcePageUrl: String(r.permalink_url ?? '').startsWith('http') ? r.permalink_url : null,
      };
      if (!isNonMusicTrack(track, { userQuery: clean })) out.push(track);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchWikimedia(query, { limit = 5, fetchImpl = fetch } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return [];
  try {
    const u = new URL('https://commons.wikimedia.org/w/api.php');
    u.searchParams.set('action', 'query');
    u.searchParams.set('generator', 'search');
    u.searchParams.set('gsrsearch', `${trimmed} filetype:audio`);
    u.searchParams.set('gsrnamespace', '6');
    u.searchParams.set('gsrlimit', String(limit));
    u.searchParams.set('prop', 'imageinfo');
    u.searchParams.set('iiprop', 'url|mime|extmetadata|size');
    u.searchParams.set('format', 'json');
    const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 8000 });
    const pages = Object.values(data?.query?.pages ?? {});
    const out = [];
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info?.url) continue;
      const mime = String(info.mime ?? '').toLowerCase();
      if (!mime.startsWith('audio/') && mime !== 'application/ogg') continue;
      const title = String(p.title ?? 'Wikimedia Audio')
        .replace(/^File:/i, '')
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .replace(/_/g, ' ')
        .trim();
      const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '').trim();
      const artist = stripTags(info.extmetadata?.Artist?.value) || 'Wikimedia Commons';
      const desc = stripTags(info.extmetadata?.ImageDescription?.value);
      const cats = stripTags(info.extmetadata?.Categories?.value);
      const track = {
        id: `wm_${p.pageid ?? out.length}`,
        title: cleanTrackTitle(title),
        artist,
        album: 'Wikimedia Commons',
        genre: 'Public Domain',
        audioUrl: String(info.url).trim(),
        coverUrl: null,
        durationMs: Number.isFinite(Number(info.duration)) ? Math.round(Number(info.duration) * 1000) : null,
        fileSizeBytes: Number.isFinite(Number(info.size)) ? Number(info.size) : null,
        sourceName: 'Wikimedia Commons',
        sourcePageUrl: info.descriptionurl || null,
      };
      if (!isNonMusicTrack(track, { userQuery: trimmed, extraMetadata: [desc, cats] })) {
        out.push(track);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchRadioBrowser(query, { limit = 8, byTag = false, fetchImpl = fetch } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return [];
  const firstToken = trimmed.split(/\s+/)[0].toLowerCase();
  const mappedTag = CJK_GENRE_TO_RADIO_TAG[trimmed] ?? CJK_GENRE_TO_RADIO_TAG[firstToken];
  const useTag = byTag || Boolean(mappedTag);
  try {
    const u = new URL('https://de1.api.radio-browser.info/json/stations/search');
    u.searchParams.set(useTag ? 'tag' : 'name', mappedTag ?? (useTag ? firstToken : trimmed));
    u.searchParams.set('hidebroken', 'true');
    u.searchParams.set('order', 'votes');
    u.searchParams.set('reverse', 'true');
    u.searchParams.set('limit', String(limit * 2));
    const list = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 7000 });
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (out.length >= limit) break;
      const streamUrl = String(item.url_resolved || item.url || '').trim();
      const lower = streamUrl.toLowerCase();
      if (!lower.startsWith('https://')) continue;
      if (/\.(?:pls|m3u|asx|ram|xspf)$/.test(lower)) continue;
      const codec = String(item.codec ?? '').trim().toUpperCase();
      if (codec && codec !== 'MP3' && !codec.startsWith('AAC') && codec !== 'M3U8' && codec !== 'HLS') continue;
      const track = {
        id: `rb_${item.stationuuid ?? out.length}`,
        title: String(item.name ?? 'Public Radio').trim(),
        artist: String(item.country ?? 'Global Radio').trim(),
        album: 'Open Radio Stream',
        genre: String(item.tags ?? 'Radio').split(',')[0].trim() || 'Radio',
        audioUrl: streamUrl,
        coverUrl: String(item.favicon ?? '').startsWith('http') ? item.favicon : null,
        durationMs: null,
        fileSizeBytes: null,
        isRadio: true,
        sourceName: 'Radio Browser',
        sourcePageUrl: item.homepage || null,
      };
      if (!isNonMusicTrack(track, { userQuery: trimmed, extraMetadata: [String(item.tags ?? '')] })) {
        out.push(track);
      }
    }
    return out;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Stream Playability Prober (HEAD + Range GET fallback + Smart Referer)
// ---------------------------------------------------------------------------

export function isAudioContentType(rawContentType, rawUrl) {
  const ct = String(rawContentType ?? '').toLowerCase().split(';')[0].trim();
  if (ct.startsWith('audio/')) return true;
  if (ct === 'application/ogg' || ct === 'application/vnd.apple.mpegurl' || ct === 'application/x-mpegurl') {
    return true;
  }
  if (ct.startsWith('text/html') || ct.startsWith('application/json') || ct.startsWith('text/plain') || ct.startsWith('image/')) {
    return false;
  }
  try {
    const pathname = new URL(String(rawUrl)).pathname.toLowerCase();
    const hasAudioExt = AUDIO_EXTENSIONS.some((ext) => pathname.endsWith(ext));
    if ((!ct || ct === 'application/octet-stream' || ct === 'binary/octet-stream') && hasAudioExt) {
      return true;
    }
  } catch { /* ignore */ }
  return false;
}

function parseContentLength(headers) {
  const cr = headers.get('content-range');
  if (cr) {
    const m = /\/(\d+)\s*$/.exec(cr);
    if (m) return Number.parseInt(m[1], 10);
  }
  const cl = headers.get('content-length');
  if (cl) {
    const n = Number.parseInt(cl, 10);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

async function probeOnce(url, { referer, timeoutMs, fetchImpl }) {
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'audio/*, application/ogg, */*;q=0.5',
    ...(referer && referer.startsWith('http') ? { Referer: referer } : {}),
  };

  try {
    const headResp = await fetchImpl(url, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (headResp.status >= 200 && headResp.status < 300) {
      const ct = headResp.headers.get('content-type');
      const len = parseContentLength(headResp.headers);
      if (isAudioContentType(ct, headResp.url || url)) {
        return { playable: true, url, contentType: ct, contentLength: len, status: headResp.status };
      }
      return { playable: false, url, contentType: ct, status: headResp.status, reason: `Not an audio stream (${ct})` };
    }

    if ([400, 403, 405, 501].includes(headResp.status)) {
      const getResp = await fetchImpl(url, {
        method: 'GET',
        headers: { ...headers, Range: 'bytes=0-1023' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ct = getResp.headers.get('content-type');
      const len = parseContentLength(getResp.headers);
      try { await getResp.body?.cancel(); } catch { /* ignore */ }

      if (getResp.status === 200 || getResp.status === 206) {
        if (isAudioContentType(ct, getResp.url || url)) {
          return { playable: true, url, contentType: ct, contentLength: len, status: getResp.status };
        }
        return { playable: false, url, contentType: ct, status: getResp.status, reason: `Range GET non-audio (${ct})` };
      }
      return { playable: false, url, status: getResp.status, reason: `Range GET HTTP ${getResp.status}` };
    }

    return { playable: false, url, status: headResp.status, reason: `HTTP ${headResp.status}` };
  } catch (err) {
    return { playable: false, url, reason: `Probe error: ${err?.message || err}` };
  }
}

export async function probeStream(rawUrl, { referer = null, timeoutMs = 7000, fetchImpl = fetch } = {}) {
  const url = String(rawUrl ?? '').trim();
  let parsed;
  try {
    parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Invalid protocol');
  } catch {
    return { playable: false, url, reason: 'Invalid URL' };
  }

  let sameOriginReferer = false;
  if (referer && referer.startsWith('http')) {
    try {
      sameOriginReferer = new URL(referer).host.toLowerCase() === parsed.host.toLowerCase();
    } catch { /* ignore */ }
  }

  const first = await probeOnce(url, {
    referer: sameOriginReferer ? referer : null,
    timeoutMs,
    fetchImpl,
  });
  if (first.playable) return first;

  if (referer && referer.startsWith('http') && first.status === 403) {
    return probeOnce(url, {
      referer: sameOriginReferer ? null : referer,
      timeoutMs,
      fetchImpl,
    });
  }
  return first;
}

// ---------------------------------------------------------------------------
// Ranking, Deduplication & Orchestrated Discovery
// ---------------------------------------------------------------------------

export function fileSizeRankScore(bytes, { isRadio = false } = {}) {
  if (isRadio) return 75;
  if (!bytes || bytes <= 0) return 50;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1.5 && mb <= 18) return 95;
  if (mb > 18 && mb <= 65) return 85;
  if (mb >= 0.8 && mb < 1.5) return 70;
  if (mb < 0.25) return 20;
  return 45;
}

export function rankAndDeduplicateTracks(tracks, query, { limit = 15 } = {}) {
  const qTokens = tokenize(query);
  const byUrl = new Map();
  for (const t of tracks) {
    const key = canonicalAudioUrl(t.audioUrl);
    if (!key || byUrl.has(key)) continue;
    byUrl.set(key, t);
  }

  const scored = [...byUrl.values()].map((t) => {
    const hay = foldLatinAndCleanConnectors(`${t.title} ${t.artist} ${t.album} ${t.genre}`).toLowerCase();
    let rel = t.seedScore ? Math.min(40, Math.round(t.seedScore / 3)) : 0;
    let hits = 0;
    for (const tok of qTokens) {
      if (hay.includes(tok)) {
        hits++;
        rel += 25;
      }
    }
    if (qTokens.length >= 2 && hits === qTokens.length) rel += 40;
    const sizeScore = fileSizeRankScore(t.fileSizeBytes, { isRadio: Boolean(t.isRadio) });
    return { track: t, score: rel * 10 + sizeScore };
  });

  scored.sort((a, b) => b.score - a.score);

  const seenSongs = new Set();
  const primary = [];
  const duplicates = [];
  for (const s of scored) {
    const songKey = `${cleanTrackTitle(s.track.title).toLowerCase()}|${String(s.track.artist ?? '').toLowerCase()}`;
    if (seenSongs.has(songKey)) duplicates.push(s.track);
    else {
      seenSongs.add(songKey);
      primary.push(s.track);
    }
  }
  return [...primary, ...duplicates].slice(0, limit);
}

export async function discoverAndVerify({
  query,
  intent = 'auto',
  limit = 12,
  probe = true,
  useSeed = true,
  seedOnly = false,
  trustSeed = false,
  probeConcurrency = 6,
  skillRoot = DEFAULT_SKILL_ROOT,
  seedPath = null,
  fetchImpl = fetch,
} = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return { query: '', tracks: [], seedHits: 0, probedCount: 0, rejectedCount: 0 };

  const effectiveIntent = intent === 'auto' ? 'song' : intent;
  const searchQueries = [trimmed];
  const discoveredAliases = [];

  if (!seedOnly) {
    if (effectiveIntent === 'lyrics') {
      const lrcHits = await lookupLyricsLrclib(trimmed, { fetchImpl });
      if (lrcHits.length > 0) {
        const best = lrcHits[0];
        searchQueries.unshift(`${best.artistName} ${best.trackName}`.trim());
      }
    } else if (effectiveIntent === 'artist') {
      const exp = await expandArtistItunes(trimmed, { limit: 6, fetchImpl });
      for (const s of exp.songTitles.slice(0, 4)) searchQueries.push(`${trimmed} ${s}`);
      for (const a of exp.artistAliases.slice(0, 2)) {
        discoveredAliases.push(a);
        searchQueries.push(a);
      }
    } else if (effectiveIntent === 'album') {
      const exp = await expandAlbumItunes(trimmed, { limit: 6, fetchImpl });
      for (const tr of exp.tracks.slice(0, 5)) searchQueries.push(`${tr.artist} ${tr.title}`.trim());
    }

    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(trimmed)) {
      const aliases = await resolveCrossScriptAliases(trimmed, {
        isArtist: effectiveIntent === 'artist',
        fetchImpl,
      });
      for (const a of aliases.slice(0, 2)) {
        discoveredAliases.push(a);
        if (!searchQueries.includes(a)) searchQueries.push(a);
      }
    }
  }

  // Stage A: Fast local gzipped Seed Catalog lookup (<30ms)
  const seedMatches = (useSeed && effectiveIntent !== 'radio')
    ? await searchSeedCatalog(searchQueries[0], {
        intent: effectiveIntent,
        limit: Math.max(limit, 16),
        aliases: discoveredAliases,
        skillRoot,
        seedPath,
      })
    : [];

  // Stage B: Live open public audio APIs (skipped when --seed-only or seed already fully satisfies --trust-seed)
  let liveCandidates = [];
  const skipLive = seedOnly || (trustSeed && seedMatches.length >= limit);
  if (!skipLive) {
    const candidateBatches = await Promise.all(
      searchQueries.slice(0, 4).map(async (q, idx) => {
        if (effectiveIntent === 'radio') {
          return searchRadioBrowser(q, { limit: Math.max(limit, 10), byTag: false, fetchImpl });
        }
        const calls = [
          searchInternetArchive(q, { limit: idx === 0 ? 8 : 4, maxTracksPerItem: 3, fetchImpl }),
          searchAudius(q, { limit: idx === 0 ? 10 : 5, fetchImpl }),
          searchHearThis(q, { limit: idx === 0 ? 8 : 4, fetchImpl }),
        ];
        if (idx === 0) {
          calls.push(searchWikimedia(q, { limit: 5, fetchImpl }));
          if (effectiveIntent === 'genre') {
            calls.push(searchRadioBrowser(q, { limit: 6, byTag: true, fetchImpl }));
          }
        }
        const res = await Promise.all(calls);
        return res.flat();
      }),
    );
    liveCandidates = candidateBatches.flat();
  }

  const preRanked = rankAndDeduplicateTracks([...seedMatches, ...liveCandidates], searchQueries[0], {
    limit: Math.max(limit * 2, 24),
  });

  if (!probe) {
    return {
      query: trimmed,
      expandedQueries: searchQueries,
      seedHits: seedMatches.length,
      tracks: preRanked.slice(0, limit),
      probedCount: 0,
      rejectedCount: 0,
    };
  }

  const probeResults = await mapConcurrent(preRanked, probeConcurrency, async (track) => {
    if (trustSeed && track.fromSeed) {
      return { track: { ...track, verifiedPlayable: true }, res: { playable: true, skipped: true } };
    }
    const candidates = [track.audioUrl, ...(track.mirrorAudioUrls || [])];
    for (const candidateUrl of candidates) {
      const res = await probeStream(candidateUrl, {
        referer: track.sourcePageUrl,
        fetchImpl,
      });
      if (res.playable) {
        return { track: { ...track, audioUrl: candidateUrl }, res };
      }
    }
    return { track, res: { playable: false, reason: 'All mirrors failed probe' } };
  });

  const verified = [];
  let probedCount = 0;
  let rejectedCount = 0;
  for (const { track, res } of probeResults) {
    if (!res.skipped) probedCount++;
    if (!res.playable) {
      rejectedCount++;
      continue;
    }
    verified.push({
      ...track,
      verifiedPlayable: true,
      contentType: res.contentType || track.contentType || 'audio/mpeg',
      fileSizeBytes: track.fileSizeBytes ?? res.contentLength ?? null,
    });
  }

  const finalTracks = rankAndDeduplicateTracks(verified, searchQueries[0], { limit });
  return {
    query: trimmed,
    expandedQueries: searchQueries,
    seedHits: seedMatches.length,
    tracks: finalTracks,
    probedCount,
    rejectedCount,
  };
}

// ---------------------------------------------------------------------------
// #EXTM3U / .m3u8 Codec (Standard + Extended Metadata Profile)
// ---------------------------------------------------------------------------

export function formatM3u8({
  name,
  description = '',
  tracks = [],
  profile = 'standard',
  playlistHeader = '',
  playlistMetaPrefix = '#EXT-PLAYLIST-META:',
  trackMetaPrefix = '#EXT-AUDIO-META:',
  updatedAt = new Date().toISOString(),
} = {}) {
  const lines = ['#EXTM3U'];
  const cleanName = String(name ?? 'Open Audio Playlist').replace(/\r?\n/g, ' ').trim();

  if (profile === 'extended') {
    if (playlistHeader) lines.push(playlistHeader.trim());
    const meta = {
      id: `pl_${slugify(cleanName)}`,
      name: cleanName,
      ...(description ? { description: String(description).trim() } : {}),
      updatedAt,
    };
    lines.push(`${playlistMetaPrefix}${JSON.stringify(meta)}`);
  } else {
    lines.push(`#PLAYLIST:${cleanName}`);
  }

  const seen = new Set();
  for (const t of tracks) {
    const url = String(t.audioUrl ?? '').trim();
    if (!url) continue;
    const key = canonicalAudioUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);

    const durSec = Number.isFinite(t.durationMs) && t.durationMs > 0 ? Math.round(t.durationMs / 1000) : -1;
    const artist = String(t.artist ?? '').replace(/\r?\n/g, ' ').trim();
    const title = String(t.title ?? 'Untitled').replace(/\r?\n/g, ' ').trim();
    const display = artist ? `${artist} - ${title}` : title;
    lines.push(`#EXTINF:${durSec},${display}`);

    if (profile === 'extended') {
      const trackMeta = {
        id: t.id || `trk_${seen.size}`,
        title,
        artist,
        ...(t.album ? { album: t.album } : {}),
        ...(t.genre ? { genre: t.genre } : {}),
        ...(t.durationMs ? { durationMs: t.durationMs } : {}),
        ...(t.fileSizeBytes ? { fileSizeBytes: t.fileSizeBytes } : {}),
        ...(t.coverUrl ? { coverUrl: t.coverUrl } : {}),
        ...(t.sourceName ? { sourceName: t.sourceName } : {}),
        ...(t.sourcePageUrl ? { sourcePageUrl: t.sourcePageUrl } : {}),
      };
      lines.push(`${trackMetaPrefix}${JSON.stringify(trackMeta)}`);
    }

    lines.push(url);
  }

  return `${lines.join('\n')}\n`;
}

export function parseM3u8(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/);
  let name = '';
  const tracks = [];
  let pendingDurMs = null;
  let pendingArtist = '';
  let pendingTitle = '';
  let pendingMeta = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#PLAYLIST:')) {
      name = line.slice('#PLAYLIST:'.length).trim();
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const body = line.slice('#EXTINF:'.length);
      const comma = body.indexOf(',');
      if (comma !== -1) {
        const sec = Number.parseInt(body.slice(0, comma).trim(), 10);
        pendingDurMs = Number.isFinite(sec) && sec > 0 ? sec * 1000 : null;
        const label = body.slice(comma + 1).trim();
        const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(label);
        if (m) {
          pendingArtist = m[1].trim();
          pendingTitle = m[2].trim();
        } else {
          pendingArtist = '';
          pendingTitle = label;
        }
      }
      continue;
    }
    if (line.startsWith('#') && line.includes(':{')) {
      const idx = line.indexOf(':{');
      try {
        const parsed = JSON.parse(line.slice(idx + 1));
        if (parsed && typeof parsed === 'object') {
          if (parsed.name && !parsed.title && !name) name = String(parsed.name);
          else pendingMeta = parsed;
        }
      } catch { /* ignore */ }
      continue;
    }
    if (line.startsWith('#')) continue;

    tracks.push({
      id: pendingMeta?.id || `trk_${tracks.length + 1}`,
      title: pendingMeta?.title || pendingTitle || path.basename(line),
      artist: pendingMeta?.artist || pendingArtist || '',
      album: pendingMeta?.album || '',
      genre: pendingMeta?.genre || '',
      durationMs: pendingMeta?.durationMs ?? pendingDurMs,
      fileSizeBytes: pendingMeta?.fileSizeBytes ?? null,
      coverUrl: pendingMeta?.coverUrl ?? null,
      sourceName: pendingMeta?.sourceName || '',
      sourcePageUrl: pendingMeta?.sourcePageUrl ?? null,
      audioUrl: line,
    });
    pendingDurMs = null;
    pendingArtist = '';
    pendingTitle = '';
    pendingMeta = null;
  }

  return { name: name || 'Playlist', tracks };
}

// ---------------------------------------------------------------------------
// Cloud-Drive Mailbox Watcher (inbox/ -> playlists/ + outbox/)
// ---------------------------------------------------------------------------

export async function processInboxOnce(sharedRoot, { fetchImpl = fetch, skillRoot = DEFAULT_SKILL_ROOT } = {}) {
  const root = path.resolve(sharedRoot);
  const inboxDir = path.join(root, 'inbox');
  const outboxDir = path.join(root, 'outbox');
  const playlistsDir = path.join(root, 'playlists');
  await fs.mkdir(inboxDir, { recursive: true });
  await fs.mkdir(outboxDir, { recursive: true });
  await fs.mkdir(playlistsDir, { recursive: true });

  const entries = (await fs.readdir(inboxDir)).filter((f) => f.endsWith('.json')).sort();
  const processed = [];

  for (const file of entries) {
    const reqPath = path.join(inboxDir, file);
    let req;
    try {
      req = JSON.parse(await fs.readFile(reqPath, 'utf8'));
    } catch {
      continue;
    }
    const requestId = String(req.requestId || path.basename(file, '.json')).replace(/[^A-Za-z0-9_.-]/g, '');
    if (!requestId) continue;

    const receiptPath = path.join(outboxDir, `${requestId}.json`);
    try {
      const existing = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
      if (existing?.status === 'done') continue;
    } catch { /* not yet processed */ }

    const protocol = req.protocol || 'open.playlist.task.v1';
    const writeReceipt = (data) =>
      fs.writeFile(receiptPath, `${JSON.stringify({ protocol, requestId, updatedAt: new Date().toISOString(), ...data }, null, 2)}\n`, 'utf8');

    await writeReceipt({ status: 'processing', message: 'Discovering and verifying public audio streams...' });

    try {
      const query = String(req.query || req.prompt || '').trim();
      if (!query) throw new Error('Request missing query/prompt');
      const limit = Math.min(50, Math.max(1, Number(req.limit ?? 12)));
      const intent = ['song', 'artist', 'album', 'genre', 'lyrics', 'radio'].includes(req.intent) ? req.intent : 'auto';
      const result = await discoverAndVerify({
        query,
        intent,
        limit,
        probe: true,
        useSeed: req.useSeed !== false,
        skillRoot,
        fetchImpl,
      });

      const suggested = req.output?.suggestedFilename || `${slugify(query)}.m3u8`;
      const safeFilename = sanitizeFilename(suggested);
      const playlistName = String(req.name || req.prompt || query).trim();
      const profile = req.output?.profile === 'extended' ? 'extended' : 'standard';
      const m3u = formatM3u8({
        name: playlistName,
        description: req.prompt || '',
        tracks: result.tracks,
        profile,
        playlistHeader: req.output?.playlistHeader || '',
        playlistMetaPrefix: req.output?.playlistMetaPrefix || '#EXT-PLAYLIST-META:',
        trackMetaPrefix: req.output?.trackMetaPrefix || '#EXT-AUDIO-META:',
      });

      const outFile = path.join(playlistsDir, safeFilename);
      await fs.writeFile(outFile, m3u, 'utf8');
      const receipt = {
        status: 'done',
        playlistPath: `playlists/${safeFilename}`,
        trackCount: result.tracks.length,
        seedHits: result.seedHits,
        probedCount: result.probedCount,
        message: result.tracks.length > 0
          ? `Generated ${result.tracks.length} verified tracks in playlists/${safeFilename}`
          : 'No verified playable public streams found for this request',
      };
      await writeReceipt(receipt);
      processed.push({ requestId, ...receipt });
    } catch (err) {
      const receipt = { status: 'error', message: String(err?.message || err) };
      await writeReceipt(receipt);
      processed.push({ requestId, ...receipt });
    }
  }

  return processed;
}

// ---------------------------------------------------------------------------
// CLI Argument Parser & Entrypoint
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

async function maybeUpdateNotice(disabled) {
  if (disabled) return null;
  try {
    const check = await checkForUpdates({ force: false });
    if (check.updateAvailable) {
      return {
        message: `New version available (skill ${check.localVersion} -> ${check.remoteVersion}, seed ${check.localSeedVersion} -> ${check.remoteSeedVersion}). Run: node scripts/audio_playlist_cli.mjs update`,
        skillUpdated: check.skillUpdated,
        seedUpdated: check.seedUpdated,
      };
    }
  } catch { /* never block primary workflow */ }
  return null;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`Usage: audio_playlist_cli.mjs <command> [options]

Commands:
  search        --query <q> [--intent song|artist|album|genre|lyrics|radio] [--limit 12] [--seed-only] [--no-seed] [--trust-seed] [--no-probe]
  seed-stats    [--sample <prompt>] [--limit 10]
  probe         <url1> [url2 ...]
  build         --query <q> [--out <file.m3u8>] [--upload] [--provider ...] [--folder ...] [--name <title>] [--intent ...] [--limit 12] [--profile standard|extended] [--seed-only] [--trust-seed]
  audit         --in <in.m3u8> [--out <out.m3u8>]
  detect        Auto-discover local cloud sync folders, OpenList/AList, rclone remotes, env vars & saved config
  configure     --provider <webdav|baidu|dropbox|quark|onedrive|local-sync|rclone> [--preset jianguoyun|openlist|koofr|infinicloud] [--url ...] [--user ...] [--pass ...] [--token ...] [--cookie ...] [--sync-dir ...] [--remote ...] [--folder ...]
  upload        --file <local.m3u8> [--remote-name <name.m3u8>] [--provider ...] [--preset ...] [--folder ...]
  watch         --dir <shared-root> [--once] [--interval 5000]
  version       Show local skill & seed catalog versions
  check-update  [--force] Check GitHub for newer skill or seed catalog versions
  update        [--seed-only] [--check-only] Download & verify latest skill/seed files`);
    process.exit(0);
  }

  if (cmd === 'detect') {
    const res = await detectCloudTargets({
      configPath: args.config || DEFAULT_CONFIG_PATH,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'configure') {
    const configPath = args.config || DEFAULT_CONFIG_PATH;
    const explicit = {
      ...(args.provider ? { provider: args.provider } : {}),
      ...(args.preset ? { preset: args.preset } : {}),
      ...(args.url ? { baseUrl: args.url } : {}),
      ...(args.user ? { user: args.user } : {}),
      ...(args.pass ? { pass: args.pass } : {}),
      ...(args['bearer-token'] ? { bearerToken: args['bearer-token'] } : {}),
      ...(args.token ? { accessToken: args.token } : {}),
      ...(args.cookie ? { cookie: args.cookie } : {}),
      ...(args['sync-dir'] ? { syncDir: args['sync-dir'] } : {}),
      ...(args.remote ? { remote: args.remote } : {}),
      ...(args.folder ? { remoteFolder: args.folder } : {}),
    };
    const resolved = await resolveEffectiveCloudConfig({ explicit, configPath });
    const toSave = { ...resolved };
    delete toSave._resolvedFrom;
    const saved = await saveCloudConfig(toSave, configPath);
    console.log(JSON.stringify({
      saved: true,
      configPath,
      cloud: redactCloudConfig(saved.cloud),
    }, null, 2));
    return;
  }

  if (cmd === 'version') {
    const m = await readLocalManifest();
    console.log(JSON.stringify({
      name: m.name,
      version: m.version,
      seedVersion: m.seedVersion,
      seedCount: m.seedCount,
      seedSha256: m.seedSha256,
      repository: m.repository,
    }, null, 2));
    return;
  }

  if (cmd === 'check-update') {
    const res = await checkForUpdates({ force: Boolean(args.force) });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'update') {
    const res = await applyUpdate({
      seedOnly: Boolean(args['seed-only']),
      checkOnly: Boolean(args['check-only']),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'seed-stats') {
    const entries = await loadSeedCatalog();
    const byHost = {};
    for (const e of entries) {
      byHost[e.sourceHost] = (byHost[e.sourceHost] ?? 0) + 1;
    }
    const sample = args.sample
      ? await sampleSeedCatalog(String(args.sample), { limit: Number(args.limit || 10) })
      : [];
    console.log(JSON.stringify({
      totalEntries: entries.length,
      byHost,
      ...(sample.length > 0 ? { sample: sample.map((t) => ({ title: t.title, artist: t.artist, audioUrl: t.audioUrl })) } : {}),
    }, null, 2));
    return;
  }

  if (cmd === 'search') {
    const query = args.query || args._.join(' ');
    const [res, updateNotice] = await Promise.all([
      discoverAndVerify({
        query,
        intent: args.intent || 'auto',
        limit: Number(args.limit || 12),
        probe: !args['no-probe'],
        useSeed: !args['no-seed'],
        seedOnly: Boolean(args['seed-only']),
        trustSeed: Boolean(args['trust-seed']),
      }),
      maybeUpdateNotice(Boolean(args['no-update-check'])),
    ]);
    console.log(JSON.stringify({ ...res, ...(updateNotice ? { updateNotice } : {}) }, null, 2));
    return;
  }

  if (cmd === 'probe') {
    const urls = args._;
    const results = await mapConcurrent(urls, 6, (u) => probeStream(u));
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  if (cmd === 'build') {
    const query = args.query || args._.join(' ');
    const outPath = args.out || '';
    const doUpload = Boolean(args.upload);
    if (!query || (!outPath && !doUpload)) {
      throw new Error('build requires --query <q> and at least --out <file.m3u8> or --upload');
    }
    const [res, updateNotice] = await Promise.all([
      discoverAndVerify({
        query,
        intent: args.intent || 'auto',
        limit: Number(args.limit || 12),
        probe: !args['no-probe'],
        useSeed: !args['no-seed'],
        seedOnly: Boolean(args['seed-only']),
        trustSeed: Boolean(args['trust-seed']),
      }),
      maybeUpdateNotice(Boolean(args['no-update-check'])),
    ]);
    const m3u = formatM3u8({
      name: args.name || query,
      description: args.description || '',
      tracks: res.tracks,
      profile: args.profile === 'extended' ? 'extended' : 'standard',
      playlistHeader: args['playlist-header'] || '',
      playlistMetaPrefix: args['playlist-meta-prefix'] || '#EXT-PLAYLIST-META:',
      trackMetaPrefix: args['track-meta-prefix'] || '#EXT-AUDIO-META:',
    });
    if (outPath) {
      await fs.mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
      await fs.writeFile(outPath, m3u, 'utf8');
    }
    let uploadResult = null;
    if (doUpload) {
      const remoteFilename = args['remote-name'] || (outPath ? path.basename(outPath) : `${slugify(args.name || query)}.m3u8`);
      uploadResult = await uploadPlaylistToCloud({
        content: m3u,
        remoteFilename,
        configPath: args.config || DEFAULT_CONFIG_PATH,
        explicit: {
          ...(args.provider ? { provider: args.provider } : {}),
          ...(args.preset ? { preset: args.preset } : {}),
          ...(args.url ? { baseUrl: args.url } : {}),
          ...(args.user ? { user: args.user } : {}),
          ...(args.pass ? { pass: args.pass } : {}),
          ...(args['bearer-token'] ? { bearerToken: args['bearer-token'] } : {}),
          ...(args.token ? { accessToken: args.token } : {}),
          ...(args.cookie ? { cookie: args.cookie } : {}),
          ...(args['sync-dir'] ? { syncDir: args['sync-dir'] } : {}),
          ...(args.remote ? { remote: args.remote } : {}),
          ...(args.folder ? { remoteFolder: args.folder } : {}),
        },
      });
    }
    console.log(JSON.stringify({
      ...(outPath ? { outPath } : {}),
      ...(uploadResult ? { upload: uploadResult } : {}),
      trackCount: res.tracks.length,
      seedHits: res.seedHits,
      probedCount: res.probedCount,
      rejectedCount: res.rejectedCount,
      ...(updateNotice ? { updateNotice } : {}),
      tracks: res.tracks.map((t) => ({ title: t.title, artist: t.artist, sourceName: t.sourceName, audioUrl: t.audioUrl })),
    }, null, 2));
    return;
  }

  if (cmd === 'audit') {
    const inPath = args.in || args._[0];
    if (!inPath) throw new Error('audit requires --in <file.m3u8>');
    const raw = await fs.readFile(inPath, 'utf8');
    const parsed = parseM3u8(raw);
    const checked = await mapConcurrent(parsed.tracks, 6, async (t) => {
      if (!/^https?:\/\//i.test(t.audioUrl)) return { track: t, playable: true, reason: 'local/non-http' };
      const p = await probeStream(t.audioUrl, { referer: t.sourcePageUrl });
      return { track: t, playable: p.playable, reason: p.reason || 'ok' };
    });
    const healthy = checked.filter((c) => c.playable).map((c) => c.track);
    const dead = checked.filter((c) => !c.playable).map((c) => ({ title: c.track.title, url: c.track.audioUrl, reason: c.reason }));
    if (args.out) {
      const m3u = formatM3u8({
        name: parsed.name,
        tracks: healthy,
        profile: args.profile === 'extended' ? 'extended' : 'standard',
      });
      await fs.writeFile(args.out, m3u, 'utf8');
    }
    console.log(JSON.stringify({ total: parsed.tracks.length, healthy: healthy.length, deadCount: dead.length, dead }, null, 2));
    return;
  }

  if (cmd === 'upload') {
    const localFile = args.file || args._[0];
    if (!localFile) throw new Error('upload requires --file <local.m3u8>');
    const content = await fs.readFile(localFile, 'utf8');
    const res = await uploadPlaylistToCloud({
      content,
      remoteFilename: args['remote-name'] || path.basename(localFile),
      configPath: args.config || DEFAULT_CONFIG_PATH,
      explicit: {
        ...(args.provider ? { provider: args.provider } : {}),
        ...(args.preset ? { preset: args.preset } : {}),
        ...(args.url ? { baseUrl: args.url } : {}),
        ...(args.user ? { user: args.user } : {}),
        ...(args.pass ? { pass: args.pass } : {}),
        ...(args['bearer-token'] ? { bearerToken: args['bearer-token'] } : {}),
        ...(args.token ? { accessToken: args.token } : {}),
        ...(args.cookie ? { cookie: args.cookie } : {}),
        ...(args['sync-dir'] ? { syncDir: args['sync-dir'] } : {}),
        ...(args.remote ? { remote: args.remote } : {}),
        ...(args.folder ? { remoteFolder: args.folder } : {}),
      },
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'watch') {
    const dir = args.dir || args._[0];
    if (!dir) throw new Error('watch requires --dir <shared-root>');
    if (args.once) {
      const res = await processInboxOnce(dir);
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const intervalMs = Math.max(2000, Number(args.interval || 5000));
    console.error(`Watching ${path.resolve(dir, 'inbox')} every ${intervalMs}ms...`);
    for (;;) {
      const res = await processInboxOnce(dir);
      if (res.length > 0) console.log(JSON.stringify(res));
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  throw new Error(`Unknown command: ${cmd}`);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isEntrypoint) {
  // Automatically honor HTTP_PROXY / HTTPS_PROXY in Node's built-in fetch (Node 24+)
  const hasEnvProxy = Boolean(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy,
  );
  if (hasEnvProxy && process.env.NODE_USE_ENV_PROXY !== '1' && !process.execArgv.includes('--use-env-proxy') && !process.env._OAPS_PROXY_REEXEC) {
    const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
    const loopbackDefaults = '127.0.0.1,localhost,::1';
    const mergedNoProxy = existingNoProxy
      ? `${existingNoProxy},${loopbackDefaults}`
      : loopbackDefaults;
    const child = spawnSync(process.execPath, process.argv.slice(1), {
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_USE_ENV_PROXY: '1',
        NO_PROXY: mergedNoProxy,
        no_proxy: mergedNoProxy,
        _OAPS_PROXY_REEXEC: '1',
      },
    });
    process.exit(child.status ?? 0);
  }
  main().catch((err) => {
    console.error(`Error: ${err?.message || err}`);
    process.exit(1);
  });
}
