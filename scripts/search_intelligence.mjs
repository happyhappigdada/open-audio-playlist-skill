/**
 * Multilingual search intelligence, alias resolution, cover/derivative filtering,
 * and dual-axis relevance scoring for open-audio-playlist-skill CLI.
 *
 * Zero dependencies (Node.js >= 20).
 */

const LATIN_FOLD_MAP = {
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

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'of', 'in', 'on', 'to', 'by', 'at', 'a', 'an',
  'el', 'la', 'los', 'las', 'de', 'del', 'al', 'y', 'con', 'en', 'un', 'una',
  'mp3', 'music', 'song', 'songs', 'audio', 'track', 'free', 'download', 'official',
  'feat', 'ft', 'featuring', 'vs',
]);

// Bidirectional authoritative alias table covering 1980-2025 CN/HK/TW, JP, KR, and global pop/classical artists.
export const BUILTIN_ARTIST_ALIAS_GROUPS = [
  // CN / HK / TW
  ['邓丽君', '鄧麗君', 'Teresa Teng', 'Deng Lijun'],
  ['周杰伦', '周杰倫', 'Jay Chou'],
  ['陈奕迅', '陳奕迅', 'Eason Chan'],
  ['张国荣', '張國榮', 'Leslie Cheung'],
  ['张学友', '張學友', 'Jacky Cheung'],
  ['刘德华', '劉德華', 'Andy Lau'],
  ['王菲', 'Faye Wong'],
  ['关正杰', '關正傑', 'Michael Kwan'],
  ['叶丽仪', '葉麗儀', 'Frances Yip'],
  ['林子祥', 'George Lam'],
  ['谭咏麟', '譚詠麟', 'Alan Tam'],
  ['梅艳芳', '梅艷芳', 'Anita Mui'],
  ['许冠杰', '許冠傑', 'Sam Hui'],
  ['郑少秋', '鄭少秋', 'Adam Cheng'],
  ['陈百强', '陳百強', 'Danny Chan'],
  ['李克勤', 'Hacken Lee'],
  ['郑秀文', '鄭秀文', 'Sammi Cheng'],
  ['容祖儿', '容祖兒', 'Joey Yung'],
  ['杨千嬅', '楊千嬅', 'Miriam Yeung'],
  ['古巨基', 'Leo Ku'],
  ['侧田', '側田', 'Justin Lo'],
  ['林俊杰', '林俊傑', 'JJ Lin'],
  ['五月天', 'Mayday'],
  ['孙燕姿', '孫燕姿', 'Stefanie Sun'],
  ['梁静茹', '梁靜茹', 'Fish Leong'],
  ['蔡依林', 'Jolin Tsai'],
  ['薛之谦', '薛之謙', 'Joker Xue'],
  ['陶喆', 'David Tao'],
  ['莫文蔚', 'Karen Mok'],
  ['蔡健雅', 'Tanya Chua'],
  ['伍佰', 'Wu Bai'],
  ['李宗盛', 'Jonathan Lee'],
  ['罗大佑', '羅大佑', 'Lo Ta-yu'],
  ['朴树', '朴樹', 'Pu Shu'],
  ['许巍', '許巍', 'Xu Wei'],
  ['毛不易', 'Mao Buyi'],
  ['赵雷', '趙雷', 'Zhao Lei'],
  ['小虎队', '小虎隊', 'Little Tigers'],
  ['凤凰传奇', '鳳凰傳奇', 'Phoenix Legend'],
  ['蔡琴', 'Tsai Chin'],
  ['齐秦', '齊秦', 'Chyi Chin'],
  ['张惠妹', '張惠妹', 'A-Mei', 'A-mei'],
  ['林忆莲', '林憶蓮', 'Sandy Lam'],
  ['叶倩文', '葉蒨文', 'Sally Yeh'],
  ['王力宏', 'Leehom Wang'],
  ['周深', 'Zhou Shen'],
  ['周柏豪', 'Pakho Chau'],
  ['方皓玟', 'Charmaine Fong'],
  ['李圣杰', '李聖傑', 'Sam Lee'],

  // Japan (JP)
  ['嵐', '岚', 'Arashi', 'ARASHI'],
  ['サザンオールスターズ', 'Southern All Stars'],
  ['B.B.クィーンズ', 'B.B.Queens', 'B.B.QUEENS'],
  ['もんた&ブラザーズ', 'もんた＆ブラザーズ', 'Monta & Brothers', 'Monta and Brothers', 'Monta Brothers'],
  ['久保田早紀', '久保田早纪', 'Saki Kubota'],
  ['クリスタルキング', 'Crystal King'],
  ['米米CLUB', 'Kome Kome Club'],
  ['宇多田ヒカル', '宇多田光', 'Hikaru Utada', 'Utada Hikaru'],
  ['米津玄師', '米津玄师', 'Kenshi Yonezu', 'Yonezu Kenshi'],
  ['久石譲', '久石让', 'Joe Hisaishi'],
  ['坂本龍一', '坂本龙一', 'Ryuichi Sakamoto'],
  ['福山雅治', 'Masaharu Fukuyama'],
  ['中島みゆき', '中岛美雪', 'Miyuki Nakajima'],
  ['松任谷由実', '松任谷由实', 'Yumi Matsutoya'],
  ['浜崎あゆみ', '滨崎步', 'Ayumi Hamasaki'],
  ['安室奈美恵', '安室奈美惠', 'Namie Amuro'],
  ['スピッツ', 'Spitz'],
  ['星野源', 'Gen Hoshino'],
  ['あいみょん', 'Aimyon'],
  ['藤井風', 'Fujii Kaze'],
  ['乃木坂46', 'Nogizaka46'],
  ['椎名林檎', 'Sheena Ringo'],
  ['小田和正', 'Kazumasa Oda'],
  ['桑田佳祐', 'Keisuke Kuwata'],
  ['山下達郎', 'Tatsuro Yamashita'],
  ['竹内まりや', 'Mariya Takeuchi'],
  ['松田聖子', 'Seiko Matsuda'],
  ['中森明菜', 'Akina Nakamori'],
  ['尾崎豊', 'Yutaka Ozaki'],

  // Korea (KR)
  ['조용필', 'Cho Yong Pil', 'Cho Yong-pil'],
  ['서태지와 아이들', 'Seo Taiji and Boys', 'Seo Taiji', 'Seotaiji and Boys', 'Seotaiji'],
  ['변진섭', 'Byeon Jin-seob', 'Byun Jin Sub', 'Byeon Jin Seob'],
  ['신승훈', 'Shin Seung-hun', 'Shin Seung Hun'],
  ['김현식', 'Kim Hyun-sik', 'Kim Hyun Sik'],
  ['조성모', 'Jo Sung-mo', 'Jo Sung Mo', 'Cho Sung Mo'],
  ['김건모', 'Kim Gun-mo', 'Kim Gun Mo'],
  ['소녀시대', "Girls' Generation", 'Girls Generation', 'SNSD'],
  ['지코', 'Zico', 'ZICO'],
  ['아이유', 'IU'],
  ['창모', 'Changmo', 'CHANGMO'],
  ['방탄소년단', 'BTS'],
  ['블랙핑크', 'BLACKPINK'],
  ['빅뱅', 'BIGBANG'],
  ['엑소', 'EXO'],
  ['트와이스', 'TWICE'],
  ['뉴진스', 'NewJeans'],
  ['아이브', 'IVE'],
  ['에스파', 'aespa'],
  ['세븐틴', 'SEVENTEEN'],
  ['싸이', 'PSY'],
  ['임영웅', 'Lim Young-woong'],
  ['심수봉', 'Sim Soo-bong'],
  ['이문세', 'Lee Moon-sae'],
  ['김광석', 'Kim Kwang-seok'],
  ['박효신', 'Park Hyo-shin'],
  ['성시경', 'Sung Si-kyung'],
  ['윤종신', 'Yoon Jong-shin'],
  ['태연', 'Taeyeon', 'TAEYEON'],
  ['샤이니', 'SHINee'],
  ['원더걸스', 'Wonder Girls'],
  ['카라', 'KARA'],

  // Classical & International
  ['贝多芬', '貝多芬', 'Ludwig van Beethoven', 'Beethoven'],
  ['莫扎特', '莫札特', 'Wolfgang Amadeus Mozart', 'Mozart'],
  ['肖邦', '蕭邦', 'Frédéric Chopin', 'Frederic Chopin', 'Chopin'],
  ['巴赫', 'Johann Sebastian Bach', 'Bach'],
  ['柴可夫斯基', 'Tchaikovsky'],
  ['德彪西', 'Claude Debussy', 'Debussy'],
  ['久石让', '久石讓', 'Joe Hisaishi'],
];

