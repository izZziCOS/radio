/*
 * Service worker: keeps the page shell available so the installed app opens fast and offline.
 * The site's own files are fetched network-first, so a new deploy shows up on the next load.
 * They bypass the browser's HTTP cache (GitHub Pages lets it keep files for 10 minutes) and are
 * revalidated with the server instead, which costs a 304 when nothing changed.
 * On a connection that is up but barely working, the network gets NETWORK_TIMEOUT to answer;
 * after that the cached copy is served, and the network answer, if it comes, updates the cache.
 * Everything else (station directory, streams, logos) goes straight to the network and is never
 * touched here.
 */
const SHELL = 'shell-v6';
const NETWORK_TIMEOUT = 3000;
const SHELL_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'logos.js', 'meta.js', 'nowplaying.js', 'manifest.webmanifest',
  'lib/text.js', 'lib/route.js', 'lib/store.js', 'lib/stations.js',
  'vendor/hls.min.js',
  'fonts/geist-latin.woff2', 'fonts/geist-latin-ext.woff2',
  'fonts/geist-mono-latin.woff2', 'fonts/geist-mono-latin-ext.woff2',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const cached = () => caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined));

  // A navigation request can't be copied with new options, so rebuild it from its URL.
  let update = Promise.resolve();
  const network = fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      update = caches.open(SHELL).then((c) => c.put(req, copy));
    }
    return res;
  });
  // Keep the worker alive until the cache is updated, even when the cached copy answered first.
  e.waitUntil(network.then(() => update, () => {}));

  e.respondWith(new Promise((resolve) => {
    let done = false;
    const answer = (res) => { if (!done && res) { done = true; resolve(res); } };
    // Too slow: answer from the cache if it has the file; otherwise keep waiting for the network.
    const timer = setTimeout(() => cached().then(answer), NETWORK_TIMEOUT);
    network
      .then((res) => { clearTimeout(timer); answer(res); })
      .catch(() => { clearTimeout(timer); cached().then((hit) => answer(hit || Response.error())); });
  }));
});
