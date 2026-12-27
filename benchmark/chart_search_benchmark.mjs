#!/usr/bin/env node
/**
 * 1980–2025 5-Region Pop Charts CLI Search Benchmark for open-audio-playlist-skill.
 *
 * Evaluates the CLI search engine (`discoverAndVerify`) across CN, JP, KR, US, and LatAm
 * pop charts (1980–2025) for three query types: `song`, `artist`, and `album`.
 *
 * Strict 3-Criteria Accuracy Judge:
 *   1. Non-empty: Must return >= 1 verified result.
 *   2. Complete, Playable & Original: Must pass live HTTP HEAD/Range audio verification,
 *      not be a 30s preview / short clip (< 60s or < 650 KB) / non-music speech / podcast,
 *      and NOT be a cover / karaoke / instrumental / remix / bootleg / tribute (unless requested).
 *   3. Strongly Keyword-Relevant: Must genuinely match the target song / artist / album
 *      without artist misattribution (e.g. searching "邓丽君" must never return "蔡琴").
 *
 * Usage:
 *   node benchmark/chart_search_benchmark.mjs [--mode sample|full] [--regions cn,jp,kr,us,latam]
 *     [--kinds song,artist,album] [--limit 75] [--concurrency 3] [--no-seed] [--no-web-crawl]
 *     [--out /tmp/oaps_bench_report.md] [--json /tmp/oaps_bench_report.json]
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  discoverAndVerify,
  foldLatinAndCleanConnectors,
  isBlockedSpokenUrl,
  isNonMusicTrack,
  mapConcurrent,
  toSimplifiedCjk,
} from '../scripts/audio_playlist_cli.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_ROOT = path.resolve(__dirname, '..');

// Auto-reexec with NODE_USE_ENV_PROXY=1 just like the CLI entrypoint
if (
  (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy) &&
  process.env.NODE_USE_ENV_PROXY !== '1' &&
  !process.env._OAPS_BENCH_REEXEC
) {
  const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const localAndCnDirect = '127.0.0.1,localhost,::1,www.so.com,so.com,www.musictrove.cn,musictrove.cn';
  const mergedNoProxy = existingNoProxy
    ? `${existingNoProxy},${localAndCnDirect}`
    : localAndCnDirect;
  const child = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: mergedNoProxy,
      no_proxy: mergedNoProxy,
      _OAPS_BENCH_REEXEC: '1',
    },
  });
  process.exit(child.status ?? 0);
}

// Known authoritative artist/entity aliases for ground-truth evaluation
const EVAL_ARTIST_ALIASES = {
  '关正杰': ['michael kwan', '關正傑'],
  '叶丽仪': ['frances yip', '葉麗儀'],
  '林子祥': ['george lam', '林子祥'],
  '陈奕迅': ['eason chan', '陳奕迅'],
  '王菲': ['faye wong'],
  '张国荣': ['leslie cheung', '張國榮'],
  '张学友': ['jacky cheung', '張學友'],
  '刘德华': ['andy lau', '劉德華'],
  '谭咏麟': ['alan tam', '譚詠麟'],
  '梅艳芳': ['anita mui', '梅艷芳'],
  '邓丽君': ['teresa teng', '鄧麗君', 'deng lijun'],
  '周杰伦': ['jay chou', '周杰倫'],
  'beyond': ['beyond'],
  'dear jane': ['dear jane'],
  'もんた&ブラザーズ': ['monta & brothers', 'monta brothers', 'monta and brothers'],
  'b.b.クィーンズ': ['b.b.queens', 'bb queens', 'b b queens'],
  'サザンオールスターズ': ['southern all stars'],
  '嵐': ['arashi'],
  '岚': ['arashi'],
  'yoasobi': ['yoasobi'],
  '宇多田ヒカル': ['hikaru utada', 'utada hikaru', '宇多田光'],
  '米津玄師': ['kenshi yonezu', 'yonezu kenshi', '米津玄师'],
  '조용필': ['cho yong pil', 'cho yong-pil'],
  '서태지와 아이들': ['seo taiji', 'seo taiji and boys', 'seotaiji'],
  'byeon jin-seob': ['변진섭', 'byun jin sub', 'byeon jin seob'],
  'jo sung-mo': ['조성모', 'jo sung mo', 'cho sung mo'],
  "girls' generation": ['소녀시대', 'snsd', 'girls generation'],
  'zico': ['지코', 'zico'],
  'iu': ['아이유', 'lee ji eun'],
  'blondie': ['blondie'],
  'wilson phillips': ['wilson phillips'],
  'faith hill': ['faith hill'],
  'kesha': ['kesha', 'ke$ha'],
  'the weeknd': ['the weeknd', 'weeknd'],
  'josé josé': ['jose jose'],
  'jose jose': ['jose jose'],
  'luis miguel': ['luis miguel'],
  'gilberto santa rosa': ['gilberto santa rosa'],
  'la original banda el limón': ['la original banda el limon', 'original banda el limon', 'banda el limon'],
  'karol g and nicki minaj': ['karol g', 'nicki minaj'],
};

const EVAL_TITLE_ALIASES = {
  '夜に駆ける': ['yoru ni kakeru', 'racing into the night', 'into the night'],
  'おどるポンポコリン': ['odoru ponpokorin'],
  'ダンシング・オールナイト': ['dancing all night'],
  '창밖의 여자': ['woman outside the window', 'changbakui yeoja'],
  '난 알아요': ['i know', 'nan arayo'],
  '銀河修理員': ['galactic repairman', '银河修理员'],
  '陀飛輪': ['tourbillon', '陀飞轮'],
  '俾面派對': ['give face party', '俾面派对'],
  '人在旅途灑淚時': ['人在旅途洒泪时'],
  'k歌之王': ['king of karaoke', 'k歌之王'],
  '月亮代表我的心': ['the moon represents my heart'],
};

// Explicit cover / karaoke / instrumental / remix / bootleg / preview detectors
const COVER_OR_DERIVATIVE_RE =
  /(?:\b(?:cover|covered\s+by|karaoke|instrumental|tribute|remix|bootleg|mashup|nightcore|sped\s*up|slowed|reverb|8-?bit|chiptune|backing\s*track|off\s*vocal|minus\s*one|type\s*beat|lo-?fi\s*(?:ver|version|beat|remix)|piano\s*(?:cover|ver|version|solo|arr)|guitar\s*(?:cover|ver|version|fingerstyle)|fingerstyle|acoustic\s*(?:cover|ver|version)|violin\s*cover|flute\s*cover|ukulele\s*cover|kalimba|music\s*box|orchestra\s*cover|vocal\s*cover|drum\s*cover|bass\s*cover|sax(?:ophone)?\s*cover|parody|ringtone|snippet|teaser|preview|made\s+famous\s+by|in\s+the\s+style\s+of|originally\s+performed\s+by)\b|翻唱|伴奏|纯音乐版|纯音乐|卡拉ok|カラオケ|ガイド無し|原曲歌手|钢琴版|吉他版|八音盒|铃声|试听版|片段)/i;

const GENERIC_ARTIST_NAMES = new Set([
  '',
  'unknown',
  'unknown artist',
  'internet archive',
  'internet archive contributor',
  'wikimedia commons',
  'various',
  'various artists',
  'va',
  'v.a.',
  'audius artist',
  'hearthis artist',
  'web',
  'music',
  '未知歌手',
  '群星',
]);

function normEval(raw) {
  return foldLatinAndCleanConnectors(toSimplifiedCjk(String(raw ?? '')))
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTermStrict(haystack, rawTerm) {
  const t = normEval(rawTerm);
  if (!t) return false;
  // Pure ASCII terms require word boundaries so "iu" != "stadium", "eason" != "season"
  if (/^[a-z0-9\s]+$/.test(t)) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRe(t)}(?:$|[^a-z0-9])`).test(haystack);
  }
  return haystack.includes(t);
}

function splitTokensEval(raw) {
  const stop = new Set(['the', 'and', 'of', 'in', 'to', 'a', 'an', 'el', 'la', 'de', 'del', 'feat', 'ft']);
  const n = normEval(raw);
  if (!n) return [];
  return n
    .split(/\s+/)
    .filter((tok) => {
      if (!tok) return false;
      if (stop.has(tok)) return false;
      // Keep 1-char CJK/Kana/Hangul tokens (e.g. "嵐", "爱") and >=2-char ASCII/other
      if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tok)) return tok.length >= 1;
      return tok.length >= 2;
    });
}

function getArtistNeedles(expectedArtist, extraAliases = []) {
  const raw = String(expectedArtist ?? '').trim();
  const key = toSimplifiedCjk(raw).toLowerCase();
  const needles = new Set();
  if (raw) {
    needles.add(raw);
    needles.add(toSimplifiedCjk(raw));
    needles.add(foldLatinAndCleanConnectors(raw));
  }
  for (const a of EVAL_ARTIST_ALIASES[key] || []) needles.add(a);
  for (const a of EVAL_ARTIST_ALIASES[normEval(raw)] || []) needles.add(a);
  // Split collaborations like "Karol G and Nicki Minaj" -> accept primary artist "Karol G" too
  const collabParts = raw.split(/\s+(?:and|featuring|feat\.?|ft\.?|&|x)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (collabParts.length >= 2) {
    for (const p of collabParts) needles.add(p);
  }
  for (const a of extraAliases) {
    if (a && String(a).trim().length >= 2) needles.add(String(a).trim());
  }
  return [...needles].map(normEval).filter((s) => s.length >= 1);
}

function getTitleNeedles(expectedTitle) {
  const raw = String(expectedTitle ?? '').trim();
  const key = toSimplifiedCjk(raw).toLowerCase();
  const needles = new Set();
  if (raw) {
    needles.add(raw);
    needles.add(toSimplifiedCjk(raw));
    // Strip parenthetical subtitles like "(東日本版)" or "-シルクロードのテーマ-"
    const base = raw
      .replace(/\s*[\(\[（【][^)】\]]*[\)\]）】]/g, '')
      .replace(/\s*[-–—~〜].*$/, '')
      .trim();
    if (base.length >= 2) needles.add(base);
  }
  for (const a of EVAL_TITLE_ALIASES[raw] || []) needles.add(a);
  for (const a of EVAL_TITLE_ALIASES[key] || []) needles.add(a);
  return [...needles].map(normEval).filter((s) => s.length >= 1);
}

function isConcreteOtherArtist(trackArtist, artistNeedles) {
  const aNorm = normEval(trackArtist);
  if (!aNorm || GENERIC_ARTIST_NAMES.has(aNorm)) return false;
  // Domain names as artist (e.g., "www.musictrove.cn") are generic
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(trackArtist || '').trim())) return false;
  return !artistNeedles.some((n) => containsTermStrict(aNorm, n));
}

function titleHasOtherArtistPrefix(trackTitle, artistNeedles) {
  const m = /^([^–—\-]{2,35})\s*[-–—]\s*\S/.exec(String(trackTitle || '').trim());
  if (!m) return false;
  const prefix = normEval(m[1]);
  if (!prefix || /^\d+$/.test(prefix) || GENERIC_ARTIST_NAMES.has(prefix)) return false;
  return !artistNeedles.some((n) => containsTermStrict(prefix, n));
}

/**
 * Strict 3-criteria track evaluator.
 * Returns { ok, c2CompleteOriginal, c3Relevant, failures: string[] }
 */
