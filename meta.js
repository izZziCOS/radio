/*
 * Extra station metadata. The Radio Browser directory leaves the city and tags blank for many
 * stations, even big networks, so the app fills the gaps from these rules. Nothing here replaces
 * data the directory has; it only adds to it (except ONLINE, which wins over a city).
 *
 * The city shown for a station is the first of:
 *   1. "Online", if it matches STATION_ONLINE (internet-only stations, checked by hand);
 *   2. a city named in the station's name (CITY_WORDS);
 *   3. the directory's own region, cleaned up (see REGION_FIXES);
 *   4. the city of a matching STATION_META entry;
 *   5. the nearest city in GEO_CITIES to the directory's coordinates, if one is close enough.
 *
 * Tags shown are the STATION_META tags, then the directory's tags, then TAG_WORDS found in the name.
 */

/* Internet-only stations, matched against the name, homepage and stream address. */
window.STATION_ONLINE = new RegExp([
  'asia ?dream ?radio', 'torontocast', 'plaza\\.one', 'nightwave plaza', 'listen\\.?moe', 'gensokyo',
  'vocaloid ?radio', 'otaku ?music ?radio', 'big ?b ?radio', 'bigbradio', 'citypop\\.one', 'city ?poppers',
  'boxradio', 'zeno\\.fm', 'neko-network', 'r-a-d\\.io', 'rainwave', 'jpopsuki', 'miku\\.fm', 'kawaii anime',
  'animenfo', 'novawap', 'tilderadio', 'nonstopcasiopea', 'radioalps', 'supertokio', 'inlive\\.co\\.kr',
  'sayclub', 'hkradio', 'jphip', 'gyusyabu', 'vrctv\\.jp', 'vrstv\\.jp', 'milradio', 'radi\\.fm',
  'anime para ti', 'chiafuru',
].join('|'), 'i');

/*
 * Streams left out of the station lists, matched against the stream address: ones the directory
 * lists as working but no browser can play, and a few that don't belong. Checked by hand (December 2026):
 *   - NHK WORLD-JAPAN's old per-language playlists (master.nhkworld.jp/nhkworld-radio/playlist/…):
 *     the top playlist still loads, so the directory's check passes, but the audio playlist it
 *     points to answers 403 Forbidden. The nhkworld-radio.nhkworld.jp/hls/live/… streams still work.
 */
window.STATION_HIDDEN = [
  /^https?:\/\/master\.nhkworld\.jp\/nhkworld-radio\/playlist\//i,
  // NHK WORLD RADIO-3, -4 and -5: they play, but in other languages than Japanese.
  /^https?:\/\/nhkworld-radio\.nhkworld\.jp\/hls\/live\/nhkworld-radio-media(12|13|3)\//i,
];