// Known cross-script famous song title aliases (for high-precision recall across EN/JP/KR/CN)
export const BUILTIN_TITLE_ALIAS_GROUPS = [
  ['夜に駆ける', 'Yoru ni kakeru', 'Racing into the Night', 'Into The Night'],
  ['おどるポンポコリン', 'Odoru Ponpokorin'],
  ['ダンシング・オールナイト', 'Dancing All Night'],
  ['창밖의 여자', 'Woman Outside the Window', 'Changbakui Yeoja'],
  ['난 알아요', 'I Know', 'Nan Arayo'],
  ['银河修理员', '銀河修理員', 'Galactic Repairman'],
  ['陀飞轮', '陀飛輪', 'Tourbillon'],
  ['俾面派对', '俾面派對', 'Give Face Party'],
  ['月亮代表我的心', 'The Moon Represents My Heart'],
  ['红莲华', '紅蓮華', 'Gurenge'],
  ['樱坂', '桜坂', 'Sakurazaka'],
];

export const UNPLAYABLE_WEB_HOSTS = new Set([
  'y.qq.com', 'news.qq.com', 'new.qq.com', 'music.163.com', 'kugou.com', 'kuwo.cn',
  'musicbrainz.org', 'last.fm', 'discogs.com', 'billboard.com', 'officialcharts.com',
  'pitchfork.com', 'variety.com', 'britannica.com', 'biography.com', 'googletagmanager.com',
  'rollingstone.com', 'allmusic.com', 'genius.com', 'azlyrics.com', 'musixmatch.com',
  'baike.baidu.com', 'zhidao.baidu.com', 'jingyan.baidu.com', 'tieba.baidu.com',
  'baijiahao.baidu.com', 'pan.baidu.com', 'pan.quark.cn', 'zhihu.com', 'douban.com',
  'weibo.com', 'sina.com.cn', 'sohu.com', 'toutiao.com', 'xiaohongshu.com', 'douyin.com',
  'bilibili.com', 'youtube.com', 'youtu.be', 'wikipedia.org', 'spotify.com',
  'music.apple.com', 'apple.com', 'zdic.net', 'hanyuguoxue.com', 'iciba.com',
  'dictionary.cambridge.org', 'merriam-webster.com', 'collinsdictionary.com',
  'thefreedictionary.com', 'antutu.com', 'itmop.com', 'ximalaya.com', 'jiosaavn.com',
  'soundcloud.com', 'bandcamp.com', 'line.me', 'music-tw.line.me', 'deezer.com',
  'tidal.com', 'shazam.com', 'amazon.com', 'amazon.co.jp', 'imdb.com', 'justwatch.com',
  'getsongbpm.com', 'aha-music.com', '52pojie.cn', 'naver.com', 'blog.naver.com',
  'm.blog.naver.com', 'tiktok.com', 'facebook.com', 'instagram.com', 'twitter.com',
  'x.com', 'reddit.com', 'pinterest.com', 'linkedin.com', 'laredoute.co.uk', 'elle.com',
  'forumotion.com', 'kkbox.com', 'joox.com', 'mojim.com', 'utamap.com', 'uta-net.com',
  'j-lyric.net', 'melon.com', 'genie.co.kr', 'bugs.co.kr', 'vibe.naver.com',
  'namu.wiki', 'tower.jp', 'oricon.co.jp', 'recochoku.jp', 'mora.jp',
  'open.spotify.com', 'play.google.com', 'apps.apple.com',
  'youku.com', 'v.youku.com', 'v.qq.com', 'iqiyi.com', 'mgtv.com', 'tudou.com',
  'acfun.cn', 'dailymotion.com', 'vimeo.com', 'twitch.tv', '5nd.com',
]);