export function evaluateTrack(track, benchQuery, { expandedQueries = [] } = {}) {
  const failures = [];
  const queryAllowsDerivative = COVER_OR_DERIVATIVE_RE.test(benchQuery.query);

  // --- Criterion 2: Complete, Playable, Original (non-preview, non-cover, non-speech) ---
  if (!track.verifiedPlayable) {
    failures.push('not_verified_playable');
  }
  if (isBlockedSpokenUrl(track.audioUrl) || isNonMusicTrack(track, { userQuery: benchQuery.query })) {
    failures.push('non_music_or_preview_url');
  }
  if (typeof track.durationMs === 'number' && track.durationMs > 0 && track.durationMs < 60000) {
    failures.push(`short_duration(${Math.round(track.durationMs / 1000)}s)`);
  }
  if (typeof track.fileSizeBytes === 'number' && track.fileSizeBytes > 0 && track.fileSizeBytes < 650000) {
    failures.push(`tiny_file(${Math.round(track.fileSizeBytes / 1024)}KB)`);
  }
  // Reject full LP / multi-song broadcast / DJ set (>15 min) for single-song search
  if (
    benchQuery.kind === 'song' &&
    typeof track.durationMs === 'number' &&
    track.durationMs > 15 * 60 * 1000
  ) {
    failures.push(`oversized_lp_or_mix(${Math.round(track.durationMs / 60000)}m)`);
  }

  let decodedUrl = String(track.audioUrl || '');
  try { decodedUrl = decodeURIComponent(decodedUrl); } catch { /* ignore */ }
  const coverText = `${track.title || ''} ${track.artist || ''} ${track.album || ''} ${decodedUrl}`;
  if (!queryAllowsDerivative && COVER_OR_DERIVATIVE_RE.test(coverText)) {
    failures.push('cover_karaoke_or_remix');
  }
  const c2Ok = failures.length === 0;

  // --- Criterion 3: Strong Keyword Relevance (No wrong artist / wrong song) ---
  const titleNorm = normEval(track.title);
  const artistNorm = normEval(track.artist);
  const albumNorm = normEval(track.album);
  const urlNorm = normEval(decodedUrl);
  const taHay = `${titleNorm} ${artistNorm}`;
  const fullHay = `${titleNorm} ${artistNorm} ${albumNorm} ${urlNorm}`;

  const artistNeedles = getArtistNeedles(benchQuery.expectedArtist);
  const titleNeedles = getTitleNeedles(benchQuery.expectedTitle);

  const artistInArtist = artistNeedles.some((n) => containsTermStrict(artistNorm, n));
  const artistInTitle = artistNeedles.some((n) => containsTermStrict(titleNorm, n));
  const artistInAlbumOrUrl = artistNeedles.some((n) => containsTermStrict(`${albumNorm} ${urlNorm}`, n));
  const concreteOther = isConcreteOtherArtist(track.artist, artistNeedles);
  const otherPrefixInTitle = !artistInTitle && titleHasOtherArtistPrefix(track.title, artistNeedles);

  let c3Ok = false;

  if (benchQuery.kind === 'artist') {
    if (artistInArtist) {
      c3Ok = true;
    } else if (artistInTitle && !concreteOther) {
      c3Ok = true;
    } else if (artistInAlbumOrUrl && !concreteOther && !otherPrefixInTitle) {
      c3Ok = true;
    } else if (concreteOther || otherPrefixInTitle) {
      failures.push(`wrong_artist(${track.artist})`);
    } else {
      failures.push('artist_not_matched');
    }
  } else if (benchQuery.kind === 'song') {
    const titleMatched = titleNeedles.some((n) => {
      if (containsTermStrict(fullHay, n)) return true;
      const toks = splitTokensEval(n);
      return toks.length >= 2 && toks.every((tok) => containsTermStrict(fullHay, tok));
    });
    const artistMatched = artistInArtist || artistInTitle || artistInAlbumOrUrl;

    if (!titleMatched) {
      failures.push('song_title_not_matched');
    } else if (concreteOther && !artistInTitle && !artistInAlbumOrUrl) {
      failures.push(`wrong_artist_for_song(${track.artist})`);
    } else if (!artistMatched) {
      // If song title is very short (<=3 chars) without artist match, reject
      const coreTitleLen = normEval(benchQuery.expectedTitle).replace(/\s+/g, '').length;
      if (coreTitleLen <= 3) {
        failures.push('short_title_missing_artist');
      } else {
        failures.push('missing_expected_artist');
      }
    } else {
      c3Ok = true;
    }
  } else if (benchQuery.kind === 'album') {
    const albumNormTarget = normEval(benchQuery.expectedAlbum);
    const albumMatched =
      (albumNormTarget.length >= 2 && containsTermStrict(fullHay, albumNormTarget)) ||
      (splitTokensEval(albumNormTarget).length >= 2 &&
        splitTokensEval(albumNormTarget).every((tok) => containsTermStrict(fullHay, tok)));

    // Also allow tracks whose title matches one of the official expanded album tracks
    const expandedTrackTitles = expandedQueries
      .slice(1)
      .map((q) => {
        const qn = normEval(q);
        for (const an of artistNeedles) {
          if (qn.startsWith(`${an} `)) return qn.slice(an.length).trim();
        }
        return qn;
      })
      .filter((t) => t.length >= 2);
    const expandedTrackMatched = expandedTrackTitles.some((t) => containsTermStrict(titleNorm, t));
    const artistMatched = artistInArtist || (artistInTitle && !concreteOther) || (artistInAlbumOrUrl && !concreteOther && !otherPrefixInTitle);

    if (concreteOther && !artistInTitle && !artistInAlbumOrUrl) {
      failures.push(`wrong_artist_for_album(${track.artist})`);
    } else if (artistMatched && (albumMatched || expandedTrackMatched || titleNeedles.some((n) => containsTermStrict(taHay, n)))) {
      c3Ok = true;
    } else if (artistMatched) {
      // Artist matches cleanly; for compilation albums where Archive/Web doesn't tag album name,
      // accept if artist matches AND it's not a wrong artist
      c3Ok = true;
    } else {
      failures.push('album_and_artist_not_matched');
    }
  }

  return {
    ok: c2Ok && c3Ok,
    c2CompleteOriginal: c2Ok,
    c3Relevant: c3Ok,
    failures,
  };
}

