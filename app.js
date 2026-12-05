/* JP·KR Radio Console — static, no build step. Station data: https://www.radio-browser.info */
(() => {
  'use strict';

  // Radio Browser public mirrors (CORS-enabled JSON over HTTPS).
  const API_HOSTS = [
    'https://de1.api.radio-browser.info',
    'https://de2.api.radio-browser.info',
    'https://fi1.api.radio-browser.info',
    'https://at1.api.radio-browser.info',
  ];
  const HLS_JS = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
  const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 h
  const CACHE_VERSION = 2;
  const RECENT_MAX = 20;
  const PAGE_IS_HTTPS = location.protocol === 'https:';
  const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LOGO_OVERRIDES = window.LOGO_OVERRIDES || {};

  const BANDS = {
    JP: { no: '01', name: 'Japan', native: '日本', vertical: '日本のラジオ' },
    KR: { no: '02', name: 'Korea', native: '한국', vertical: '한국라디오' },
  };
  const LIBRARY = {
    FAV: { name: 'Favorites', kicker: 'Library' },
    RECENT: { name: 'Recently played', kicker: 'Library' },
  };

  // "Character" filters, matched against station tags.
  const GENRES = [
    { id: 'all', label: 'All', re: null },
    { id: 'news', label: 'News & talk', re: /news|talk|information|politic|뉴스|ニュース/i },
    { id: 'pop', label: 'Pop & hits', re: /pop|hits|top ?40|oldies|city ?pop|idol|dance/i },
    { id: 'jazz', label: 'Jazz & classical', re: /jazz|classical|baroque|lo-?fi|ambient|chill|easy|lounge|gugak|piano/i },
    { id: 'anime', label: 'Anime & games', re: /anime|game|vgm|touhou|vocaloid|otaku|soundtrack|miku/i },
  ];

  const $ = (sel) => document.querySelector(sel);
  const audio = $('#audio');
  const els = {
    lamp: $('#lamp'), lampText: $('#lamp-text'), clock: $('#clock'),
    search: $('#search'), sort: $('#sort'), secure: $('#secure'), random: $('#random'),
    viewButtons: document.querySelectorAll('[data-view]'),
    genres: $('#genres'), genresSm: $('#genres-sm'),
    kicker: $('#kicker'), title: $('#title'), status: $('#status'), rows: $('#rows'),
    deckVertical: $('#deck-vertical'), deckKicker: $('#deck-kicker'), deckPlate: $('#deck-plate'),
    deckName: $('#deck-name'), deckMeta: $('#deck-meta'), deckState: $('#deck-state'),
    vuL: $('#vu-l'), vuR: $('#vu-r'),
    prev: $('#prev'), next: $('#next'), toggle: $('#toggle'), toggleLabel: $('#toggle-label'),
    favCur: $('#fav-cur'), favCurLabel: $('#fav-cur-label'), home: $('#home'),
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
  };

  const state = {
    view: 'JP',
    genre: 'all',
    lists: { JP: null, KR: null },
    loading: {},
    query: '',
    sort: store.get('sort', 'popular'),
    secureOnly: store.get('secureOnly', false),
    favs: store.get('favs', {}),
    recent: store.get('recent', []),
    visible: [],
    current: null,
    playing: false,
    phase: 'standby', // standby | tuning | live | error
    hls: null,
    host: null,
  };

  // ---------- API ----------
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  async function api(path) {
    const hosts = state.host ? [state.host, ...API_HOSTS.filter((h) => h !== state.host)] : shuffled(API_HOSTS);
    let lastErr;
    for (const host of hosts) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const res = await fetch(host + path, { signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        state.host = host;
        return data;
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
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
      tags: (s.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 4),
      codec: s.codec && s.codec !== 'UNKNOWN' ? s.codec : '',
      bitrate: s.bitrate || 0,
      hls: !!s.hls,
      votes: s.votes || 0,
      clicks: s.clickcount || 0,
      region: s.state || '',
      cc: s.countrycode || '',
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

  async function loadCountry(cc) {
    const cached = store.get('cache.' + cc, null);
    if (cached && cached.v === CACHE_VERSION && Date.now() - cached.t < CACHE_TTL) return cached.data;
    const raw = await api(
      `/json/stations/search?countrycode=${cc}&hidebroken=true&order=clickcount&reverse=true&limit=1000`
    );
    const data = dedupe(raw.map(slim).filter((s) => /^https?:\/\//i.test(s.url)));
    store.set('cache.' + cc, { v: CACHE_VERSION, t: Date.now(), data });
    return data;
  }

  function ensureLoaded(cc) {
    if (state.lists[cc]) return Promise.resolve();
    if (!state.loading[cc]) {
      state.loading[cc] = loadCountry(cc)
        .then((data) => { state.lists[cc] = data; updateCounts(); })
        .catch((err) => {
          console.error(err);
          if (state.view === cc) setStatus('Could not reach the station directory.', () => selectView(cc));
        })
        .finally(() => { delete state.loading[cc]; });
    }
    return state.loading[cc];
  }

  function registerClick(station) {
    // Etiquette requested by radio-browser.info: count a click when a station is played.
    if (station.id) api('/json/url/' + encodeURIComponent(station.id)).catch(() => {});
  }

  // ---------- helpers ----------
  const isSecure = (s) => s.url.toLowerCase().startsWith('https:');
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
    const override = LOGO_OVERRIDES[s.id] || LOGO_OVERRIDES[s.name.toLowerCase()];
    const url = override || s.favicon;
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

  const genreOf = (id) => GENRES.find((g) => g.id === id) || GENRES[0];
  const matchesGenre = (s, g) => !g.re || s.tags.some((t) => g.re.test(t)) || g.re.test(s.name);

  // ---------- data for the current view ----------
  function baseList() {
    if (state.view === 'FAV') return Object.values(state.favs);
    if (state.view === 'RECENT') return state.recent;
    return state.lists[state.view] || [];
  }

  function computeVisible() {
    let list = baseList();
    if (state.secureOnly) list = list.filter(isSecure);
    const g = genreOf(state.genre);
    if (g.re) list = list.filter((s) => matchesGenre(s, g));

    const q = state.query.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        s.name.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (state.view === 'RECENT') return list; // keep play order
    const by = {
      popular: (a, b) => b.clicks - a.clicks,
      votes: (a, b) => b.votes - a.votes,
      name: (a, b) => a.name.localeCompare(b.name),
      bitrate: (a, b) => b.bitrate - a.bitrate,
    }[state.sort] || (() => 0);
    return list.slice().sort(by);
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
    els.title.replaceChildren();
    if (band) {
      els.title.append(el('span', null, band.name), el('span', 'native', band.native));
    } else {
      els.title.append(el('span', null, lib.name));
    }
    for (const b of els.viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
    if (!state.current && band) els.deckVertical.textContent = band.vertical;
    renderGenres();
  }

  function renderGenres() {
    const list = baseList();
    const make = (cls) => GENRES.map((g) => {
      const n = g.re ? list.filter((s) => matchesGenre(s, g)).length : list.length;
      const b = el('button', cls);
      b.type = 'button';
      b.dataset.genre = g.id;
      b.setAttribute('aria-pressed', String(state.genre === g.id));
      if (cls === 'link') b.append(el('span', null, g.label), el('span', 'mono-sm', list.length ? String(n) : ''));
      else b.textContent = g.label;
      return b;
    });
    els.genres.replaceChildren(...make('link'));
    els.genresSm.replaceChildren(...make('chip'));
  }

  function updateCounts() {
    for (const node of document.querySelectorAll('[data-count]')) {
      const k = node.dataset.count;
      let n = null;
      if (k === 'FAV') n = Object.keys(state.favs).length;
      else if (k === 'RECENT') n = state.recent.length;
      else if (state.lists[k]) n = state.lists[k].length;
      node.textContent = n == null ? '— ch' : (k in BANDS ? n + ' ch' : (n ? String(n) : ''));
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

    const city = s.region || (state.view in BANDS ? '—' : (BANDS[s.cc] ? BANDS[s.cc].name : s.cc));
    tr.appendChild(el('td', 'c-city', city));
    tr.appendChild(el('td', 'c-char', s.tags.join(', ') || '—'));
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
    const fav = el('button', 'fav-btn' + (state.favs[s.id] ? ' on' : ''));
    fav.type = 'button';
    fav.dataset.action = 'fav';
    fav.setAttribute('aria-label', (state.favs[s.id] ? 'Remove ' : 'Add ') + s.name + (state.favs[s.id] ? ' from favorites' : ' to favorites'));
    fav.appendChild(svgStar(16));
    tdFav.appendChild(fav);
    tr.appendChild(tdFav);
    return tr;
  }

  function render() {
    state.visible = computeVisible();
    const band = BANDS[state.view];
    const total = baseList().length;
    els.kicker.textContent = band
      ? `Band ${band.no} — ${state.lists[state.view] ? total + ' channels' : 'tuning…'}`
      : `Library — ${total} ${total === 1 ? 'channel' : 'channels'}`;

    const frag = document.createDocumentFragment();
    state.visible.forEach((s, i) => frag.appendChild(renderRow(s, i)));
    els.rows.replaceChildren(frag);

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
    renderGenres();
    markCurrent();
  }

  function markCurrent() {
    for (const tr of els.rows.querySelectorAll('tr.is-current')) tr.classList.remove('is-current', 'is-live');
    if (!state.current) return;
    const tr = els.rows.querySelector(`tr[data-id="${CSS.escape(state.current.id)}"]`);
    if (tr) {
      tr.classList.add('is-current');
      tr.classList.toggle('is-live', state.phase === 'live');
    }
  }

  async function selectView(view) {
    if (!(view in BANDS) && !(view in LIBRARY)) view = 'JP';
    if (view !== state.view) state.genre = 'all';
    state.view = view;
    const hash = '#' + view.toLowerCase();
    if (location.hash !== hash) history.replaceState(null, '', hash);
    renderHeader();

    if (view in LIBRARY || state.lists[view]) return render();
    els.rows.replaceChildren();
    render();
    setStatus('Tuning in to the directory…');
    await ensureLoaded(view);
    if (state.view === view && state.lists[view]) render();
  }

  // ---------- favorites & recent ----------
  function toggleFav(station) {
    if (state.favs[station.id]) delete state.favs[station.id];
    else state.favs[station.id] = station;
    store.set('favs', state.favs);
    updateCounts();
    render();
    updateDeck();
  }

  function pushRecent(station) {
    state.recent = [station, ...state.recent.filter((s) => s.id !== station.id)].slice(0, RECENT_MAX);
    store.set('recent', state.recent);
    updateCounts();
    if (state.view === 'RECENT') render();
  }

  // ---------- playback ----------
  let hlsLoader = null;
  function loadHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    hlsLoader ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HLS_JS;
      s.onload = () => resolve(window.Hls);
      s.onerror = () => { hlsLoader = null; reject(new Error('Failed to load hls.js')); };
      document.head.appendChild(s);
    });
    return hlsLoader;
  }

  function teardown() {
    if (state.hls) { state.hls.destroy(); state.hls = null; }
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  const streamUrl = (s) => (PAGE_IS_HTTPS ? s.url.replace(/^http:/i, 'https:') : s.url);

  async function play(station) {
    teardown();
    const changed = !state.current || state.current.id !== station.id;
    state.current = station;
    state.playing = true;
    setPhase('tuning');
    if (changed) renderDeckIdentity();
    pushRecent(station);

    const url = streamUrl(station);
    const isHls = station.hls || /\.m3u8($|\?)/i.test(url);
    try {
      if (isHls && !audio.canPlayType('application/vnd.apple.mpegurl')) {
        const Hls = await loadHls();
        if (state.current !== station) return;
        if (!Hls.isSupported()) throw new Error('HLS is not supported in this browser');
        const hls = new Hls({ enableWorker: true });
        state.hls = hls;
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal && state.hls === hls) fail(station);
        });
        hls.loadSource(url);
        hls.attachMedia(audio);
      } else {
        audio.src = url;
      }
      await audio.play();
      registerClick(station);
    } catch (err) {
      if (state.current === station && state.playing && err.name !== 'AbortError') fail(station, err);
    }
  }

  function stop() {
    state.playing = false;
    teardown();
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
    state.playing = false;
    teardown();
    setPhase('error', !isSecure(station) && PAGE_IS_HTTPS
      ? 'No signal. This station only offers an insecure (HTTP) stream.'
      : 'No signal. The station may be offline or geo-restricted.');
  }

  function step(dir) {
    const list = state.visible;
    if (!list.length) return;
    const i = state.current ? list.findIndex((s) => s.id === state.current.id) : -1;
    const n = i === -1 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    play(list[n]);
  }

  function setPhase(phase, message) {
    state.phase = phase;
    const lamp = { standby: 'Standby', tuning: 'Tuning', live: 'On air', error: 'No signal' }[phase];
    els.lamp.dataset.state = phase;
    els.lampText.textContent = lamp;
    const deckText = {
      standby: state.current ? 'Stopped · play rejoins live' : '',
      tuning: 'Tuning…',
      live: '● On air',
      error: message || 'No signal',
    }[phase];
    els.deckState.textContent = deckText;
    els.deckState.className = 'deck-state' + (phase === 'live' ? ' live' : phase === 'error' ? ' err' : '');
    updateDeck();
    markCurrent();
    meter(phase === 'live');
  }

  audio.addEventListener('playing', () => { if (state.playing) setPhase('live'); });
  audio.addEventListener('waiting', () => { if (state.playing && state.phase === 'live') setPhase('tuning'); });
  audio.addEventListener('error', () => {
    if (state.playing && state.current && !state.hls && audio.getAttribute('src')) fail(state.current);
  });

  // ---------- deck ----------
  function renderDeckIdentity() {
    const s = state.current;
    if (!s) return;
    fillPlate(els.deckPlate, s, 96);
    els.deckName.textContent = s.name;
    els.deckName.title = s.name;
    const bits = [s.region, BANDS[s.cc] ? BANDS[s.cc].name : s.cc, streamLabel(s)].filter((x) => x && x !== '—');
    els.deckMeta.replaceChildren(el('div', null, bits.join(' · ')));
    if (s.tags.length) {
      const t = el('div', null, s.tags.join(', '));
      t.style.cssText = 'font-family: var(--sans); letter-spacing: 0; color: var(--soft); font-size: 13px; margin-top: 6px';
      els.deckMeta.appendChild(t);
    }
    els.deckVertical.textContent = (BANDS[s.cc] || BANDS.JP).vertical;
    document.title = `${s.name} — JP·KR Radio Console`;
    if (/^https?:\/\//i.test(s.homepage)) {
      els.home.href = s.homepage;
      els.home.removeAttribute('aria-disabled');
    } else {
      els.home.removeAttribute('href');
      els.home.setAttribute('aria-disabled', 'true');
    }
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
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.name,
      artist: [s.region, BANDS[s.cc] ? BANDS[s.cc].name : s.cc].filter(Boolean).join(', '),
      album: 'JP·KR Radio Console',
      artwork: /^https:\/\//i.test(logo) ? [{ src: logo, sizes: '512x512' }] : [],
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

  // ---------- clock ----------
  function tickClock() {
    els.clock.textContent = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
  }

  // ---------- volume ----------
  function setVolume(v) {
    audio.volume = Math.min(1, Math.max(0, v));
    els.volume.value = String(audio.volume);
    els.volReadout.textContent = Math.round(audio.volume * 100) + '%';
    store.set('volume', audio.volume);
  }
  function setMuted(m) {
    audio.muted = m;
    els.muteLabel.textContent = m ? 'Unmute' : 'Mute';
    els.volReadout.textContent = m ? 'Muted' : Math.round(audio.volume * 100) + '%';
  }

  // ---------- events ----------
  for (const b of els.viewButtons) b.addEventListener('click', () => selectView(b.dataset.view));
  window.addEventListener('hashchange', () => selectView(location.hash.slice(1).toUpperCase()));

  const pickGenre = (e) => {
    const b = e.target.closest('[data-genre]');
    if (!b) return;
    state.genre = b.dataset.genre;
    render();
  };
  els.genres.addEventListener('click', pickGenre);
  els.genresSm.addEventListener('click', pickGenre);

  let searchTimer;
  els.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = els.search.value; render(); }, 120);
  });

  els.sort.value = state.sort;
  els.sort.addEventListener('change', () => { state.sort = els.sort.value; store.set('sort', state.sort); render(); });

  els.secure.checked = state.secureOnly;
  els.secure.addEventListener('change', () => { state.secureOnly = els.secure.checked; store.set('secureOnly', state.secureOnly); render(); });

  els.random.addEventListener('click', () => {
    if (state.visible.length) play(state.visible[Math.floor(Math.random() * state.visible.length)]);
  });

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
  els.volume.addEventListener('input', () => { setVolume(parseFloat(els.volume.value)); if (audio.muted) setMuted(false); });
  els.mute.addEventListener('click', () => setMuted(!audio.muted));

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.type !== 'checkbox' && t.type !== 'range';
    if (e.key === 'Escape' && t === els.search) { els.search.blur(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); els.search.focus(); }
    else if (e.key === ' ' && t.tagName !== 'BUTTON' && t.tagName !== 'A') { e.preventDefault(); toggle(); }
    else if (k === 'n') step(1);
    else if (k === 'p') step(-1);
    else if (k === 'f' && state.current) toggleFav(state.current);
    else if (k === 'm') setMuted(!audio.muted);
    else if (e.key === 'ArrowUp' && e.shiftKey) { e.preventDefault(); setVolume(audio.volume + 0.05); }
    else if (e.key === 'ArrowDown' && e.shiftKey) { e.preventDefault(); setVolume(audio.volume - 0.05); }
  });

  // ---------- boot ----------
  setVolume(store.get('volume', 0.8));
  setMuted(false);
  setupMediaSession();
  tickClock();
  setInterval(tickClock, 15000);
  updateCounts();
  meter(false);
  selectView((location.hash.slice(1) || 'JP').toUpperCase());
  for (const cc of Object.keys(BANDS)) ensureLoaded(cc);
})();
