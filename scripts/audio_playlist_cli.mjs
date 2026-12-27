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
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

import {
  DEFAULT_CONFIG_PATH,
  WEBDAV_PRESETS,
  buildWebdavAuthHeader,
  deriveWebdavSharedRoot,
  detectCloudTargets,
  encodeDropboxHeaderArg,
  listWebdavFolder,
  loadCloudConfig,
  readWebdavText,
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

import {
  DEFAULT_SEARXNG_CONTAINER,
  DEFAULT_SEARXNG_PORT,
  discoverPublicSearxngInstances,
  ensureLocalSearxng,
  ensureSearchBackendWithFallback,
  getLocalSearxngStatus,
  saveSearchConfig,
  stopLocalSearxng,
} from './searxng_manager.mjs';

import {
  containsTermStrict,
  isCoverOrDerivativeTrack,
  isKaraokeOrTributeMetadata,
  isUnplayableWebHost,
  lookupBuiltinArtistAliases,
  lookupBuiltinTitleAliases,
  normalizeForMatch,
  normalizeUploaderTrack,
  parseQueryEntities,
  queryAllowsDerivative,
  scoreTrackForIntent,
  smartTokenize,
} from './search_intelligence.mjs';

export {
  containsTermStrict,
  isCoverOrDerivativeTrack,
  isKaraokeOrTributeMetadata,
  isUnplayableWebHost,
  lookupBuiltinArtistAliases,
  lookupBuiltinTitleAliases,
  normalizeForMatch,
  normalizeUploaderTrack,
  parseQueryEntities,
  queryAllowsDerivative,
  scoreTrackForIntent,
  smartTokenize,
};

export {
  DEFAULT_SEARXNG_CONTAINER,
  DEFAULT_SEARXNG_PORT,
  discoverPublicSearxngInstances,
  ensureLocalSearxng,
  ensureSearchBackendWithFallback,
  getLocalSearxngStatus,
  saveSearchConfig,
  stopLocalSearxng,
};

export {
  DEFAULT_CONFIG_PATH,
  WEBDAV_PRESETS,
  buildWebdavAuthHeader,
  deriveWebdavSharedRoot,
  detectCloudTargets,
  encodeDropboxHeaderArg,
  listWebdavFolder,
  loadCloudConfig,
  readWebdavText,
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

// Traditional -> Simplified CJK normalizer covering Mandopop/Cantopop/HK/TW
// artist names, song titles, and 100% of Traditional CJK chars in seed_catalog.
const TRAD_TO_SIMP_MAP = {
  // Core music & Chinese pop vocabulary
  愛: '爱', 隊: '队', 飛: '飞', 從: '从', 讓: '让', 傷: '伤',
  為: '为', 夢: '梦', 遠: '远', 屬: '属', 於: '于', 蘇: '苏',
  吳: '吴', 陳: '陈', 張: '张', 劉: '刘', 黃: '黄', 楊: '杨',
  趙: '赵', 孫: '孙', 鄭: '郑', 謝: '谢', 鄧: '邓', 許: '许',
  韓: '韩', 馮: '冯', 葉: '叶', 盧: '卢', 蕭: '萧', 國: '国',
  樂: '乐', 聲: '声', 風: '风', 雲: '云', 戀: '恋', 聽: '听',
  說: '说', 誰: '谁', 這: '这', 裡: '里', 裏: '里', 麼: '么',
  時: '时', 間: '间', 過: '过', 來: '来', 給: '给', 點: '点',
  開: '开', 關: '关', 動: '动', 經: '经', 覺: '觉', 歡: '欢',
  歲: '岁', 雙: '双', 獨: '独', 離: '离', 難: '难', 願: '愿',
  擁: '拥', 淚: '泪', 紅: '红', 藍: '蓝', 綠: '绿', 燈: '灯',
  閃: '闪', 燦: '灿', 爛: '烂', 遙: '遥', 遊: '游', 個: '个',
  著: '着', 邊: '边', 無: '无', 盡: '尽', 頭: '头', 會: '会',
  見: '见', 與: '与', 寫: '写', 畫: '画', 場: '场', 記: '记',
  憶: '忆', 溫: '温', 總: '总', 對: '对', 錯: '错', 還: '还',
  樣: '样', 氣: '气', 陽: '阳', 陰: '阴', 電: '电', 視: '视',
  話: '话', 語: '语', 詩: '诗', 詞: '词', 調: '调', 專: '专',
  輯: '辑', 選: '选', 紀: '纪', 純: '纯', 鋼: '钢', 華: '华',
  龍: '龙', 鳳: '凤', 傳: '传', 東: '东', 萬: '万', 億: '亿',
  隻: '只', 鳥: '鸟', 魚: '鱼', 馬: '马', 車: '车', 門: '门',
  問: '问', 題: '题', 結: '结', 終: '终', 線: '线', 網: '网',
  絡: '络', 銀: '银', 鐵: '铁', 鏡: '镜', 鐘: '钟', 長: '长',
  親: '亲', 買: '买', 賣: '卖', 貝: '贝', 寶: '宝', 實: '实',
  現: '现', 當: '当', 發: '发', 變: '变', 轉: '转', 輕: '轻',
  載: '载', 運: '运', 達: '达', 進: '进', 連: '连', 遺: '遗',
  顏: '颜', 飄: '飘', 飲: '饮', 飯: '饭', 驚: '惊', 體: '体',
  鬧: '闹', 鬱: '郁', 鮮: '鲜', 鳴: '鸣', 麗: '丽', 齊: '齐',
  齡: '龄', 傑: '杰', 倫: '伦', 榮: '荣', 學: '学', 鋒: '锋',
  輝: '辉',
  // Extended Cantopop/Mandopop chart characters
  灑: '洒', 輪: '轮', 員: '员', 儀: '仪', 譚: '谭', 詠: '咏',
  羅: '罗', 區: '区', 慣: '惯', 餘: '余', 灘: '滩', 劇: '剧',
  殘: '残', 粵: '粤', 廣: '广', 島: '岛', 灣: '湾', 臺: '台',
  檯: '台', 颱: '台', 歷: '历', 聖: '圣', 報: '报', 壞: '坏',
  夠: '够', 奪: '夺', 奮: '奋', 寧: '宁', 寬: '宽', 尋: '寻',
  導: '导', 將: '将', 層: '层', 嶺: '岭', 帥: '帅', 師: '师',
  帶: '带', 幫: '帮', 幹: '干', 幾: '几', 廳: '厅', 彈: '弹',
  強: '强', 錄: '录', 歸: '归', 徹: '彻', 應: '应', 懷: '怀',
  態: '态', 戰: '战', 戲: '戏', 掃: '扫', 揚: '扬', 換: '换',
  揮: '挥', 損: '损', 搖: '摇', 擊: '击', 據: '据', 擺: '摆',
  斷: '断', 舊: '旧', 曉: '晓', 書: '书', 雜: '杂', 權: '权',
  條: '条', 極: '极', 構: '构', 槍: '枪', 標: '标', 樹: '树',
  橋: '桥', 機: '机', 橫: '横', 檔: '档', 檢: '检', 櫻: '樱',
  毀: '毁', 畢: '毕', 漢: '汉', 決: '决', 沒: '没', 滅: '灭',
  滾: '滚', 滿: '满', 漲: '涨', 漸: '渐', 潔: '洁', 潛: '潜',
  潤: '润', 濃: '浓', 濕: '湿', 濟: '济', 濤: '涛', 濱: '滨',
  災: '灾', 烏: '乌', 煙: '烟', 熱: '热', 燒: '烧', 營: '营',
  燭: '烛', 爐: '炉', 爭: '争', 爺: '爷', 爾: '尔', 牆: '墙',
  牽: '牵', 獅: '狮', 獎: '奖', 獵: '猎', 獸: '兽', 獻: '献',
  環: '环', 瓊: '琼', 產: '产', 異: '异', 疊: '叠', 療: '疗',
  癡: '痴', 監: '监', 盤: '盘', 眾: '众', 睜: '睁', 瞞: '瞒',
  礦: '矿', 碼: '码', 確: '确', 礙: '碍', 礎: '础', 禮: '礼',
  禪: '禅', 種: '种', 稱: '称', 穩: '稳', 積: '积', 穎: '颖',
  窮: '穷', 窩: '窝', 競: '竞', 筆: '笔', 箏: '筝', 節: '节',
  範: '范', 築: '筑', 簡: '简', 簫: '箫', 簽: '签', 籃: '篮',
  籌: '筹', 籟: '籁', 籠: '笼', 約: '约', 納: '纳', 紙: '纸',
  級: '级', 紛: '纷', 細: '细', 組: '组', 絕: '绝', 統: '统',
  絲: '丝', 綜: '综', 維: '维', 綱: '纲', 綿: '绵', 緊: '紧',
  緩: '缓', 編: '编', 緣: '缘', 縛: '缚', 縫: '缝', 縮: '缩',
  縱: '纵', 績: '绩', 織: '织', 繞: '绕', 繪: '绘', 繼: '继',
  續: '续', 纏: '缠', 纖: '纤', 罰: '罚', 罵: '骂', 罷: '罢',
  義: '义', 習: '习', 翹: '翘', 聞: '闻', 聯: '联', 聰: '聪',
  職: '职', 肅: '肃', 勝: '胜', 脈: '脉', 脫: '脱', 臉: '脸',
  腳: '脚', 腦: '脑', 騰: '腾', 臟: '脏', 臨: '临', 興: '兴',
  舉: '举', 艦: '舰', 艷: '艳', 豔: '艳', 藝: '艺', 莊: '庄',
  萊: '莱', 蓮: '莲', 獲: '获', 蔥: '葱', 蒼: '苍', 蓋: '盖',
  藥: '药', 蘆: '芦', 蘭: '兰', 處: '处', 虛: '虚', 號: '号',
  虧: '亏', 蟲: '虫', 雖: '虽', 螢: '萤', 蟬: '蝉', 衛: '卫',
  衝: '冲', 裝: '装', 補: '补', 製: '制', 複: '复', 襲: '袭',
  規: '规', 覓: '觅', 覽: '览', 觀: '观', 觸: '触', 計: '计',
  訊: '讯', 討: '讨', 訓: '训', 託: '托', 訪: '访', 設: '设',
  訴: '诉', 詢: '询', 試: '试', 該: '该', 詳: '详', 誇: '夸',
  誌: '志', 認: '认', 誕: '诞', 誘: '诱', 誠: '诚', 誤: '误',
  課: '课', 談: '谈', 請: '请', 論: '论', 諦: '谛', 諧: '谐',
  謎: '谜', 謙: '谦', 講: '讲', 謠: '谣', 謹: '谨', 證: '证',
  識: '识', 譜: '谱', 譯: '译', 議: '议', 護: '护', 譽: '誉',
  讀: '读', 讚: '赞', 豈: '岂', 豐: '丰', 貓: '猫', 貞: '贞',
  負: '负', 財: '财', 貢: '贡', 貧: '贫', 貨: '货', 貫: '贯',
  責: '责', 貴: '贵', 費: '费', 貼: '贴', 貿: '贸', 賀: '贺',
  資: '资', 賞: '赏', 賢: '贤', 質: '质', 賴: '赖', 賺: '赚',
  賽: '赛', 贈: '赠', 贊: '赞', 贏: '赢', 趕: '赶', 躍: '跃',
  軀: '躯', 軌: '轨', 軍: '军', 軒: '轩', 軟: '软', 較: '较',
  輔: '辅', 輛: '辆', 輩: '辈', 輸: '输', 轟: '轰', 辭: '辞',
  辦: '办', 辨: '辩', 辯: '辩', 農: '农', 違: '违', 遜: '逊',
  適: '适', 遲: '迟', 遷: '迁', 邁: '迈', 鄰: '邻', 醜: '丑',
  醫: '医', 釋: '释', 針: '针', 釣: '钓', 鈴: '铃', 銅: '铜',
  銘: '铭', 銳: '锐', 銷: '销', 錢: '钱', 錦: '锦', 鍵: '键',
  鍾: '钟', 鎮: '镇', 鑑: '鉴', 鑽: '钻', 閉: '闭', 閒: '闲',
  閣: '阁', 閱: '阅', 闆: '板', 闊: '阔', 陣: '阵', 陸: '陆',
  階: '阶', 際: '际', 隨: '随', 險: '险', 隱: '隐', 雞: '鸡',
  霧: '雾', 靈: '灵', 靜: '静', 韋: '韦', 韻: '韵', 響: '响',
  頁: '页', 頂: '顶', 項: '项', 順: '顺', 須: '须', 預: '预',
  領: '领', 頗: '颇', 頻: '频', 顆: '颗', 額: '额', 類: '类',
  顧: '顾', 顯: '显', 飾: '饰', 飽: '饱', 餅: '饼', 養: '养',
  館: '馆', 駐: '驻', 駕: '驾', 駿: '骏', 騎: '骑', 騙: '骗',
  騷: '骚', 驅: '驱', 驕: '骄', 驗: '验', 驟: '骤', 髮: '发',
  鬆: '松', 魯: '鲁', 鯨: '鲸', 鴉: '鸦', 鴨: '鸭', 鴻: '鸿',
  鵝: '鹅', 鶴: '鹤', 鷹: '鹰', 鹽: '盐', 麥: '麦', 麵: '面',
  黨: '党', 齋: '斋', 齒: '齿', 龐: '庞', 龔: '龚', 龜: '龟',
  // Additional HK/TW/Seed-catalog traditional & shinjitai music characters
  們: '们', 側: '侧', 兒: '儿', 兩: '两', 喚: '唤', 喬: '乔',
  堅: '坚', 嫻: '娴', 尷: '尴', 後: '后', 復: '复', 捨: '舍',
  敵: '敌', 楓: '枫', 業: '业', 氈: '毡', 羈: '羁', 蒨: '倩',
  蔣: '蒋', 誡: '诫', 誼: '谊', 鏗: '铿', 闋: '阕', 頌: '颂',
  餓: '饿', 亂: '乱', 亜: '亚', 亞: '亚', 伝: '传', 係: '系',
  倉: '仓', 偉: '伟', 債: '债', 傾: '倾', 僕: '仆', 價: '价',
  優: '优', 內: '内', 凍: '冻', 別: '别', 剛: '刚', 創: '创',
  叄: '叁', 唄: '呗', 啟: '启', 啓: '启', 單: '单', 嗎: '吗',
  噹: '当', 園: '园', 圓: '圆', 團: '团', 圧: '压', 壓: '压',
  執: '执', 塵: '尘', 墻: '墙', 壇: '坛', 妝: '妆', 娛: '娱',
  寵: '宠', 嵐: '岚', 帯: '带', 広: '广', 廚: '厨', 廢: '废',
  弾: '弹', 恆: '恒', 恥: '耻', 恵: '惠', 悅: '悦', 慶: '庆',
  慾: '欲', 憲: '宪', 戦: '战', 挿: '插', 掛: '挂', 摰: '挚',
  摯: '挚', 撃: '击', 擇: '择', 攝: '摄', 數: '数', 昇: '升',
  晩: '晚', 曖: '暧', 桜: '樱', 様: '样', 樓: '楼', 樺: '桦',
  檸: '柠', 歩: '步', 殤: '殇', 殺: '杀', 気: '气', 涙: '泪',
  渕: '渊', 淵: '渊', 減: '减', 渦: '涡', 湯: '汤', 満: '满',
  漣: '涟', 濛: '蒙', 瀟: '潇', 瀬: '濑', 瀨: '濑', 灝: '灏',
  煉: '炼', 煩: '烦', 熾: '炽', 燄: '焰', 獣: '兽', 継: '继',
  続: '续', 綺: '绮', 緒: '绪', 膽: '胆', 茲: '兹', 薬: '药',
  術: '术', 説: '说', 諾: '诺', 謂: '谓', 讃: '赞', 賓: '宾',
  輓: '挽', 鄉: '乡', 釀: '酿', 銃: '铳', 鎖: '锁', 関: '关',
  闘: '斗', 鬥: '斗', 隠: '隐', 駆: '驱', 鱗: '鳞', 鶯: '莺',
  癒: '愈', 迴: '回', 註: '注', 唸: '念', 嚐: '尝', 勵: '励',
  嚴: '严', 凱: '凯', 澤: '泽', 姍: '姗', 瑤: '瑶', 鈺: '钰',
  鏈: '链',
};

const SIMP_TO_TRAD_PREFERRED = {
  发: '發', 后: '後', 里: '裡', 台: '臺', 复: '復', 干: '幹',
  只: '隻', 钟: '鐘', 余: '餘', 云: '雲', 松: '鬆', 范: '範',
  历: '歷', 面: '麵', 乐: '樂', 爱: '愛', 国: '國', 华: '華',
  风: '風', 梦: '夢', 听: '聽', 说: '說', 这: '這', 为: '為',
  与: '與', 无: '無', 会: '會', 见: '見', 过: '過', 来: '來',
  时: '時', 间: '間', 开: '開', 关: '關', 声: '聲', 恋: '戀',
  泪: '淚', 飞: '飛', 远: '遠', 让: '讓', 伤: '傷', 难: '難',
  离: '離', 独: '獨', 双: '雙', 欢: '歡', 岁: '歲', 红: '紅',
  蓝: '藍', 绿: '綠', 灯: '燈', 闪: '閃', 边: '邊', 尽: '盡',
  头: '頭', 写: '寫', 画: '畫', 场: '場', 记: '記', 忆: '憶',
  温: '溫', 总: '總', 对: '對', 错: '錯', 还: '還', 样: '樣',
  气: '氣', 阳: '陽', 阴: '陰', 电: '電', 视: '視', 话: '話',
  语: '語', 诗: '詩', 词: '詞', 调: '調', 专: '專', 辑: '輯',
  选: '選', 纪: '紀', 纯: '純', 钢: '鋼', 龙: '龍', 凤: '鳳',
  传: '傳', 东: '東', 万: '萬', 亿: '億', 鸟: '鳥', 鱼: '魚',
  马: '馬', 车: '車', 门: '門', 问: '問', 题: '題', 结: '結',
  终: '終', 线: '線', 网: '網', 络: '絡', 银: '銀', 铁: '鐵',
  镜: '鏡', 长: '長', 亲: '親', 买: '買', 卖: '賣', 贝: '貝',
  宝: '寶', 实: '實', 现: '現', 当: '當', 变: '變', 转: '轉',
  轻: '輕', 载: '載', 运: '運', 达: '達', 进: '進', 连: '連',
  遗: '遺', 颜: '顏', 飘: '飄', 惊: '驚', 体: '體', 闹: '鬧',
  鲜: '鮮', 鸣: '鳴', 丽: '麗', 齐: '齊', 龄: '齡', 杰: '傑',
  伦: '倫', 荣: '榮', 学: '學', 锋: '鋒', 辉: '輝', 启: '啟',
  压: '壓', 优: '優', 圣: '聖', 绝: '絕', 认: '認', 击: '擊',
  继: '繼', 续: '續', 赞: '讚', 斗: '鬥', 隐: '隱', 驱: '驅',
};

const SIMP_TO_TRAD_MAP = (() => {
  const m = Object.create(null);
  for (const [trad, simp] of Object.entries(TRAD_TO_SIMP_MAP)) {
    if (!(simp in m)) m[simp] = trad;
  }
  Object.assign(m, SIMP_TO_TRAD_PREFERRED);
  return m;
})();

export function toSimplifiedCjk(input) {
  if (!input) return '';
  let out = '';
  for (const ch of String(input)) {
    out += TRAD_TO_SIMP_MAP[ch] ?? ch;
  }
  return out;
}

export function toTraditionalCjk(input) {
  if (!input) return '';
  let out = '';
  for (const ch of String(input)) {
    out += SIMP_TO_TRAD_MAP[ch] ?? ch;
  }
  return out;
}

export function cjkScriptVariants(input) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) return [];
  if (!/[\u4e00-\u9fff]/.test(trimmed)) return [trimmed];
  const out = [];
  for (const s of [toSimplifiedCjk(trimmed), toTraditionalCjk(trimmed), trimmed]) {
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Text & URL helpers
// ---------------------------------------------------------------------------

export function foldLatinAndCleanConnectors(input) {
  if (!input) return '';
  let out = '';
  for (const ch of String(input)) {
    const simp = TRAD_TO_SIMP_MAP[ch] ?? ch;
    out += LATIN_DIACRITICS[simp] ?? simp;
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
  return smartTokenize(input, toSimplifiedCjk);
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
  return EXPLICIT_SPOKEN_RE.test(toSimplifiedCjk(String(query ?? '')));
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

  const combined = toSimplifiedCjk([
    track.title, track.artist, track.album, track.genre,
    decodedUrl, ...extraMetadata,
  ].filter(Boolean).join(' '));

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
    titleAliases = [],
    detectedArtist = '',
    collabArtists = [],
    detectedTitle = '',
    detectedAlbum = '',
    expandedTrackTitles = [],
    allowCovers = false,
    allowPreviews = false,
    skillRoot = DEFAULT_SKILL_ROOT,
    seedPath = null,
  } = {},
) {
  const entries = await loadSeedCatalog({ skillRoot, seedPath });
  if (entries.length === 0) return [];

  const qNorm = normalizeSearchText(rawQuery);
  const hasEastAsian = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(String(rawQuery ?? ''));
  if (qNorm.length < (hasEastAsian ? 1 : 2)) return [];
  const tokens = tokenize(rawQuery);
  const entities = parseQueryEntities(rawQuery, intent === 'auto' ? 'song' : intent, {
    toSimplifiedFn: toSimplifiedCjk,
  });
  const effArtist = detectedArtist || entities.detectedArtist;
  const effCollab = collabArtists.length > 0 ? collabArtists : entities.collabArtists;
  const effTitle = detectedTitle || entities.detectedTitle;
  const effAlbum = detectedAlbum || entities.detectedAlbum;
  const effAliases = [...new Set([...aliases, ...entities.artistAliases])];
  const effTitleAliases = [...new Set([...titleAliases, ...entities.titleAliases])];
  const aliasNorms = effAliases.map((a) => normalizeForMatch(a, toSimplifiedCjk)).filter((a) => a.length >= 2);
  if (tokens.length === 0 && aliasNorms.length === 0) return [];

  const scoringCtx = {
    query: rawQuery,
    intent: intent === 'auto' ? 'song' : intent,
    detectedArtist: effArtist,
    collabArtists: effCollab,
    detectedTitle: effTitle,
    detectedAlbum: effAlbum,
    aliases: effAliases,
    titleAliases: effTitleAliases,
    expandedTrackTitles,
    allowPreviews,
    allowCovers,
    toSimplifiedFn: toSimplifiedCjk,
    isNonMusicFn: isNonMusicTrack,
  };

  const scored = [];
  for (const e of entries) {
    // Fast pre-filter using precomputed normalized fields (keeps 7,844-entry lookup < 20ms!)
    const preHay = `${e.artistNorm} ${e.titleNorm} ${e.albumNorm}`;
    let quickHit = false;
    if (tokens.some((t) => containsTermStrict(preHay, t, toSimplifiedCjk))) quickHit = true;
    else if (aliasNorms.some((a) => containsTermStrict(preHay, a, toSimplifiedCjk))) quickHit = true;
    else if (effTitleAliases.some((ta) => containsTermStrict(preHay, ta, toSimplifiedCjk))) quickHit = true;
    else if (expandedTrackTitles.some((et) => containsTermStrict(e.titleNorm, et, toSimplifiedCjk))) quickHit = true;
    if (!quickHit) continue;

    // Normalize uploader tracks (e.g. HearThis uploader + "Artist - Song" title) only for pre-matched hits
    const normalizedTrack = normalizeUploaderTrack(e.track, {
      userQuery: rawQuery,
      toSimplifiedFn: toSimplifiedCjk,
    });
    const evalRes = scoreTrackForIntent(normalizedTrack, scoringCtx);
    if (!evalRes.accepted) continue;

    scored.push({ rel: evalRes.relevance, score: evalRes.score, track: normalizedTrack });
  }

  scored.sort((a, b) => b.score - a.score || b.rel - a.rel);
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
  const hasHanzi = /[\u4e00-\u9fff]/.test(trimmed);
  const hasKana = /[\u3040-\u30ff]/.test(trimmed);
  const hasHangul = /[\uac00-\ud7af]/.test(trimmed);
  const simp = hasHanzi ? toSimplifiedCjk(trimmed) : trimmed;
  const trad = hasHanzi ? toTraditionalCjk(trimmed) : trimmed;

  const countryTerms = hasKana
    ? [['jp', trimmed], ['us', trimmed]]
    : hasHangul
      ? [['kr', trimmed], ['us', trimmed]]
      : hasHanzi
        ? [['tw', trad], ['cn', simp]]
        : [['us', trimmed]];

  const fetchStore = async (country, term) => {
    try {
      const u = new URL('https://itunes.apple.com/search');
      u.searchParams.set('term', term);
      u.searchParams.set('media', 'music');
      u.searchParams.set('entity', 'song');
      u.searchParams.set('country', country);
      u.searchParams.set('limit', String(Math.min(40, limit * 3)));
      const data = await fetchJson(u.toString(), { fetchImpl });
      return Array.isArray(data?.results) ? data.results : [];
    } catch {
      return [];
    }
  };

  let rows = (await Promise.all(countryTerms.map(([c, t]) => fetchStore(c, t)))).flat();
  if (rows.length === 0 && hasHanzi) {
    rows = await fetchStore('us', simp);
  }

  const builtinAliases = lookupBuiltinArtistAliases(trimmed, toSimplifiedCjk);
  const allowedArtistNeedles = [
    trimmed,
    simp,
    trad,
    ...builtinAliases,
  ]
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 1);
  const collabParts = trimmed
    .split(/\s+(?:and|featuring|feat\.?|ft\.?|&|x)\s+/i)
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 2);
  for (const p of collabParts) {
    if (!allowedArtistNeedles.includes(p)) allowedArtistNeedles.push(p);
  }

  const seen = new Set();
  const songTitles = [];
  const artistAliases = new Set(builtinAliases);
  const normTarget = normalizeForMatch(trimmed, toSimplifiedCjk);

  for (const r of rows) {
    const rawTitle = String(r.trackName ?? '').trim();
    const rawArtist = String(r.artistName ?? '').trim();
    if (!rawTitle || !rawArtist) continue;
    if (isKaraokeOrTributeMetadata(`${rawArtist} ${rawTitle}`)) continue;
    if (/伴奏|演奏版|instrumental|karaoke|カラオケ|ガイド無し|no guide melody/i.test(`${rawArtist} ${rawTitle}`)) continue;

    const artNorm = normalizeForMatch(rawArtist, toSimplifiedCjk);
    // Strict artist verification: only accept rows that genuinely belong to the target artist
    // (or match when both are same iTunes artistId in multi-script stores).
    const matchesTarget =
      allowedArtistNeedles.some((n) => containsTermStrict(artNorm, n, toSimplifiedCjk)) ||
      (artNorm.length >= 2 && allowedArtistNeedles.some((n) => containsTermStrict(n, artNorm, toSimplifiedCjk)));

    if (!matchesTarget) {
      // Allow cross-script alias ONLY when no builtin alias exists AND iTunes returns a dominant
      // English artist name appearing in >= 50% of returned tracks (never random unrelated artists
      // like "The Steve McQueens", "Yosui Inoue", or "TRF"!)
      const isCrossScript =
        builtinAliases.length === 0 &&
        (hasHanzi || hasKana || hasHangul) &&
        /^[A-Za-z0-9\s.&'-]{2,40}$/.test(rawArtist) &&
        !rawArtist.includes(',') &&
        !isKaraokeOrTributeMetadata(rawArtist);
      if (!isCrossScript) continue;
      const countForArtist = rows.filter(
        (x) => String(x.artistName ?? '').trim().toLowerCase() === rawArtist.toLowerCase(),
      ).length;
      if (countForArtist < Math.max(4, Math.ceil(rows.length * 0.4))) continue;
    }

    if (
      artNorm !== normTarget &&
      !rawArtist.includes(',') &&
      !rawArtist.includes('&') &&
      !isKaraokeOrTributeMetadata(rawArtist)
    ) {
      artistAliases.add(rawArtist);
    }

    const base = rawTitle.replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim() || rawTitle;
    const key = normalizeForMatch(base, toSimplifiedCjk);
    if (key && !seen.has(key)) {
      seen.add(key);
      songTitles.push(base);
      if (songTitles.length >= limit) break;
    }
  }
  return { songTitles, artistAliases: [...artistAliases].slice(0, 4) };
}

export async function expandAlbumItunes(
  query,
  { artistHint = '', albumHint = '', limit = 14, fetchImpl = fetch } = {},
) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return { albumName: '', albumArtist: '', tracks: [] };

  const hasHanzi = /[\u4e00-\u9fff]/.test(trimmed);
  const hasKana = /[\u3040-\u30ff]/.test(trimmed);
  const hasHangul = /[\uac00-\ud7af]/.test(trimmed);
  const simp = hasHanzi ? toSimplifiedCjk(trimmed) : trimmed;
  const trad = hasHanzi ? toTraditionalCjk(trimmed) : trimmed;

  const countryTerms = hasKana
    ? [['jp', trimmed], ['us', trimmed]]
    : hasHangul
      ? [['kr', trimmed], ['us', trimmed]]
      : hasHanzi
        ? [['tw', trad], ['cn', simp]]
        : [['us', trimmed], ['mx', trimmed]];

  const searchCountry = async (country, term) => {
    try {
      const u = new URL('https://itunes.apple.com/search');
      u.searchParams.set('term', term);
      u.searchParams.set('media', 'music');
      u.searchParams.set('entity', 'album');
      u.searchParams.set('country', country);
      u.searchParams.set('limit', '10');
      const data = await fetchJson(u.toString(), { fetchImpl });
      const list = Array.isArray(data?.results) ? data.results : [];
      return list.map((album) => ({ album, country }));
    } catch {
      return [];
    }
  };

  let allMatches = (await Promise.all(countryTerms.map(([c, t]) => searchCountry(c, t)))).flat();
  if (allMatches.length === 0 && hasHanzi) {
    allMatches = await searchCountry('us', simp);
  }
  if (allMatches.length === 0) return { albumName: '', albumArtist: '', tracks: [] };

  const artistAliases = artistHint ? lookupBuiltinArtistAliases(artistHint, toSimplifiedCjk) : [];
  const artistNeedles = [artistHint, ...artistAliases]
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 1);
  const albumHintNorm = normalizeForMatch(albumHint, toSimplifiedCjk);

  let bestAlbum = null;
  let bestCountry = countryTerms[0][0];
  let bestScore = -100;

  for (const entry of allMatches) {
    const r = entry.album;
    const colName = String(r.collectionName ?? '').trim();
    const artName = String(r.artistName ?? '').trim();
    const trackCount = Number(r.trackCount ?? 0);
    if (!colName || !r.collectionId) continue;

    if (isKaraokeOrTributeMetadata(`${artName} ${colName}`)) continue;
    const colNorm = normalizeForMatch(colName, toSimplifiedCjk);
    const artNorm = normalizeForMatch(artName, toSimplifiedCjk);
    const colBase = normalizeForMatch(
      colName.replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim(),
      toSimplifiedCjk,
    );

    let sc = 0;
    if (artistNeedles.length > 0) {
      if (artistNeedles.some((n) => artNorm === n)) sc += 65;
      else if (artistNeedles.some((n) => containsTermStrict(artNorm, n, toSimplifiedCjk) || containsTermStrict(n, artNorm, toSimplifiedCjk))) sc += 45;
      else sc -= 60;
    }
    if (albumHintNorm) {
      if (colBase === albumHintNorm || colNorm === albumHintNorm) sc += 55;
      else if (containsTermStrict(colBase, albumHintNorm, toSimplifiedCjk) || containsTermStrict(colNorm, albumHintNorm, toSimplifiedCjk)) sc += 32;
    }
    if (trackCount >= 5) sc += 20;
    else if (trackCount <= 2 || colNorm.includes('single')) sc -= 20;
    if (/伴奏|吹奏|儿歌|karaoke|tribute|instrumental|remix|lullaby/i.test(`${artName} ${colName}`)) {
      sc -= 60;
    }

    if (sc > bestScore) {
      bestScore = sc;
      bestAlbum = r;
      bestCountry = entry.country;
    }
  }

  if (!bestAlbum || bestScore < 15) {
    return { albumName: '', albumArtist: '', tracks: [] };
  }

  try {
    const lookup = new URL('https://itunes.apple.com/lookup');
    lookup.searchParams.set('id', String(bestAlbum.collectionId));
    lookup.searchParams.set('entity', 'song');
    lookup.searchParams.set('country', bestCountry);
    const trackData = await fetchJson(lookup.toString(), { fetchImpl });
    const items = Array.isArray(trackData?.results) ? trackData.results : [];
    const seen = new Set();
    const tracks = [];
    for (const item of items) {
      if (item.wrapperType !== 'track') continue;
      const rawTitle = String(item.trackName ?? '').trim();
      if (!rawTitle || /伴奏|演奏版|instrumental|karaoke|カラオケ|no guide melody/i.test(rawTitle)) continue;
      const cleanTitle = rawTitle.replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim() || rawTitle;
      const k = normalizeForMatch(cleanTitle, toSimplifiedCjk);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      tracks.push({
        title: cleanTitle,
        artist: String(item.artistName ?? bestAlbum.artistName ?? '').trim(),
      });
      if (tracks.length >= limit) break;
    }
    return {
      albumName: String(bestAlbum.collectionName ?? '').replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim(),
      albumArtist: String(bestAlbum.artistName ?? '').trim(),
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

/**
 * Keyless Wikipedia langlink resolver (ported & extended from MZBox v1):
 * Resolves romanized Korean -> Hangul ("Jo Sung-mo" -> "조성모", "Byeon Jin-seob" -> "변진섭"),
 * and Japanese/Korean -> English ("サザンオールスターズ" -> "Southern All Stars").
 */
export async function resolveWikipediaNativeAlias(query, { fetchImpl = fetch } = {}) {
  const clean = String(query ?? '').trim();
  if (!clean) return [];
  const out = new Set();

  const hasKanaOrKanji = /[\u3040-\u30ff\u4e00-\u9fff]/.test(clean);
  const hasHangul = /[\uac00-\ud7af]/.test(clean);
  const looksRomanizedKo =
    !hasKanaOrKanji &&
    !hasHangul &&
    /^[A-Z][a-z]{1,12}\s+[A-Z][a-z]{1,12}-[a-z]{1,12}/.test(clean);

  const tryWiki = async (wikiHost, title, targetLang) => {
    try {
      const u = new URL(`https://${wikiHost}/w/api.php`);
      u.searchParams.set('action', 'query');
      u.searchParams.set('titles', title);
      u.searchParams.set('redirects', '1');
      u.searchParams.set('prop', 'langlinks');
      u.searchParams.set('lllang', targetLang);
      u.searchParams.set('format', 'json');
      const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 5000 });
      const pages = data?.query?.pages;
      if (pages && typeof pages === 'object') {
        for (const p of Object.values(pages)) {
          const ll = p?.langlinks?.[0]?.['*'];
          if (ll) {
            const stripped = String(ll).replace(/\s*\([^)]*\)\s*$/, '').trim();
            if (stripped && stripped.toLowerCase() !== clean.toLowerCase()) out.add(stripped);
          }
        }
      }
    } catch { /* ignore */ }
  };

  if (looksRomanizedKo) {
    const m = /^([A-Z][a-z]{1,12}\s+[A-Z][a-z]{1,12}-[a-z]{1,12})/.exec(clean);
    await tryWiki('en.wikipedia.org', m?.[1] || clean, 'ko');
  } else if (hasKanaOrKanji) {
    await tryWiki('ja.wikipedia.org', clean.split(/\s+/)[0], 'en');
  } else if (hasHangul) {
    await tryWiki('ko.wikipedia.org', clean.split(/\s+/).slice(0, 2).join(' '), 'en');
  }

  return [...out];
}