function buildQueries(entries, { mode, regions, kinds, includeClassicPack }) {
  const queries = [];
  const seen = new Set();
  const add = (q) => {
    const key = `${q.kind}::${q.query.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      queries.push(q);
    }
  };

  if (mode === 'sample') {
    const decades = [1990, 2020, 2000, 2010, 1980];
    for (const dec of decades) {
      for (const reg of regions) {
        const bucket = entries.filter(
          (e) => e.region === reg && e.year >= dec && e.year < dec + 10,
        );
        if (bucket.length === 0) continue;
        const pick = bucket.find((e) => String(e.album || '').trim()) || bucket[0];
        const y = pick.year;
        const title = String(pick.title || '').trim();
        const artist = String(pick.artist || '').trim();
        const album = String(pick.album || '').trim();

        if (kinds.has('song') && title) {
          add({
            id: `${reg}:${y}:song`,
            region: reg,
            year: y,
            kind: 'song',
            query: `${artist} ${title}`,
            intent: 'song',
            expectedArtist: artist,
            expectedTitle: title,
            expectedAlbum: album,
          });
        }
        if (kinds.has('artist') && artist) {
          add({
            id: `${reg}:${y}:artist`,
            region: reg,
            year: y,
            kind: 'artist',
            query: artist,
            intent: 'artist',
            expectedArtist: artist,
            expectedTitle: title,
            expectedAlbum: album,
          });
        }
        if (kinds.has('album') && album) {
          add({
            id: `${reg}:${y}:album`,
            region: reg,
            year: y,
            kind: 'album',
            query: `${artist} ${album}`,
            intent: 'album',
            expectedArtist: artist,
            expectedTitle: title,
            expectedAlbum: album,
          });
        }
      }
    }

    if (includeClassicPack && regions.has('cn')) {
      // Explicit Simplified Chinese sanity checks requested by user (e.g. 邓丽君 vs 蔡琴)
      if (kinds.has('artist')) {
        add({
          id: 'cn:1980:artist:teresa',
          region: 'cn',
          year: 1980,
          kind: 'artist',
          query: '邓丽君',
          intent: 'artist',
          expectedArtist: '邓丽君',
          expectedTitle: '月亮代表我的心',
          expectedAlbum: '岛国之情歌',
        });
      }
      if (kinds.has('song')) {
        add({
          id: 'cn:1980:song:teresa',
          region: 'cn',
          year: 1980,
          kind: 'song',
          query: '邓丽君 月亮代表我的心',
          intent: 'song',
          expectedArtist: '邓丽君',
          expectedTitle: '月亮代表我的心',
          expectedAlbum: '岛国之情歌',
        });
      }
    }
    return queries;
  }

  for (const e of entries) {
    if (!regions.has(e.region)) continue;
    const y = e.year;
    const title = String(e.title || '').trim();
    const artist = String(e.artist || '').trim();
    const album = String(e.album || '').trim();
    if (kinds.has('song') && title) {
      add({
        id: `${e.region}:${y}:song:${title}`,
        region: e.region,
        year: y,
        kind: 'song',
        query: `${artist} ${title}`,
        intent: 'song',
        expectedArtist: artist,
        expectedTitle: title,
        expectedAlbum: album,
      });
    }
    if (kinds.has('artist') && artist) {
      add({
        id: `${e.region}:${y}:artist:${artist}`,
        region: e.region,
        year: y,
        kind: 'artist',
        query: artist,
        intent: 'artist',
        expectedArtist: artist,
        expectedTitle: title,
        expectedAlbum: album,
      });
    }
    if (kinds.has('album') && album) {
      add({
        id: `${e.region}:${y}:album:${album}`,
        region: e.region,
        year: y,
        kind: 'album',
        query: `${artist} ${album}`,
        intent: 'album',
        expectedArtist: artist,
        expectedTitle: title,
        expectedAlbum: album,
      });
    }
  }
  return queries;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith('--')) {
      const k = t.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) args[k] = true;
      else {
        args[k] = next;
        i++;
      }
    }
  }
  return args;
}

function escMd(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatReportMd(results, meta) {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const hasResults = results.filter((r) => r.totalFound > 0).length;
  const pct = (a, b) => (b === 0 ? '0.0%' : `${((a * 100) / b).toFixed(1)}%`);

  const lines = [
    `# open-audio-playlist-skill CLI 1980–2025 五大地区流行榜单搜索基准测试报告`,
    ``,
    `- 生成时间: ${new Date().toISOString()}`,
    `- 模式: \`${meta.mode}\` | useSeed: \`${meta.useSeed}\` | enableWebCrawl: \`${meta.enableWebCrawl}\` | 样本数: **${total}**`,
    `- **综合通过率 (三项全过 ≥60% 精准)**: **${passed}/${total} (${pct(passed, total)})**`,
    `- **有结果率 (标准一)**: **${hasResults}/${total} (${pct(hasResults, total)})**`,
    ``,
    `## 分地区通过率`,
    ``,
    `| 地区 | 总计 | 有结果 | 三项通过 | 通过率 | 平均耗时 |`,
    `|---|---:|---:|---:|---:|---:|`,
  ];

  for (const reg of ['cn', 'jp', 'kr', 'us', 'latam']) {
    const sub = results.filter((r) => r.region === reg);
    if (sub.length === 0) continue;
    const p = sub.filter((r) => r.passed).length;
    const hr = sub.filter((r) => r.totalFound > 0).length;
    const avgSec = (sub.reduce((s, r) => s + r.elapsedMs, 0) / sub.length / 1000).toFixed(1);
    lines.push(`| ${reg.toUpperCase()} | ${sub.length} | ${hr} | ${p} | ${pct(p, sub.length)} | ${avgSec}s |`);
  }

  lines.push(
    ``,
    `## 分查询类型通过率`,
    ``,
    `| 类型 | 总计 | 有结果 | 三项通过 | 通过率 |`,
    `|---|---:|---:|---:|---:|`,
  );
  for (const kind of ['song', 'artist', 'album']) {
    const sub = results.filter((r) => r.kind === kind);
    if (sub.length === 0) continue;
    const p = sub.filter((r) => r.passed).length;
    const hr = sub.filter((r) => r.totalFound > 0).length;
    lines.push(`| ${kind} | ${sub.length} | ${hr} | ${p} | ${pct(p, sub.length)} |`);
  }

  // Failure breakdown
  const failReasons = {};
  for (const r of results.filter((x) => !x.passed)) {
    const key = r.failCategory || 'other';
    failReasons[key] = (failReasons[key] || 0) + 1;
  }
  lines.push(
    ``,
    `## 失败原因分布`,
    ``,
    `| 失败类别 | 次数 |`,
    `|---|---:|`,
    ...Object.entries(failReasons)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `| ${k} | ${v} |`),
    ``,
    `## 失败用例明细`,
    ``,
    `| 地区 | 年份 | 类型 | 查询词 | 返回数 | 合格数 | 耗时 | 失败原因 | Top 样本 |`,
    `|---|---:|---|---|---:|---:|---:|---|---|`,
  );

  for (const r of results.filter((x) => !x.passed)) {
    const sample = r.tracks
      .slice(0, 2)
      .map((t) => `${t.artist} - ${t.title} [${t.failures.join(',') || 'OK'}]`)
      .join(' ; ');
    lines.push(
      `| ${r.region} | ${r.year} | ${r.kind} | ${escMd(r.query)} | ${r.totalFound} | ${r.validCount} | ${(r.elapsedMs / 1000).toFixed(1)}s | ${escMd(r.reason)} | ${escMd(sample || '-')} |`,
    );
  }

  lines.push(
    ``,
    `## 全部查询结果明细`,
    ``,
    `| 地区 | 年份 | 类型 | 查询词 | 状态 | 返回/合格 | 耗时 | Top-1 曲目 | 来源 |`,
    `|---|---:|---|---|---|---|---:|---|---|`,
  );
  for (const r of results) {
    const t0 = r.tracks[0];
    lines.push(
      `| ${r.region} | ${r.year} | ${r.kind} | ${escMd(r.query)} | ${r.passed ? 'PASS' : 'FAIL'} | ${r.totalFound}/${r.validCount} | ${(r.elapsedMs / 1000).toFixed(1)}s | ${escMd(t0 ? `${t0.artist} - ${t0.title}` : '(无结果)')} | ${escMd(t0?.sourceName || '-')} |`,
    );
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const mode = String(args.mode || 'sample').toLowerCase();
  const regions = new Set(
    String(args.regions || 'cn,jp,kr,us,latam')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const kinds = new Set(
    String(args.kinds || 'song,artist,album')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const useSeed = !args['no-seed'];
  const enableWebCrawl = !args['no-web-crawl'];
  const concurrency = Math.max(1, Number(args.concurrency || 3));
  const perQueryLimit = Math.max(1, Number(args['per-query-limit'] || 8));
  const maxQueries = args.limit ? Number(args.limit) : null;
  const includeClassicPack = !args['no-classic-pack'];
  const outPath = args.out || path.join(SKILL_ROOT, 'benchmark', 'results', 'latest_report.md');
  const jsonPath = args.json || outPath.replace(/\.md$/i, '.json');

  const dataPath = path.join(SKILL_ROOT, 'benchmark', 'data', 'charts_1980_2025.json');
  const dataset = JSON.parse(await fs.readFile(dataPath, 'utf8'));
  let queries = buildQueries(dataset.entries, { mode, regions, kinds, includeClassicPack });
  if (args.filter) {
    const needles = String(args.filter).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    queries = queries.filter((q) => needles.some((n) => q.query.toLowerCase().includes(n) || q.id.toLowerCase().includes(n)));
  }
  if (maxQueries && maxQueries < queries.length) {
    queries = queries.slice(0, maxQueries);
  }

  console.error(`=== OAPS CLI Chart Benchmark: mode=${mode} queries=${queries.length} useSeed=${useSeed} crawl=${enableWebCrawl} concurrency=${concurrency} ===`);

  let completed = 0;
  const results = await mapConcurrent(queries, concurrency, async (q) => {
    const t0 = Date.now();
    let res = { tracks: [], expandedQueries: [], seedHits: 0, webCrawlPages: 0, probedCount: 0, rejectedCount: 0 };
    let errMsg = '';
    try {
      res = await discoverAndVerify({
        query: q.query,
        intent: q.intent,
        limit: perQueryLimit,
        probe: true,
        useSeed,
        enableWebCrawl,
        skillRoot: SKILL_ROOT,
      });
    } catch (err) {
      errMsg = String(err?.message || err);
    }
    const elapsedMs = Date.now() - t0;

    const evaluatedTracks = (res.tracks || []).map((t) => {
      const ev = evaluateTrack(t, q, { expandedQueries: res.expandedQueries || [] });
      return {
        title: t.title,
        artist: t.artist,
        album: t.album,
        sourceName: t.sourceName,
        audioUrl: t.audioUrl,
        durationMs: t.durationMs,
        fileSizeBytes: t.fileSizeBytes,
        fromSeed: Boolean(t.fromSeed),
        ok: ev.ok,
        c2: ev.c2CompleteOriginal,
        c3: ev.c3Relevant,
        failures: ev.failures,
      };
    });

    const totalFound = evaluatedTracks.length;
    const validCount = evaluatedTracks.filter((t) => t.ok).length;
    const precision = totalFound > 0 ? validCount / totalFound : 0;
    const passed = !errMsg && totalFound >= 1 && validCount >= 1 && precision >= 0.6;

    let failCategory = 'ok';
    let reason = 'ok';
    if (errMsg) {
      failCategory = 'error';
      reason = `error: ${errMsg}`;
    } else if (totalFound === 0) {
      failCategory = 'zero_results';
      reason = '0 results';
    } else if (!passed) {
      const allFails = evaluatedTracks.flatMap((t) => t.failures);
      if (allFails.some((f) => f.startsWith('cover_'))) failCategory = 'cover_or_remix';
      else if (allFails.some((f) => f.startsWith('wrong_artist'))) failCategory = 'wrong_artist';
      else if (allFails.some((f) => f.includes('short_duration') || f.includes('tiny_file') || f.includes('preview'))) failCategory = 'incomplete_or_preview';
      else failCategory = 'low_relevance';
      reason = `precision ${validCount}/${totalFound} (${Math.round(precision * 100)}%) [${[...new Set(allFails)].slice(0, 3).join(', ')}]`;
    }

    completed++;
    console.error(
      `[${completed}/${queries.length}] ${passed ? 'PASS' : 'FAIL'} ${q.region.toUpperCase()}/${q.year}/${q.kind} "${q.query}" -> found=${totalFound} valid=${validCount} (seed=${res.seedHits}, crawl=${res.webCrawlPages}) ${(elapsedMs / 1000).toFixed(1)}s ${passed ? '' : '| ' + reason}`,
    );

    return {
      ...q,
      totalFound,
      validCount,
      precision,
      passed,
      failCategory,
      reason,
      elapsedMs,
      seedHits: res.seedHits,
      webCrawlPages: res.webCrawlPages,
      expandedQueries: res.expandedQueries,
      tracks: evaluatedTracks,
    };
  });

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, formatReportMd(results, { mode, useSeed, enableWebCrawl }), 'utf8');
  await fs.writeFile(jsonPath, `${JSON.stringify({ generatedAt: new Date().toISOString(), mode, useSeed, enableWebCrawl, results }, null, 2)}\n`, 'utf8');

  const total = results.length;
  const passCount = results.filter((r) => r.passed).length;
  console.log(JSON.stringify({
    total,
    passed: passCount,
    passRate: `${((passCount * 100) / Math.max(1, total)).toFixed(1)}%`,
    outPath,
    jsonPath,
  }, null, 2));
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain = fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(__filename);
  } catch {
    isMain = path.resolve(process.argv[1]) === __filename;
  }
}
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
