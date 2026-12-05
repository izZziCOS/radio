/* Station data: the directory's entries, slimmed down, and what the app works out from them. */
import { fold } from './text.js';

// "Character" filters, matched against station tags.
export const GENRES = [
  { id: 'all', label: 'All', re: null },
  { id: 'news', label: 'News & talk', re: /news|talk|traffic|information|politic|뉴스|ニュース/i },
  { id: 'pop', label: 'Pop & hits', re: /pop|hits|top ?40|oldies|city ?pop|idol|dance/i },
  { id: 'jazz', label: 'Jazz & classical', re: /jazz|classical|baroque|lo-?fi|ambient|chill|easy|lounge|gugak|traditional|piano/i },
  { id: 'anime', label: 'Anime & games', re: /anime|game|vgm|touhou|vocaloid|otaku|soundtrack|miku/i },
];

export const genreOf = (id) => GENRES.find((g) => g.id === id) || GENRES[0];

// Extra search words for well-known stations: native-script and romanized names, so that
// "케이비에스", "ニッポン放送" or "music fm" find stations the directory lists under another spelling.
export const ALIASES = [
  // Japan
  { cc: 'JP', re: /^nhk/i, words: 'エヌエイチケー 日本放送協会 nhkラジオ' },
  { cc: 'JP', re: /j-?wave/i, words: 'ジェイウェーブ' },
  { cc: 'JP', re: /tokyo ?fm|^tfm\b/i, words: '東京エフエム エフエム東京' },
  { cc: 'JP', re: /inter ?fm/i, words: 'インターエフエム' },
  { cc: 'JP', re: /^tbs/i, words: 'tbsラジオ 東京放送' },
  { cc: 'JP', re: /nippon ?(broadcasting|hoso)|ニッポン放送/i, words: 'ニッポン放送 nipponbroadcasting' },
  { cc: 'JP', re: /bunka ?hoso|joqr|文化放送/i, words: '文化放送 bunkahoso joqr' },
  { cc: 'JP', re: /radio ?nikkei|ラジオnikkei/i, words: 'ラジオ日経 日経 radionikkei' },
  { cc: 'JP', re: /fm ?802/i, words: 'エフエム802' },
  { cc: 'JP', re: /fm ?osaka/i, words: 'エフエム大阪' },
  { cc: 'JP', re: /shonan|湘南/i, words: '湘南 shonan' },
  { cc: 'JP', re: /kamakura|鎌倉/i, words: '鎌倉 kamakura' },
  { cc: 'JP', re: /setagaya|世田谷/i, words: '世田谷 setagaya' },
  // Korea
  { cc: 'KR', re: /^kbs/i, words: '케이비에스 한국방송' },
  { cc: 'KR', re: /cool ?fm|쿨/i, words: '쿨fm coolfm' },
  { cc: 'KR', re: /happy ?fm|해피/i, words: '해피fm happyfm' },
  { cc: 'KR', re: /classic|클래식/i, words: '클래식 classic' },
  { cc: 'KR', re: /mbc/i, words: '엠비씨 문화방송 munhwa' },
  { cc: 'KR', re: /fm ?4u/i, words: '에프엠포유' },
  { cc: 'KR', re: /sbs/i, words: '에스비에스 서울방송' },
  { cc: 'KR', re: /power ?fm|파워/i, words: '파워fm powerfm' },
  { cc: 'KR', re: /love ?fm|러브/i, words: '러브fm lovefm' },
  { cc: 'KR', re: /^ebs/i, words: '이비에스 교육방송 education' },
  { cc: 'KR', re: /^cbs/i, words: '씨비에스 기독교방송 christian' },
  { cc: 'KR', re: /음악/, words: 'music musicfm' },
  { cc: 'KR', re: /표준/, words: 'standard standardfm' },
  { cc: 'KR', re: /ytn/i, words: '와이티엔' },
  { cc: 'KR', re: /^tbs/i, words: '티비에스 교통방송 seoul' },
  { cc: 'KR', re: /tbn|교통/i, words: '티비엔 교통방송 traffic' },
  { cc: 'KR', re: /febc|극동/i, words: '극동방송 febc fareast' },
  { cc: 'KR', re: /arirang|아리랑/i, words: '아리랑 arirang' },
  { cc: 'KR', re: /gugak|국악/i, words: '국악방송 gugak traditional' },
  { cc: 'KR', re: /bbs|불교/i, words: '불교방송 buddhist' },
  { cc: 'KR', re: /pbc|평화/i, words: '평화방송 catholic' },
  { cc: 'KR', re: /국방/, words: 'kookbang defense military' },
  { cc: 'KR', re: /obs/i, words: '오비에스 경인' },
  // Anywhere
  { re: /afn/i, words: 'american forces network 米軍 미군' },
];