export async function resolveCrossScriptAliases(query, { isArtist = false, fetchImpl = fetch } = {}) {
  const clean = String(query ?? '').trim();
  if (!clean) return [];
  const out = new Set();
  const asciiRe = /[A-Za-z]{2,}/;
  const hasEastAsian = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(clean);

  // 1. Authoritative built-in artist & title aliases first (zero latency, 100% accurate!)
  const builtinArtists = lookupBuiltinArtistAliases(clean, toSimplifiedCjk);
  const builtinTitles = lookupBuiltinTitleAliases(clean, toSimplifiedCjk);
  if (isArtist) {
    for (const a of builtinArtists) out.add(a);
    // When we already have authoritative built-in aliases for this artist (e.g. サザンオールスターズ -> Southern All Stars,
    // B.B.クィーンズ -> B.B.Queens), don't let noisy US iTunes/Deezer matches inject unrelated artists!
    if (builtinArtists.length > 0) {
      return [...out].filter((x) => x.toLowerCase() !== clean.toLowerCase()).slice(0, 4);
    }
  } else {
    const enArtist = builtinArtists.find((a) => /^[A-Za-z0-9\s.&'-]+$/.test(a));
    const enTitle = builtinTitles.find((t) => /^[A-Za-z0-9\s.&'-]+$/.test(t));
    if (enArtist && enTitle) out.add(`${enArtist} ${enTitle}`);
    else if (enTitle) out.add(enTitle);
    // If query is already pure ASCII (e.g. "Jo Sung-mo Let me love"), never ask US iTunes/Deezer for random English songs!
    if (!hasEastAsian) {
      return [...out].filter((x) => x.toLowerCase() !== clean.toLowerCase()).slice(0, 3);
    }
  }

  const allowedArtistsNorm = [clean.split(/\s+/)[0], ...builtinArtists]
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 2);

  await Promise.all([
    (async () => {
      if (isArtist) {
        const wikiAliases = await resolveWikipediaNativeAlias(clean, { fetchImpl });
        for (const wa of wikiAliases) out.add(wa);
      }
    })(),
    (async () => {
      try {
        const u = new URL('https://itunes.apple.com/search');
        u.searchParams.set('term', clean);
        u.searchParams.set('media', 'music');
        u.searchParams.set('entity', isArtist ? 'musicArtist' : 'song');
        u.searchParams.set('country', 'us');
        u.searchParams.set('limit', '5');
        const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 6000 });
        for (const r of data?.results ?? []) {
          const a = String(r.artistName ?? '').trim();
          const t = String(r.trackName ?? '').replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim();
          if (isKaraokeOrTributeMetadata(`${a} ${t}`)) continue;
          if (isArtist && asciiRe.test(a) && !/karaoke/i.test(a)) {
            out.add(a);
          } else if (!isArtist && asciiRe.test(t) && asciiRe.test(a) && !/karaoke|no guide|instrumental/i.test(`${a} ${t}`)) {
            // If we know the target artist's aliases, verify the iTunes track actually belongs to them (not Sam Smith / John Newman!)
            const aNorm = normalizeForMatch(a, toSimplifiedCjk);
            if (builtinArtists.length > 0 && !allowedArtistsNorm.some((an) => containsTermStrict(aNorm, an, toSimplifiedCjk) || containsTermStrict(an, aNorm, toSimplifiedCjk))) {
              continue;
            }
            out.add(`${a} ${t}`);
          }
        }
      } catch { /* ignore */ }
    })(),
    (async () => {
      try {
        const u = new URL(`https://api.deezer.com/${isArtist ? 'search/artist' : 'search'}`);
        u.searchParams.set('q', clean);
        u.searchParams.set('limit', '4');
        const data = await fetchJson(u.toString(), { fetchImpl, timeoutMs: 6000 });
        for (const r of data?.data ?? []) {
          if (isArtist) {
            const name = String(r.name ?? '').trim();
            if (asciiRe.test(name) && !isKaraokeOrTributeMetadata(name)) out.add(name);
          } else {
            const t = String(r.title ?? '').replace(/\s*[\(\[（【][^)\]）】]*[\)\]）】]/g, '').trim();
            const a = String(r.artist?.name ?? '').trim();
            if (isKaraokeOrTributeMetadata(`${a} ${t}`)) continue;
            if (asciiRe.test(t) && asciiRe.test(a) && !/karaoke|no guide|instrumental/i.test(`${a} ${t}`)) {
              const aNorm = normalizeForMatch(a, toSimplifiedCjk);
              if (builtinArtists.length > 0 && !allowedArtistsNorm.some((an) => containsTermStrict(aNorm, an, toSimplifiedCjk) || containsTermStrict(an, aNorm, toSimplifiedCjk))) {
                continue;
              }
              out.add(`${a} ${t}`);
            }
          }
        }
      } catch { /* ignore */ }
    })(),
  ]);

  return [...out]
    .filter((x) => x && x.toLowerCase() !== clean.toLowerCase() && !isKaraokeOrTributeMetadata(x))
    .slice(0, 4);
}