/* Well-known networks and stations. `re` is tested against the station name. */
window.STATION_META = [
  // ---------- Korea ----------
  // KBS (Korean Broadcasting System), Seoul
  { cc: 'KR', re: /cool ?fm|쿨/i, city: 'Seoul', tags: ['K-pop', 'pop'] },
  { cc: 'KR', re: /happy ?fm|해피/i, city: 'Seoul', tags: ['pop', 'talk'] },
  { cc: 'KR', re: /kbs.*classic|classic ?fm|클래식/i, city: 'Seoul', tags: ['classical'] },
  { cc: 'KR', re: /kbs.*(1 ?radio|1라디오)|kbs ?제?1/i, city: 'Seoul', tags: ['news', 'talk'] },
  { cc: 'KR', re: /kbs.*(한민족|hanminjok)/i, city: 'Seoul', tags: ['news', 'talk'] },
  { cc: 'KR', re: /kbs ?world/i, city: 'Seoul', tags: ['international', 'news'] },
  { cc: 'KR', re: /^kbs/i, city: 'Seoul' },
  // MBC (Munhwa Broadcasting Corporation): regional stations get their city from the name.
  { cc: 'KR', re: /mbc.*(fm ?4u|포유)|fm ?4u/i, city: 'Seoul', tags: ['pop', 'K-pop'] },
  { cc: 'KR', re: /mbc.*(표준|standard)/i, city: 'Seoul', tags: ['news', 'talk'] },
  { cc: 'KR', re: /mbc/i, city: 'Seoul' },
  // SBS (Seoul Broadcasting System)
  { cc: 'KR', re: /sbs.*power|파워fm/i, city: 'Seoul', tags: ['pop', 'K-pop', 'talk'] },
  { cc: 'KR', re: /sbs.*love|러브fm/i, city: 'Seoul', tags: ['talk', 'oldies'] },
  { cc: 'KR', re: /^sbs/i, city: 'Seoul' },
  // CBS (Christian Broadcasting System)
  { cc: 'KR', re: /cbs.*(음악|music|joy ?4u|파워)/i, city: 'Seoul', tags: ['christian', 'pop', 'classical'] },
  { cc: 'KR', re: /cbs.*(표준|standard)/i, city: 'Seoul', tags: ['christian', 'news', 'talk'] },
  { cc: 'KR', re: /^cbs/i, city: 'Seoul', tags: ['christian'] },
  // EBS (Educational Broadcasting System), based in Goyang
  { cc: 'KR', re: /^ebs.*tv/i, city: 'Goyang', tags: ['education', 'TV audio'] },
  { cc: 'KR', re: /^ebs/i, city: 'Goyang', tags: ['education', 'language learning'] },
  // News, traffic, public service
  { cc: 'KR', re: /ytn/i, city: 'Seoul', tags: ['news'] },
  { cc: 'KR', re: /^tbs.*efm/i, city: 'Seoul', tags: ['english', 'international'] },
  { cc: 'KR', re: /^tbs/i, city: 'Seoul', tags: ['news', 'traffic'] },
  { cc: 'KR', re: /tbn|교통방송/i, tags: ['traffic', 'news'] },
  { cc: 'KR', re: /국방|defense ?fm/i, tags: ['military', 'talk'] },
  { cc: 'KR', re: /arirang/i, city: 'Seoul', tags: ['english', 'international', 'K-pop'] },
  { cc: 'KR', re: /gugak|gukak|국악/i, city: 'Seoul', tags: ['traditional', 'gugak'] },
  { cc: 'KR', re: /^obs/i, city: 'Bucheon' },
  { cc: 'KR', re: /경인방송|\bifm\b/i, city: 'Incheon' },
  { cc: 'KR', re: /^befm/i, city: 'Busan', tags: ['english'] },
  { cc: 'KR', re: /mapo ?fm/i, city: 'Seoul', tags: ['community'] },
  { cc: 'KR', re: /community fm|공동체/i, tags: ['community'] },
  { cc: 'KR', re: /verthi/i, city: 'Seoul' },
  // Religious broadcasters
  { cc: 'KR', re: /febc|극동방송/i, city: 'Seoul', tags: ['christian'] },
  { cc: 'KR', re: /cpbc|평화방송/i, city: 'Seoul', tags: ['catholic'] },
  { cc: 'KR', re: /^bbs|불교방송|buddhist broadcasting/i, city: 'Seoul', tags: ['buddhist'] },
  { cc: 'KR', re: /^btn|buddhist true/i, city: 'Seoul', tags: ['buddhist', 'TV audio'] },
  { cc: 'KR', re: /wowccm|\bccm\b/i, tags: ['christian'] },
  // Others
  { cc: 'KR', re: /jtv/i, city: 'Jeonju' },
  { cc: 'KR', re: /classic odyssey/i, tags: ['classical'] },

  // ---------- Japan ----------
  { cc: 'JP', re: /^nhk ?world|nhkワールド|ラジオ日本/i, city: 'Tokyo', tags: ['international', 'news'] },
  { cc: 'JP', re: /^nhk.*(fm)/i, city: 'Tokyo', tags: ['classical', 'music', 'talk'] },
  { cc: 'JP', re: /^nhk.*(r1|radio ?1|ラジオ第1)/i, city: 'Tokyo', tags: ['news', 'talk'] },
  { cc: 'JP', re: /^nhk.*(r2|radio ?2|ラジオ第2)/i, city: 'Tokyo', tags: ['education', 'language learning'] },
  { cc: 'JP', re: /^nhk/i, city: 'Tokyo' },
  { cc: 'JP', re: /j-?wave/i, city: 'Tokyo', tags: ['J-pop', 'pop'] },
  { cc: 'JP', re: /tokyo ?fm|^tfm\b/i, city: 'Tokyo', tags: ['J-pop', 'pop', 'talk'] },
  { cc: 'JP', re: /inter ?fm/i, city: 'Tokyo', tags: ['english', 'pop'] },
  { cc: 'JP', re: /^tbs/i, city: 'Tokyo', tags: ['talk', 'news'] },
  { cc: 'JP', re: /nippon ?(broadcasting|hoso)|ニッポン放送/i, city: 'Tokyo', tags: ['talk'] },
  { cc: 'JP', re: /bunka ?hoso|joqr|文化放送/i, city: 'Tokyo', tags: ['talk', 'anime'] },
  { cc: 'JP', re: /radio ?nikkei|ラジオnikkei|ラジオ日経/i, city: 'Tokyo', tags: ['finance', 'news'] },
  { cc: 'JP', re: /fm ?802/i, city: 'Osaka', tags: ['J-pop', 'pop'] },
  { cc: 'JP', re: /fm ?osaka/i, city: 'Osaka', tags: ['J-pop', 'pop'] },
  { cc: 'JP', re: /shonan ?beach/i, city: 'Hayama', tags: ['chill', 'jazz'] },
  { cc: 'JP', re: /^afn/i, city: 'Tokyo', tags: ['english', 'military'] },
  { cc: 'JP', re: /大富/, city: 'Tokyo', tags: ['chinese'] },
  { cc: 'JP', re: /moon mission/i, city: 'Tokyo', tags: ['electronic'] },
  { cc: 'JP', re: /fm ?kahoku/i, city: 'Kahoku', tags: ['community'] },
  { cc: 'KR', re: /^afn/i, tags: ['english', 'military'] },
];

