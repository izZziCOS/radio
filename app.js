/* JP·KR Radio Console — static, no build step. Station data: https://www.radio-browser.info */
(() => {
  'use strict';

  // Radio Browser API servers (CORS-enabled JSON over HTTPS). Mirrors come and go, so the live list
  // is fetched from the directory (see discoverHosts); these are the fallback until that works.
  // all.api.radio-browser.info is a DNS round-robin over every current server.
  const FALLBACK_HOSTS = [
    'https://all.api.radio-browser.info',
    'https://de1.api.radio-browser.info',
    'https://de2.api.radio-browser.info',
  ];
  const SERVER_LIST_URL = 'https://all.api.radio-browser.info/json/servers';
  const SERVER_LIST_TTL = 24 * 60 * 60 * 1000; // 24 h
  const HLS_JS = 'https://cdn.jsdelivr.net/npm/hls.js@1.7.4/dist/hls.min.js';
  const HLS_SRI = 'sha384-p9vgU/7IYJWd3I4STrtqxqR/2cAQlhIX7D/HrTnIMEjjcUox165b7se7sxmm3zDg';
  const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 h
  const CACHE_VERSION = 4; // 4: stations keep their coordinates
  const RECENT_MAX = 20;
  const ROW_CHUNK = 80; // rows rendered at a time; more are added while scrolling
  const TUNE_TIMEOUT = 15000; // give up on a stream that never starts
  const STALL_TIMEOUT = 10000; // reconnect a live stream that stops delivering audio
  const MAX_RECONNECTS = 2;
  const MAX_AUTO_SKIPS = 6;
  const DEAD_TTL = 6 * 60 * 60 * 1000; // how long a failed station stays marked
  const SLEEP_STEPS = [0, 15, 30, 60, 90]; // minutes
  const SLEEP_FADE = 8000;
  const PAGE_IS_HTTPS = location.protocol === 'https:';
  const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LOGO_OVERRIDES = window.LOGO_OVERRIDES || {};
  const LOGO_PATTERNS = window.LOGO_PATTERNS || [];
  const MOBILE = matchMedia('(max-width: 900px)');

  // iOS and iPadOS ignore audio.volume (only the hardware buttons change it), so hide the slider there.
  const FIXED_VOLUME = (() => {
    const probe = document.createElement('audio');
    probe.volume = 0.5;
    return probe.volume !== 0.5 ||
      /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  })();
  if (FIXED_VOLUME) document.documentElement.classList.add('fixed-volume');

  const BANDS = {
    JP: { no: '01', name: 'Japan' },
    KR: { no: '02', name: 'Korea' },
  };
  const LIBRARY = {
    FAV: { name: 'Favorites', kicker: 'Library' },
    RECENT: { name: 'Recently played', kicker: 'Library' },
  };

  // "Character" filters, matched against station tags.
  const GENRES = [
    { id: 'all', label: 'All', re: null },
    { id: 'news', label: 'News & talk', re: /news|talk|traffic|information|politic|뉴스|ニュース/i },
    { id: 'pop', label: 'Pop & hits', re: /pop|hits|top ?40|oldies|city ?pop|idol|dance/i },
    { id: 'jazz', label: 'Jazz & classical', re: /jazz|classical|baroque|lo-?fi|ambient|chill|easy|lounge|gugak|traditional|piano/i },
    { id: 'anime', label: 'Anime & games', re: /anime|game|vgm|touhou|vocaloid|otaku|soundtrack|miku/i },
  ];

  // Extra search words for well-known stations: native-script and romanized names, so that
  // "케이비에스", "ニッポン放送" or "music fm" find stations the directory lists under another spelling.
  const ALIASES = [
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

  const $ = (sel) => document.querySelector(sel);
  const audio = $('#audio');
  const els = {
    lamp: $('#lamp'), lampText: $('#lamp-text'), clock: $('#clock'),
    search: $('#search'), sort: $('#sort'), secure: $('#secure'), random: $('#random'),
    showDead: $('#show-dead'), showDeadWrap: $('#show-dead-wrap'),
    viewButtons: document.querySelectorAll('[data-view]'),
    genres: $('#genres'),
    kicker: $('#kicker'), title: $('#title'), status: $('#status'), rows: $('#rows'), more: $('#more'),
    deck: $('#deck'), deckId: $('#deck-id'), expand: $('#expand'),
    deckKicker: $('#deck-kicker'), deckPlate: $('#deck-plate'),
    deckName: $('#deck-name'), deckMeta: $('#deck-meta'), deckState: $('#deck-state'),
    deckSong: $('#deck-song'), songTitle: $('#song-title'), songArtist: $('#song-artist'),
    vuL: $('#vu-l'), vuR: $('#vu-r'),
    prev: $('#prev'), next: $('#next'), toggle: $('#toggle'), toggleLabel: $('#toggle-label'),
    favCur: $('#fav-cur'), favCurLabel: $('#fav-cur-label'), home: $('#home'),
    share: $('#share'), shareLabel: $('#share-label'), sleep: $('#sleep'), sleepLabel: $('#sleep-label'),
    theme: $('#theme'),
    mute: $('#mute'), muteLabel: $('#mute-label'), volume: $('#volume'), volReadout: $('#vol-readout'),
  };

  // ---------- persistence ----------
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem('jkradio.' + key);
        return v === null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('jkradio.' + key, JSON.stringify(value)); } catch { /* quota / private mode */ }
    },
    remove(key) {
      try { localStorage.removeItem('jkradio.' + key); } catch { /* private mode */ }
    },
  };

  /**
   * Station lists (up to 1000 stations per country) are too big to sit comfortably in localStorage,
   * so they go to IndexedDB. Without it the lists are simply not cached.
   */
  const bigStore = (() => {
    let dbp = null;
    const open = () => {
      if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available'));
      dbp ||= new Promise((resolve, reject) => {
        const req = indexedDB.open('jkradio', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB open blocked'));
      });
      return dbp;
    };
    const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }));
    return {
      get: (key) => run('readonly', (s) => s.get(key)).catch(() => undefined),
      set: (key, value) => run('readwrite', (s) => s.put(value, key)).catch((err) => console.warn(err)),
    };
  })();

  const state = {
    view: 'JP',
    genre: 'all',
    lists: { JP: null, KR: null },
    loading: {},
    query: '',
    sort: store.get('sort', 'popular'),
    secureOnly: store.get('secureOnly', PAGE_IS_HTTPS), // on by default where HTTP streams are blocked anyway
    showDead: store.get('showDead', false), // show stations that failed recently in the band lists
    favs: store.get('favs', {}),
    recent: store.get('recent', []),
    dead: store.get('dead', {}), // station id -> time it last failed
    visible: [],
    rendered: 0,
    current: null,
    cued: false, // current station is loaded in the deck but has not been played yet
    playing: false,
    phase: 'standby', // standby | tuning | live | error
    hls: null,
    song: null, // { title, artist, art } of the current song, when the station tells
    songWatch: null, // station whose song is being watched
    host: null,
    lastCounted: null, // station id whose click was last registered
    skip: null, // { mode: 'next' | 'prev' | 'random', count } while stepping through stations
    reconnects: 0,
    liveSince: 0,
    tuneTimer: 0,
    stallTimer: 0,
    sleepEnd: 0,
    sleepStep: 0,
    resumeOnline: false, // playback stopped because the device went offline: resume when it is back
  };

  // Forget failures older than DEAD_TTL.
  for (const [id, t] of Object.entries(state.dead)) if (Date.now() - t > DEAD_TTL) delete state.dead[id];
  // Station lists used to be cached in localStorage; they live in IndexedDB now.
  for (const cc of Object.keys(BANDS)) store.remove('cache.' + cc);

  // ---------- API ----------
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  async function getJson(url, timeout = 10000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // The current server list, as last discovered (falls back to FALLBACK_HOSTS).
  const savedHosts = store.get('apiHosts', null);
  let apiHosts = savedHosts && Array.isArray(savedHosts.hosts) && savedHosts.hosts.length
    ? savedHosts.hosts : FALLBACK_HOSTS;

  /** Refresh the server list from the directory, at most once a day. */
  async function discoverHosts() {
    if (savedHosts && Date.now() - savedHosts.t < SERVER_LIST_TTL) return;
    try {
      const servers = await getJson(SERVER_LIST_URL);
      const found = [...new Set(servers
        .map((s) => s && s.name)
        .filter((n) => typeof n === 'string' && /^[a-z0-9-]+\.api\.radio-browser\.info$/i.test(n))
        .map((n) => 'https://' + n.toLowerCase()))];
      if (!found.length) return;
      // Keep the fallbacks at the end, in case the list is missing a server that still works.
      apiHosts = [...found, ...FALLBACK_HOSTS.filter((h) => !found.includes(h))];
      store.set('apiHosts', { t: Date.now(), hosts: apiHosts });
    } catch (err) {
      console.warn('Could not refresh the API server list', err);
    }
  }

  async function api(path) {
    const hosts = state.host ? [state.host, ...apiHosts.filter((h) => h !== state.host)] : shuffled(apiHosts);
    let lastErr;
    for (const host of hosts) {
      try {
        const data = await getJson(host + path);
        state.host = host;
        return data;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('No API server reachable');
  }

  function slim(s) {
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

  function dedupe(stations) {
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

  async function fetchCountry(cc) {
    const raw = await api(
      `/json/stations/search?countrycode=${cc}&hidebroken=true&order=clickcount&reverse=true&limit=1000`
    );
    const data = dedupe(raw.map(slim).filter((s) => /^https?:\/\//i.test(s.url)));
    bigStore.set('stations.' + cc, { v: CACHE_VERSION, t: Date.now(), data });
    return data;
  }

  /**
   * A country's station list. A cached list is returned at once, even an old one, so return visits
   * don't wait for the network; `stale` says it should be refreshed in the background.
   */
  async function loadCountry(cc) {
    const cached = await bigStore.get('stations.' + cc);
    if (cached && cached.v === CACHE_VERSION && Array.isArray(cached.data)) {
      return { data: cached.data, stale: Date.now() - cached.t >= CACHE_TTL };
    }
    return { data: await fetchCountry(cc), stale: false };
  }

  // Streams known to be unplayable (see meta.js). Applied here so cached lists drop them too.
  const HIDDEN = window.STATION_HIDDEN || [];
  const playable = (s) => !HIDDEN.some((re) => re.test(s.url));

  function setList(cc, data) {
    state.lists[cc] = data.filter(playable);
    refreshSaved(data);
    updateCounts();
  }

  /** Swap an old cached list for a fresh one without losing the listener's place in the table. */
  function revalidate(cc) {
    fetchCountry(cc)
      .then((data) => {
        setList(cc, data);
        if (state.view === cc) render(true);
      })
      .catch((err) => console.warn('Directory unreachable; keeping the cached list', err));
  }

  function ensureLoaded(cc) {
    if (state.lists[cc]) return Promise.resolve();
    if (!state.loading[cc]) {
      state.loading[cc] = loadCountry(cc)
        .then(({ data, stale }) => {
          setList(cc, data);
          if (stale) revalidate(cc);
        })
        .catch((err) => {
          console.error(err);
          if (state.view === cc) setStatus('Could not reach the station directory.', () => selectView(cc));
        })
        .finally(() => { delete state.loading[cc]; });
    }
    return state.loading[cc];
  }

  async function fetchStation(id) {
    const raw = await api('/json/stations/byuuid/' + encodeURIComponent(id));
    return raw && raw[0] ? slim(raw[0]) : null;
  }

  function registerClick(station) {
    // Etiquette requested by radio-browser.info: count a click when a station is played.
    if (station.id) api('/json/url/' + encodeURIComponent(station.id)).catch(() => {});
  }

  /**
   * Favorites, recent and the last station are saved as snapshots. Broadcasters change stream
   * URLs, so replace each snapshot with the fresh directory entry once a list has loaded.
   */
  function refreshSaved(list) {
    const byId = new Map(list.map((s) => [s.id, s]));
    // Saved snapshots come back from JSON as new objects, so compare their contents, not identity:
    // only write to storage (and redraw) when the directory entry really changed.
    const changed = (s) => byId.has(s.id) && JSON.stringify(byId.get(s.id)) !== JSON.stringify(s);
    const fresh = (s) => (changed(s) ? byId.get(s.id) : s);

    const favsChanged = Object.values(state.favs).some(changed);
    if (favsChanged) {
      const favs = {};
      for (const [id, s] of Object.entries(state.favs)) favs[id] = fresh(s);
      state.favs = favs;
      store.set('favs', favs);
    }

    const recentChanged = state.recent.some(changed);
    if (recentChanged) {
      state.recent = state.recent.map(fresh);
      store.set('recent', state.recent);
    }

    const last = store.get('last', null);
    if (last && changed(last)) store.set('last', byId.get(last.id));

    if (state.current && !state.playing && changed(state.current)) {
      state.current = byId.get(state.current.id);
      renderDeckIdentity();
    }
    if ((state.view === 'FAV' && favsChanged) || (state.view === 'RECENT' && recentChanged)) render(true);
  }

  // ---------- helpers ----------
  const isSecure = (s) => s.url.toLowerCase().startsWith('https:');
  const isDead = (s) => s.id in state.dead;
  const pad2 = (n) => String(n).padStart(2, '0');

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function svgStar(size) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', size); svg.setAttribute('height', size);
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z');
    svg.appendChild(p);
    return svg;
  }

  function initials(name) {
    const clean = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return '·';
    const first = [...words[0]];
    // CJK names: a single character reads better than two.
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(first[0])) return first[0];
    if (words.length === 1) return (first[0] + (first[1] || '')).toUpperCase();
    return (first[0] + [...words[1]][0]).toUpperCase();
  }

  function logoUrl(s) {
    const pattern = LOGO_PATTERNS.find((p) => (!p.cc || p.cc === s.cc) && p.re.test(s.name));
    const url = LOGO_OVERRIDES[s.id] || LOGO_OVERRIDES[s.name.toLowerCase()] || (pattern && pattern.url) || s.favicon;
    if (!/^https?:\/\//i.test(url)) return '';
    return PAGE_IS_HTTPS ? url.replace(/^http:/i, 'https:') : url;
  }

  /**
   * A square "plate": the station's logo on an ivory card, or a Bodoni monogram when
   * there is no logo, it fails to load, or it is too small to look sharp at this size.
   */
  function fillPlate(plate, s, minPx) {
    plate.replaceChildren(el('span', 'mono-gram', s ? initials(s.name) : '—'));
    plate.classList.remove('has-logo');
    const url = s && logoUrl(s);
    if (!url) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      // SVGs report 0 or tiny intrinsic sizes but scale cleanly.
      const isSvg = /\.svg(\?|$)/i.test(url);
      if (isSvg || Math.max(img.naturalWidth, img.naturalHeight) >= minPx) plate.classList.add('has-logo');
      else img.remove();
    };
    img.onerror = () => img.remove();
    img.src = url;
    plate.appendChild(img);
  }

  function qualityBars(s) {
    const b = s.bitrate;
    if (!b) return 0;
    if (b < 64) return 1;
    if (b < 96) return 2;
    if (b < 128) return 3;
    if (b < 192) return 4;
    return 5;
  }

  function streamLabel(s) {
    if (s.hls && !s.codec) return 'HLS';
    return [s.codec || '—', s.bitrate ? String(s.bitrate) : ''].filter(Boolean).join(' · ');
  }

  // ---------- extra metadata (meta.js) ----------
  // The directory leaves city and tags blank for many stations. info() fills the gaps from the
  // rules in meta.js, without changing the station object, so saved snapshots stay as the
  // directory sent them and new rules apply at once.
  const M = {
    online: window.STATION_ONLINE || null,
    meta: window.STATION_META || [],
    cityWords: window.CITY_WORDS || {},
    regionFixes: window.REGION_FIXES || {},
    tagWords: window.TAG_WORDS || [],
    quiet: window.QUIET_TAGS || null,
    geo: window.GEO_CITIES || {},
    geoMax: window.GEO_MAX_KM || 25,
    geoSkip: window.GEO_PLACEHOLDERS || [],
  };

  function cleanRegion(region) {
    const r = (region || '').trim();
    const fixed = M.regionFixes[r.toLowerCase()];
    if (fixed != null) return fixed;
    if (r.startsWith('#')) return '';
    // "tokyo" -> "Tokyo"; leave mixed-case and non-Latin names alone.
    return r === r.toLowerCase() ? r.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : r;
  }

  function kmBetween(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
    const y = (lat2 - lat1) * rad;
    return Math.hypot(x, y) * 6371;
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
  const genreOf = (id) => GENRES.find((g) => g.id === id) || GENRES[0];
  const matchesGenre = (s, g) => !g.re || info(s).tags.some((t) => g.re.test(t)) || g.re.test(s.name);

  // ---------- data for the current view ----------
  // Lists are replaced, never mutated, so these caches stay valid for as long as their key lives.
  const favArrays = new WeakMap();
  const genreCountCache = new WeakMap();

  function baseList() {
    if (state.view === 'FAV') {
      if (!favArrays.has(state.favs)) favArrays.set(state.favs, Object.values(state.favs));
      return favArrays.get(state.favs);
    }
    if (state.view === 'RECENT') return state.recent;
    return state.lists[state.view] || [];
  }

  /**
   * The stations a list offers before the character and search filters: the band lists leave out
   * stations that failed recently (they come back after DEAD_TTL), except the one in the deck, unless
   * Show no signal is ticked; and
   * HTTPS only leaves out insecure streams. Favorites and Recent keep failed stations, marked No
   * signal: those are the listener's own. Returns the same array when nothing is left out, so the
   * genre counts stay cached.
   */
  function available(list, view) {
    const band = view in BANDS && !state.showDead;
    if (!band && !state.secureOnly) return list;
    const out = list.filter((s) =>
      (!band || !isDead(s) || (state.current && s.id === state.current.id)) && (!state.secureOnly || isSecure(s)));
    return out.length === list.length ? list : out;
  }

  function genreCounts(list) {
    let counts = genreCountCache.get(list);
    if (!counts) {
      counts = {};
      for (const g of GENRES) counts[g.id] = g.re ? list.filter((s) => matchesGenre(s, g)).length : list.length;
      genreCountCache.set(list, counts);
    }
    return counts;
  }

  /**
   * Normalise text for search: full-width to half-width, lower case, hiragana to katakana, and no
   * spaces or punctuation, so "jwave" matches "J-WAVE" and "ＮＨＫ" matches "NHK".
   */
  function fold(str) {
    return str.normalize('NFKC').toLowerCase()
      .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
      .replace(/[\s\-_.,·・:;!?'"’()[\]{}【】「」〜~]/g, '');
  }

  const searchCache = new WeakMap();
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

  function computeVisible() {
    let list = available(baseList(), state.view);
    const g = genreOf(state.genre);
    if (g.re) list = list.filter((s) => matchesGenre(s, g));

    const q = fold(state.query).replace(/\|/g, '');
    if (q) list = list.filter((s) => searchText(s).includes(q));
    if (state.view === 'RECENT') return list; // keep play order
    const by = {
      popular: (a, b) => b.clicks - a.clicks,
      votes: (a, b) => b.votes - a.votes,
      name: (a, b) => a.name.localeCompare(b.name),
      bitrate: (a, b) => b.bitrate - a.bitrate,
    }[state.sort] || (() => 0);
    return list.slice().sort(by);
  }

  // ---------- deep links: #jp, #kr, #fav, #recent, optionally followed by /<station uuid> ----------
  function parseHash() {
    const [view, id] = location.hash.slice(1).split('/');
    return { view: (view || 'JP').toUpperCase(), id: id ? decodeURIComponent(id) : null };
  }

  function stationHash(view, s) {
    return '#' + view.toLowerCase() + (s ? '/' + encodeURIComponent(s.id) : '');
  }

  function syncHash() {
    const hash = stationHash(state.view, state.current);
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }

  function findStation(id) {
    if (state.favs[id]) return state.favs[id];
    for (const list of [state.lists.JP, state.lists.KR, state.recent]) {
      const s = list && list.find((x) => x.id === id);
      if (s) return s;
    }
    return null;
  }

  async function cueById(id) {
    let s = findStation(id);
    if (!s) {
      try { s = await fetchStation(id); } catch (err) { console.warn(err); }
    }
    if (s && !state.playing) cue(s);
  }

  // ---------- rendering ----------
  function setStatus(text, retry) {
    els.status.textContent = text;
    if (retry) {
      const b = el('button', 'tool', 'Retry');
      b.type = 'button';
      b.onclick = retry;
      els.status.appendChild(b);
    }
  }

  function renderHeader() {
    const band = BANDS[state.view];
    const lib = LIBRARY[state.view];
    els.title.textContent = band ? band.name : lib.name;
    for (const b of els.viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
    renderGenres();
  }

  function renderGenres() {
    const list = available(baseList(), state.view);
    const counts = genreCounts(list);
    els.genres.replaceChildren(...GENRES.map((g) => {
      const b = el('button', 'chip');
      b.type = 'button';
      b.dataset.genre = g.id;
      b.setAttribute('aria-pressed', String(state.genre === g.id));
      b.append(el('span', null, g.label));
      if (list.length) b.append(el('span', 'chip-n', String(counts[g.id])));
      return b;
    }));
  }

  function updateCounts() {
    for (const node of document.querySelectorAll('[data-count]')) {
      const k = node.dataset.count;
      let n = null;
      if (k === 'FAV') n = Object.keys(state.favs).length;
      else if (k === 'RECENT') n = state.recent.length;
      else if (state.lists[k]) n = available(state.lists[k], k).length;
      node.textContent = n == null ? '— ch' : (k in BANDS ? n + ' ch' : (n ? String(n) : ''));
    }
  }

  function setFavButton(btn, s) {
    const on = !!state.favs[s.id];
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-label', (on ? 'Remove ' : 'Add ') + s.name + (on ? ' from favorites' : ' to favorites'));
  }

  function setDeadBadge(tr, s) {
    const btn = tr.querySelector('.station-btn');
    const old = btn.querySelector('.badge-dead');
    tr.classList.toggle('is-dead', isDead(s));
    if (isDead(s) && !old) {
      const badge = el('span', 'badge badge-dead', 'No signal');
      badge.title = 'This station failed to play recently';
      btn.appendChild(badge);
    } else if (!isDead(s) && old) {
      old.remove();
    }
  }

  function renderRow(s, i) {
    const tr = el('tr');
    tr.dataset.id = s.id;

    tr.appendChild(el('td', 'c-ch', pad2(i + 1)));

    const tdName = el('td');
    const btn = el('button', 'station-btn');
    btn.type = 'button';
    btn.dataset.action = 'play';
    const plate = el('span', 'plate');
    fillPlate(plate, s, 32);
    const name = el('span', 'st-name', s.name);
    btn.append(plate, name);
    if (!isSecure(s)) {
      const badge = el('span', 'badge', 'HTTP');
      badge.title = 'Insecure stream: may be blocked on HTTPS pages';
      btn.appendChild(badge);
    }
    tdName.appendChild(btn);
    tr.appendChild(tdName);
    setDeadBadge(tr, s);

    const city = info(s).city || (state.view in BANDS ? '—' : (BANDS[s.cc] ? BANDS[s.cc].name : s.cc));
    tr.appendChild(el('td', 'c-city', city));
    tr.appendChild(el('td', 'c-char', shownTags(s) || '—'));
    tr.appendChild(el('td', 'c-stream', streamLabel(s)));

    const tdQ = el('td', 'c-q');
    const bars = el('span', 'bars');
    const q = qualityBars(s);
    bars.title = s.bitrate ? `${s.bitrate} kbps` : 'Bitrate unknown';
    bars.setAttribute('aria-label', s.bitrate ? `Quality ${q} of 5, ${s.bitrate} kbps` : 'Quality unknown');
    for (let k = 1; k <= 5; k++) bars.appendChild(el('i', k <= q ? 'on' : ''));
    tdQ.appendChild(bars);
    tr.appendChild(tdQ);

    const tdFav = el('td', 'c-fav');
    const fav = el('button', 'fav-btn');
    fav.type = 'button';
    fav.dataset.action = 'fav';
    setFavButton(fav, s);
    fav.appendChild(svgStar(16));
    tdFav.appendChild(fav);
    tr.appendChild(tdFav);
    return tr;
  }

  const rowOf = (id) => els.rows.querySelector(`tr[data-id="${CSS.escape(id)}"]`);

  /** Render rows up to (at least) index `upTo`, in chunks, after the rows already shown. */
  function renderMore(upTo = state.rendered + ROW_CHUNK - 1) {
    const end = Math.min(state.visible.length, Math.max(upTo + 1, state.rendered + ROW_CHUNK));
    if (state.rendered >= end) return watchMore();
    const frag = document.createDocumentFragment();
    for (let i = state.rendered; i < end; i++) frag.appendChild(renderRow(state.visible[i], i));
    els.rows.appendChild(frag);
    state.rendered = end;
    markCurrent();
    watchMore();
  }

  // Add the next chunk when the end of the table comes near the viewport.
  const moreObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) renderMore();
    }, { rootMargin: '800px 0px' })
    : null;

  function watchMore() {
    if (!moreObserver) return;
    // Re-observing fires a fresh callback, so a sentinel that is still on screen loads another chunk.
    moreObserver.unobserve(els.more);
    if (state.rendered < state.visible.length) moreObserver.observe(els.more);
  }

  /** Redraw the table. With `keep`, render at least as many rows as before, so the scroll position holds. */
  function render(keep = false) {
    const shown = keep ? state.rendered : 0;
    state.visible = computeVisible();
    state.rendered = 0;
    const band = BANDS[state.view];
    const total = available(baseList(), state.view).length;
    els.kicker.textContent = band
      ? `Band ${band.no} — ${state.lists[state.view] ? total + ' channels' : 'tuning…'}`
      : `Library — ${total} ${total === 1 ? 'channel' : 'channels'}`;

    els.rows.replaceChildren();
    // Without IntersectionObserver, render everything at once.
    renderMore(moreObserver ? Math.max(ROW_CHUNK, shown) - 1 : state.visible.length);

    if (!state.visible.length && (!band || state.lists[state.view])) {
      let msg = 'No channels match.';
      if (state.view === 'FAV' && !total) msg = 'No favorites yet. Tap the star on any channel to keep it here.';
      if (state.view === 'RECENT' && !total) msg = 'Nothing played yet.';
      const tr = el('tr', 'empty');
      const td = el('td', null, msg);
      td.colSpan = 7;
      tr.appendChild(td);
      els.rows.appendChild(tr);
    }
    if (!band || state.lists[state.view]) {
      setStatus(state.visible.length === total ? '' : `Showing ${state.visible.length} of ${total}`);
    }
    // Offer Show no signal only where it would change something.
    els.showDeadWrap.hidden = !(band && (state.showDead || baseList().some(isDead)));
    renderGenres();
    updateCounts();
    markCurrent();
    updateDeck();
  }

  function markCurrent() {
    for (const tr of els.rows.querySelectorAll('tr.is-current')) tr.classList.remove('is-current', 'is-live');
    if (!state.current) return;
    const tr = rowOf(state.current.id);
    if (tr) {
      tr.classList.add('is-current');
      tr.classList.toggle('is-live', state.phase === 'live');
    }
  }

  async function selectView(view) {
    if (!(view in BANDS) && !(view in LIBRARY)) view = 'JP';
    if (view !== state.view) state.genre = 'all';
    state.view = view;
    syncHash();
    renderHeader();

    if (view in LIBRARY || state.lists[view]) return render();
    render();
    setStatus('Tuning in to the directory…');
    await ensureLoaded(view);
    if (state.view === view && state.lists[view]) render();
  }

  // ---------- favorites & recent ----------
  function toggleFav(station) {
    const favs = { ...state.favs };
    if (favs[station.id]) delete favs[station.id];
    else favs[station.id] = station;
    state.favs = favs;
    store.set('favs', favs);
    updateCounts();
    if (state.view === 'FAV') {
      render();
    } else {
      // Only this station's star changes; leave the rest of the table alone.
      const tr = rowOf(station.id);
      if (tr) setFavButton(tr.querySelector('.fav-btn'), station);
      renderGenres();
    }
    updateDeck();
  }

  function pushRecent(station) {
    state.recent = [station, ...state.recent.filter((s) => s.id !== station.id)].slice(0, RECENT_MAX);
    store.set('recent', state.recent);
    updateCounts();
    if (state.view === 'RECENT') render();
  }

  function markDead(station, dead) {
    if (dead === isDead(station)) return;
    if (dead) state.dead[station.id] = Date.now();
    else delete state.dead[station.id];
    store.set('dead', state.dead);
    const tr = rowOf(station.id);
    if (tr) setDeadBadge(tr, station);
  }

  // ---------- playback ----------
  let hlsLoader = null;
  function loadHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    hlsLoader ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HLS_JS;
      s.integrity = HLS_SRI;
      s.crossOrigin = 'anonymous';
      s.onload = () => resolve(window.Hls);
      s.onerror = () => { hlsLoader = null; reject(new Error('Failed to load hls.js')); };
      document.head.appendChild(s);
    });
    return hlsLoader;
  }

  function clearTimers() {
    clearTimeout(state.tuneTimer);
    clearTimeout(state.stallTimer);
    state.tuneTimer = state.stallTimer = 0;
  }

  function teardown() {
    clearTimers();
    window.NowPlaying.stop();
    state.songWatch = null;
    if (state.hls) { state.hls.destroy(); state.hls = null; }
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  const streamUrl = (s) => (PAGE_IS_HTTPS ? s.url.replace(/^http:/i, 'https:') : s.url);

  /**
   * Play a station. `opts.reconnect` restarts the current station after a dropout without
   * counting it as a new play; `opts.skip` carries auto-skip state from next/previous/random.
   */
  async function play(station, opts = {}) {
    teardown();
    const changed = !state.current || state.current.id !== station.id;
    state.current = station;
    state.cued = false;
    state.playing = true;
    state.resumeOnline = false;
    state.skip = opts.skip || null;
    if (!opts.reconnect) { state.reconnects = 0; state.liveSince = 0; }
    if (changed) setSong(null);
    setPhase('tuning', opts.reconnect ? 'Signal lost · reconnecting…' : '');
    if (changed) renderDeckIdentity();
    if (!opts.reconnect) {
      pushRecent(station);
      store.set('last', station);
      syncHash();
    }

    state.tuneTimer = setTimeout(() => {
      if (state.current === station && state.playing && state.phase === 'tuning') recover(station);
    }, TUNE_TIMEOUT);

    const url = streamUrl(station);
    const isHls = station.hls || /\.m3u8($|\?)/i.test(url);
    try {
      if (isHls && !audio.canPlayType('application/vnd.apple.mpegurl')) {
        const Hls = await loadHls();
        if (state.current !== station || !state.playing) return;
        if (!Hls.isSupported()) throw new Error('HLS is not supported in this browser');
        const hls = new Hls({ enableWorker: true });
        state.hls = hls;
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal && state.hls === hls) recover(station);
        });
        hls.loadSource(url);
        hls.attachMedia(audio);
      } else {
        audio.src = url;
      }
      await audio.play();
      if (state.lastCounted !== station.id) {
        state.lastCounted = station.id;
        registerClick(station);
      }
    } catch (err) {
      if (state.current !== station || !state.playing || err.name === 'AbortError') return;
      if (err.name === 'NotAllowedError') blocked();
      else fail(station, err);
    }
  }

  /**
   * The browser refused to start audio without a fresh tap (autoplay policy, e.g. iOS Safari after
   * an automatic skip or from the lock screen). That says nothing about the station, so leave it
   * cued and ready instead of marking it dead.
   */
  function blocked() {
    state.playing = false;
    state.skip = null;
    teardown();
    setSong(null);
    state.cued = true;
    setPhase('standby');
  }

  /** A stream dropped or never started: reconnect if it had been playing, otherwise give up. */
  function recover(station) {
    if (state.current !== station || !state.playing) return;
    if (state.liveSince && Date.now() - state.liveSince > 30000) state.reconnects = 0; // it was stable for a while
    if (state.liveSince && state.reconnects < MAX_RECONNECTS) {
      state.reconnects++;
      play(station, { reconnect: true, skip: state.skip });
    } else {
      fail(station);
    }
  }

  function stop() {
    state.playing = false;
    state.skip = null;
    state.resumeOnline = false;
    teardown();
    setSong(null);
    setPhase('standby');
  }

  function toggle() {
    if (!state.current) {
      if (state.visible.length) play(state.visible[0]);
      return;
    }
    // Live radio: stopping drops the stream so resuming rejoins the live broadcast.
    state.playing ? stop() : play(state.current);
  }

  function fail(station, err) {
    if (err) console.warn(err);
    const skip = state.skip;
    state.playing = false;
    state.skip = null;
    teardown();
    setSong(null);

    // Without a connection every station fails. Don't blame (or skip past) the station.
    if (!navigator.onLine) {
      state.resumeOnline = true;
      setPhase('error', 'You are offline. Playback resumes when the connection is back.');
      return;
    }

    markDead(station, true);
    const reason = !isSecure(station) && PAGE_IS_HTTPS
      ? 'No signal. This station only offers an insecure (HTTP) stream.'
      : 'No signal. The station may be offline or geo-restricted.';

    // Stepping through stations: move on instead of stopping at a dead one.
    if (skip && skip.count < MAX_AUTO_SKIPS) {
      setPhase('error', reason + ' Skipping…');
      setTimeout(() => {
        if (state.current !== station || state.playing) return; // the listener has moved on
        const next = { mode: skip.mode, count: skip.count + 1 };
        if (skip.mode === 'random') playRandom(next);
        else step(skip.mode === 'prev' ? -1 : 1, next);
      }, 1200);
    } else {
      setPhase('error', reason);
    }
  }

  /** Next or previous station in the visible list, passing over ones that failed recently. */
  function step(dir, skip) {
    const list = state.visible;
    if (!list.length) return;
    const i = state.current ? list.findIndex((s) => s.id === state.current.id) : -1;
    let n = i;
    for (let tries = 0; tries < list.length; tries++) {
      n = n === -1 ? (dir > 0 ? 0 : list.length - 1) : (n + dir + list.length) % list.length;
      if (!isDead(list[n])) break;
    }
    if (n === i && list.length > 1) n = (i + dir + list.length) % list.length; // everything failed: plain step
    if (n === -1) return;
    renderMore(n);
    play(list[n], { skip: skip || { mode: dir > 0 ? 'next' : 'prev', count: 0 } });
  }

  function playRandom(skip) {
    const list = state.visible;
    if (!list.length) return;
    const pool = list.filter((s) => !isDead(s) && (!state.current || s.id !== state.current.id));
    const pick = (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))];
    play(pick, { skip: skip || { mode: 'random', count: 0 } });
  }

  /** Load a station into the deck without playing it (deep link, or the last station on a return visit). */
  function cue(station) {
    state.current = station;
    state.cued = true;
    renderDeckIdentity();
    setPhase('standby');
    syncHash();
  }

  function setPhase(phase, message) {
    state.phase = phase;
    const lamp = { standby: 'Standby', tuning: 'Tuning', live: 'On air', error: 'No signal' }[phase];
    els.lamp.dataset.state = phase;
    els.lampText.textContent = lamp;
    const deckText = {
      standby: state.current ? (state.cued ? 'Ready · press play' : 'Stopped · play rejoins live') : '',
      tuning: message || 'Tuning…',
      live: '● On air',
      error: message || 'No signal',
    }[phase];
    els.deckState.textContent = deckText;
    els.deckState.title = deckText;
    els.deckState.className = 'deck-state' + (phase === 'live' ? ' live' : phase === 'error' ? ' err' : '');
    updateDeck();
    markCurrent();
    meter(phase === 'live');
  }

  addEventListener('online', () => {
    if (state.resumeOnline && state.current && !state.playing) play(state.current);
  });

  audio.addEventListener('playing', () => {
    if (!state.playing) return;
    clearTimers();
    if (!state.liveSince) state.liveSince = Date.now();
    state.skip = null;
    if (state.current) markDead(state.current, false);
    setPhase('live');
    watchSong();
  });
  // `waiting` means playback paused for data. `stalled` only means the download is slow, and
  // buffered audio may still be playing, so the timer checks whether playback actually moved.
  const onStall = (e) => {
    if (!state.playing || !state.liveSince || state.stallTimer) return;
    const station = state.current;
    const t0 = audio.currentTime;
    if (e.type === 'waiting') setPhase('tuning', 'Buffering…');
    state.stallTimer = setTimeout(() => {
      state.stallTimer = 0;
      if (state.current !== station || !state.playing) return;
      if (audio.currentTime > t0 + 1 && !audio.paused) { if (state.phase !== 'live') setPhase('live'); return; }
      recover(station);
    }, STALL_TIMEOUT);
  };
  audio.addEventListener('waiting', onStall);
  audio.addEventListener('stalled', onStall);
  audio.addEventListener('ended', () => { if (state.playing && state.current) recover(state.current); });
  audio.addEventListener('error', () => {
    if (state.playing && state.current && !state.hls && audio.getAttribute('src')) recover(state.current);
  });

  // ---------- now playing (song) ----------
  /** Start looking up the song once a station is on air (see nowplaying.js). */
  function watchSong() {
    const station = state.current;
    if (!station || state.songWatch === station) return;
    state.songWatch = station;
    window.NowPlaying.watch(station, streamUrl(station), audio, (song) => {
      if (state.current === station && state.playing) setSong(song);
    });
  }

  function setSong(song) {
    state.song = song;
    els.deckSong.hidden = !song;
    els.deckSong.parentElement.classList.toggle('has-song', !!song);
    els.songTitle.textContent = song ? song.title : '';
    els.songArtist.textContent = song ? song.artist : '';
    els.deckSong.title = song ? [song.title, song.artist].filter(Boolean).join(' — ') : '';
    const s = state.current;
    if (!s) return;
    document.title = song ? `${song.title} · ${s.name} — JP·KR Radio Console` : `${s.name} — JP·KR Radio Console`;
    updateMediaSession(s);
  }

  // ---------- deck ----------
  function renderDeckIdentity() {
    const s = state.current;
    if (!s) return;
    fillPlate(els.deckPlate, s, 96);
    els.deckName.textContent = s.name;
    els.deckName.title = s.name;
    const bits = [info(s).city, BANDS[s.cc] ? BANDS[s.cc].name : s.cc, streamLabel(s)].filter((x) => x && x !== '—');
    els.deckMeta.replaceChildren(el('div', null, bits.join(' · ')));
    if (shownTags(s)) els.deckMeta.appendChild(el('div', 'deck-tags', shownTags(s)));
    document.title = `${s.name} — JP·KR Radio Console`;
    if (/^https?:\/\//i.test(s.homepage)) {
      els.home.href = s.homepage;
      els.home.target = '_blank';
      els.home.rel = 'noopener';
      els.home.removeAttribute('aria-disabled');
    } else {
      for (const a of ['href', 'target', 'rel']) els.home.removeAttribute(a);
      els.home.setAttribute('aria-disabled', 'true');
    }
    els.share.removeAttribute('aria-disabled');
    updateMediaSession(s);
  }

  function updateDeck() {
    const s = state.current;
    const on = state.playing;
    els.toggle.classList.toggle('is-playing', on);
    els.toggle.setAttribute('aria-label', on ? 'Stop' : 'Play');
    els.toggleLabel.textContent = on ? 'Stop' : 'Play';
    if (s) {
      const i = state.visible.findIndex((x) => x.id === s.id);
      els.deckKicker.textContent = i === -1 ? 'Now playing' : `Now playing · Ch ${pad2(i + 1)}`;
      const fav = !!state.favs[s.id];
      els.favCur.classList.toggle('on', fav);
      els.favCurLabel.textContent = fav ? 'Saved' : 'Favorite';
      els.favCur.setAttribute('aria-label', fav ? 'Remove from favorites' : 'Add to favorites');
    }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
  }

  // Decorative level meter. Browsers do not let a page analyse audio from other sites'
  // streams without CORS, so this animates while a station is live rather than measuring it.
  const SEGS = 28;
  const segEls = [els.vuL, els.vuR].map((row) => {
    const out = [];
    for (let i = 0; i < SEGS; i++) {
      const seg = el('i', i >= SEGS - 4 ? 'hot' : '');
      row.appendChild(seg);
      out.push(seg);
    }
    return out;
  });
  const levels = [0, 0];
  let meterRaf = 0;
  let meterLast = 0;
  function paintMeter() {
    segEls.forEach((segs, ch) => {
      const lit = Math.round(levels[ch]);
      segs.forEach((seg, i) => seg.classList.toggle('on', i < lit));
    });
  }
  function meter(on) {
    cancelAnimationFrame(meterRaf);
    if (!on) { levels[0] = levels[1] = 0; paintMeter(); return; }
    if (REDUCED_MOTION) { levels[0] = 20; levels[1] = 19; paintMeter(); return; }
    const tick = (t) => {
      if (t - meterLast > 70) {
        meterLast = t;
        for (let ch = 0; ch < 2; ch++) {
          const target = 15 + Math.random() * 9 + (Math.random() < 0.08 ? 4 : 0);
          levels[ch] += (target - levels[ch]) * (target > levels[ch] ? 0.6 : 0.25);
        }
        paintMeter();
      }
      meterRaf = requestAnimationFrame(tick);
    };
    meterRaf = requestAnimationFrame(tick);
  }

  function updateMediaSession(s) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const logo = logoUrl(s);
    const song = state.current === s ? state.song : null;
    const art = song && song.art ? song.art : /^https:\/\//i.test(logo) ? logo : '';
    navigator.mediaSession.metadata = new MediaMetadata(song ? {
      title: song.title,
      artist: song.artist || s.name,
      album: s.name,
      artwork: art ? [{ src: art, sizes: '512x512' }] : [],
    } : {
      title: s.name,
      artist: [info(s).city, BANDS[s.cc] ? BANDS[s.cc].name : s.cc].filter(Boolean).join(', '),
      album: 'JP·KR Radio Console',
      artwork: art ? [{ src: art, sizes: '512x512' }] : [],
    });
  }

  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => state.current && !state.playing && play(state.current),
      pause: () => state.playing && stop(),
      stop: () => state.playing && stop(),
      previoustrack: () => step(-1),
      nexttrack: () => step(1),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported */ }
    }
  }

  // ---------- share ----------
  let shareResetTimer = 0;
  async function share() {
    const s = state.current;
    if (!s) return;
    const view = s.cc in BANDS ? s.cc : state.view;
    const url = location.origin + location.pathname + stationHash(view, s);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: s.name, text: `${s.name} on JP·KR Radio Console`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      els.shareLabel.textContent = 'Link copied';
    } catch (err) {
      if (err.name === 'AbortError') return; // share sheet dismissed
      els.shareLabel.textContent = 'Copy failed';
    }
    clearTimeout(shareResetTimer);
    shareResetTimer = setTimeout(() => { els.shareLabel.textContent = 'Share'; }, 2000);
  }

  // ---------- sleep timer ----------
  let sleepFading = false;
  function setSleep(stepIndex) {
    state.sleepStep = stepIndex % SLEEP_STEPS.length;
    const mins = SLEEP_STEPS[state.sleepStep];
    state.sleepEnd = mins ? Date.now() + mins * 60000 : 0;
    updateSleepLabel();
  }

  function updateSleepLabel() {
    const on = !!state.sleepEnd;
    els.sleep.classList.toggle('on', on);
    if (!on) {
      els.sleepLabel.textContent = 'Sleep';
      els.sleep.setAttribute('aria-label', 'Sleep timer: off');
      return;
    }
    const left = Math.max(0, Math.ceil((state.sleepEnd - Date.now()) / 60000));
    els.sleepLabel.textContent = `Sleep ${left}m`;
    els.sleep.setAttribute('aria-label', `Sleep timer: stops in ${left} minutes`);
  }

  function checkSleep() {
    if (!state.sleepEnd || sleepFading) return;
    if (Date.now() < state.sleepEnd) return updateSleepLabel();
    state.sleepEnd = 0;
    state.sleepStep = 0;
    updateSleepLabel();
    if (!state.playing) return;
    if (FIXED_VOLUME) return void stop(); // the volume can't be faded here
    // Fade out, stop, then put the volume back for next time.
    sleepFading = true;
    const start = performance.now();
    const from = audio.volume;
    const fade = () => {
      const k = Math.min(1, (performance.now() - start) / SLEEP_FADE);
      if (state.playing) audio.volume = from * (1 - k);
      if (k < 1 && state.playing) return void setTimeout(fade, 100);
      if (state.playing) stop();
      audio.volume = from;
      sleepFading = false;
    };
    fade();
  }

  // ---------- clock ----------
  function tickClock() {
    els.clock.textContent = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
  }

  // ---------- theme ----------
  // "system" follows the OS setting; "light" and "dark" override it. The <head> script applies the
  // saved choice before first paint; this keeps it in step afterwards.
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  let themePref = store.get('theme', 'system');

  function applyTheme() {
    const dark = themePref === 'dark' || (themePref === 'system' && darkMQ.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#0a0a0a' : '#ffffff';
    const label = { system: `auto (${dark ? 'dark' : 'light'})`, light: 'light', dark: 'dark' }[themePref];
    els.theme.dataset.pref = themePref;
    els.theme.setAttribute('aria-label', 'Theme: ' + label);
    els.theme.title = `Theme: ${label} (T)`;
  }

  function cycleTheme() {
    // From auto, go to the opposite of what is showing first, so every press changes something.
    const order = darkMQ.matches ? ['system', 'light', 'dark'] : ['system', 'dark', 'light'];
    themePref = order[(order.indexOf(themePref) + 1) % order.length];
    store.set('theme', themePref);
    applyTheme();
  }

  // ---------- volume ----------
  function setVolume(v) {
    audio.volume = Math.min(1, Math.max(0, v));
    els.volume.value = String(audio.volume);
    els.volReadout.textContent = audio.muted ? 'Muted' : Math.round(audio.volume * 100) + '%';
    store.set('volume', audio.volume);
  }
  function setMuted(m) {
    audio.muted = m;
    els.muteLabel.textContent = m ? 'Unmute' : 'Mute';
    els.volReadout.textContent = m ? 'Muted' : Math.round(audio.volume * 100) + '%';
    store.set('muted', m);
  }

  // ---------- events ----------
  for (const b of els.viewButtons) b.addEventListener('click', () => selectView(b.dataset.view));
  window.addEventListener('hashchange', () => {
    const { view, id } = parseHash();
    if (id && (!state.current || state.current.id !== id)) cueById(id);
    selectView(view);
  });

  const pickGenre = (e) => {
    const b = e.target.closest('[data-genre]');
    if (!b) return;
    state.genre = b.dataset.genre;
    render();
  };
  els.genres.addEventListener('click', pickGenre);

  let searchTimer;
  els.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = els.search.value; render(); }, 120);
  });

  els.sort.value = state.sort;
  els.sort.addEventListener('change', () => { state.sort = els.sort.value; store.set('sort', state.sort); render(); });

  els.secure.checked = state.secureOnly;
  els.showDead.checked = state.showDead;
  els.showDead.addEventListener('change', () => { state.showDead = els.showDead.checked; store.set('showDead', state.showDead); render(); });
  els.secure.addEventListener('change', () => { state.secureOnly = els.secure.checked; store.set('secureOnly', state.secureOnly); render(); });

  els.random.addEventListener('click', () => playRandom());

  els.rows.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const station = state.visible.find((s) => s.id === tr.dataset.id);
    if (!station) return;
    const action = e.target.closest('[data-action]');
    if (action && action.dataset.action === 'fav') return toggleFav(station);
    if (state.current && state.current.id === station.id && state.playing) stop();
    else play(station);
  });

  els.toggle.addEventListener('click', toggle);
  els.prev.addEventListener('click', () => step(-1));
  els.next.addEventListener('click', () => step(1));
  els.favCur.addEventListener('click', () => state.current && toggleFav(state.current));
  els.share.addEventListener('click', share);
  els.sleep.addEventListener('click', () => setSleep(state.sleepStep + 1));
  els.volume.addEventListener('input', () => { setVolume(parseFloat(els.volume.value)); if (audio.muted) setMuted(false); });
  els.mute.addEventListener('click', () => setMuted(!audio.muted));
  els.theme.addEventListener('click', cycleTheme);
  darkMQ.addEventListener('change', () => { if (themePref === 'system') applyTheme(); });

  // ---------- mobile player sheet ----------
  // On small screens the deck is a mini player docked at the bottom. It expands into a sheet with
  // the station details, sharing, sleep timer and volume.
  function setSheet(open) {
    open = open && MOBILE.matches;
    els.deck.classList.toggle('open', open);
    els.expand.setAttribute('aria-expanded', String(open));
    els.expand.setAttribute('aria-label', open ? 'Hide player controls' : 'Show player controls');
  }
  els.expand.addEventListener('click', () => setSheet(!els.deck.classList.contains('open')));
  els.deckId.addEventListener('click', () => { if (!els.deck.classList.contains('open')) setSheet(true); });
  // A tap outside the open sheet closes it, and does nothing else.
  document.addEventListener('click', (e) => {
    if (!els.deck.classList.contains('open') || els.deck.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    setSheet(false);
  }, true);
  MOBILE.addEventListener('change', () => setSheet(false));

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.type !== 'checkbox' && t.type !== 'range';
    // Escape in the search box clears it first, then leaves it on a second press.
    if (e.key === 'Escape' && t === els.search) {
      e.preventDefault(); // some browsers clear a search field themselves on Escape
      if (els.search.value) {
        els.search.value = '';
        clearTimeout(searchTimer);
        state.query = '';
        render();
      } else {
        els.search.blur();
      }
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); els.search.focus(); }
    else if (e.key === ' ' && t.tagName !== 'BUTTON' && t.tagName !== 'A') { e.preventDefault(); toggle(); }
    else if (k === 'n') step(1);
    else if (k === 'p') step(-1);
    else if (k === 'f' && state.current) toggleFav(state.current);
    else if (k === 'm') setMuted(!audio.muted);
    else if (k === 's') setSleep(state.sleepStep + 1);
    else if (k === 't') cycleTheme();
    else if (e.key === 'ArrowUp' && e.shiftKey && !FIXED_VOLUME) { e.preventDefault(); setVolume(audio.volume + 0.05); }
    else if (e.key === 'ArrowDown' && e.shiftKey && !FIXED_VOLUME) { e.preventDefault(); setVolume(audio.volume - 0.05); }
    else if (e.key === 'Escape' && els.deck.classList.contains('open')) setSheet(false);
  });

  // ---------- boot ----------
  setVolume(store.get('volume', 0.8));
  setMuted(store.get('muted', false));
  setupMediaSession();
  applyTheme();
  tickClock();
  setInterval(() => { tickClock(); checkSleep(); }, 5000);
  updateCounts();
  updateSleepLabel();
  meter(false);

  const start = parseHash();
  selectView(start.view);
  if (start.id) cueById(start.id);
  else {
    const last = store.get('last', null);
    if (last && last.id && last.url) cue(last);
  }
  for (const cc of Object.keys(BANDS)) ensureLoaded(cc);
  discoverHosts();

  // Installable app: cache the page shell so it opens fast and works offline (streams still need a network).
  if ('serviceWorker' in navigator && (PAGE_IS_HTTPS || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((err) => console.warn(err)));
  }
})();
