/* JP·KR Radio Console — static, no build step. Station data: https://www.radio-browser.info */
import { fold, findMatch, initials } from './lib/text.js';
import { parseHash, buildHash } from './lib/route.js';
import { store, bigStore } from './lib/store.js';
import {
  GENRES, genreOf, shuffled, slim, dedupe, isSecure, langOf, qualityBars, streamLabel, createCatalog,
} from './lib/stations.js';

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
// Served from this site (see vendor/), so HLS stations don't depend on a third-party CDN.
const HLS_JS = 'vendor/hls.min.js'; // hls.js 1.7.4
const HLS_SRI = 'sha384-p9vgU/7IYJWd3I4STrtqxqR/2cAQlhIX7D/HrTnIMEjjcUox165b7se7sxmm3zDg';
const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 h
const CACHE_VERSION = 4; // 4: stations keep their coordinates
const RECENT_MAX = 20;
const ROW_CHUNK = 80; // rows rendered at a time; more are added while scrolling
const TUNE_TIMEOUT = 15000; // give up on a stream that never starts
const STALL_TIMEOUT = 10000; // reconnect a live stream that stops delivering audio
const MAX_RECONNECTS = 2;
const MAX_AUTO_SKIPS = 6;
// How long a failed station stays marked No signal (and out of the band lists). A stream that
// answered with an error is probably down; one that was only too slow may just have met a slow
// connection, so it gets another chance sooner.
const DEAD_TTL = 6 * 60 * 60 * 1000;
const DEAD_TTL_SLOW = 60 * 60 * 1000;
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
// What the open mobile player sheet covers: made inert, so focus stays in the sheet.
const behindSheet = [$('.mast'), $('.channels'), $('.foot')];

/** Station id -> time its No signal mark ends. Older versions saved the time it failed instead. */
function loadDead() {
  let dead = store.get('deadUntil', null);
  if (!dead) {
    dead = {};
    for (const [id, t] of Object.entries(store.get('dead', {}))) dead[id] = t + DEAD_TTL;
    store.remove('dead');
  }
  for (const [id, until] of Object.entries(dead)) if (until <= Date.now()) delete dead[id];
  return dead;
}