/* Cities named in station names, per country. Matched in order; the first hit wins. */
window.CITY_WORDS = {
  KR: [
    [/서울|seoul|마포|mapo/i, 'Seoul'], [/부산|busan|pusan/i, 'Busan'], [/대구|daegu/i, 'Daegu'],
    [/인천|incheon/i, 'Incheon'], [/광주|gwangju/i, 'Gwangju'], [/대전|daejeon/i, 'Daejeon'],
    [/울산|ulsan/i, 'Ulsan'], [/수원|suwon/i, 'Suwon'], [/청주|충북|cheongju|chungbuk/i, 'Cheongju'],
    [/전주|jeonju/i, 'Jeonju'], [/제주|jeju/i, 'Jeju'], [/안동|andong/i, 'Andong'],
    [/춘천|chuncheon/i, 'Chuncheon'], [/원주|wonju/i, 'Wonju'], [/강릉|gangneung/i, 'Gangneung'],
    [/포항|pohang/i, 'Pohang'], [/창원|경남|changwon/i, 'Changwon'], [/목포|mokpo/i, 'Mokpo'],
    [/여수|yeosu/i, 'Yeosu'], [/평택|humphreys|pyeongtaek/i, 'Pyeongtaek'], [/군산|kunsan|gunsan/i, 'Gunsan'],
  ],
  JP: [
    [/東京|tokyo/i, 'Tokyo'], [/大阪|osaka/i, 'Osaka'], [/神戸|kobe/i, 'Kobe'], [/京都|kyoto/i, 'Kyoto'],
    [/横浜|yokohama/i, 'Yokohama'], [/名古屋|nagoya/i, 'Nagoya'], [/札幌|sapporo/i, 'Sapporo'],
    [/福岡|fukuoka/i, 'Fukuoka'], [/仙台|sendai/i, 'Sendai'], [/那覇|naha\b/i, 'Naha'], [/沖縄|okinawa/i, 'Okinawa'],
    [/世田谷|setagaya/i, 'Setagaya'], [/鎌倉|kamakura/i, 'Kamakura'], [/葉山|hayama/i, 'Hayama'],
    [/芦屋|アシヤ|ashiya/i, 'Ashiya'],
  ],
};

/*
 * Directory regions that need fixing, keyed in lower case. An empty string hides the value
 * (the country entered as a city, or junk). Other regions are only capitalised.
 */
window.REGION_FIXES = {
  'japan': '', 'south korea': '', 'korea': '', 'korea, republic of': '', '#qa': '',
  'hokaido': 'Hokkaido', 'gyeonggi-do': 'Gyeonggi', 'seoul-si': 'Seoul', 'seoul special city': 'Seoul',
};