export function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The fields the app uses from a Radio Browser station entry. */
export function slim(s) {
  return {
    id: s.stationuuid,
    name: (s.name || 'Unnamed station').trim(),
    url: (s.url_resolved || s.url || '').trim(),
    homepage: s.homepage || '',
    favicon: (s.favicon || '').trim(),
    tags: (s.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
    codec: s.codec && s.codec !== 'UNKNOWN' ? s.codec : '',
    bitrate: s.bitrate || 0,
    hls: !!s.hls,
    votes: s.votes || 0,
    clicks: s.clickcount || 0,
    region: s.state || '',
    cc: s.countrycode || '',
    lat: typeof s.geo_lat === 'number' ? s.geo_lat : null,
    lon: typeof s.geo_long === 'number' ? s.geo_long : null,
  };
}

/** Drop stations without a stream and repeats of a stream or a name. Expects popular ones first. */
export function dedupe(stations) {
  const seenUrl = new Set();
  const seenName = new Set();
  const out = [];
  for (const s of stations) { // sorted by popularity, so the first copy wins
    const nameKey = s.name.toLowerCase().replace(/\s+/g, ' ');
    if (!s.url || seenUrl.has(s.url) || seenName.has(nameKey)) continue;
    seenUrl.add(s.url);
    seenName.add(nameKey);
    out.push(s);
  }
  return out;
}

export const isSecure = (s) => s.url.toLowerCase().startsWith('https:');

/** The language of a station's name, for lang attributes: Han characters look different in Japanese and Korean. */
export const langOf = (s) => ({ JP: 'ja', KR: 'ko' })[s.cc] || '';

export function qualityBars(s) {
  const b = s.bitrate;
  if (!b) return 0;
  if (b < 64) return 1;
  if (b < 96) return 2;
  if (b < 128) return 3;
  if (b < 192) return 4;
  return 5;
}

export function streamLabel(s) {
  if (s.hls && !s.codec) return 'HLS';
  return [s.codec || '—', s.bitrate ? String(s.bitrate) : ''].filter(Boolean).join(' · ');
}

/** Approximate distance in km; good enough for a few tens of kilometres. */
export function kmBetween(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.hypot(x, y) * 6371;
}

/**
 * Lookups that fill the directory's gaps from the rules in meta.js (passed in as `rules`, so tests can
 * load them without a browser). The station objects are never changed, so saved snapshots stay as
 * the directory sent them and new rules apply at once.
 */
export function createCatalog(rules = {}) {
  const M = {
    online: rules.STATION_ONLINE || null,
    meta: rules.STATION_META || [],
    cityWords: rules.CITY_WORDS || {},
    regionFixes: rules.REGION_FIXES || {},
    tagWords: rules.TAG_WORDS || [],
    quiet: rules.QUIET_TAGS || null,
    geo: rules.GEO_CITIES || {},
    geoMax: rules.GEO_MAX_KM || 25,
    geoSkip: rules.GEO_PLACEHOLDERS || [],
  };

  function cleanRegion(region) {
    const r = (region || '').trim();
    const fixed = M.regionFixes[r.toLowerCase()];
    if (fixed != null) return fixed;
    if (r.startsWith('#')) return '';
    // "tokyo" -> "Tokyo"; leave mixed-case and non-Latin names alone.
    return r === r.toLowerCase() ? r.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : r;
  }

  function geoCity(s) {
    if (typeof s.lat !== 'number' || typeof s.lon !== 'number') return '';
    if (M.geoSkip.some(([la, lo]) => Math.abs(la - s.lat) < 0.01 && Math.abs(lo - s.lon) < 0.01)) return '';
    let best = '';
    let bestKm = M.geoMax;
    for (const [name, la, lo] of M.geo[s.cc] || []) {
      const km = kmBetween(s.lat, s.lon, la, lo);
      if (km < bestKm) { bestKm = km; best = name; }
    }
    return best;
  }

  const tagKey = (t) => t.toLowerCase().replace(/[\s-]/g, '');
  const infoCache = new WeakMap();
  /** { city, tags, shown }: the station's city and tags with gaps filled; `shown` drops noise tags. */
  function info(s) {
    let out = infoCache.get(s);
    if (out) return out;
    const forCc = (r) => !r.cc || r.cc === s.cc;
    const meta = M.meta.find((m) => forCc(m) && m.re.test(s.name));
    const online = M.online && M.online.test([s.name, s.homepage, s.url].join(' '));
    const named = (M.cityWords[s.cc] || []).find(([re]) => re.test(s.name));
    const city = (online && 'Online') || (named && named[1]) || cleanRegion(s.region) ||
      (meta && meta.city) || geoCity(s) || '';

    const tags = [];
    const seen = new Set();
    const add = (t) => { const k = tagKey(t); if (k && !seen.has(k)) { seen.add(k); tags.push(t); } };
    for (const t of (meta && meta.tags) || []) add(t);
    for (const t of s.tags) add(t);
    for (const [re, t] of M.tagWords) if (re.test(s.name)) add(t);
    const shown = M.quiet ? tags.filter((t) => !M.quiet.test(t)) : tags;

    out = { city, tags, shown };
    infoCache.set(s, out);
    return out;
  }

  const shownTags = (s) => info(s).shown.slice(0, 4).join(', ');
  const matchesGenre = (s, g) => !g.re || info(s).tags.some((t) => g.re.test(t)) || g.re.test(s.name);

  const searchCache = new WeakMap();
  /** Everything search looks at for a station, folded. */
  function searchText(s) {
    let text = searchCache.get(s);
    if (text == null) {
      let host = '';
      try { host = new URL(s.homepage).hostname.replace(/^www\./, ''); } catch { /* no homepage */ }
      const words = ALIASES.filter((a) => (!a.cc || a.cc === s.cc) && a.re.test(s.name)).map((a) => a.words);
      // "|" keeps one field's end from matching into the next field's start.
      text = fold([s.name, s.region, info(s).city, ...info(s).tags, host, ...words].join('|'));
      searchCache.set(s, text);
    }
    return text;
  }

  return { info, shownTags, matchesGenre, searchText, cleanRegion, geoCity };
}