// ---------------------------------------------------------------------------
// Open Public Audio Catalog Connectors
// ---------------------------------------------------------------------------

function stringifyField(val) {
  if (val == null) return '';
  return Array.isArray(val) ? val.map(String).join(' ') : String(val);
}

const archiveMetaCache = new Map();
let archiveActive = 0;
let archiveLastStart = 0;
const archiveWaiters = [];

async function withArchiveThrottle(fn) {
  while (archiveActive >= 3) {
    await new Promise((resolve) => archiveWaiters.push(resolve));
  }
  archiveActive++;
  const waitMs = Math.max(0, 150 - (Date.now() - archiveLastStart));
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  archiveLastStart = Date.now();
  try {
    return await fn();
  } finally {
    archiveActive--;
    const next = archiveWaiters.shift();
    if (next) next();
  }
}

async function fetchArchiveJson(url, { fetchImpl = fetch, timeoutMs = 9000 } = {}) {
  const exec = () => fetchJson(url, { fetchImpl, timeoutMs });
  if (fetchImpl !== fetch) return exec();
  return withArchiveThrottle(async () => {
    try {
      return await exec();
    } catch {
      await new Promise((r) => setTimeout(r, 400));
      return exec();
    }
  });
}

export async function searchInternetArchive(
  query,
  {
    limit = 6,
    page = 1,
    maxTracksPerItem = 5,
    enableDiscographyFallback = true,
    detectedArtist = '',
    detectedTitle = '',
    artistAliases = [],
    titleAliases = [],
    fetchImpl = fetch,
  } = {},
) {
  const sanitized = foldLatinAndCleanConnectors(String(query ?? '').replace(/["\\]/g, ' '));
  if (!sanitized) return [];
  const wantSpoken = queryRequestsSpokenWord(sanitized);
  const tokens = sanitized
    .split(/\s+/)
    .filter((t) => (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(t) ? t.length >= 1 : t.length >= 2));
  const andExpr = tokens.length >= 2 ? tokens.map((t) => `"${t}"`).join(' AND ') : `"${sanitized}"`;

  const fetchArchiveDocs = async (qExpr, rows = Math.max(10, limit * 2)) => {
    const searchUrl = new URL('https://archive.org/advancedsearch.php');
    searchUrl.searchParams.set('q', qExpr);
    searchUrl.searchParams.set('fl[]', 'identifier,title,creator,subject,collection');
    searchUrl.searchParams.set('rows', String(rows));
    searchUrl.searchParams.set('page', String(Math.max(1, page)));
    searchUrl.searchParams.set('output', 'json');
    try {
      const data = await fetchArchiveJson(searchUrl.toString(), { fetchImpl, timeoutMs: 9000 });
      return (data?.response?.docs ?? []).filter((d) => {
        const id = String(d.identifier ?? '').trim();
        if (!id) return false;
        if (wantSpoken) return true;
        const meta = [id, stringifyField(d.title), stringifyField(d.creator), stringifyField(d.subject), stringifyField(d.collection)].join(' ');
        return !NON_MUSIC_TEXT_RE.test(meta) && !STRICT_CATALOG_SPOKEN_RE.test(meta);
      });
    } catch {
      return [];
    }
  };

  // Query exact phrase FIRST for multi-word names ("Southern All Stars", "Seo Taiji")
  // so exact band/song matches aren't buried under loose AND-token collisions; fall back to AND if < 3 hits!
  let docs = [];
  if (tokens.length >= 2) {
    const phraseClauses = [`("${sanitized}")`, 'mediatype:(audio)'];
    if (!wantSpoken) phraseClauses.push(ARCHIVE_MUSIC_EXCLUSIONS);
    docs = await fetchArchiveDocs(phraseClauses.join(' AND '));
  }
  if (docs.length < 3) {
    const andClauses = [`(title:(${andExpr}) OR (${andExpr}))`, 'mediatype:(audio)'];
    if (!wantSpoken) andClauses.push(ARCHIVE_MUSIC_EXCLUSIONS);
    const andDocs = await fetchArchiveDocs(andClauses.join(' AND '));
    const seen = new Set(docs.map((d) => String(d.identifier ?? '').trim()));
    for (const d of andDocs) {
      const id = String(d.identifier ?? '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        docs.push(d);
      }
    }
  }

  const seenIds = new Set(docs.map((d) => String(d.identifier ?? '').trim()));
  const mergeDocs = (extra) => {
    for (const d of extra) {
      const id = String(d.identifier ?? '').trim();
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        docs.push(d);
      }
    }
  };

  // Fallback (MZBox v1): ONLY on primary query (`enableDiscographyFallback`), when strict
  // "Artist Song" returns < 3 items, search pure song title AND artist discography so songs
  // inside multi-track Archive albums (e.g. "13._20260112/01 TSUNAMI.mp3",
  // "gsr-punto-fijo/11 Que Alguien Me Diga.mp3", "genie-128kbps/Oh!.mp3") are found!
  if (enableDiscographyFallback && docs.length < 3 && (detectedTitle || tokens.length >= 2)) {
    const fallbackExprs = [];
    const cleanTitleQ = foldLatinAndCleanConnectors(String(detectedTitle || tokens.slice(1).join(' ')).replace(/["\\]/g, ' ')).trim();
    if (cleanTitleQ.length >= 2) {
      fallbackExprs.push(`("${cleanTitleQ}")`);
    }
    const artistQueries = [detectedArtist, ...artistAliases.slice(0, 2)]
      .map((a) => foldLatinAndCleanConnectors(String(a || '').replace(/["\\]/g, ' ')).trim())
      .filter((a) => a.length >= 2 || /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(a));
    if (artistQueries.length > 0 && detectedTitle) {
      const orArtist = [...new Set(artistQueries)].slice(0, 3).map((a) => `"${a}"`).join(' OR ');
      fallbackExprs.push(`(${orArtist})`);
    }
    if (fallbackExprs.length > 0) {
      const fbBatches = await Promise.all(
        fallbackExprs.map((expr) => {
          const fbClauses = [expr, 'mediatype:(audio)'];
          if (!wantSpoken) fbClauses.push(ARCHIVE_MUSIC_EXCLUSIONS);
          return fetchArchiveDocs(fbClauses.join(' AND '), 12);
        }),
      );
      for (const b of fbBatches) mergeDocs(b);
    }
  }

  const titleNeedles = [detectedTitle, ...titleAliases]
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 2);
  const artistNeedles = [detectedArtist, ...artistAliases]
    .map((s) => normalizeForMatch(s, toSimplifiedCjk))
    .filter((s) => s.length >= 1);

  const resolved = await mapConcurrent(docs.slice(0, Math.min(10, Math.max(limit, enableDiscographyFallback ? 9 : 4))), 3, async (doc) => {
    const identifier = String(doc.identifier).trim();
    try {
      const cached = archiveMetaCache.get(identifier);
      let meta = null;
      if (cached && Date.now() - cached.at < 10 * 60 * 1000 && fetchImpl === fetch) {
        meta = cached.data;
      } else {
        meta = await fetchArchiveJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
          fetchImpl,
          timeoutMs: 7500,
        });
        if (meta && fetchImpl === fetch) {
          archiveMetaCache.set(identifier, { at: Date.now(), data: meta });
          if (archiveMetaCache.size > 400) {
            const firstKey = archiveMetaCache.keys().next().value;
            archiveMetaCache.delete(firstKey);
          }
        }
      }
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
          const hay = normalizeForMatch(`${f.name ?? ''} ${f.title ?? ''} ${f.artist ?? ''}`, toSimplifiedCjk);
          let s = 0;
          if (titleNeedles.some((tn) => containsTermStrict(hay, tn, toSimplifiedCjk))) s += 120;
          qTokens.forEach((tok, idx) => {
            if (containsTermStrict(hay, tok, toSimplifiedCjk)) s += idx === qTokens.length - 1 && qTokens.length >= 2 ? 35 : 15;
          });
          return s;
        };
        return score(b) - score(a);
      });

      const itemTitle = Array.isArray(doc.title) ? String(doc.title[0]) : String(doc.title ?? identifier);
      const rawCreator = Array.isArray(doc.creator) ? String(doc.creator[0]) : String(doc.creator ?? '');
      const itemGenre = Array.isArray(doc.subject) ? String(doc.subject[0]) : String(doc.subject ?? 'Open Audio');
      const descText = stringifyField(metaObj.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const extraMeta = [
        stringifyField(doc.collection), stringifyField(doc.subject),
        stringifyField(metaObj.collection), descText,
      ];
      // Preserve item description context so artist/compilation items whose creator field is blank
      // (e.g. Archive item "13._20260112" listing サザンオールスターズ in description) retain artist context!
      const archiveContext = `${itemTitle} ${rawCreator} ${itemGenre} ${descText.slice(0, 600)}`.trim();
      const archiveCtxNorm = normalizeForMatch(archiveContext, toSimplifiedCjk);
      const descMatchesArtist =
        !rawCreator &&
        detectedArtist &&
        artistNeedles.some((an) => containsTermStrict(archiveCtxNorm, an, toSimplifiedCjk));
      const itemArtist = rawCreator.trim() || (descMatchesArtist ? detectedArtist : 'Internet Archive');

      const multi = byStem.size > 1;
      const out = [];

      for (const f of rankedFiles.slice(0, maxTracksPerItem)) {
        const fileName = String(f.name);
        const encodedPath = fileName.split('/').map(encodeURIComponent).join('/');
        const audioUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
        const lenSec = Number.parseFloat(String(f.length ?? ''));
        const fileSizeBytes = Number.parseInt(String(f.size ?? ''), 10);
        const fileStem = fileName.split('/').pop().replace(/\.(?:mp3|ogg|m4a|flac)$/i, '').replace(/_/g, ' ').trim();
        const track = normalizeUploaderTrack({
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
          _archiveContext: archiveContext,
        }, { userQuery: sanitized, toSimplifiedFn: toSimplifiedCjk });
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

  const fetchOnce = async (q) => {
    try {
      const u = new URL('https://api-v2.hearthis.at/search/');
      u.searchParams.set('t', q);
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
        const track = normalizeUploaderTrack({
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
        }, { userQuery: clean, toSimplifiedFn: toSimplifiedCjk });
        if (!isNonMusicTrack(track, { userQuery: clean })) out.push(track);
        if (out.length >= limit) break;
      }
      return out;
    } catch {
      return [];
    }
  };

  const primary = await fetchOnce(clean);
  if (primary.length > 0) return primary;
  // Multi-artist collaboration fallback (ported from MZBox v1): e.g. "Karol G Nicki Minaj Tusa" -> "Karol G Tusa"
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 4) {
    return fetchOnce(`${parts[0]} ${parts[1]} ${parts[parts.length - 1]}`);
  }
  return [];
}

/**
 * Ported from MZBox v1 `PublicSearchService.searchMusicTroveCn`:
 * Plain-HTTP search against musictrove.cn with Simplified + Traditional + title
 * token variants, returning high-priority song detail page seeds for crawler extraction.
 */
export async function searchMusicTroveCn(
  query,
  { limit = 8, strictSongMatch = false, fetchImpl = fetch } = {},
) {
  const clean = toSimplifiedCjk(String(query ?? '')).trim();
  if (!clean) return [];
  const tokens = tokenize(clean);
  const variants = new Set([clean]);
  const trad = toTraditionalCjk(query).trim();
  if (trad && trad !== clean) variants.add(trad);
  if (tokens.length >= 2) {
    variants.add(tokens[tokens.length - 1]);
    if (!strictSongMatch) variants.add(tokens[0]);
  }

  const fetchHtml = async (kw) => {
    try {
      const u = new URL('https://www.musictrove.cn/search');
      u.searchParams.set('keyWord', kw);
      const resp = await fetchImpl(u.toString(), {
        headers: {
          'User-Agent': CRAWL_BROWSER_UA,
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return '';
      return resp.text();
    } catch {
      return '';
    }
  };

  const pages = await Promise.all([...variants].slice(0, 3).map(fetchHtml));
  const matches = [];
  const seen = new Set();
  const linkRe = /href="(\/\d+\.htm)"[^>]*>([^<]{2,120})/gi;
  const titleToken = tokens.length >= 2 ? tokens[tokens.length - 1] : '';

  for (const html of pages) {
    if (!html) continue;
    for (const m of html.matchAll(linkRe)) {
      const relPath = m[1] || '';
      const rawText = decodeHtmlEntities(m[2] || '').trim();
      const textNorm = normalizeForMatch(rawText, toSimplifiedCjk);
      if (!relPath) continue;
      const fullUrl = `https://www.musictrove.cn${relPath}`;
      if (seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      let hits = 0;
      for (const tok of tokens) {
        if (containsTermStrict(textNorm, tok, toSimplifiedCjk)) hits++;
      }
      if (strictSongMatch && titleToken && !containsTermStrict(textNorm, titleToken, toSimplifiedCjk)) {
        continue;
      }
      if (hits > 0) {
        matches.push({ url: fullUrl, anchorText: rawText, score: hits });
      }
    }
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, limit).map(({ url, anchorText }) => ({ url, anchorText }));
}

/**
 * Ported from MZBox v1 `PublicSearchService.search360PublicWeb`:
 * Keyless public web search via 360 Search (www.so.com/s), filtering out
 * unplayable storefronts/wikis so the crawler gets real music pages.
 */
export async function search360PublicWeb(query, { maxSeeds = 8, fetchImpl = fetch } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return [];
  const term = /\bmp3\b/i.test(trimmed) ? trimmed : `${trimmed} mp3`;
  try {
    const u = new URL('https://www.so.com/s');
    u.searchParams.set('q', term);
    const resp = await fetchImpl(u.toString(), {
      headers: {
        'User-Agent': CRAWL_BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    if (html.includes('安全验证') || html.includes('antispider')) return [];
    const out = [];
    const seen = new Set();
    const h3Re = /<h3\b[^>]*class="[^"]*res-title[^"]*"[^>]*>([\s\S]*?)<\/h3>/gi;
    for (const m of html.matchAll(h3Re)) {
      const inner = m[1] || '';
      const urlMatch = /data-mdurl="(https?:\/\/[^"]+)"/i.exec(inner) || /href="(https?:\/\/[^"]+)"/i.exec(inner);
      if (!urlMatch?.[1]) continue;
      const url = decodeHtmlEntities(urlMatch[1]).trim();
      if (seen.has(url) || isBlockedCrawlUrl(url) || isUnplayableWebHost(url)) continue;
      if (/so\.com|360\.cn|360\.com|360kan\.com/i.test(url)) continue;
      seen.add(url);
      const anchorText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120);
      if (anchorText) out.push({ url, anchorText });
      if (out.length >= maxSeeds) break;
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
  const simpTrimmed = toSimplifiedCjk(trimmed);
  const firstToken = simpTrimmed.split(/\s+/)[0].toLowerCase();
  const mappedTag = CJK_GENRE_TO_RADIO_TAG[simpTrimmed] ?? CJK_GENRE_TO_RADIO_TAG[firstToken];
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
// Ported MZBox v1 SmartWebAudioCrawler (Best-First Multi-Hop Web Audio Crawler)
// ---------------------------------------------------------------------------

const CRAWL_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
  'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CRAWL_DIRECT_AUDIO_RE =
  /https?:\/\/[^\s"<>\\()']+?\.(?:mp3|m4a|ogg|opus|flac|wav|aac|m3u8)(?=[?&#\s"'<>\\)]|$)/gi;
const CRAWL_ESCAPED_AUDIO_RE =
  /https?:\\\/\\\/[^\s"<>()']+?\.(?:mp3|m4a|ogg|opus|flac|wav|aac|m3u8)(?=[?&#\s"'<>)]|$)/gi;
const CRAWL_BASE64_URL_RE = /["'](aHR0c(?:HM6|Dov)[A-Za-z0-9+/=_-]{16,400})["']/g;
const CRAWL_AUDIO_TAG_SRC_RE = /<(?:audio|source)\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
const CRAWL_IFRAME_SRC_RE = /<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
const CRAWL_ANCHOR_RE = /<a\b[^>]*?\bhref\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
const CRAWL_TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const CRAWL_OG_IMAGE_RE =
  /<meta\b[^>]*?(?:property|name)\s*=\s*["']og:image["'][^>]*?\bcontent\s*=\s*["']([^"']+)["']/i;
const CRAWL_CHALLENGE_RE =
  /(?:cf-turnstile|g-recaptcha|h-captcha|challenge-platform|just a moment\.\.\.|verify you are human|人机验证)/i;

const CRAWL_BLOCKED_EXTS = new Set([
  '.css', '.js', '.mjs', '.map', '.xml', '.rss', '.atom',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz',
  '.apk', '.ipa', '.dmg', '.exe', '.msi', '.deb', '.rpm',
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm',
]);

const CRAWL_BLOCKED_HOST_FRAGS = [
  'pan.baidu.com', 'pan.quark.cn', 'aliyundrive.com', 'alipan.com', 'lanzou',
  'tieba.baidu.com', 'zhihu.com', 'baike.baidu.com', 'weibo.com',
  'xiaohongshu.com', 'douyin.com', 'tiktok.com', 'bilibili.com',
  'youtube.com', 'youtu.be', 'facebook.com', 'twitter.com', 'x.com',
  'instagram.com', 'linkedin.com', 'pinterest.com', 'taobao.com', 'tmall.com',
  'bing.com', 'bing.net', 'microsoft.com', 'msn.com', 'miit.gov.cn',
  'google.com', 'baidu.com', 'duckduckgo.com', 'wikipedia.org',
  'music.apple.com', 'open.spotify.com', 'musicbrainz.org',
];

function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function isBlockedCrawlUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const host = u.hostname.toLowerCase();
    if (CRAWL_BLOCKED_HOST_FRAGS.some((frag) => host.includes(frag))) return true;
    if (isUnplayableWebHost(rawUrl)) return true;
    const lp = u.pathname.toLowerCase();
    for (const ext of CRAWL_BLOCKED_EXTS) {
      if (lp.endsWith(ext)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function extractSimpleJsRedirect(htmlText, pageUrl) {
  const jsMatch =
    /(?:window\.location(?:\.href)?|location\.replace)\s*(?:=|\()\s*['"]([^'"]+)['"]/i.exec(htmlText);
  if (jsMatch?.[1]) {
    try {
      return new URL(decodeHtmlEntities(jsMatch[1].trim()), pageUrl).toString();
    } catch { /* ignore */ }
  }
  const metaMatch =
    /<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"'\s>]+)/i.exec(htmlText);
  if (metaMatch?.[1]) {
    try {
      return new URL(decodeHtmlEntities(metaMatch[1].trim()), pageUrl).toString();
    } catch { /* ignore */ }
  }
  return null;
}

function collectCookieHeader(resp) {
  try {
    const list = typeof resp.headers.getSetCookie === 'function'
      ? resp.headers.getSetCookie()
      : (resp.headers.get('set-cookie') ? [resp.headers.get('set-cookie')] : []);
    return list
      .map((c) => String(c || '').split(';', 1)[0].trim())
      .filter((c) => c.includes('='))
      .join('; ');
  } catch {
    return '';
  }
}

async function decodeHtmlResponse(resp) {
  const buf = Buffer.from(await resp.arrayBuffer());
  const ct = String(resp.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('gbk') || ct.includes('gb2312') || ct.includes('gb18030')) {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch { /* fallback utf8 */ }
  }
  const utf8 = buf.toString('utf8');
  if (/charset\s*=\s*["']?gb(?:k|2312|18030)/i.test(utf8.slice(0, 2048))) {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch { /* keep utf8 */ }
  }
  return utf8;
}

/** Ported from MZBox v1 SmartWebAudioCrawler._resolveDynamicAplayerApiAudio. */
export async function resolveDynamicAplayerApi(pageUrl, htmlText, { cookieHeader = '', fetchImpl = fetch } = {}) {
  const mPlay = /window\.play_id\s*=\s*['"]([^'"]{8,128})['"]/i.exec(htmlText);
  if (!mPlay?.[1]) return [];
  const playId = mPlay[1];
  const mp3Id = /window\.mp3_id\s*=\s*['"]?([0-9A-Za-z_-]+)['"]?/i.exec(htmlText)?.[1] || '';
  const mp3Type = /window\.mp3_type\s*=\s*['"]?([0-9]+)['"]?/i.exec(htmlText)?.[1] || '0';

  let apiUrl;
  try {
    apiUrl = new URL('/api/music', pageUrl).toString();
  } catch {
    return [];
  }

  const form = new URLSearchParams({ id: playId, type: mp3Type });
  if (mp3Id) form.set('uid', mp3Id);

  try {
    const resp = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: {
        'User-Agent': CRAWL_BROWSER_UA,
        Referer: pageUrl,
        'X-Requested-With': 'http',
        'X-Custom-Header': 'Key',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: form.toString(),
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const u = String(data?.data?.url || data?.url || '').trim();
    if (u.startsWith('http://') || u.startsWith('https://')) {
      return [u];
    }
  } catch { /* best-effort */ }
  return [];
}

function parseCrawlPageTitleAndArtist(htmlText, fallbackTitle) {
  const m = CRAWL_TITLE_RE.exec(htmlText);
  const raw = decodeHtmlEntities(m?.[1] || fallbackTitle || '')
    .replace(/\s+/g, ' ')
    .replace(/(?:[\s_\-|–—]*(?:MP3下载|免费下载|歌曲在线试听|在线试听|在线播放|歌词音乐|高清无损|高品质|完整版|320k(?:bps)?|FLAC|MP3|IN音乐网|Mp3下载).*$)/i, '')
    .trim();
  const cleaned = cleanTrackTitle(raw || fallbackTitle || 'Untitled')
    .replace(/(?:MP3下载|免费下载|在线试听|在线播放)+$/i, '')
    .trim();
  // Match CJK `歌手《歌名》` pattern cleanly
  const cjkBracket = /^([^《》\-–—]{1,30})《([^《》]{1,80})》/.exec(cleaned);
  if (cjkBracket) {
    return { artist: cjkBracket[1].trim().slice(0, 80), title: cjkBracket[2].trim().slice(0, 100) };
  }
  const parts = cleaned.split(/\s*[-–—]\s*/);
  if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
    return { artist: parts[0].trim().slice(0, 80), title: parts[1].trim().slice(0, 100) };
  }
  return { artist: 'Unknown Artist', title: cleaned.slice(0, 100) };
}

/** Extracts direct/escaped/base64/APlayer audio candidates and scored next-hop links from an HTML page. */
export async function extractAudioAndLinksFromHtml(
  pageUrl,
  htmlText,
  { queryTokens = [], anchorHint = '', cookieHeader = '', fetchImpl = fetch } = {},
) {
  if (!htmlText || CRAWL_CHALLENGE_RE.test(htmlText)) {
    return { candidates: [], nextLinks: [] };
  }

  const { title, artist } = parseCrawlPageTitleAndArtist(htmlText, anchorHint || pageUrl);
  const ogImg = CRAWL_OG_IMAGE_RE.exec(htmlText)?.[1]?.trim() || '';
  let coverUrl = null;
  if (ogImg) {
    try { coverUrl = new URL(decodeHtmlEntities(ogImg), pageUrl).toString(); } catch { /* ignore */ }
  }
  let host = '';
  try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { /* ignore */ }

  const foundUrls = [];
  const seenAudio = new Set();
  const addAudio = (rawU) => {
    const cleaned = decodeHtmlEntities(String(rawU || '')).trim();
    if (!cleaned) return;
    let abs = cleaned;
    try {
      abs = cleaned.startsWith('//') ? `https:${cleaned}` : new URL(cleaned, pageUrl).toString();
    } catch {
      return;
    }
    if (!abs.startsWith('http://') && !abs.startsWith('https://')) return;
    if (seenAudio.has(abs)) return;
    seenAudio.add(abs);
    foundUrls.push(abs);
  };

  for (const m of htmlText.matchAll(CRAWL_AUDIO_TAG_SRC_RE)) addAudio(m[1]);
  for (const m of htmlText.matchAll(/\bdata-(?:url|mp3|audio|sound|stream|src)\s*=\s*["']([^"']+\.(?:mp3|m4a|ogg|opus|flac|wav|aac|m3u8)[^"']*)["']/gi)) {
    addAudio(m[1]);
  }
  for (const m of htmlText.matchAll(CRAWL_DIRECT_AUDIO_RE)) addAudio(m[0]);
  for (const m of htmlText.matchAll(CRAWL_ESCAPED_AUDIO_RE)) addAudio(m[0].replace(/\\\//g, '/'));
  for (const m of htmlText.matchAll(CRAWL_BASE64_URL_RE)) {
    try {
      const decoded = Buffer.from(m[1], 'base64').toString('utf8').trim();
      if (/^https?:\/\/.+\.(?:mp3|m4a|ogg|opus|flac|wav|aac|m3u8)(?:[?&#]|$)/i.test(decoded)) {
        addAudio(decoded);
      }
    } catch { /* ignore */ }
  }

  const aplayerUrls = await resolveDynamicAplayerApi(pageUrl, htmlText, { cookieHeader, fetchImpl });
  for (const u of aplayerUrls) addAudio(u);

  const candidates = foundUrls
    .map((audioUrl, idx) => ({
      id: `crawl_${crypto.createHash('sha1').update(audioUrl).digest('hex').slice(0, 10)}_${idx}`,
      title,
      artist,
      album: 'Web Audio Discovery',
      genre: 'Music',
      audioUrl,
      coverUrl,
      durationMs: null,
      fileSizeBytes: null,
      sourceName: host || 'Web',
      sourcePageUrl: pageUrl,
    }))
    .filter((t) => !isNonMusicTrack(t));

  const nextLinks = [];
  const seenNext = new Set();
  const addNext = (href, rawText, bonus = 0) => {
    let full;
    try {
      full = new URL(decodeHtmlEntities(String(href || '')).trim(), pageUrl).toString();
    } catch {
      return;
    }
    if (seenNext.has(full) || isBlockedCrawlUrl(full)) return;
    seenNext.add(full);
    const text = decodeHtmlEntities(String(rawText || '').replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    let decodedUrl = full;
    try { decodedUrl = decodeURIComponent(full); } catch { /* keep raw */ }
    const hay = foldLatinAndCleanConnectors(`${text} ${decodedUrl}`).toLowerCase();
    let tokHits = 0;
    for (const tok of queryTokens) {
      if (hay.includes(tok)) tokHits++;
    }
    if (tokHits === 0 && bonus === 0) return;
    let score = bonus + tokHits * 25;
    if (/\/(?:song|music|play|mp3|track|listen|down)/i.test(full)) score += 20;
    try {
      if (new URL(full).hostname.toLowerCase() === host) score += 8;
    } catch { /* ignore */ }
    nextLinks.push({ score, url: full, anchorText: text });
  };

  for (const m of htmlText.matchAll(CRAWL_IFRAME_SRC_RE)) addNext(m[1], title, 20);
  for (const m of htmlText.matchAll(CRAWL_ANCHOR_RE)) addNext(m[1], m[2], 0);
  nextLinks.sort((a, b) => b.score - a.score);

  return { candidates, nextLinks: nextLinks.slice(0, 12) };
}

/** Finds a pre-installed local Chromium/Chrome/Edge binary for headless DOM rendering (WebView equivalent). */
export function findLocalBrowserBinary() {
  const envBin = String(process.env.OAPS_BROWSER_BIN || '').trim();
  if (envBin && fsSync.existsSync(envBin)) return envBin;
  const candidates = process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      ]
    : process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ];
  for (const p of candidates) {
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

/**
 * Headless browser DOM renderer (Node.js desktop equivalent of MZBox v1's
 * hidden WebViewSearchBridge): used as fallback when plain HTTP Bing search
 * returns a decoy page or when a JS music player renders `<audio>` dynamically.
 * Strictly skips CAPTCHA/Turnstile pages.
 */
export async function fetchRenderedDomWithBrowser(
  url,
  { timeoutMs = 14000, virtualTimeBudgetMs = 4000, direct = false } = {},
) {
  const bin = findLocalBrowserBinary();
  if (!bin) return '';
  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oaps-chrome-'));
  const chromeArgs = [
    '--headless=new',
    `--user-data-dir=${profileDir}`,
    ...(direct ? ['--proxy-server=direct://'] : []),
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--user-agent=${CRAWL_BROWSER_UA}`,
    `--virtual-time-budget=${virtualTimeBudgetMs}`,
    '--dump-dom',
    url,
  ];
  const cleanEnv = direct
    ? Object.fromEntries(
        Object.entries(process.env).filter(
          ([k]) => !/^(?:https?_proxy|all_proxy)$/i.test(k),
        ),
      )
    : process.env;
  try {
    const { stdout } = await execFileAsync(bin, chromeArgs, {
      timeout: timeoutMs,
      maxBuffer: 6 * 1024 * 1024,
      env: cleanEnv,
    });
    const html = String(stdout || '');
    if (!html || CRAWL_CHALLENGE_RE.test(html)) return '';
    return html;
  } catch {
    return '';
  } finally {
    await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

let deadLocalSearxngUntil = 0;

/**
 * Optional BYOK public search API seed discovery (zero-CAPTCHA, <500ms).
 * Supports self-hosted SearXNG (`SEARXNG_URL`), Tavily (`TAVILY_API_KEY`),
 * Serper (`SERPER_API_KEY`), and Brave Search (`BRAVE_API_KEY`).
 */
export async function searchByokApiSeeds(
  query,
  { maxSeeds = 12, env = process.env, configPath = DEFAULT_CONFIG_PATH, fetchImpl = fetch } = {},
) {
  const q = `${String(query ?? '').trim()} mp3`.trim();
  if (!q) return [];
  let savedSearch = {};
  try {
    const cfg = await loadCloudConfig(configPath);
    if (cfg?.search && typeof cfg.search === 'object') savedSearch = cfg.search;
  } catch { /* ignore */ }
  const seeds = [];
  const seen = new Set();
  const push = (url, title) => {
    const u = String(url || '').trim();
    if (!u.startsWith('http://') && !u.startsWith('https://')) return;
    if (seen.has(u) || isBlockedCrawlUrl(u)) return;
    seen.add(u);
    seeds.push({ url: u, anchorText: String(title || query).trim().slice(0, 120) });
  };

  // 1. SearXNG (L1 Docker / L2 Python local / L3 public failover pool; fast-fail dead localhost)
  const primarySearx = String(env.SEARXNG_URL || savedSearch.searxngUrl || '').trim().replace(/\/+$/, '');
  const fallbackSearxList = Array.isArray(savedSearch.searxngFallbackUrls)
    ? savedSearch.searxngFallbackUrls.map((u) => String(u || '').trim().replace(/\/+$/, '')).filter(Boolean)
    : [];
  const searxUrls = [
    ...(primarySearx ? [primarySearx] : []),
    ...fallbackSearxList.filter((u) => u !== primarySearx),
  ];

  for (const sxUrl of searxUrls) {
    if (seeds.length >= maxSeeds) break;
    const isLocalDefault = sxUrl.includes(`127.0.0.1:${DEFAULT_SEARXNG_PORT}`);
    if (isLocalDefault && fetchImpl === fetch && Date.now() < deadLocalSearxngUntil) {
      continue;
    }
    const fetchSearx = async () => {
      const resp = await fetchImpl(
        `${sxUrl}/search?q=${encodeURIComponent(q)}&format=json&categories=general`,
        { headers: { 'User-Agent': CRAWL_BROWSER_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(isLocalDefault ? 2500 : 6000) },
      );
      if (!resp.ok) return false;
      const data = await resp.json();
      let added = 0;
      for (const r of data?.results || []) {
        const before = seeds.length;
        push(r.url, r.title);
        if (seeds.length > before) added++;
        if (seeds.length >= maxSeeds) break;
      }
      return added > 0;
    };
    try {
      const got = await fetchSearx();
      if (got && seeds.length >= Math.min(maxSeeds, 4)) break;
      if (!got && fetchImpl === fetch && isLocalDefault) {
        deadLocalSearxngUntil = Date.now() + 5 * 60 * 1000;
      }
    } catch {
      if (fetchImpl === fetch && isLocalDefault) {
        deadLocalSearxngUntil = Date.now() + 5 * 60 * 1000;
      }
    }
  }

  // 2. Tavily Search API
  const tavilyKey = String(env.TAVILY_API_KEY || savedSearch.tavilyApiKey || '').trim();
  if (tavilyKey && seeds.length < maxSeeds) {
    try {
      const resp = await fetchImpl('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: tavilyKey, query: q, max_results: maxSeeds, search_depth: 'basic' }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = await resp.json();
        for (const r of data?.results || []) {
          push(r.url, r.title);
          if (seeds.length >= maxSeeds) break;
        }
      }
    } catch { /* best-effort */ }
  }

  // 3. Serper.dev Google Search API
  const serperKey = String(env.SERPER_API_KEY || savedSearch.serperApiKey || '').trim();
  if (serperKey && seeds.length < maxSeeds) {
    try {
      const resp = await fetchImpl('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q, num: maxSeeds }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const data = await resp.json();
        for (const r of data?.organic || []) {
          push(r.link, r.title);
          if (seeds.length >= maxSeeds) break;
        }
      }
    } catch { /* best-effort */ }
  }

  // 4. Brave Search API
  const braveKey = String(env.BRAVE_API_KEY || savedSearch.braveApiKey || '').trim();
  if (braveKey && seeds.length < maxSeeds) {
    try {
      const resp = await fetchImpl(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${maxSeeds}`,
        { headers: { 'X-Subscription-Token': braveKey, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) },
      );
      if (resp.ok) {
        const data = await resp.json();
        for (const r of data?.web?.results || []) {
          push(r.url, r.title);
          if (seeds.length >= maxSeeds) break;
        }
      }
    } catch { /* best-effort */ }
  }

  return seeds;
}

/** Searches BYOK Search APIs (if configured) + DuckDuckGo, 360 Search & Bing HTML for public web search seed pages. */
export async function searchWebAudioSeeds(
  query,
  { maxSeeds = 12, useBrowserFallback = true, fetchImpl = fetch } = {},
) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return [];

  // Fast-path: user-configured SearXNG / Tavily / Serper / Brave Search API (zero CAPTCHA)
  const apiSeeds = await searchByokApiSeeds(trimmed, { maxSeeds, fetchImpl });
  if (apiSeeds.length >= Math.min(maxSeeds, 4)) {
    return apiSeeds.slice(0, maxSeeds);
  }

  const hasEastAsian = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(trimmed);
  const simpQuery = toSimplifiedCjk(trimmed);
  const qTokens = tokenize(trimmed);
  const qEnc = encodeURIComponent(`${trimmed} mp3`);
  const qSimpEnc = encodeURIComponent(`${simpQuery} mp3 下载`);
  // Keep DuckDuckGo to 1 request per call to avoid 202 rate limiting
  const endpoints = hasEastAsian
    ? [
        `https://html.duckduckgo.com/html/?q=${qEnc}`,
        `https://cn.bing.com/search?q=${qSimpEnc}&count=15`,
      ]
    : [
        `https://html.duckduckgo.com/html/?q=${qEnc}`,
        `https://www.bing.com/search?q=${qEnc}&count=15`,
      ];
  const seeds = [...apiSeeds];
  const seen = new Set(apiSeeds.map((s) => s.url));

  const extractLinksFromHtml = (body, ep) => {
    if (!body || CRAWL_CHALLENGE_RE.test(body)) return [];
    const batch = [];
    const localSeen = new Set();
    const pushLink = (rawHref, rawText) => {
      let href = decodeHtmlEntities(rawHref).trim();
      try {
        if (href.includes('uddg=')) {
          const u = new URL(href, ep);
          const target = u.searchParams.get('uddg');
          if (target) href = target;
        } else if (href.includes('/ck/a') && href.includes('u=a1')) {
          const u = new URL(href, ep);
          const uVal = u.searchParams.get('u') || '';
          if (uVal.startsWith('a1')) {
            let b64 = uVal.slice(2).replace(/-/g, '+').replace(/_/g, '/');
            while (b64.length % 4) b64 += '=';
            href = Buffer.from(b64, 'base64').toString('utf8').trim();
          }
        }
      } catch {
        return;
      }
      if (!href.startsWith('http://') && !href.startsWith('https://')) return;
      if (localSeen.has(href) || seen.has(href) || isBlockedCrawlUrl(href)) return;
      localSeen.add(href);
      const anchorText = decodeHtmlEntities(String(rawText || '').replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      batch.push({ url: href, anchorText });
    };

    // Prefer Bing <li class="b_algo"> result blocks first
    const algoRe = /<li[^>]+class=["'][^"']*b_algo[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
    let foundAlgo = false;
    for (const m of body.matchAll(algoRe)) {
      foundAlgo = true;
      const a = /<h2[^>]*>[\s\S]*?<a\b[^>]*?\bhref\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(m[1]) ||
        /<a\b[^>]*?\bhref\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(m[1]);
      if (a) pushLink(a[1], a[2] || m[1]);
    }
    if (!foundAlgo) {
      for (const m of body.matchAll(CRAWL_ANCHOR_RE)) {
        pushLink(m[1], m[2]);
      }
    }
    return batch;
  };

  const looksRelevantBatch = (batch) => {
    if (batch.length === 0) return false;
    if (qTokens.length === 0) return true;
    const minHits = qTokens.length >= 2 ? 2 : 1;
    return batch.some((item) => {
      const hay = normalizeForMatch(`${item.anchorText} ${item.url}`, toSimplifiedCjk);
      let hits = 0;
      for (const tok of qTokens) {
        if (containsTermStrict(hay, tok, toSimplifiedCjk)) hits++;
      }
      return hits >= minHits || (hits >= 1 && /\/(?:song|music|mp3|play|track|gequ)/i.test(item.url));
    });
  };

  // Run 360 Search in parallel with DDG/Bing endpoints (fast, non-honeypotted for CJK/JP/KR/global pop!)
  const [soSeeds, htmlBatches] = await Promise.all([
    search360PublicWeb(hasEastAsian ? `${simpQuery} mp3 下载` : `${trimmed} mp3`, { maxSeeds: 6, fetchImpl }),
    Promise.all(
      endpoints.map(async (ep) => {
        try {
          const resp = await fetchImpl(ep, {
            headers: {
              'User-Agent': CRAWL_BROWSER_UA,
              Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
              'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            },
            signal: AbortSignal.timeout(7000),
          });
          if (!resp.ok) return [];
          const body = await resp.text();
          const batch = extractLinksFromHtml(body, ep);
          return looksRelevantBatch(batch) ? batch : [];
        } catch {
          return [];
        }
      }),
    ),
  ]);

  const addBatch = (batch) => {
    for (const item of batch) {
      if (seen.has(item.url) || isBlockedCrawlUrl(item.url)) continue;
      seen.add(item.url);
      seeds.push(item);
      if (seeds.length >= maxSeeds) break;
    }
  };
  for (const b of htmlBatches) addBatch(b);
  if (looksRelevantBatch(soSeeds)) addBatch(soSeeds);

  // Headless browser fallback (WebView equivalent): ONLY if HTTP engines returned < 3 seeds
  if (useBrowserFallback && fetchImpl === fetch && seeds.length < 3) {
    const browserTargets = hasEastAsian
      ? [
          { ep: `https://cn.bing.com/search?q=${qSimpEnc}&count=15`, direct: true },
        ]
      : [{ ep: `https://www.bing.com/search?q=${qEnc}&count=15`, direct: false }];
    for (const { ep, direct } of browserTargets) {
      if (seeds.length >= maxSeeds) break;
      const dom = await fetchRenderedDomWithBrowser(ep, {
        timeoutMs: 11000,
        virtualTimeBudgetMs: 3000,
        direct,
      });
      const batch = extractLinksFromHtml(dom, ep);
      if (looksRelevantBatch(batch)) {
        addBatch(batch);
      }
    }
  }
  return seeds;
}

/** Best-First multi-hop web audio crawler (ported from MZBox v1 SmartWebAudioCrawler). */
export async function crawlWebAudioPages({
  query,
  seeds = [],
  maxHops = 3,
  maxPages = 16,
  softBudgetMs = 22000,
  fetchImpl = fetch,
} = {}) {
  const queryTokens = tokenize(query);
  const queue = [];
  const visited = new Set();

  for (const s of seeds) {
    const url = typeof s === 'string' ? s.trim() : String(s?.url || '').trim();
    const anchorText = typeof s === 'string' ? query : String(s?.anchorText || s?.title || query);
    if (!url || visited.has(url) || isBlockedCrawlUrl(url)) continue;
    queue.push({ score: 100, depth: 0, url, referer: null, anchorText });
  }

  const allCandidates = [];
  let pagesCrawled = 0;
  const startedAt = Date.now();

  while (queue.length > 0 && pagesCrawled < maxPages && Date.now() - startedAt < softBudgetMs) {
    queue.sort((a, b) => b.score - a.score || a.depth - b.depth);
    const batch = [];
    while (queue.length > 0 && batch.length < 4 && pagesCrawled + batch.length < maxPages) {
      const next = queue.shift();
      if (!next || visited.has(next.url)) continue;
      visited.add(next.url);
      batch.push(next);
    }
    if (batch.length === 0) break;

    const batchResults = await Promise.all(
      batch.map(async (item) => {
        pagesCrawled++;
        let currentUrl = item.url;
        let cookieHeader = '';
        for (let attempt = 0; attempt < 2; attempt++) {
          let resp;
          try {
            resp = await fetchImpl(currentUrl, {
              headers: {
                'User-Agent': CRAWL_BROWSER_UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                ...(item.referer ? { Referer: item.referer } : {}),
                ...(cookieHeader ? { Cookie: cookieHeader } : {}),
              },
              redirect: 'follow',
              signal: AbortSignal.timeout(8000),
            });
          } catch {
            return { candidates: [], nextLinks: [] };
          }
          const newCookie = collectCookieHeader(resp);
          if (newCookie) cookieHeader = newCookie;
          const finalUrl = resp.url || currentUrl;
          visited.add(finalUrl);

          const ct = String(resp.headers.get('content-type') || '').toLowerCase();
          if (ct.startsWith('audio/') || ct === 'application/ogg') {
            let host = 'Web';
            try { host = new URL(finalUrl).hostname.toLowerCase(); } catch { /* ignore */ }
            return {
              candidates: [{
                id: `crawl_direct_${crypto.createHash('sha1').update(finalUrl).digest('hex').slice(0, 10)}`,
                title: cleanTrackTitle(item.anchorText || query),
                artist: 'Unknown Artist',
                album: 'Web Audio Discovery',
                genre: 'Music',
                audioUrl: finalUrl,
                coverUrl: null,
                durationMs: null,
                fileSizeBytes: parseContentLength(resp.headers),
                sourceName: host,
                sourcePageUrl: item.referer || finalUrl,
              }],
              nextLinks: [],
            };
          }

          if (!resp.ok && !(attempt === 0 && resp.status === 403 && newCookie)) {
            return { candidates: [], nextLinks: [] };
          }
          if (!ct.includes('html') && !ct.includes('xml') && !ct.includes('text/')) {
            return { candidates: [], nextLinks: [] };
          }

          let htmlText = '';
          try {
            htmlText = await decodeHtmlResponse(resp);
          } catch {
            return { candidates: [], nextLinks: [] };
          }
          if (!htmlText || CRAWL_CHALLENGE_RE.test(htmlText)) {
            return { candidates: [], nextLinks: [] };
          }
          if (attempt === 0) {
            const redir = extractSimpleJsRedirect(htmlText, finalUrl);
            if (redir && redir !== finalUrl) {
              try {
                if (new URL(redir).hostname === new URL(finalUrl).hostname) {
                  currentUrl = redir;
                  continue;
                }
              } catch { /* ignore */ }
            }
          }

          const extracted = await extractAudioAndLinksFromHtml(finalUrl, htmlText, {
            queryTokens,
            anchorHint: item.anchorText,
            cookieHeader,
            fetchImpl,
          });
          // Headless browser fallback for JS-rendered player pages (WebView equivalent)
          if (
            extracted.candidates.length === 0 &&
            item.depth <= 1 &&
            fetchImpl === fetch &&
            /\/(?:song|music|play|mp3|track|listen|album)/i.test(finalUrl)
          ) {
            const renderedDom = await fetchRenderedDomWithBrowser(finalUrl, {
              timeoutMs: 11000,
              virtualTimeBudgetMs: 4500,
            });
            if (renderedDom) {
              const renderedRes = await extractAudioAndLinksFromHtml(finalUrl, renderedDom, {
                queryTokens,
                anchorHint: item.anchorText,
                cookieHeader,
                fetchImpl,
              });
              if (renderedRes.candidates.length > 0 || renderedRes.nextLinks.length > extracted.nextLinks.length) {
                return renderedRes;
              }
            }
          }
          return extracted;
        }
        return { candidates: [], nextLinks: [] };
      }),
    );

    for (let i = 0; i < batchResults.length; i++) {
      const res = batchResults[i];
      allCandidates.push(...res.candidates);
      if (batch[i].depth + 1 < maxHops) {
        for (const nl of res.nextLinks) {
          if (!visited.has(nl.url)) {
            queue.push({
              score: nl.score,
              depth: batch[i].depth + 1,
              url: nl.url,
              referer: batch[i].url,
              anchorText: nl.anchorText,
            });
          }
        }
      }
    }
  }

  return { candidates: allCandidates, pagesCrawled };
}

// ---------------------------------------------------------------------------
// Ranking, Deduplication & Orchestrated Discovery
// ---------------------------------------------------------------------------

export function fileSizeRankScore(bytes, { isRadio = false } = {}) {
  if (isRadio) return 75;
  if (!bytes || bytes <= 0) return 50;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1.5 && mb <= 18) return 100;
  if (mb > 18 && mb <= 65) return 92;
  if (mb >= 0.8 && mb < 1.5) return 76;
  if (mb < 0.25) return 15;
  if (mb < 0.7) return 35;
  return 45;
}

function formatQualityScore(track) {
  const low = `${track.audioUrl || ''} ${track.contentType || ''}`.toLowerCase();
  if (low.includes('.flac') || low.includes('audio/flac')) return 14;
  if (low.includes('.wav') || low.includes('audio/wav') || low.includes('.alac')) return 11;
  if (low.includes('.m4a') || low.includes('.aac') || low.includes('audio/mp4') || low.includes('audio/aac')) return 7;
  if (low.includes('.mp3') || low.includes('audio/mpeg')) return 5;
  if (low.includes('.ogg') || low.includes('.opus')) return 4;
  return 0;
}

export function rankAndDeduplicateTracks(
  tracks,
  query,
  {
    limit = 15,
    intent = 'song',
    detectedArtist = '',
    collabArtists = [],
    detectedTitle = '',
    detectedAlbum = '',
    aliases = [],
    titleAliases = [],
    expandedTrackTitles = [],
    requireRelevance = false,
    allowPreviews = false,
    allowCovers = false,
  } = {},
) {
  const byUrl = new Map();
  for (const rawTrack of tracks) {
    const t = normalizeUploaderTrack(rawTrack, { userQuery: query, toSimplifiedFn: toSimplifiedCjk });
    const key = canonicalAudioUrl(t.audioUrl);
    if (!key || byUrl.has(key)) continue;
    byUrl.set(key, t);
  }

  const entities = parseQueryEntities(query, intent === 'auto' ? 'song' : intent, {
    toSimplifiedFn: toSimplifiedCjk,
  });
  const ctx = {
    query,
    intent: intent === 'auto' ? 'song' : intent,
    detectedArtist: detectedArtist || entities.detectedArtist,
    artistSplitAmbiguous: entities.artistSplitAmbiguous,
    collabArtists: collabArtists.length > 0 ? collabArtists : entities.collabArtists,
    detectedTitle: detectedTitle || entities.detectedTitle,
    detectedAlbum: detectedAlbum || entities.detectedAlbum,
    aliases: [...new Set([...aliases, ...entities.artistAliases])],
    titleAliases: [...new Set([...titleAliases, ...entities.titleAliases])],
    expandedTrackTitles,
    allowPreviews,
    allowCovers,
    toSimplifiedFn: toSimplifiedCjk,
    isNonMusicFn: isNonMusicTrack,
  };

  const scored = [];
  for (const t of byUrl.values()) {
    const isRadio = Boolean(t.isRadio);
    if (requireRelevance) {
      const res = scoreTrackForIntent(t, ctx);
      if (!res.accepted) continue;
      scored.push({ track: t, score: res.score });
    } else {
      if (!isRadio && !allowPreviews) {
        if (typeof t.durationMs === 'number' && t.durationMs > 0 && t.durationMs < 60000) continue;
        if (typeof t.fileSizeBytes === 'number' && t.fileSizeBytes > 0 && t.fileSizeBytes < 650000) continue;
      }
      if (!isRadio && !allowCovers && isCoverOrDerivativeTrack(t, { userQuery: query })) {
        continue;
      }
      const res = scoreTrackForIntent(t, { ...ctx, intent: isRadio ? 'radio' : ctx.intent });
      const sizeScore = fileSizeRankScore(t.fileSizeBytes, { isRadio });
      const fmtBonus = formatQualityScore(t);
      scored.push({
        track: t,
        score: (res.accepted ? res.score : res.relevance * 4) + sizeScore + fmtBonus,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const seenSongs = new Set();
  const primary = [];
  const duplicates = [];
  for (const s of scored) {
    const songKey = `${toSimplifiedCjk(cleanTrackTitle(s.track.title)).toLowerCase()}|${toSimplifiedCjk(String(s.track.artist ?? '')).toLowerCase()}`;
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
  enableWebCrawl = true,
  maxHops = 3,
  seeds = [],
  allowPreviews = false,
  allowCovers = false,
  probeConcurrency = 6,
  skillRoot = DEFAULT_SKILL_ROOT,
  seedPath = null,
  fetchImpl = fetch,
} = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return { query: '', tracks: [], seedHits: 0, webCrawlPages: 0, probedCount: 0, rejectedCount: 0 };

  const effectiveIntent = intent === 'auto' ? 'song' : intent;
  const entities = parseQueryEntities(trimmed, effectiveIntent, { toSimplifiedFn: toSimplifiedCjk });
  const searchQueries = [trimmed];
  const pushQuery = (q, front = false) => {
    const clean = String(q ?? '').trim();
    if (!clean) return;
    if (searchQueries.some((x) => x.toLowerCase() === clean.toLowerCase())) return;
    if (front) searchQueries.splice(1, 0, clean);
    else searchQueries.push(clean);
  };

  let detectedArtist = entities.detectedArtist;
  const collabArtists = [...entities.collabArtists];
  const detectedTitle = entities.detectedTitle;
  let detectedAlbum = entities.detectedAlbum;
  const discoveredAliases = [...entities.artistAliases];
  const discoveredTitleAliases = [...entities.titleAliases];
  const expandedTrackTitles = [];

  const pushAlias = (a) => {
    const clean = String(a ?? '').trim();
    if (!clean || isKaraokeOrTributeMetadata(clean)) return;
    if (!discoveredAliases.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      discoveredAliases.push(clean);
    }
  };

  // Prioritize Simplified CJK variant if query has Traditional CJK
  const hasHanzi = /[\u4e00-\u9fff]/.test(trimmed);
  const hasEastAsian = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(trimmed);
  const simpTrimmed = hasHanzi ? toSimplifiedCjk(trimmed) : trimmed;
  if (hasHanzi && simpTrimmed !== trimmed) pushQuery(simpTrimmed, true);

  // Prioritize built-in cross-script aliases right at the FRONT of searchQueries!
  if (effectiveIntent === 'artist') {
    for (const a of entities.artistAliases.slice(0, 2)) pushQuery(a, true);
    if (collabArtists.length >= 2) pushQuery(collabArtists[0], true);
  } else if (effectiveIntent === 'song') {
    const enArtist = entities.artistAliases.find((a) => /^[A-Za-z0-9\s.&'-]+$/.test(a));
    const enTitle = entities.titleAliases.find((t) => /^[A-Za-z0-9\s.&'-]+$/.test(t));
    if (enArtist && enTitle) {
      pushQuery(`${enArtist} ${enTitle}`, true);
      // Shorten multi-word artist aliases like "Seo Taiji and Boys" -> "Seo Taiji I Know"
      const shortArt = enArtist.split(/\s+(?:and|&)\s+/i)[0]?.trim();
      if (shortArt && shortArt !== enArtist && shortArt.length >= 3) {
        pushQuery(`${shortArt} ${enTitle}`, true);
      }
    } else if (enArtist && detectedTitle) {
      pushQuery(`${enArtist} ${detectedTitle}`, true);
    }
    if (collabArtists.length >= 2 && detectedTitle) {
      pushQuery(`${collabArtists[0]} ${detectedTitle}`, true);
    }
  } else if (effectiveIntent === 'album') {
    const enArtist = entities.artistAliases.find((a) => /^[A-Za-z0-9\s.&'-]+$/.test(a));
    if (enArtist && detectedAlbum) pushQuery(`${enArtist} ${detectedAlbum}`, true);
    if (enArtist) pushQuery(enArtist, true);
  }

  if (!seedOnly) {
    if (effectiveIntent === 'lyrics') {
      const lrcHits = await lookupLyricsLrclib(trimmed, { fetchImpl });
      if (lrcHits.length > 0) {
        const best = lrcHits[0];
        searchQueries.unshift(`${best.artistName} ${best.trackName}`.trim());
      }
    } else if (effectiveIntent === 'artist') {
      const exp = await expandArtistItunes(trimmed, { limit: 8, fetchImpl });
      for (const a of exp.artistAliases.slice(0, 2)) {
        pushAlias(a);
        pushQuery(a, true);
      }
      for (const s of exp.songTitles.slice(0, 5)) {
        expandedTrackTitles.push(s);
        pushQuery(`${trimmed} ${s}`);
      }
    } else if (effectiveIntent === 'album') {
      const exp = await expandAlbumItunes(trimmed, {
        artistHint: detectedArtist,
        albumHint: detectedAlbum,
        limit: 10,
        fetchImpl,
      });
      if (exp.albumArtist && !detectedArtist) detectedArtist = exp.albumArtist;
      if (exp.albumName) detectedAlbum = exp.albumName;
      if (exp.albumArtist) pushAlias(exp.albumArtist);
      if (exp.tracks.length > 0) {
        for (const tr of exp.tracks.slice(0, 6)) {
          expandedTrackTitles.push(tr.title);
          pushQuery(`${tr.artist || detectedArtist} ${tr.title}`.trim());
        }
      } else if (detectedArtist) {
        // Ported from MZBox v1: when exact regional/compilation album isn't on iTunes,
        // fall back to expanding the artist's representative catalog!
        const artExp = await expandArtistItunes(detectedArtist, { limit: 8, fetchImpl });
        for (const a of artExp.artistAliases.slice(0, 2)) pushAlias(a);
        for (const s of artExp.songTitles.slice(0, 5)) {
          expandedTrackTitles.push(s);
          pushQuery(`${detectedArtist} ${s}`.trim());
        }
      }
    }

    const looksRomanizedKo =
      !hasEastAsian &&
      /^[A-Z][a-z]{1,12}\s+[A-Z][a-z]{1,12}-[a-z]{1,12}/.test(trimmed);
    if (hasEastAsian || looksRomanizedKo) {
      const aliases = await resolveCrossScriptAliases(trimmed, {
        isArtist: effectiveIntent === 'artist',
        fetchImpl,
      });
      for (const a of aliases.slice(0, 3)) {
        if (effectiveIntent === 'artist') {
          pushAlias(a);
          pushQuery(a, true);
        } else if (effectiveIntent === 'song') {
          // Only push FULL song queries (never bare artist names!) into song searchQueries
          const aToks = tokenize(a);
          const isArtistOnly = discoveredAliases.some((da) => da.toLowerCase() === a.toLowerCase()) ||
            (detectedArtist && a.toLowerCase() === detectedArtist.toLowerCase());
          if (!isArtistOnly && aToks.length >= 2) {
            pushAlias(a);
            pushQuery(a, true);
          }
        } else {
          pushAlias(a);
        }
      }
      // For romanized Korean songs (e.g. "Jo Sung-mo Let me love"), resolve native Korean artist alias for Archive/Seed scoring
      if (looksRomanizedKo && detectedArtist) {
        const koArtistAliases = await resolveWikipediaNativeAlias(detectedArtist, { fetchImpl });
        for (const ka of koArtistAliases) pushAlias(ka);
      }
    }
  }

  const rankOpts = {
    intent: effectiveIntent,
    detectedArtist,
    artistSplitAmbiguous: entities.artistSplitAmbiguous,
    collabArtists,
    detectedTitle,
    detectedAlbum,
    aliases: discoveredAliases,
    titleAliases: discoveredTitleAliases,
    expandedTrackTitles,
    requireRelevance: effectiveIntent !== 'radio' && effectiveIntent !== 'genre',
    allowPreviews,
    allowCovers,
  };

  // Stage A: Fast local gzipped Seed Catalog lookup (<30ms, intent & album-tracklist aware!)
  const seedMatches = (useSeed && effectiveIntent !== 'radio')
    ? await searchSeedCatalog(searchQueries[0], {
        ...rankOpts,
        limit: Math.max(limit * 2, 20),
        skillRoot,
        seedPath,
      })
    : [];

  // Stage B: Live open public audio APIs (skip live fan-out if seed already has plenty of high-precision hits & trustSeed,
  // and keep Archive.org concurrency polite to avoid per-IP rate limiting!)
  let liveCandidates = [];
  const skipLive = seedOnly || (trustSeed && seedMatches.length >= limit);
  if (!skipLive) {
    // Limit live open-API sub-queries to 3-4 highest-value queries (primary + EN/Romanized alias + top expanded)
    const maxLiveQ = seedMatches.length >= Math.min(limit, 6) ? 2 : (effectiveIntent === 'album' || effectiveIntent === 'artist' ? 4 : 3);
    const liveQueries = searchQueries.slice(0, maxLiveQ);
    const candidateBatches = await Promise.all(
      liveQueries.map(async (q, idx) => {
        if (effectiveIntent === 'radio') {
          return searchRadioBrowser(q, { limit: Math.max(limit, 10), byTag: false, fetchImpl });
        }
        const isPureHanzi = /^[\u4e00-\u9fff\s]+$/.test(q.trim());
        const calls = [
          searchInternetArchive(q, {
            limit: idx <= 1 ? 9 : 4,
            maxTracksPerItem: 5,
            enableDiscographyFallback: idx === 0,
            detectedArtist,
            detectedTitle: effectiveIntent === 'song' ? detectedTitle : '',
            artistAliases: discoveredAliases,
            titleAliases: discoveredTitleAliases,
            fetchImpl,
          }),
          ...(!isPureHanzi ? [searchAudius(q, { limit: idx === 0 ? 10 : 5, fetchImpl })] : []),
          ...(!isPureHanzi ? [searchHearThis(q, { limit: idx === 0 ? 8 : 4, fetchImpl })] : []),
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

  const relevantSoFar = rankAndDeduplicateTracks([...seedMatches, ...liveCandidates], searchQueries[0], {
    ...rankOpts,
    limit: Math.max(limit * 2, 24),
  });

  // Stage C: Multi-Hop Web Audio Crawler + MusicTrove CN (ported from MZBox v1)
  let crawledCandidates = [];
  let webCrawlPages = 0;
  const shouldCrawl =
    !skipLive &&
    enableWebCrawl &&
    effectiveIntent !== 'radio' &&
    (seeds.length > 0 || relevantSoFar.length < Math.min(limit, 5));
  if (shouldCrawl) {
    let effectiveSeeds = [...seeds];
    if (effectiveSeeds.length === 0) {
      // Fan out seed discovery across primary query, cross-script alias, top expanded song, and MusicTrove CN!
      const crawlSeedQueries = [];
      for (const sq of searchQueries) {
        if (crawlSeedQueries.length >= 3) break;
        if (!crawlSeedQueries.includes(sq)) crawlSeedQueries.push(sq);
      }
      // For artist queries with expanded top songs (e.g. B.B.クィーンズ -> おどるポンポコリン),
      // ensure at least one top-song query is crawled!
      if (effectiveIntent === 'artist' && expandedTrackTitles.length > 0) {
        const cleanTopSong = expandedTrackTitles
          .map((t) => t.replace(/[～〜].*$/, '').trim())
          .find((t) => t.length >= 2);
        const enArt = discoveredAliases.find((a) => /^[A-Za-z0-9\s.&'-]+$/.test(a));
        if (cleanTopSong) {
          const topSongQ = `${enArt || trimmed} ${cleanTopSong}`.trim();
          if (!crawlSeedQueries.includes(topSongQ)) {
            crawlSeedQueries.splice(Math.min(2, crawlSeedQueries.length), 0, topSongQ);
          }
        }
      }
      const mtQuery = effectiveIntent === 'album' && detectedArtist
        ? detectedArtist
        : trimmed;
      const [mtSeeds, ...webSeedBatches] = await Promise.all([
        searchMusicTroveCn(mtQuery, {
          limit: 6,
          strictSongMatch: effectiveIntent === 'song',
          fetchImpl,
        }),
        ...crawlSeedQueries.map((sq, idx) =>
          searchWebAudioSeeds(sq, {
            maxSeeds: idx === 0 ? 10 : 6,
            useBrowserFallback: idx === 0,
            fetchImpl,
          }),
        ),
      ]);

      // Interleave MusicTrove CN + web seeds so crawler explores diverse high-value pages first
      const seenSeedUrls = new Set();
      const pushSeed = (s) => {
        const u = typeof s === 'string' ? s : s?.url;
        if (!u || seenSeedUrls.has(u)) return;
        seenSeedUrls.add(u);
        effectiveSeeds.push(s);
      };
      for (const s of mtSeeds) pushSeed(s);
      const maxBatchLen = Math.max(0, ...webSeedBatches.map((b) => b.length));
      for (let r = 0; r < maxBatchLen && effectiveSeeds.length < 18; r++) {
        for (const b of webSeedBatches) {
          if (r < b.length) pushSeed(b[r]);
        }
      }
    }

    if (effectiveSeeds.length > 0) {
      const crawlQuery = [searchQueries[0], ...discoveredAliases.slice(0, 2), ...expandedTrackTitles.slice(0, 3)]
        .filter(Boolean)
        .join(' ');
      const crawled = await crawlWebAudioPages({
        query: crawlQuery,
        seeds: effectiveSeeds,
        maxHops,
        maxPages: 18,
        fetchImpl,
      });
      crawledCandidates = crawled.candidates;
      webCrawlPages = crawled.pagesCrawled;
    }
  }

  const preRanked = rankAndDeduplicateTracks(
    [...seedMatches, ...crawledCandidates, ...liveCandidates],
    searchQueries[0],
    {
      ...rankOpts,
      limit: Math.max(limit * 2, 24),
    },
  );

  if (!probe) {
    return {
      query: trimmed,
      expandedQueries: searchQueries,
      seedHits: seedMatches.length,
      webCrawlPages,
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

  const finalTracks = rankAndDeduplicateTracks(verified, searchQueries[0], {
    ...rankOpts,
    limit,
  });
  return {
    query: trimmed,
    expandedQueries: searchQueries,
    seedHits: seedMatches.length,
    webCrawlPages,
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

/** Resolves saved/auto-detected WebDAV config and derives `<sharedRoot>/{inbox,outbox,playlists}`. */
async function resolveWebdavMailboxConfig({ configPath = DEFAULT_CONFIG_PATH, explicit = {}, fetchImpl = fetch } = {}) {
  const cfg = await resolveEffectiveCloudConfig({ explicit, configPath, fetchImpl });
  if (cfg.provider !== 'webdav' || !cfg.baseUrl) {
    throw new Error('WebDAV cloud config is required for cloud inbox/outbox operations (run `detect` or `configure`)');
  }
  const sharedRoot = deriveWebdavSharedRoot(cfg.remoteFolder || 'playlists');
  const joinFolder = (sub) => (sharedRoot ? `${sharedRoot}/${sub}` : sub);
  return {
    cfg,
    sharedRoot,
    inboxFolder: joinFolder('inbox'),
    outboxFolder: joinFolder('outbox'),
    playlistsFolder: joinFolder('playlists'),
  };
}

/** Lists pending async tasks in WebDAV `<sharedRoot>/inbox/` (skipping already-done outbox items by default). */
export async function listWebdavInboxOnce({
  configPath = DEFAULT_CONFIG_PATH,
  explicit = {},
  requestId = '',
  includeDone = false,
  fetchImpl = fetch,
} = {}) {
  const { cfg, sharedRoot, inboxFolder, outboxFolder } = await resolveWebdavMailboxConfig({
    configPath,
    explicit,
    fetchImpl,
  });
  const authOpts = { baseUrl: cfg.baseUrl, user: cfg.user, pass: cfg.pass, bearerToken: cfg.bearerToken, fetchImpl };
  const [inboxEntries, outboxEntries] = await Promise.all([
    listWebdavFolder({ ...authOpts, remoteFolder: inboxFolder }),
    listWebdavFolder({ ...authOpts, remoteFolder: outboxFolder }),
  ]);

  const doneIds = new Set();
  for (const oe of outboxEntries) {
    if (oe.isFolder || !oe.name.endsWith('.json')) continue;
    try {
      const raw = await readWebdavText({ ...authOpts, remoteFolder: outboxFolder, remoteFilename: oe.name });
      if (!raw) continue;
      const rec = JSON.parse(raw);
      if (rec?.status === 'done') {
        doneIds.add(String(rec.requestId || oe.name.replace(/\.json$/i, '')));
      }
    } catch { /* ignore */ }
  }

  const tasks = [];
  for (const ie of inboxEntries) {
    if (ie.isFolder || !ie.name.endsWith('.json')) continue;
    try {
      const raw = await readWebdavText({ ...authOpts, remoteFolder: inboxFolder, remoteFilename: ie.name });
      if (!raw) continue;
      const task = JSON.parse(raw);
      const id = String(task.requestId || ie.name.replace(/\.json$/i, ''));
      if (requestId && id !== requestId) continue;
      if (!includeDone && doneIds.has(id)) continue;
      tasks.push({ ...task, _filename: ie.name, _alreadyDone: doneIds.has(id) });
    } catch { /* ignore */ }
  }

  return {
    cloudRoot: `/${sharedRoot}`,
    pendingCount: tasks.length,
    tasks,
  };
}

/** Writes an async task receipt JSON to WebDAV `<sharedRoot>/outbox/<requestId>.json`. */
export async function writeWebdavOutboxReceipt({
  requestId,
  status = 'done',
  playlistPath = '',
  trackCount = 0,
  message = '',
  protocol = 'mzbox.agent.task.v1',
  configPath = DEFAULT_CONFIG_PATH,
  explicit = {},
  fetchImpl = fetch,
} = {}) {
  const cleanId = String(requestId || '').replace(/[^A-Za-z0-9_.-]/g, '');
  if (!cleanId) throw new Error('write-outbox requires --request-id <id>');
  const { cfg, outboxFolder } = await resolveWebdavMailboxConfig({ configPath, explicit, fetchImpl });
  const receipt = {
    protocol,
    requestId: cleanId,
    status,
    updatedAt: new Date().toISOString(),
    ...(playlistPath ? { playlistPath } : {}),
    trackCount: Number(trackCount || 0),
    message,
  };
  const upload = await uploadWebdav({
    baseUrl: cfg.baseUrl,
    remoteFolder: outboxFolder,
    remoteFilename: `${cleanId}.json`,
    content: `${JSON.stringify(receipt, null, 2)}\n`,
    contentType: 'application/json; charset=utf-8',
    preserveExtension: true,
    user: cfg.user,
    pass: cfg.pass,
    bearerToken: cfg.bearerToken,
    fetchImpl,
  });
  return { ok: true, remotePath: upload.remotePath, receipt };
}

/** Extracts structured search queries from a task's `songs[]`, `query`, or `《...》` prompt titles without any LLM. */
export function extractStructuredQueriesFromTask(req) {
  const explicitSongs = Array.isArray(req?.songs)
    ? req.songs.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  if (explicitSongs.length > 0) return explicitSongs.slice(0, 15);

  const explicitQuery = String(req?.query || '').trim();
  const prompt = String(req?.prompt || '').trim();
  if (explicitQuery) return [explicitQuery];
  if (!prompt) return [];

  // Extract artist hint from 「李圣杰」, 歌手李圣杰, or 整理/生成/找 李圣杰（Sam Lee）的...
  const artistMatch =
    /[「『]([^「」『』]{2,20})[」』]/.exec(prompt) ||
    /(?:歌手|组合|乐队|艺人)\s*[:：]?\s*([\u4e00-\u9fffA-Za-z0-9\s]{2,20}?)(?=[（(的，,。\n]|$)/.exec(prompt) ||
    /(?:整理|生成|搜索|查找|找)\s*(?:华语|港台|欧美|日本|韩国)?(?:歌手|组合|乐队|艺人)?\s*([\u4e00-\u9fff]{2,8})(?=[（(的\s，,。]|$)/.exec(prompt);
  const artistHint = artistMatch?.[1]?.trim() || '';
  const bracketTitles = [...prompt.matchAll(/《([^《》]{1,40})》/g)]
    .map((m) => m[1].trim())
    .filter((t, i, arr) => t && arr.indexOf(t) === i);
  if (bracketTitles.length >= 2) {
    return bracketTitles
      .slice(0, 10)
      .map((t) => (artistHint ? `${artistHint} ${t}` : t));
  }
  if (artistHint && bracketTitles.length === 1) {
    return [`${artistHint} ${bracketTitles[0]}`];
  }
  if (artistHint) return [artistHint];
  return [prompt.split(/\r?\n/)[0].slice(0, 80)];
}

/** Polls WebDAV `<sharedRoot>/inbox/` once, builds verified playlists, uploads to `playlists/`, and writes `outbox/` receipts. */
export async function processWebdavInboxOnce({
  configPath = DEFAULT_CONFIG_PATH,
  explicit = {},
  requestId = '',
  fetchImpl = fetch,
  skillRoot = DEFAULT_SKILL_ROOT,
} = {}) {
  const { cfg, playlistsFolder } = await resolveWebdavMailboxConfig({ configPath, explicit, fetchImpl });
  const listing = await listWebdavInboxOnce({
    configPath,
    explicit,
    requestId,
    includeDone: Boolean(requestId),
    fetchImpl,
  });
  const processed = [];

  for (const req of listing.tasks) {
    const id = String(req.requestId || req._filename.replace(/\.json$/i, ''));
    const protocol = req.protocol || 'mzbox.agent.task.v1';
    try {
      const queries = extractStructuredQueriesFromTask(req);
      if (queries.length === 0) throw new Error('Request missing query/prompt');
      const limit = Math.min(50, Math.max(1, Number(req.limit ?? 12)));
      const intent = ['song', 'artist', 'album', 'genre', 'lyrics', 'radio'].includes(req.intent)
        ? req.intent
        : (queries.length > 1 ? 'song' : 'auto');

      let mergedTracks = [];
      if (queries.length === 1) {
        const result = await discoverAndVerify({
          query: queries[0],
          intent,
          limit,
          probe: true,
          useSeed: req.useSeed !== false,
          enableWebCrawl: true,
          skillRoot,
          fetchImpl,
        });
        mergedTracks = result.tracks;
      } else {
        const perSongLimit = Math.max(1, Math.ceil(limit / queries.length));
        const batches = await mapConcurrent(queries.slice(0, 12), 2, async (q) => {
          const r = await discoverAndVerify({
            query: q,
            intent: 'song',
            limit: perSongLimit,
            probe: true,
            useSeed: req.useSeed !== false,
            enableWebCrawl: true,
            skillRoot,
            fetchImpl,
          });
          return r.tracks;
        });
        mergedTracks = rankAndDeduplicateTracks(batches.flat(), queries.join(' '), {
          limit,
          requireRelevance: false,
        });
      }

      if (mergedTracks.length === 0) {
        let savedSearch = {};
        try {
          savedSearch = (await loadCloudConfig(configPath))?.search || {};
        } catch { /* ignore */ }
        const hasSearchEngine = Boolean(
          process.env.SEARXNG_URL ||
          process.env.TAVILY_API_KEY ||
          process.env.SERPER_API_KEY ||
          process.env.BRAVE_API_KEY ||
          savedSearch.searxngUrl ||
          savedSearch.tavilyApiKey ||
          savedSearch.serperApiKey ||
          savedSearch.braveApiKey,
        );
        const rec = await writeWebdavOutboxReceipt({
          requestId: id,
          status: 'blocked',
          trackCount: 0,
          protocol,
          message: hasSearchEngine
            ? `独立 CLI 已通过搜索源 + 种子库 + 公开音频目录检索 ${queries.length} 组关键词（${queries.join(' / ')}），抓取页面仅包含网盘分享帖、商业流媒体网页或铃声短片，未找到通过完整度与可播放性验证的直连音频流。`
            : `独立 CLI 已检索 ${queries.length} 组关键词（种子库 + 公开音频目录 + 多跳网页抓取），未找到通过完整度与可播放性验证的音频流；可运行 open-audio-playlist setup 自动部署搜索源。`,
          configPath,
          explicit,
          fetchImpl,
        });
        processed.push(rec.receipt);
        continue;
      }

      const suggested = req.output?.suggestedFilename || `${slugify(queries[0])}.mzlist.m3u8`;
      const safeFilename = sanitizeFilename(suggested);
      const isMzboxFormat = protocol === 'mzbox.agent.task.v1' || safeFilename.endsWith('.mzlist.m3u8');
      const m3u = formatM3u8({
        name: String(req.name || queries[0] || req.prompt).trim().slice(0, 48),
        description: req.prompt || '',
        tracks: mergedTracks,
        profile: isMzboxFormat || req.output?.profile === 'extended' ? 'extended' : 'standard',
        playlistHeader: isMzboxFormat ? '#MZBOX-PLAYLIST:1' : (req.output?.playlistHeader || ''),
        playlistMetaPrefix: isMzboxFormat ? '#MZBOX-META:' : (req.output?.playlistMetaPrefix || '#EXT-PLAYLIST-META:'),
        trackMetaPrefix: isMzboxFormat ? '#EXT-MZBOX:' : (req.output?.trackMetaPrefix || '#EXT-AUDIO-META:'),
      });

      await uploadWebdav({
        baseUrl: cfg.baseUrl,
        remoteFolder: playlistsFolder,
        remoteFilename: safeFilename,
        content: m3u,
        user: cfg.user,
        pass: cfg.pass,
        bearerToken: cfg.bearerToken,
        fetchImpl,
      });

      const playlistRef = isMzboxFormat ? `/MZBox/playlists/${safeFilename}` : `playlists/${safeFilename}`;
      const rec = await writeWebdavOutboxReceipt({
        requestId: id,
        status: 'done',
        playlistPath: playlistRef,
        trackCount: mergedTracks.length,
        protocol,
        message: `独立 CLI 已验证并生成 ${mergedTracks.length} 首完整版可播曲目，已写入 ${playlistRef}`,
        configPath,
        explicit,
        fetchImpl,
      });
      processed.push(rec.receipt);
    } catch (err) {
      const rec = await writeWebdavOutboxReceipt({
        requestId: id,
        status: 'error',
        trackCount: 0,
        protocol,
        message: String(err?.message || err),
        configPath,
        explicit,
        fetchImpl,
      });
      processed.push(rec.receipt);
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
  setup         One-step automated setup: deploy & start local SearXNG (127.0.0.1:18888) + save search config + verify cloud drives
  searxng       <install|start|stop|status> [--port 18888] Manage local SearXNG search engine container
  search        --query <q> [--intent song|artist|album|genre|lyrics|radio] [--limit 12] [--max-hops 3] [--no-web-crawl] [--seed-only] [--no-seed] [--trust-seed] [--no-probe]
  crawl         --query <q> [--seed <url>] [--seeds-file <json>] [--max-hops 3] [--limit 8]
  seed-stats    [--sample <prompt>] [--limit 10]
  probe         <url1> [url2 ...]
  build         --query <q> [--out <file.m3u8>] [--upload] [--provider ...] [--folder ...] [--name <title>] [--intent ...] [--limit 12] [--max-hops 3] [--no-web-crawl] [--profile standard|extended] [--seed-only] [--trust-seed]
  audit         --in <in.m3u8> [--out <out.m3u8>]
  detect        Auto-discover local cloud sync folders, OpenList/AList, rclone remotes, env vars & saved config
  configure     --provider <webdav|baidu|dropbox|quark|onedrive|local-sync|rclone> [--preset jianguoyun|openlist|koofr|infinicloud] [--url ...] [--user ...] [--pass ...] [--token ...] [--cookie ...] [--sync-dir ...] [--remote ...] [--folder ...]
  upload        --file <local.m3u8> [--remote-name <name.m3u8>] [--provider ...] [--preset ...] [--folder ...]
  inbox         [--request-id <id>] [--include-done] List pending tasks in configured WebDAV /inbox/
  write-outbox  --request-id <id> --status <done|blocked|error> [--playlist-path ...] [--track-count N] [--message ...]
  watch         (--dir <shared-root> | --cloud) [--once] [--interval 5000]
  version       Show local skill & seed catalog versions
  check-update  [--force] Check GitHub for newer skill or seed catalog versions
  update        [--seed-only] [--check-only] Download & verify latest skill/seed files`);
    process.exit(0);
  }

  if (cmd === 'setup') {
    const port = Number(args.port || DEFAULT_SEARXNG_PORT);
    const searxng = await ensureSearchBackendWithFallback({
      port,
      configPath: args.config || DEFAULT_CONFIG_PATH,
      proxyUrl: args.proxy || '',
      allowDocker: !args['no-docker'],
      allowPythonInstall: !args['no-python'],
      allowPublicPool: !args['no-public-pool'],
    });
    const cloud = await detectCloudTargets({
      configPath: args.config || DEFAULT_CONFIG_PATH,
    });
    console.log(JSON.stringify({
      ok: searxng.ok,
      tier: searxng.tier,
      searxng,
      cloudRecommended: cloud.recommended || null,
    }, null, 2));
    return;
  }

  if (cmd === 'searxng') {
    const action = (args._[0] || 'status').toLowerCase();
    const port = Number(args.port || DEFAULT_SEARXNG_PORT);
    if (action === 'install' || action === 'start') {
      const res = await ensureSearchBackendWithFallback({
        port,
        configPath: args.config || DEFAULT_CONFIG_PATH,
        proxyUrl: args.proxy || '',
        allowDocker: !args['no-docker'],
        allowPythonInstall: !args['no-python'],
        allowPublicPool: !args['no-public-pool'],
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (action === 'probe-public') {
      const list = await discoverPublicSearxngInstances({ limit: Number(args.limit || 5) });
      console.log(JSON.stringify({ count: list.length, instances: list }, null, 2));
      return;
    }
    if (action === 'stop') {
      const res = await stopLocalSearxng();
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const res = await getLocalSearxngStatus({
      port,
      configPath: args.config || DEFAULT_CONFIG_PATH,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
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
        enableWebCrawl: !args['no-web-crawl'],
        maxHops: Number(args['max-hops'] || 3),
        allowPreviews: Boolean(args['allow-previews']),
      }),
      maybeUpdateNotice(Boolean(args['no-update-check'])),
    ]);
    console.log(JSON.stringify({ ...res, ...(updateNotice ? { updateNotice } : {}) }, null, 2));
    return;
  }

  if (cmd === 'crawl') {
    const query = args.query || args._.join(' ');
    const seeds = [];
    if (args.seed) seeds.push(String(args.seed));
    if (args['seeds-file']) {
      const rawSeeds = JSON.parse(await fs.readFile(String(args['seeds-file']), 'utf8'));
      if (Array.isArray(rawSeeds)) seeds.push(...rawSeeds);
    }
    const effectiveSeeds = seeds.length > 0
      ? seeds
      : await searchWebAudioSeeds(query, { maxSeeds: 12 });
    const crawled = await crawlWebAudioPages({
      query,
      seeds: effectiveSeeds,
      maxHops: Number(args['max-hops'] || 3),
      maxPages: Number(args['max-pages'] || 16),
    });
    const probeResults = await mapConcurrent(crawled.candidates, 6, async (track) => {
      const res = await probeStream(track.audioUrl, { referer: track.sourcePageUrl });
      return { track, res };
    });
    const verified = probeResults
      .filter((x) => x.res.playable)
      .map((x) => ({
        ...x.track,
        verifiedPlayable: true,
        contentType: x.res.contentType || 'audio/mpeg',
        fileSizeBytes: x.track.fileSizeBytes ?? x.res.contentLength ?? null,
      }));
    const ranked = rankAndDeduplicateTracks(verified, query, {
      limit: Number(args.limit || 8),
      requireRelevance: false,
      allowPreviews: Boolean(args['allow-previews']),
    });
    console.log(JSON.stringify({
      query,
      seedCount: effectiveSeeds.length,
      pagesCrawled: crawled.pagesCrawled,
      rawCandidates: crawled.candidates.length,
      trackCount: ranked.length,
      tracks: ranked,
    }, null, 2));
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
        enableWebCrawl: !args['no-web-crawl'],
        maxHops: Number(args['max-hops'] || 3),
        allowPreviews: Boolean(args['allow-previews']),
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

  if (cmd === 'inbox') {
    const res = await listWebdavInboxOnce({
      configPath: args.config || DEFAULT_CONFIG_PATH,
      requestId: args['request-id'] || '',
      includeDone: Boolean(args['include-done']),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'write-outbox') {
    const res = await writeWebdavOutboxReceipt({
      requestId: args['request-id'] || args._[0] || '',
      status: args.status || 'done',
      playlistPath: args['playlist-path'] || '',
      trackCount: Number(args['track-count'] || 0),
      message: args.message || '',
      protocol: args.protocol || 'mzbox.agent.task.v1',
      configPath: args.config || DEFAULT_CONFIG_PATH,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'watch') {
    if (args.cloud) {
      if (args.once) {
        const res = await processWebdavInboxOnce({
          configPath: args.config || DEFAULT_CONFIG_PATH,
          requestId: args['request-id'] || '',
        });
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      const intervalMs = Math.max(2000, Number(args.interval || 5000));
      console.error(`Watching WebDAV /inbox/ every ${intervalMs}ms...`);
      for (;;) {
        const res = await processWebdavInboxOnce({
          configPath: args.config || DEFAULT_CONFIG_PATH,
        });
        if (res.length > 0) console.log(JSON.stringify(res));
        await new Promise((r) => setTimeout(r, intervalMs));
      }
    }
    const dir = args.dir || args._[0];
    if (!dir) throw new Error('watch requires --dir <shared-root> or --cloud');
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

let isEntrypoint = false;
if (process.argv[1]) {
  try {
    isEntrypoint = fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(__filename);
  } catch {
    isEntrypoint = path.resolve(process.argv[1]) === __filename;
  }
}
if (isEntrypoint) {
  // Automatically honor HTTP_PROXY / HTTPS_PROXY in Node's built-in fetch (Node 24+)
  const hasEnvProxy = Boolean(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy,
  );
  if (hasEnvProxy && process.env.NODE_USE_ENV_PROXY !== '1' && !process.execArgv.includes('--use-env-proxy') && !process.env._OAPS_PROXY_REEXEC) {
    const existingNoProxy = process.env.NO_PROXY || process.env.no_proxy || '';
    const loopbackDefaults = '127.0.0.1,localhost,::1,www.so.com,so.com,www.musictrove.cn,musictrove.cn';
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
