/* JP · KR Radio — static, no build step. Station data: https://www.radio-browser.info */
(() => {
  'use strict';

  // Radio Browser public mirrors (all serve CORS-enabled JSON over HTTPS).
  const API_HOSTS = [
    'https://de1.api.radio-browser.info',
    'https://de2.api.radio-browser.info',
    'https://fi1.api.radio-browser.info',
    'https://at1.api.radio-browser.info',
  ];
  const HLS_JS = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
  const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 h
  const TABS = ['JP', 'KR', 'FAV'];
  const PAGE_IS_HTTPS = location.protocol === 'https:';

  const $ = (sel) => document.querySelector(sel);
  const audio = $('#audio');
  const els = {
    tabs: document.querySelectorAll('.tab'),
    search: $('#search'),
    sort: $('#sort'),
    secure: $('#secure'),
    random: $('#random'),
    status: $('#status'),
    list: $('#stations'),
    player: $('#player'),
    npLogo: $('#np-logo'),
    npName: $('#np-name'),
    npState: $('#np-state'),
    npFav: $('#np-fav'),
    npHome: $('#np-home'),
    prev: $('#prev'),
    next: $('#next'),
    toggle: $('#toggle'),
    mute: $('#mute'),
    volume: $('#volume'),
  };

  // ---------- persistent settings ----------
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
    tab: 'JP',
    lists: { JP: null, KR: null },
    loading: {},
    query: '',
    sort: store.get('sort', 'popular'),
    secureOnly: store.get('secureOnly', false),
    favs: store.get('favs', {}),          // id -> station
    visible: [],
    current: null,
    playing: false,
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
      favicon: s.favicon || '',
      tags: (s.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 4),
      codec: s.codec || '',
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
    for (const s of stations) { // input is sorted by popularity, so the first copy wins
      const nameKey = s.name.toLowerCase().replace(/\s+/g, ' ');
      if (!s.url || seenUrl.has(s.url) || seenName.has(nameKey)) continue;
      seenUrl.add(s.url);
      seenName.add(nameKey);
      out.push(s);
    }
    return out;
  }

  async function loadCountry(cc, force = false) {
    const cached = store.get('cache.' + cc, null);
    if (!force && cached && Date.now() - cached.t < CACHE_TTL) return cached.data;

    const raw = await api(
      `/json/stations/search?countrycode=${cc}&hidebroken=true&order=clickcount&reverse=true&limit=1000`
    );
    const data = dedupe(raw.map(slim).filter((s) => /^https?:\/\//i.test(s.url)));
    store.set('cache.' + cc, { t: Date.now(), data });
    return data;
  }

  function registerClick(station) {
    // Etiquette requested by radio-browser.info: count a click when a station is played.
    if (station.id) api('/json/url/' + encodeURIComponent(station.id)).catch(() => {});
  }

  // ---------- filtering / sorting ----------
  const isSecure = (s) => s.url.toLowerCase().startsWith('https:');

  function computeVisible() {
    let list = state.tab === 'FAV' ? Object.values(state.favs) : state.lists[state.tab] || [];
    if (state.secureOnly) list = list.filter(isSecure);

    const q = state.query.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        s.name.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
      );
    }

    const by = {
      popular: (a, b) => b.clicks - a.clicks,
      votes: (a, b) => b.votes - a.votes,
      name: (a, b) => a.name.localeCompare(b.name),
      bitrate: (a, b) => b.bitrate - a.bitrate,
    }[state.sort] || (() => 0);
    return list.slice().sort(by);
  }

  // ---------- rendering ----------
  function initials(name) {
    const clean = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return '📻';
    if (words.length === 1) return [...words[0]].slice(0, 2).join('').toUpperCase();
    return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
  }

  function fillLogo(el, station, withEq = false) {
    el.textContent = initials(station.name);
    if (/^https?:\/\//i.test(station.favicon)) {
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.src = PAGE_IS_HTTPS ? station.favicon.replace(/^http:/i, 'https:') : station.favicon;
      img.onerror = () => img.remove();
      el.appendChild(img);
    }
    if (withEq) {
      const eq = document.createElement('span');
      eq.className = 'eq';
      eq.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
      el.appendChild(eq);
    }
  }

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderCard(s) {
    const li = el('li', 'card');
    li.dataset.id = s.id;

    const main = el('button', 'card-main');
    main.type = 'button';
    main.dataset.action = 'play';
    main.title = 'Play ' + s.name;

    const logo = el('span', 'logo');
    fillLogo(logo, s, true);

    const info = el('div', 'info');
    info.appendChild(el('div', 'name', s.name));

    const metaParts = [];
    if (state.tab === 'FAV') metaParts.push(s.cc === 'KR' ? '🇰🇷' : s.cc === 'JP' ? '🇯🇵' : s.cc);
    if (s.region) metaParts.push(s.region);
    if (s.codec) metaParts.push(s.codec + (s.bitrate ? ` ${s.bitrate} kbps` : ''));
    info.appendChild(el('div', 'meta', metaParts.join(' · ') || ' '));

    const tags = el('div', 'tags');
    if (!isSecure(s)) {
      const warn = el('span', 'tag warn', 'HTTP');
      warn.title = 'This station only lists an insecure stream; it may be blocked on HTTPS pages.';
      tags.appendChild(warn);
    }
    for (const t of s.tags) tags.appendChild(el('span', 'tag', t));
    info.appendChild(tags);

    main.append(logo, info);

    const fav = el('button', 'fav' + (state.favs[s.id] ? ' on' : ''), state.favs[s.id] ? '★' : '☆');
    fav.type = 'button';
    fav.dataset.action = 'fav';
    fav.title = state.favs[s.id] ? 'Remove from favorites' : 'Add to favorites';
    fav.setAttribute('aria-label', fav.title);

    li.append(main, fav);
    return li;
  }

  function setStatus(text, retry) {
    els.status.textContent = text;
    if (retry) {
      const b = el('button', 'btn', 'Retry');
      b.type = 'button';
      b.onclick = retry;
      els.status.appendChild(b);
    }
  }

  function render() {
    state.visible = computeVisible();
    const frag = document.createDocumentFragment();
    for (const s of state.visible) frag.appendChild(renderCard(s));
    els.list.replaceChildren(frag);

    if (!state.visible.length) {
      let msg = 'No stations match your search.';
      if (state.tab === 'FAV' && !Object.keys(state.favs).length) msg = 'No favorites yet — tap ☆ on any station to save it here.';
      els.list.appendChild(el('li', 'empty', msg));
    }

    if (state.tab !== 'FAV' && !state.lists[state.tab]) return; // still loading
    const total = state.tab === 'FAV' ? Object.keys(state.favs).length : state.lists[state.tab].length;
    setStatus(`${state.visible.length} of ${total} stations`);
    markPlaying();
  }

  function markPlaying() {
    for (const card of els.list.querySelectorAll('.card.playing')) card.classList.remove('playing', 'paused');
    if (!state.current) return;
    const card = els.list.querySelector(`.card[data-id="${CSS.escape(state.current.id)}"]`);
    if (card) card.classList.add('playing', ...(state.playing ? [] : ['paused']));
  }

  async function selectTab(tab) {
    if (!TABS.includes(tab)) tab = 'JP';
    state.tab = tab;
    document.body.dataset.tab = tab;
    for (const t of els.tabs) t.setAttribute('aria-selected', String(t.dataset.tab === tab));
    if (location.hash.slice(1).toUpperCase() !== tab) history.replaceState(null, '', '#' + tab.toLowerCase());

    if (tab === 'FAV' || state.lists[tab]) return render();

    els.list.replaceChildren();
    setStatus('Loading stations…');
    await ensureLoaded(tab);
    if (state.tab === tab && state.lists[tab]) render();
  }

  async function ensureLoaded(cc, force = false) {
    if (state.lists[cc] && !force) return;
    if (!state.loading[cc]) {
      state.loading[cc] = loadCountry(cc, force)
        .then((data) => { state.lists[cc] = data; })
        .catch((err) => {
          console.error(err);
          if (state.tab === cc) setStatus('Could not reach the station directory. ', () => selectTab(cc));
        })
        .finally(() => { delete state.loading[cc]; });
    }
    return state.loading[cc];
  }

  // ---------- favorites ----------
  function toggleFav(station) {
    if (state.favs[station.id]) delete state.favs[station.id];
    else state.favs[station.id] = station;
    store.set('favs', state.favs);
    render();
    updatePlayerBar();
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

  function streamUrl(s) {
    // Mixed content: try the https:// variant when the page is served over HTTPS.
    return PAGE_IS_HTTPS ? s.url.replace(/^http:/i, 'https:') : s.url;
  }

  async function play(station) {
    teardown();
    state.current = station;
    state.playing = true;
    setPlayerState('Connecting…');
    updatePlayerBar();
    markPlaying();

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
    setPlayerState('Stopped');
    updatePlayerBar();
    markPlaying();
  }

  function toggle() {
    if (!state.current) {
      if (state.visible.length) play(state.visible[0]);
      return;
    }
    // Live radio: "pause" stops the stream so resuming jumps back to live.
    state.playing ? stop() : play(state.current);
  }

  function fail(station, err) {
    if (err) console.warn(err);
    state.playing = false;
    teardown();
    const insecure = !isSecure(station) && PAGE_IS_HTTPS;
    setPlayerState(
      insecure
        ? 'Unavailable — this station only offers an HTTP stream'
        : 'Stream unavailable — the station may be offline or geo-blocked',
      'err'
    );
    updatePlayerBar();
    markPlaying();
  }

  function step(dir) {
    const list = state.visible;
    if (!list.length) return;
    const i = state.current ? list.findIndex((s) => s.id === state.current.id) : -1;
    const next = i === -1 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    play(list[next]);
  }

  function setPlayerState(text, cls = '') {
    els.npState.textContent = text;
    els.npState.className = 'np-state' + (cls ? ' ' + cls : '');
  }

  let shownStationId = null;
  function updatePlayerBar() {
    const s = state.current;
    if (!s) return;
    els.player.hidden = false;
    if (shownStationId !== s.id) {
      shownStationId = s.id;
      els.npName.textContent = s.name;
      els.npName.title = s.name;
      els.npLogo.replaceChildren();
      fillLogo(els.npLogo, s);
      document.title = `${s.name} — JP · KR Radio`;
      if (/^https?:\/\//i.test(s.homepage)) {
        els.npHome.href = s.homepage;
        els.npHome.removeAttribute('aria-disabled');
      } else {
        els.npHome.removeAttribute('href');
        els.npHome.setAttribute('aria-disabled', 'true');
      }
      updateMediaSession(s);
    }
    els.toggle.textContent = state.playing ? '■' : '▶';
    els.toggle.setAttribute('aria-label', state.playing ? 'Stop' : 'Play');
    const fav = !!state.favs[s.id];
    els.npFav.textContent = fav ? '★' : '☆';
    els.npFav.classList.toggle('on', fav);
    els.npFav.title = fav ? 'Remove from favorites' : 'Add to favorites';
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
  }

  function updateMediaSession(s) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const country = s.cc === 'KR' ? 'South Korea' : s.cc === 'JP' ? 'Japan' : s.cc;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.name,
      artist: [s.region, country].filter(Boolean).join(', '),
      album: 'JP · KR Radio',
      artwork: /^https:\/\//i.test(s.favicon) ? [{ src: s.favicon, sizes: '512x512' }] : [],
    });
  }

  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers = {
      play: () => state.current && !state.playing && play(state.current),
      pause: () => state.playing && stop(),
      stop: () => state.playing && stop(),
      previoustrack: () => step(-1),
      nexttrack: () => step(1),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { ms.setActionHandler(action, fn); } catch { /* unsupported action */ }
    }
  }

  audio.addEventListener('playing', () => { if (state.playing) setPlayerState('Live', 'live'); });
  audio.addEventListener('waiting', () => { if (state.playing) setPlayerState('Buffering…'); });
  audio.addEventListener('error', () => {
    if (state.playing && state.current && !state.hls && audio.getAttribute('src')) fail(state.current);
  });

  // ---------- volume ----------
  function setVolume(v) {
    audio.volume = Math.min(1, Math.max(0, v));
    els.volume.value = String(audio.volume);
    store.set('volume', audio.volume);
  }
  function setMuted(m) {
    audio.muted = m;
    els.mute.textContent = m ? '🔇' : '🔊';
    els.mute.setAttribute('aria-label', m ? 'Unmute' : 'Mute');
  }

  // ---------- events ----------
  for (const t of els.tabs) t.addEventListener('click', () => selectTab(t.dataset.tab));
  window.addEventListener('hashchange', () => selectTab(location.hash.slice(1).toUpperCase()));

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

  els.list.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.closest('.card').dataset.id;
    const station = state.visible.find((s) => s.id === id);
    if (!station) return;
    if (btn.dataset.action === 'fav') return toggleFav(station);
    if (state.current && state.current.id === id && state.playing) stop();
    else play(station);
  });

  els.toggle.addEventListener('click', toggle);
  els.prev.addEventListener('click', () => step(-1));
  els.next.addEventListener('click', () => step(1));
  els.npFav.addEventListener('click', () => state.current && toggleFav(state.current));
  els.volume.addEventListener('input', () => { setVolume(parseFloat(els.volume.value)); if (audio.muted) setMuted(false); });
  els.mute.addEventListener('click', () => setMuted(!audio.muted));

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
    if (e.key === 'Escape' && e.target === els.search) { els.search.blur(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); els.search.focus(); }
    else if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); toggle(); }
    else if (e.key === 'm' || e.key === 'M') setMuted(!audio.muted);
    else if (e.key === 'n' || e.key === 'N') step(1);
    else if (e.key === 'p' || e.key === 'P') step(-1);
    else if (e.key === 'ArrowUp' && e.shiftKey) { e.preventDefault(); setVolume(audio.volume + 0.05); }
    else if (e.key === 'ArrowDown' && e.shiftKey) { e.preventDefault(); setVolume(audio.volume - 0.05); }
  });

  // ---------- boot ----------
  setVolume(store.get('volume', 0.8));
  setMuted(false);
  setupMediaSession();
  selectTab((location.hash.slice(1) || 'JP').toUpperCase());
  // Warm the other country's list in the background so switching tabs is instant.
  for (const cc of ['JP', 'KR']) ensureLoaded(cc);
})();