export function isUnplayableWebHost(rawUrl) {
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase();
    for (const blocked of UNPLAYABLE_WEB_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

// Explicit cover / karaoke / instrumental / remix / bootleg / preview / ringtone markers
const COVER_DERIVATIVE_RE =
  /(?:\b(?:cover|covered\s+by|karaoke|instrumental|tribute|remix|rmx|bootleg|mashup|nightcore|sped\s*up|slowed|reverb|8-?bit|chiptune|backing\s*track|off\s*vocal|minus\s*one|type\s*beat|lo-?fi\s*(?:ver|version|beat|remix)|piano\s*(?:cover|ver|version|solo|arr)|guitar\s*(?:cover|ver|version|fingerstyle)|fingerstyle|acoustic\s*(?:cover|ver|version)|violin\s*cover|flute\s*cover|ukulele\s*(?:cover|ver|version)|kalimba|music\s*box|orchestra\s*cover|vocal\s*cover|drum\s*cover|bass\s*cover|sax(?:ophone)?\s*cover|parody|ringtone|snippet|teaser|preview|made\s+famous\s+by|in\s+the\s+style\s+of|originally\s+performed\s+by|no\s+guide\s+melody|learns\s+to\s+sing|grezmix|club\s+mix|dub\s+mix|electro\s+mix|dj\s+mix|megamix|extended\s+mix|up\s+mix|house\s+mix|trance\s+mix|techno\s+mix|vip\s+mix|rework|flip)\b|翻唱|伴奏|纯音乐版|纯音乐|卡拉ok|カラオケ|ガイド無し|原曲歌手|钢琴版|吉他版|八音盒|铃声|试听版|片段|鬼畜|恶搞|串烧|dj版|电音版|慢摇)/i;

const EXPLICIT_DERIVATIVE_QUERY_RE =
  /(?:\b(?:cover|remix|rmx|karaoke|instrumental|acoustic|piano|guitar|lofi|lo-fi|nightcore|slowed|sped\s*up|tribute|dj|mix|mashup|bootleg|8-?bit|ringtone|live|concert|symphony|concerto|opera|medley)\b|翻唱|伴奏|纯音乐|卡拉ok|カラオケ|钢琴|吉他|铃声|现场|演唱会|交响|串烧)/i;

const KARAOKE_PUBLISHER_RE =
  /(?:\buta-?cha-?oh\b|\bkarafun\b|\bstingray\s+karaoke\b|\bsing\s+king\b|\bzoom\s+karaoke\b|\bkaraoke\s+version\b|코케|ガイド無し|カラオケ|原曲歌手|[+-]\d\s*key)/i;

const GENERIC_ARTISTS = new Set([
  '', 'unknown', 'unknown artist', 'internet archive', 'internet archive contributor',
  'wikimedia commons', 'various', 'various artists', 'va', 'v.a.', 'audius artist',
  'hearthis artist', 'web', 'music', '未知歌手', '群星', '公开网络', '公开音源', '纯音乐', '轻音乐',
]);

function foldLatin(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    out += LATIN_FOLD_MAP[ch] ?? ch;
  }
  return out;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeForMatch(raw, toSimplifiedFn = (s) => s) {
  return foldLatin(toSimplifiedFn(String(raw ?? '')))
    .replace(/\b(?:and|featuring|feat|ft|with|vs)\b\.?/gi, ' ')
    .replace(/&/g, ' ')
    // Strip possessive apostrophes ("Girls' Generation" -> "Girls Generation") without merging "Beyon'd" into "beyond"
    .replace(/(?<=\w)['’](?=\s|$)/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function smartTokenize(input, toSimplifiedFn = (s) => s) {
  const norm = normalizeForMatch(input, toSimplifiedFn);
  if (!norm) return [];
  const rawTokens = norm.split(/\s+/).filter(Boolean);
  const out = [];
  for (const tok of rawTokens) {
    if (STOP_WORDS.has(tok)) continue;
    // Preserve 1-char CJK / Kana / Hangul tokens (e.g., "嵐", "爱", "桜")
    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tok)) {
      if (tok.length >= 1) out.push(tok);
    } else if (tok.length >= 2) {
      out.push(tok);
    }
  }
  return out;
}

export function containsTermStrict(haystackNorm, rawTerm, toSimplifiedFn = (s) => s) {
  const t = normalizeForMatch(rawTerm, toSimplifiedFn);
  if (!t) return false;
  // Pure ASCII terms MUST match on word boundaries so "triste" != "tristes",
  // "blondie" != "itty_bitty_blondie", "iu" != "stadium", "oh" != "john".
  if (/^[a-z0-9\s]+$/.test(t)) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(t)}(?:$|[^a-z0-9])`).test(haystackNorm);
  }
  return haystackNorm.includes(t);
}

/** Looks up bidirectional built-in artist aliases for a query or artist name. */
export function lookupBuiltinArtistAliases(text, toSimplifiedFn = (s) => s) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const norm = normalizeForMatch(raw, toSimplifiedFn);
  const simp = toSimplifiedFn(raw).toLowerCase();
  const out = new Set();

  for (const group of BUILTIN_ARTIST_ALIAS_GROUPS) {
    let matched = false;
    for (const alias of group) {
      const aNorm = normalizeForMatch(alias, toSimplifiedFn);
      const aSimp = toSimplifiedFn(alias).toLowerCase();
      if (!aNorm) continue;
      if (
        norm === aNorm ||
        simp === aSimp ||
        (aNorm.length >= 2 && containsTermStrict(norm, aNorm, toSimplifiedFn)) ||
        (aSimp.length === 1 && /[\u4e00-\u9fff]/.test(aSimp) && (simp === aSimp || simp.startsWith(`${aSimp} `)))
      ) {
        matched = true;
        break;
      }
    }
    if (matched) {
      for (const alias of group) {
        if (alias.toLowerCase() !== raw.toLowerCase()) out.add(alias);
      }
    }
  }
  return [...out];
}

/** Looks up built-in cross-script title aliases embedded in a query. */
export function lookupBuiltinTitleAliases(text, toSimplifiedFn = (s) => s) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const norm = normalizeForMatch(raw, toSimplifiedFn);
  const out = new Set();
  for (const group of BUILTIN_TITLE_ALIAS_GROUPS) {
    const matched = group.some((t) => containsTermStrict(norm, t, toSimplifiedFn));
    if (matched) {
      for (const t of group) {
        if (!containsTermStrict(norm, t, toSimplifiedFn)) out.add(t);
      }
    }
  }
  return [...out];
}

export function isKaraokeOrTributeMetadata(text) {
  return KARAOKE_PUBLISHER_RE.test(String(text ?? ''));
}

export function queryAllowsDerivative(userQuery) {
  return EXPLICIT_DERIVATIVE_QUERY_RE.test(String(userQuery ?? ''));
}

export function isCoverOrDerivativeTrack(track, { userQuery = '' } = {}) {
  if (queryAllowsDerivative(userQuery)) return false;
  let decodedUrl = String(track.audioUrl ?? '');
  try { decodedUrl = decodeURIComponent(decodedUrl); } catch { /* ignore */ }
  // Replace underscores with spaces so word-boundary regexes catch `_Rmx_`, `_Remix_`, `_Cover_`!
  const combined = `${track.title ?? ''} ${track.artist ?? ''} ${track.album ?? ''} ${decodedUrl}`.replace(/_/g, ' ');
  if (COVER_DERIVATIVE_RE.test(combined)) return true;
  if (KARAOKE_PUBLISHER_RE.test(combined)) return true;
  // Detect standalone "demo" / "sax" instrumental covers in upload titles
  if (/(?:\[[^\]]*\bdemo\b[^\]]*\]|\bsax\s*\.?\s*$)/i.test(String(track.title ?? '').replace(/_/g, ' '))) {
    return true;
  }
  // Detect mashup "Artist A vs Artist B" when user didn't query "vs"
  if (!/\bvs\.?\b/i.test(userQuery) && /\bvs\.?\b/i.test(String(track.title ?? ''))) {
    return true;
  }
  return false;
}

/**
 * Normalizes HearThis / Audius / Archive uploads where `artist` is an uploader
 * handle (e.g. `Keanu Bambridge`, `1theK`, `Veson Tang`) and `title` has
 * `"Real Artist - Song Title"` format, while preserving genuine original credits.
 */
export function normalizeUploaderTrack(track, { userQuery = '', toSimplifiedFn = (s) => s } = {}) {
  if (!track || typeof track !== 'object') return track;
  const rawTitle = String(track.title ?? '').trim();
  const rawArtist = String(track.artist ?? '').trim();
  if (!rawTitle) return track;

  // Never rewrite if it looks like a cover/remix/DJ set
  if (isCoverOrDerivativeTrack(track, { userQuery })) return track;

  const src = String(track.sourceName ?? '').toLowerCase();
  const isUploadHost =
    src.includes('hearthis') ||
    src.includes('audius') ||
    src.includes('archive') ||
    src.includes('seed catalog') ||
    src.includes('wikimedia');
  if (!isUploadHost) return track;

  // Pattern 1: `[MV] ZICO(지코) _ Any song(아무노래)` or `Artist - Song`
  const mvMatch = /^\[(?:MV|Audio|Official)\]\s*([^_\-–—]{2,40})\s*[_-]\s*(.+)$/i.exec(rawTitle);
  if (mvMatch) {
    const parsedArtist = mvMatch[1].trim();
    const parsedTitle = mvMatch[2].trim();
    if (parsedArtist && parsedTitle) {
      return { ...track, artist: parsedArtist, title: parsedTitle, uploader: rawArtist };
    }
  }

  // If `rawArtist` ALREADY matches the queried artist (or its built-in alias), NEVER overwrite it!
  const rawArtistNorm = normalizeForMatch(rawArtist, toSimplifiedFn);
  const queryNormCheck = normalizeForMatch(userQuery, toSimplifiedFn);
  const queryArtistAliases = lookupBuiltinArtistAliases(userQuery, toSimplifiedFn);
  if (
    rawArtistNorm &&
    !GENERIC_ARTISTS.has(rawArtistNorm) &&
    (containsTermStrict(queryNormCheck, rawArtistNorm, toSimplifiedFn) ||
      queryArtistAliases.some((a) => containsTermStrict(rawArtistNorm, a, toSimplifiedFn)))
  ) {
    return track;
  }

  // Pattern 2: `Artist - Song Title` where `rawArtist` is an uploader handle (not matching the query)
  // and `left` is the real artist (not a track number and not the song title in a `Song - Artist` pair)
  const dashMatch = /^([^–—\-]{2,45})\s+[-–—]\s+(.{2,})$/.exec(rawTitle);
  if (dashMatch) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    const leftNorm = normalizeForMatch(left, toSimplifiedFn);
    const rightNorm = normalizeForMatch(right, toSimplifiedFn);
    const artistNorm = rawArtistNorm;
    const queryNorm = queryNormCheck;
    const leftMatchesQuery =
      leftNorm.length >= 2 &&
      !/^\d+$/.test(leftNorm) &&
      (containsTermStrict(queryNorm, leftNorm, toSimplifiedFn) ||
        queryArtistAliases.some((a) => containsTermStrict(leftNorm, a, toSimplifiedFn)));
    const rightLooksLikeArtist =
      rightNorm.length >= 2 &&
      (queryArtistAliases.some((a) => containsTermStrict(rightNorm, a, toSimplifiedFn)) ||
        (artistNorm && containsTermStrict(rightNorm, artistNorm, toSimplifiedFn)));
    const artistIsDifferent =
      !artistNorm ||
      GENERIC_ARTISTS.has(artistNorm) ||
      (!containsTermStrict(artistNorm, leftNorm, toSimplifiedFn) && leftMatchesQuery);
    // Avoid rewriting when `left` is the uploader featuring the target artist (e.g. "Stormski featuring Wilson Phillips")
    const leftIsOtherFeaturing = /\b(?:feat|ft|featuring)\b/i.test(left) && artistNorm && containsTermStrict(leftNorm, artistNorm, toSimplifiedFn);
    if (artistIsDifferent && !leftIsOtherFeaturing && leftMatchesQuery && !rightLooksLikeArtist) {
      return { ...track, artist: left, title: right, uploader: rawArtist };
    }
    if (rightLooksLikeArtist && leftMatchesQuery && (!artistNorm || GENERIC_ARTISTS.has(artistNorm) || !containsTermStrict(artistNorm, rightNorm, toSimplifiedFn))) {
      return { ...track, artist: right, title: left, uploader: rawArtist };
    }
  }

  // Pattern 3: `Song Title / Artist` or `Song Title _ Artist` (common on Korean/Japanese Archive uploads,
  // e.g. `15.창밖의 여자 / 조용필` uploaded by `포에버뮤직카페 김현우`)
  const trailingArtistMatch = /^(.{2,}?)\s*[/|_]\s*([^/|_]{1,40})$/.exec(rawTitle);
  if (trailingArtistMatch) {
    const songPart = trailingArtistMatch[1].trim();
    const artPart = trailingArtistMatch[2].trim();
    const artPartNorm = normalizeForMatch(artPart, toSimplifiedFn);
    const artistNorm = normalizeForMatch(rawArtist, toSimplifiedFn);
    const queryNorm = normalizeForMatch(userQuery, toSimplifiedFn);
    const artMatchesQuery =
      artPartNorm.length >= 1 &&
      !/^\d+$/.test(artPartNorm) &&
      (containsTermStrict(queryNorm, artPartNorm, toSimplifiedFn) ||
        lookupBuiltinArtistAliases(userQuery, toSimplifiedFn).some((a) =>
          containsTermStrict(artPartNorm, a, toSimplifiedFn),
        ));
    if (artMatchesQuery && (!artistNorm || !containsTermStrict(artistNorm, artPartNorm, toSimplifiedFn))) {
      return { ...track, artist: artPart, title: songPart, uploader: rawArtist };
    }
  }

  return track;
}

/**
 * Splits a query into structured artist / title / album hints for intent-aware
 * search expansion and relevance scoring.
 */
export function parseQueryEntities(rawQuery, intent = 'song', { toSimplifiedFn = (s) => s } = {}) {
  const cleaned = String(rawQuery ?? '').trim().replace(/\s+/g, ' ');
  const norm = normalizeForMatch(cleaned, toSimplifiedFn);
  const builtinArtists = lookupBuiltinArtistAliases(cleaned, toSimplifiedFn);
  const builtinTitles = lookupBuiltinTitleAliases(cleaned, toSimplifiedFn);

  if (intent === 'artist') {
    const collabParts = cleaned
      .split(/\s+(?:and|featuring|feat\.?|ft\.?|&|x)\s+/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    return {
      intent: 'artist',
      rawQuery: cleaned,
      detectedArtist: cleaned,
      collabArtists: collabParts.length >= 2 ? collabParts : [],
      detectedTitle: '',
      detectedAlbum: '',
      artistAliases: builtinArtists,
      titleAliases: [],
    };
  }

  // Try matching a known artist prefix from BUILTIN_ARTIST_ALIAS_GROUPS first
  let detectedArtist = '';
  let remainder = '';
  let artistSplitAmbiguous = false;
  for (const group of BUILTIN_ARTIST_ALIAS_GROUPS) {
    for (const name of group) {
      const nLow = toSimplifiedFn(name).toLowerCase();
      const qLow = toSimplifiedFn(cleaned).toLowerCase();
      if (qLow.startsWith(`${nLow} `) && qLow.length > nLow.length + 1) {
        if (name.length > detectedArtist.length) {
          detectedArtist = cleaned.slice(0, name.length).trim();
          remainder = cleaned.slice(name.length).trim();
        }
      }
    }
  }

  // Handle collaboration prefix like "Karol G and Nicki Minaj Tusa" or "Santana featuring Rob Thomas Smooth"
  if (!detectedArtist) {
    const collabRe = /^(.+?\s+(?:and|featuring|feat\.?|ft\.?)\s+[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+)?)\s+(.+)$/;
    const cm = collabRe.exec(cleaned);
    if (cm) {
      detectedArtist = cm[1].trim();
      remainder = cm[2].trim();
    }
  }

  // Handle explicit "Artist - Title" separator
  if (!detectedArtist) {
    const sep = /^(.+?)\s+[-–—]\s+(.+)$/.exec(cleaned);
    if (sep && sep[1].trim().length >= 2 && sep[2].trim().length >= 2) {
      detectedArtist = sep[1].trim();
      remainder = sep[2].trim();
    }
  }

  // Handle CJK/Kana/Hangul + Latin or whitespace split (e.g. "陳奕迅 陀飛輪", "Dear Jane 銀河修理員", "YOASOBI 夜に駆ける")
  if (!detectedArtist) {
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length === 2) {
      detectedArtist = words[0];
      remainder = words[1];
    } else if (words.length >= 3) {
      // Check repeated first word (e.g. "Beyond Beyond The Legend", "José José El Triste", "Wilson Phillips Wilson Phillips")
      if (words[0].toLowerCase() === words[1].toLowerCase() && words.length >= 3) {
        if (intent === 'album' && words.length >= 3) {
          // Could be "Beyond Beyond The Legend" (artist="Beyond") or "José José El Príncipe" (artist="José José")
          const twoWord = `${words[0]} ${words[1]}`;
          if (words[0].length <= 5 && words.length >= 4 && !/^(beyond)$/i.test(words[0])) {
            detectedArtist = twoWord;
            remainder = words.slice(2).join(' ');
          } else {
            detectedArtist = words[0];
            remainder = words.slice(1).join(' ');
          }
        } else {
          detectedArtist = `${words[0]} ${words[1]}`;
          remainder = words.slice(2).join(' ');
        }
      } else if (
        words.length >= 4 &&
        words[0].toLowerCase() === words[2].toLowerCase() &&
        words[1].toLowerCase() === words[3].toLowerCase()
      ) {
        // Self-titled 2-word artist album: "Wilson Phillips Wilson Phillips"
        detectedArtist = `${words[0]} ${words[1]}`;
        remainder = words.slice(2).join(' ');
      } else if (/^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+$/.test(words[0])) {
        // Leading CJK/Kana/Hangul single-token artist ("陳奕迅 Time Flies", "嵐 To be free", "조용필 창밖의 여자")
        // Special case for Korean 2-word group "서태지와 아이들 ..."
        if (words[0].endsWith('와') || words[0].endsWith('과')) {
          detectedArtist = `${words[0]} ${words[1]}`;
          remainder = words.slice(2).join(' ');
        } else {
          detectedArtist = words[0];
          remainder = words.slice(1).join(' ');
        }
      } else if (
        /^[A-Za-z0-9.'-]+$/.test(words[0]) &&
        /^[A-Za-z0-9.'-]+$/.test(words[1]) &&
        words[2] &&
        /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(words[2])
      ) {
        // Leading 2-word English artist + CJK title ("Dear Jane 銀河修理員")
        detectedArtist = `${words[0]} ${words[1]}`;
        remainder = words.slice(2).join(' ');
      } else if (
        /^(?:the|a|an|la|el|los|las|le|les|dear|dr\.?|mr\.?|mrs\.?|ms\.?|dj|mc|lil|big)$/i.test(words[0])
      ) {
        // Multi-word band starting with article/honorific ("The Weeknd Blinding Lights", "La Original Banda el Limón Al Menos")
        if (/^la$/i.test(words[0]) && words.length >= 6 && /banda/i.test(words.slice(0, 5).join(' '))) {
          detectedArtist = words.slice(0, 5).join(' ');
          remainder = words.slice(5).join(' ');
        } else {
          detectedArtist = `${words[0]} ${words[1]}`;
          remainder = words.slice(2).join(' ');
        }
      } else if (words.length === 3) {
        // Ambiguous 3-word query: could be "Blondie Call Me" (1+2) or "Faith Hill Breathe" (2+1).
        // Mark ambiguous so scorer accepts either 1-word or 2-word artist prefix when all tokens match!
        artistSplitAmbiguous = true;
        detectedArtist = `${words[0]} ${words[1]}`;
        remainder = words[2];
      } else {
        // Default 2-word artist ("Luis Miguel 20 Años", "Gilberto Santa Rosa ...", "Wilson Phillips Hold On")
        artistSplitAmbiguous = true;
        detectedArtist = `${words[0]} ${words[1]}`;
        remainder = words.slice(2).join(' ');
      }
    }
  }

  const collabParts = detectedArtist
    .split(/\s+(?:and|featuring|feat\.?|ft\.?|&|x)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  return {
    intent,
    rawQuery: cleaned,
    detectedArtist,
    artistSplitAmbiguous,
    collabArtists: collabParts.length >= 2 ? collabParts : [],
    detectedTitle: intent === 'song' ? remainder : '',
    detectedAlbum: intent === 'album' ? remainder : '',
    artistAliases: [
      ...new Set([
        ...builtinArtists,
        ...(detectedArtist ? lookupBuiltinArtistAliases(detectedArtist, toSimplifiedFn) : []),
      ]),
    ],
    titleAliases: builtinTitles,
  };
}

function isConcreteOtherArtist(trackArtist, artistNeedles, toSimplifiedFn) {
  const aNorm = normalizeForMatch(trackArtist, toSimplifiedFn);
  if (!aNorm || GENERIC_ARTISTS.has(aNorm)) return false;
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(trackArtist ?? '').trim())) return false;
  return !artistNeedles.some((n) => containsTermStrict(aNorm, n, toSimplifiedFn));
}

function titleHasOtherArtistPrefix(trackTitle, artistNeedles, toSimplifiedFn) {
  const m = /^([^–—\-]{2,35})\s*[-–—]\s*\S/.exec(String(trackTitle ?? '').trim());
  if (!m) return false;
  const prefix = normalizeForMatch(m[1], toSimplifiedFn);
  if (!prefix || /^\d+$/.test(prefix) || GENERIC_ARTISTS.has(prefix)) return false;
  return !artistNeedles.some((n) => containsTermStrict(prefix, n, toSimplifiedFn));
}

/**
 * Dual-axis Track Quality & Relevance Evaluator (ported & hardened from MZBox v1).
 *
 * context: {
 *   query, intent, detectedArtist, collabArtists, detectedTitle, detectedAlbum,
 *   aliases, titleAliases, expandedTrackTitles, allowPreviews, allowCovers,
 *   toSimplifiedFn, isNonMusicFn
 * }
 */
export function scoreTrackForIntent(track, context) {
  const {
    query = '',
    intent = 'song',
    detectedArtist = '',
    artistSplitAmbiguous = false,
    collabArtists = [],
    detectedTitle = '',
    detectedAlbum = '',
    aliases = [],
    titleAliases = [],
    expandedTrackTitles = [],
    allowPreviews = false,
    allowCovers = false,
    toSimplifiedFn = (s) => s,
    isNonMusicFn = () => false,
  } = context || {};

  const isRadio = Boolean(track.isRadio);
  const reasons = [];

  // 1. Hard Non-Music & Cover/Derivative Gate
  if (isNonMusicFn(track, { userQuery: query })) {
    return { accepted: false, relevance: 0, reliability: 0, score: 0, reasons: ['non_music'] };
  }
  if (!isRadio && !allowCovers && isCoverOrDerivativeTrack(track, { userQuery: query })) {
    return { accepted: false, relevance: 0, reliability: 0, score: 0, reasons: ['cover_or_derivative'] };
  }

  // 2. Completeness Gate (no 30s previews / tiny ringtones; no 30m LP rips for single-song queries)
  if (!isRadio && !allowPreviews) {
    if (typeof track.durationMs === 'number' && track.durationMs > 0 && track.durationMs < 60000) {
      return { accepted: false, relevance: 0, reliability: 10, score: 0, reasons: ['short_duration'] };
    }
    if (typeof track.fileSizeBytes === 'number' && track.fileSizeBytes > 0 && track.fileSizeBytes < 650000) {
      return { accepted: false, relevance: 0, reliability: 10, score: 0, reasons: ['tiny_file'] };
    }
    if (
      intent === 'song' &&
      typeof track.durationMs === 'number' &&
      track.durationMs > 15 * 60 * 1000 &&
      !queryAllowsDerivative(query)
    ) {
      return { accepted: false, relevance: 0, reliability: 20, score: 0, reasons: ['oversized_lp_or_mix'] };
    }
  }

  let decodedUrl = String(track.audioUrl ?? '');
  try { decodedUrl = decodeURIComponent(decodedUrl); } catch { /* ignore */ }
  let decodedPage = String(track.sourcePageUrl ?? '');
  try { decodedPage = decodeURIComponent(decodedPage); } catch { /* ignore */ }

  const titleNorm = normalizeForMatch(track.title, toSimplifiedFn);
  const artistNorm = normalizeForMatch(track.artist, toSimplifiedFn);
  const albumNorm = normalizeForMatch(track.album, toSimplifiedFn);
  const urlNorm = normalizeForMatch(decodedUrl, toSimplifiedFn);
  const pageNorm = normalizeForMatch(decodedPage, toSimplifiedFn);
  const extraNorm = normalizeForMatch(track._archiveContext || '', toSimplifiedFn);
  const taHay = `${titleNorm} ${artistNorm}`;
  // IMPORTANT: Keep song title matching strictly to track title + audioUrl (NEVER album description `extraNorm`,
  // otherwise other tracks in a 20-track compilation album false-match the queried song title!).
  const titleCheckHay = `${titleNorm} ${urlNorm}`;
  const fullHay = `${titleNorm} ${artistNorm} ${albumNorm} ${urlNorm} ${pageNorm} ${extraNorm}`;

  // Radio / genre queries rely on loose topic/tag matching
  if (intent === 'radio' || intent === 'genre') {
    const qTokens = smartTokenize(query, toSimplifiedFn);
    let hits = 0;
    for (const t of qTokens) {
      if (containsTermStrict(fullHay, t, toSimplifiedFn)) hits++;
    }
    const rel = isRadio ? 75 + hits * 10 : Math.min(100, 45 + hits * 20);
    return { accepted: true, relevance: rel, reliability: 80, score: rel * 10, reasons };
  }

  // Build artist needles (strictly normalized, including collaborations & verified aliases)
  const artistNeedles = [
    ...new Set(
      [
        detectedArtist,
        ...collabArtists,
        ...aliases,
      ]
        .map((s) => normalizeForMatch(s, toSimplifiedFn))
        .filter((s) => s.length >= 1 && (s.length >= 2 || /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(s))),
    ),
  ];

  // Also allow shortened multi-word artist core (e.g. "La Original Banda el Limón" -> "banda el limon")
  for (const an of [...artistNeedles]) {
    const m = /(?:^|\s)(banda\s+el\s+\w+)/i.exec(an);
    if (m && !artistNeedles.includes(m[1])) artistNeedles.push(m[1]);
  }

  const artistInArtist = artistNeedles.some((n) => containsTermStrict(artistNorm, n, toSimplifiedFn));
  const artistInTitle = artistNeedles.some((n) => containsTermStrict(titleNorm, n, toSimplifiedFn));
  const artistInAlbumOrUrl = artistNeedles.some((n) => containsTermStrict(`${albumNorm} ${urlNorm} ${pageNorm} ${extraNorm}`, n, toSimplifiedFn));
  const concreteOther = artistNeedles.length > 0 && isConcreteOtherArtist(track.artist, artistNeedles, toSimplifiedFn);
  const otherPrefixInTitle = artistNeedles.length > 0 && !artistInTitle && titleHasOtherArtistPrefix(track.title, artistNeedles, toSimplifiedFn);

  let relevance = 0;
  let accepted = false;

  if (intent === 'artist') {
    if (artistInArtist) {
      relevance = 96;
      accepted = true;
      reasons.push('artist_exact');
    } else if (artistInTitle && !concreteOther) {
      relevance = 82;
      accepted = true;
      reasons.push('artist_in_title');
    } else if (artistInAlbumOrUrl && !concreteOther && !otherPrefixInTitle) {
      relevance = 68;
      accepted = true;
      reasons.push('artist_in_folder_clean');
    } else {
      reasons.push(concreteOther || otherPrefixInTitle ? 'wrong_artist' : 'artist_not_matched');
      return { accepted: false, relevance: 10, reliability: 50, score: 0, reasons };
    }
  } else if (intent === 'album') {
    const albumNormTarget = normalizeForMatch(detectedAlbum, toSimplifiedFn);
    const albumTokens = smartTokenize(detectedAlbum, toSimplifiedFn);
    const albumMatched =
      (albumNormTarget.length >= 2 && containsTermStrict(fullHay, albumNormTarget, toSimplifiedFn)) ||
      (albumTokens.length >= 2 && albumTokens.every((tok) => containsTermStrict(fullHay, tok, toSimplifiedFn)));

    const expandedHit = expandedTrackTitles.some((et) => {
      const etNorm = normalizeForMatch(et, toSimplifiedFn);
      return etNorm.length >= 2 && containsTermStrict(titleNorm, etNorm, toSimplifiedFn);
    });

    const artistMatched =
      artistInArtist ||
      (artistInTitle && !concreteOther) ||
      (artistInAlbumOrUrl && !concreteOther && !otherPrefixInTitle);

    if (concreteOther && !artistInArtist) {
      return { accepted: false, relevance: 0, reliability: 50, score: 0, reasons: ['wrong_artist_for_album'] };
    }
    if (artistMatched && (albumMatched || expandedHit)) {
      relevance = artistInArtist ? 98 : 86;
      accepted = true;
      reasons.push(albumMatched ? 'album_and_artist_matched' : 'album_tracklist_matched');
    } else if (artistMatched) {
      relevance = artistInArtist ? 82 : 68;
      accepted = true;
      reasons.push('album_artist_catalog_matched');
    } else {
      return { accepted: false, relevance: 0, reliability: 50, score: 0, reasons: ['album_not_matched'] };
    }
  } else {
    // intent === 'song' (or 'lyrics' / 'auto')
    const qTokens = smartTokenize(query, toSimplifiedFn);
    const titleTokens = smartTokenize(detectedTitle, toSimplifiedFn);
    const artistTokens = smartTokenize(detectedArtist, toSimplifiedFn);

    // Check song title match (native OR cross-script alias) strictly against titleCheckHay (title + filename URL).
    // For short titles with articles like "El Triste" (only 1 non-stopword token), require
    // the full phrase "el triste" so random songs containing "triste" don't false-match!
    const cleanExpectedTitle = normalizeForMatch(detectedTitle, toSimplifiedFn);
    const titleRawWords = cleanExpectedTitle.split(/\s+/).filter(Boolean);
    let titleMatched = false;
    if (cleanExpectedTitle && containsTermStrict(titleCheckHay, cleanExpectedTitle, toSimplifiedFn)) {
      titleMatched = true;
    } else if (
      titleTokens.length >= 2 &&
      titleTokens.every((t) => containsTermStrict(titleCheckHay, t, toSimplifiedFn))
    ) {
      titleMatched = true;
    } else if (
      titleRawWords.length === 1 &&
      titleTokens.length === 1 &&
      containsTermStrict(titleCheckHay, titleTokens[0], toSimplifiedFn)
    ) {
      titleMatched = true;
    } else if (
      titleAliases.some((ta) => {
        const tan = normalizeForMatch(ta, toSimplifiedFn);
        if (!tan) return false;
        if (containsTermStrict(titleCheckHay, tan, toSimplifiedFn)) return true;
        const toks = smartTokenize(ta, toSimplifiedFn);
        return toks.length >= 2 && toks.every((t) => containsTermStrict(titleCheckHay, t, toSimplifiedFn));
      })
    ) {
      titleMatched = true;
    }

    // Check artist match: for repeated-word artist names ("José José"), require full phrase match
    // rather than letting single "Jose" match twice!
    const hasDuplicateArtistWord = artistTokens.length >= 2 && new Set(artistTokens).size < artistTokens.length;
    const artistMatched =
      artistInArtist ||
      artistInTitle ||
      artistInAlbumOrUrl ||
      (!hasDuplicateArtistWord &&
        artistTokens.length >= 1 &&
        artistTokens.every((t) => containsTermStrict(fullHay, t, toSimplifiedFn)));

    // Also handle full-query cross-script alias match (e.g. "Seotaiji and Boys I Know" or "YOASOBI Yoru ni kakeru"):
    // MUST contain >= 2 distinct tokens (artist + title) and NOT merely be an artist-only alias!
    let fullQueryAliasHit = false;
    const artistAliasSet = new Set(artistNeedles);
    for (const rawAlias of [...aliases, ...titleAliases]) {
      const aNorm = normalizeForMatch(rawAlias, toSimplifiedFn);
      if (aNorm.length < 4) continue;
      if (artistAliasSet.has(aNorm)) continue; // Never pass a song search on artist alias alone!
      const aToks = smartTokenize(rawAlias, toSimplifiedFn);
      if (aToks.length < 2) continue;
      const nonArtistToks = aToks.filter((t) => !artistNeedles.some((an) => containsTermStrict(an, t, toSimplifiedFn)));
      if (nonArtistToks.length === 0) continue;
      const titlePartHits = nonArtistToks.every((t) => containsTermStrict(titleCheckHay, t, toSimplifiedFn));
      if (titlePartHits && (containsTermStrict(fullHay, aNorm, toSimplifiedFn) || aToks.every((t) => containsTermStrict(taHay, t, toSimplifiedFn)))) {
        fullQueryAliasHit = true;
        break;
      }
    }

    // Fallback when entity split was uncertain (e.g. "Blondie Call Me" heuristically split as "Blondie Call" + "Me"):
    // Check if ALL core query tokens hit in track title/artist/url (NOT album description) AND track.artist matches a prefix!
    const qNormFull = normalizeForMatch(query, toSimplifiedFn);
    const trackOwnHay = `${titleNorm} ${artistNorm} ${urlNorm}`;
    const allQueryTokensHit =
      qTokens.length >= 2 && qTokens.every((t) => containsTermStrict(trackOwnHay, t, toSimplifiedFn));
    const artistIsQueryPrefix =
      artistSplitAmbiguous &&
      artistNorm.length >= 2 &&
      (qNormFull.startsWith(`${artistNorm} `) || containsTermStrict(qNormFull, artistNorm, toSimplifiedFn));
    const effectiveConcreteOther = concreteOther && !artistIsQueryPrefix;

    // Mixed CJK + ASCII song guard: e.g. "Dear Jane 銀河修理員" must match CJK title or its official EN title alias
    const cjkQTokens = qTokens.filter((t) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(t));
    const asciiQTokens = qTokens.filter((t) => /^[a-z0-9]+$/.test(t));
    if (cjkQTokens.length > 0 && asciiQTokens.length > 0) {
      const anyCjkHit = cjkQTokens.some((t) => containsTermStrict(fullHay, t, toSimplifiedFn));
      const anyTitleAliasHit = titleAliases.some((ta) => containsTermStrict(taHay, ta, toSimplifiedFn));
      if (!anyCjkHit && !anyTitleAliasHit && !fullQueryAliasHit) {
        return { accepted: false, relevance: 25, reliability: 50, score: 0, reasons: ['mixed_cjk_title_missed'] };
      }
    }

    if (effectiveConcreteOther && !artistInTitle && !artistInAlbumOrUrl && !allQueryTokensHit) {
      return { accepted: false, relevance: 15, reliability: 50, score: 0, reasons: ['wrong_artist_for_song'] };
    }

    if (titleMatched && artistMatched && !effectiveConcreteOther) {
      relevance = 96;
      accepted = true;
      reasons.push('song_and_artist_matched');
    } else if (allQueryTokensHit && !effectiveConcreteOther && (artistMatched || artistIsQueryPrefix || !concreteOther)) {
      relevance = 92;
      accepted = true;
      reasons.push('all_query_tokens_matched');
    } else if (fullQueryAliasHit && !effectiveConcreteOther) {
      relevance = 88;
      accepted = true;
      reasons.push('cross_script_alias_matched');
    } else if (titleMatched && artistNeedles.length === 0) {
      relevance = 84;
      accepted = true;
      reasons.push('title_only_query_matched');
    } else {
      return { accepted: false, relevance: 20, reliability: 50, score: 0, reasons: ['song_relevance_failed'] };
    }
  }

  // Bonus for direct title+artist match vs URL-only match
  if (artistInArtist) relevance += 4;
  if (detectedTitle && containsTermStrict(titleNorm, detectedTitle, toSimplifiedFn)) relevance += 4;

  // Completeness / file-size / duration reliability score
  let reliability = 65;
  if (track.verifiedPlayable) reliability += 12;
  const bytes = track.fileSizeBytes ?? 0;
  if (bytes > 0) {
    const mb = bytes / (1024 * 1024);
    if (mb >= 1.5 && mb <= 18) reliability += 15;
    else if (mb > 18 && mb <= 65) reliability += 10;
    else if (mb >= 0.8 && mb < 1.5) reliability += 4;
  }
  if (typeof track.durationMs === 'number' && track.durationMs >= 90000 && track.durationMs <= 600000) {
    reliability += 8;
  } else if (typeof track.durationMs === 'number' && track.durationMs > 900000) {
    // Deprioritize long full-LP vinyl rips below normal single tracks!
    reliability -= 18;
  }

  const lowUrl = `${track.audioUrl ?? ''} ${track.contentType ?? ''}`.toLowerCase();
  const fmtBonus = lowUrl.includes('.flac')
    ? 10
    : lowUrl.includes('.m4a') || lowUrl.includes('.aac')
      ? 6
      : lowUrl.includes('.mp3')
        ? 5
        : 2;

  // Prefer non-uploader/direct original artist match over upload platforms with vague metadata
  const seedBonus = track.fromSeed ? 6 : 0;

  return {
    accepted,
    relevance: Math.min(100, relevance),
    reliability: Math.max(0, Math.min(100, reliability)),
    score: relevance * 12 + reliability * 2 + fmtBonus + seedBonus,
    reasons,
  };
}