const state = {
  view: 'JP',
  genre: 'all',
  lists: { JP: null, KR: null },
  loading: {},
  query: '',
  q: '', // the query, folded for matching
  sort: store.get('sort', 'popular'),
  secureOnly: store.get('secureOnly', PAGE_IS_HTTPS), // on by default where HTTP streams are blocked anyway
  showDead: store.get('showDead', false), // show stations that failed recently in the band lists
  favs: store.get('favs', {}),
  recent: store.get('recent', []),
  dead: loadDead(),
  deadVersion: 0, // goes up whenever a No signal mark changes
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

store.set('deadUntil', state.dead);
// Station lists used to be cached in localStorage; they live in IndexedDB now.
for (const cc of Object.keys(BANDS)) store.remove('cache.' + cc);

// ---------- API ----------
// ---------- API ----------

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


// ---------- extra metadata (meta.js) ----------
// The directory leaves city and tags blank for many stations; meta.js fills the gaps.
const { info, shownTags, matchesGenre, searchText } = createCatalog(window);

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
 * The stations a list offers before the character and search filters. Unless Show no signal is
 * ticked, the band lists leave out stations that failed recently (they come back when their mark
 * runs out), except the one in the deck. HTTPS only leaves out insecure streams. Favorites and
 * Recent keep failed stations, marked No signal: those are the listener's own.
 *
 * The result is cached per list and settings, so a render (and each search keystroke) filters
 * once and the genre counts, cached per array, stay cached.
 */
const availableCache = new WeakMap();
function available(list, view) {
  const band = view in BANDS && !state.showDead;
  if (!band && !state.secureOnly) return list;
  const key = band
    ? `${state.secureOnly}|${state.deadVersion}|${state.current ? state.current.id : ''}`
    : `${state.secureOnly}`;
  const hit = availableCache.get(list);
  if (hit && hit.key === key) return hit.out;
  const filtered = list.filter((s) =>
    (!band || !isDead(s) || (state.current && s.id === state.current.id)) && (!state.secureOnly || isSecure(s)));
  const out = filtered.length === list.length ? list : filtered;
  availableCache.set(list, { key, out });
  return out;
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


function computeVisible() {
  let list = available(baseList(), state.view);
  const g = genreOf(state.genre);
  if (g.re) list = list.filter((s) => matchesGenre(s, g));

  if (state.q) list = list.filter((s) => searchText(s).includes(state.q));
  if (state.view === 'RECENT') return list; // keep play order
  const by = {
    popular: (a, b) => b.clicks - a.clicks,
    votes: (a, b) => b.votes - a.votes,
    name: (a, b) => a.name.localeCompare(b.name),
    bitrate: (a, b) => b.bitrate - a.bitrate,
  }[state.sort] || (() => 0);
  return list.slice().sort(by);
}

// ---------- deep links (see lib/route.js) ----------
/** The link to a station, without filters: what Share copies. */
const stationHash = (view, s) => buildHash({ view, id: s && s.id });

/** Keep the address bar in step with the view, the station in the deck and the filters. */
function syncHash() {
  const hash = buildHash({ view: state.view, id: state.current && state.current.id, genre: state.genre, query: state.query });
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

/** `text` in `node`, with the part that matches the search (folded query `q`) in a <mark>. */
function fillMarked(node, text, q) {
  const m = q && findMatch(text, q);
  if (m) node.append(text.slice(0, m[0]), el('mark', null, text.slice(m[0], m[1])), text.slice(m[1]));
  else node.textContent = text;
  return node;
}

function setDeadBadge(tr, s) {
  const btn = tr.querySelector('.station-btn');
  const old = btn.querySelector('.badge-dead');
  tr.classList.toggle('is-dead', isDead(s));
  if (isDead(s) && !old) {
    // Inside the station's button, so a click on it plays the station: it is the retry.
    const badge = el('span', 'badge badge-dead', 'No signal');
    badge.dataset.action = 'retry';
    badge.title = 'This station failed to play recently. Click to try again.';
    badge.appendChild(el('span', 'retry-mark', ' ↻')).setAttribute('aria-hidden', 'true');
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
  const name = fillMarked(el('span', 'st-name'), s.name, state.q);
  if (langOf(s)) name.lang = langOf(s);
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
  tr.appendChild(fillMarked(el('td', 'c-city'), city, state.q));
  tr.appendChild(fillMarked(el('td', 'c-char'), shownTags(s) || '—', state.q));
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

/** Set the search text (and its folded form, used for matching and highlighting). */
function setQuery(query) {
  state.query = query;
  state.q = fold(query).replace(/\|/g, '');
  if (els.search.value !== query) els.search.value = query;
}

/**
 * Show a view. `filters` ({ genre, query }, from a link) set the character filter and search;
 * without them, moving to another view resets the character filter and keeps the search.
 */
async function selectView(view, filters = null) {
  if (!(view in BANDS) && !(view in LIBRARY)) view = 'JP';
  if (filters) {
    state.genre = genreOf(filters.genre).id;
    setQuery(filters.query);
  } else if (view !== state.view) {
    state.genre = 'all';
  }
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

/** Mark a station No signal for `ttl` ms, or clear its mark. */
function markDead(station, dead, ttl = DEAD_TTL) {
  if (!dead && !isDead(station)) return;
  if (dead) state.dead[station.id] = Math.max(state.dead[station.id] || 0, Date.now() + ttl);
  else delete state.dead[station.id];
  state.deadVersion++;
  store.set('deadUntil', state.dead);
  const tr = rowOf(station.id);
  if (tr) setDeadBadge(tr, station);
}

/** Drop marks that have run out, so those stations come back to the band lists. */
function expireDead() {
  const now = Date.now();
  const gone = Object.keys(state.dead).filter((id) => state.dead[id] <= now);
  if (!gone.length) return;
  for (const id of gone) delete state.dead[id];
  state.deadVersion++;
  store.set('deadUntil', state.dead);
  render(true);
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
    if (state.current === station && state.playing && state.phase === 'tuning') recover(station, true);
  }, TUNE_TIMEOUT);

  const url = streamUrl(station);
  const isHls = station.hls || /\.m3u8($|\?)/i.test(url);
  try {
    if (isHls && !audio.canPlayType('application/vnd.apple.mpegurl')) {
      // When the player itself can't load or run, that says nothing about the station.
      const Hls = await loadHls().catch((err) => { throw playerError(err); });
      if (state.current !== station || !state.playing) return;
      if (!Hls.isSupported()) throw playerError(new Error('HLS is not supported in this browser'));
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
    else if (err.player) playerFailed(err);
    else fail(station, err);
  }
}

/** Tag an error as the HLS player's own fault, not the station's. */
function playerError(err) {
  err.player = true;
  return err;
}

/** The HLS player didn't load (offline, blocked) or the browser can't run it: stop without blaming the station. */
function playerFailed(err) {
  console.warn(err);
  state.playing = false;
  state.skip = null;
  teardown();
  setSong(null);
  const msg = /not supported/i.test(err.message)
    ? 'This browser can’t play HLS streams.'
    : 'The HLS player didn’t load. Check your connection and try again.';
  setPhase('error', msg, true);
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

/**
 * A stream dropped or never started: reconnect if it had been playing, otherwise give up. `slow`:
 * it timed out rather than failed with an error.
 */
function recover(station, slow = false) {
  if (state.current !== station || !state.playing) return;
  if (state.liveSince && Date.now() - state.liveSince > 30000) state.reconnects = 0; // it was stable for a while
  if (state.liveSince && state.reconnects < MAX_RECONNECTS) {
    state.reconnects++;
    play(station, { reconnect: true, skip: state.skip });
  } else {
    fail(station, null, slow);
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

function fail(station, err, slow = false) {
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

  markDead(station, true, slow ? DEAD_TTL_SLOW : DEAD_TTL);
  let reason = 'No signal. The station may be offline or geo-restricted.';
  if (!isSecure(station) && PAGE_IS_HTTPS) reason = 'No signal. This station only offers an insecure (HTTP) stream.';
  else if (slow) reason = 'No signal. The stream didn’t start in time: the station may be offline, or the connection slow.';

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
    setPhase('error', reason, true);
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

/** Show the playback phase in the lamp and the deck. `retry` adds a Retry button to an error. */
function setPhase(phase, message, retry = false) {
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
  if (phase === 'error' && retry && state.current) {
    const b = el('button', 'retry-btn', 'Retry');
    b.type = 'button';
    b.dataset.action = 'retry';
    els.deckState.append(' ', b);
  }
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
    recover(station, true);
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
  if (langOf(s)) els.deckName.lang = langOf(s);
  else els.deckName.removeAttribute('lang');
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
  const link = parseHash(location.hash);
  if (link.id && (!state.current || state.current.id !== link.id)) cueById(link.id);
  selectView(link.view, link);
});

const pickGenre = (e) => {
  const b = e.target.closest('[data-genre]');
  if (!b) return;
  state.genre = b.dataset.genre;
  syncHash();
  render();
};
els.genres.addEventListener('click', pickGenre);

let searchTimer;
function search(query) {
  clearTimeout(searchTimer);
  setQuery(query);
  syncHash();
  render();
}
els.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search(els.search.value), 120);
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
  if (action && action.dataset.action === 'retry') return play(station);
  if (state.current && state.current.id === station.id && state.playing) stop();
  else play(station);
});

/** Focus the same control (station or star) in row `i` of the table, rendering more rows if needed. */
function focusRow(i, selector) {
  if (i >= state.rendered) renderMore(i);
  const rows = els.rows.querySelectorAll('tr[data-id]');
  const tr = rows[Math.max(0, Math.min(i, rows.length - 1))];
  const target = tr && tr.querySelector(selector);
  if (!target) return;
  target.focus();
  target.scrollIntoView({ block: 'nearest' });
}

// Arrow keys move between rows; Home and End go to the first and last channel. Enter or Space plays.
els.rows.addEventListener('keydown', (e) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
  const tr = e.target.closest('tr[data-id]');
  const control = e.target.closest('.station-btn, .fav-btn');
  if (!tr || !control) return;
  e.preventDefault();
  const selector = control.classList.contains('fav-btn') ? '.fav-btn' : '.station-btn';
  const i = [...els.rows.children].indexOf(tr);
  if (e.key === 'ArrowUp' && i === 0) return els.search.focus();
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: state.visible.length - 1 }[e.key];
  focusRow(Math.min(to, state.visible.length - 1), selector);
});

els.toggle.addEventListener('click', toggle);
els.prev.addEventListener('click', () => step(-1));
els.next.addEventListener('click', () => step(1));
els.favCur.addEventListener('click', () => state.current && toggleFav(state.current));
els.deckState.addEventListener('click', (e) => {
  if (!e.target.closest('[data-action="retry"]') || !state.current) return;
  e.stopPropagation(); // don't open the mobile sheet as well
  play(state.current);
});
els.share.addEventListener('click', share);
els.sleep.addEventListener('click', () => setSleep(state.sleepStep + 1));
els.volume.addEventListener('input', () => { setVolume(parseFloat(els.volume.value)); if (audio.muted) setMuted(false); });
els.mute.addEventListener('click', () => setMuted(!audio.muted));
els.theme.addEventListener('click', cycleTheme);
darkMQ.addEventListener('change', () => { if (themePref === 'system') applyTheme(); });

// ---------- mobile player sheet ----------
// On small screens the deck is a mini player docked at the bottom. It expands into a sheet with
// the station details, sharing, sleep timer and volume. While it is open it acts as a modal
// dialog: the rest of the page is inert, so Tab stays inside, and focus goes back to the expand
// button when it closes.
function setSheet(open) {
  open = open && MOBILE.matches;
  const wasOpen = els.deck.classList.contains('open');
  els.deck.classList.toggle('open', open);
  els.expand.setAttribute('aria-expanded', String(open));
  els.expand.setAttribute('aria-label', open ? 'Hide player controls' : 'Show player controls');
  for (const node of behindSheet) node.inert = open;
  if (open) {
    els.deck.setAttribute('role', 'dialog');
    els.deck.setAttribute('aria-modal', 'true');
  } else {
    els.deck.removeAttribute('role');
    els.deck.removeAttribute('aria-modal');
  }
  if (open === wasOpen) return;
  const focusInDeck = els.deck.contains(document.activeElement);
  if (open && !focusInDeck) els.expand.focus();
  if (!open && (focusInDeck || document.activeElement === document.body)) els.expand.focus({ preventScroll: true });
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
    if (els.search.value) search('');
    else els.search.blur();
    return;
  }
  // Down from the search box goes to the first channel.
  if (e.key === 'ArrowDown' && t === els.search && !e.shiftKey && state.visible.length) {
    e.preventDefault();
    if (state.query !== els.search.value) search(els.search.value);
    return focusRow(0, '.station-btn');
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === '/') { e.preventDefault(); els.search.focus(); }
  // Space plays or stops, except where it already means something: buttons, links, checkboxes, sliders.
  else if (e.key === ' ' && !/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(t.tagName)) { e.preventDefault(); toggle(); }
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
let ticks = 0;
setInterval(() => {
  tickClock();
  checkSleep();
  if (++ticks % 12 === 0) expireDead(); // once a minute
}, 5000);
updateCounts();
updateSleepLabel();
meter(false);

const start = parseHash(location.hash);
selectView(start.view, start);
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
