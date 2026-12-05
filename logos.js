/*
 * Hand-picked logo overrides.
 *
 * The Radio Browser directory has no logo for many stations, and some logos are tiny browser icons.
 * These point at square icons published on the broadcasters' own websites (HTTPS, 96 px or larger).
 *
 * LOGO_OVERRIDES: keyed by the station's name in lower case, or by its Radio Browser station UUID.
 * LOGO_PATTERNS: a regular expression tested against the station name, optionally limited to one
 * country code. Use these for a network whose stations share one logo (every KBS channel, say).
 * Exact overrides win over patterns, and patterns win over the directory's logo.
 *
 * Stations without a usable logo get a monogram tile instead.
 */
window.LOGO_OVERRIDES = {
  'miku radio': 'https://miku.fm/static/uploads/browser_icon/192.1740888865.png',
  'súper tokio radio': 'https://cdn.supertokio.com/2025/01/cropped-512x_STR_ROGO_T-180x180.png',
  'sound up station nfrs': 'https://static.wixstatic.com/media/1173e1_f007caeef2d94fb0bf49c6def3226b8f%7Emv2.jpg/v1/fill/w_192%2Ch_192%2Clg_1%2Cusm_0.66_1.00_0.01/1173e1_f007caeef2d94fb0bf49c6def3226b8f%7Emv2.jpg',
  'nonstop casiopea': 'https://nonstopcasiopea.com/gallery/nonstopcasiopealogoalp-ts1652015511.png',
  'kamakura fm': 'https://kamakurafm.co.jp/favicon.ico',
};

window.LOGO_PATTERNS = [
  // Japan
  { cc: 'JP', re: /^nhk[\s-]*(fm|r1|r2|radio\s*[12])\b|^nhk\s*ラジオ/i, url: 'https://www.nhk.or.jp/apple-touch-icon.png' },
  // Korea
  { cc: 'KR', re: /^kbs/i, url: 'https://res.static.kbs.co.kr/kbs_og.png' },
  { cc: 'KR', re: /^cbs\b|^cbs[^a-z]/i, url: 'https://www.cbs.co.kr/data/cbs/upload/save/company/cbs16901960123237.png' },
  { cc: 'KR', re: /mbc/i, url: 'https://m.imbc.com/images/icon.png' },
  { cc: 'KR', re: /^ebs\b/i, url: 'https://static.ebs.co.kr/www/favicon/favicon_144.png' },
  { cc: 'KR', re: /gugak|국악/i, url: 'https://www.igbf.kr/gugak_web/img/apple-touch-icon.png' },
  { cc: 'KR', re: /^arirang/i, url: 'https://www.arirang.com/images/logo192.png' },
  // Any country
  { re: /listen\.?moe/i, url: 'https://listen.moe/images/apple-touch-icon.png' },
];