/* Tags found in station names. Each adds its tag unless the station has it already. */
window.TAG_WORDS = [
  [/j-?pop|jポップ/i, 'J-pop'], [/k-?pop/i, 'K-pop'], [/j-?rock/i, 'J-rock'], [/city ?pop|シティ・?ポップ|シティポップ/i, 'city pop'],
  [/jazz|ジャズ|재즈/i, 'jazz'], [/classical|klassik|cl[aá]sica|classique|클래식|クラシック/i, 'classical'], [/anime|アニメ|otaku|\bacg\b/i, 'anime'],
  [/vocaloid|ボカロ|miku/i, 'vocaloid'], [/\bgames?\b|vgm|ゲーム/i, 'video games'], [/hip ?hop|\brap\b/i, 'hip hop'],
  [/\brock\b|록/i, 'rock'], [/christmas|クリスマス/i, 'christmas'], [/future ?funk|vaporwave|nightwave/i, 'future funk'],
  [/lo-?fi/i, 'lo-fi'], [/chill/i, 'chill'], [/oldies|oldpop|올드팝/i, 'oldies'], [/news|뉴스|ニュース/i, 'news'],
  [/음악|music fm/i, 'music'], [/표준/, 'talk'], [/\btv\b/i, 'TV audio'], [/sinhala/i, 'sinhala'],
  [/english/i, 'english'], [/\bhits\b/i, 'hits'], [/idol|アイドル|kawaii/i, 'idol'],
];

/* Directory tags that say nothing in a Japan/Korea list: kept for search, hidden from the table. */
window.QUIET_TAGS = /^(japan|japanese|korea|korean|south korea|music|radio|internet radio|web ?radio|online|24\/7|fm|am|internacional|asia|far-?east|jp|kr|south-?korea|general|tokyo|seoul|j|k)$/i;

/* Cities for coordinates, [name, latitude, longitude]. Used only within GEO_MAX_KM. */
window.GEO_CITIES = {
  JP: [
    ['Sapporo', 43.062, 141.354], ['Sendai', 38.268, 140.870], ['Tokyo', 35.690, 139.692],
    ['Yokohama', 35.444, 139.638], ['Chiba', 35.605, 140.123], ['Saitama', 35.862, 139.646],
    ['Niigata', 37.916, 139.036], ['Nagano', 36.648, 138.181], ['Shizuoka', 34.976, 138.383],
    ['Hamamatsu', 34.711, 137.726], ['Nagoya', 35.181, 136.906], ['Kanazawa', 36.561, 136.656],
    ['Kyoto', 35.012, 135.768], ['Osaka', 34.694, 135.502], ['Kobe', 34.690, 135.196],
    ['Okayama', 34.655, 133.919], ['Hiroshima', 34.385, 132.455], ['Matsuyama', 33.839, 132.766],
    ['Kitakyushu', 33.883, 130.875], ['Fukuoka', 33.590, 130.402], ['Kumamoto', 32.803, 130.708],
    ['Kagoshima', 31.597, 130.557], ['Naha', 26.212, 127.681],
  ],
  KR: [
    ['Seoul', 37.566, 126.978], ['Incheon', 37.456, 126.705], ['Bucheon', 37.503, 126.766],
    ['Goyang', 37.658, 126.832], ['Uijeongbu', 37.738, 127.034], ['Suwon', 37.263, 127.029],
    ['Seongnam', 37.420, 127.127], ['Pyeongtaek', 36.992, 127.113], ['Chuncheon', 37.881, 127.730],
    ['Wonju', 37.342, 127.920], ['Gangneung', 37.752, 128.876], ['Cheongju', 36.642, 127.489],
    ['Daejeon', 36.351, 127.385], ['Andong', 36.568, 128.730], ['Pohang', 36.019, 129.343],
    ['Daegu', 35.871, 128.602], ['Ulsan', 35.538, 129.311], ['Busan', 35.180, 129.076],
    ['Changwon', 35.228, 128.681], ['Jeonju', 35.824, 127.148], ['Gunsan', 35.968, 126.737],
    ['Gwangju', 35.160, 126.852], ['Mokpo', 34.812, 126.392], ['Yeosu', 34.760, 127.662],
    ['Jeju', 33.499, 126.531],
  ],
};
window.GEO_MAX_KM = 25;
/* The directory puts stations with no real location at the middle of the country: ignore those. */
window.GEO_PLACEHOLDERS = [[36.205, 138.253], [35.908, 127.767]];
