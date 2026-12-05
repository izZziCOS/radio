# JP · KR Radio

A static website for listening to live Japanese 🇯🇵 and South Korean 🇰🇷 radio stations. No build step, no backend. It runs on GitHub Pages.

## Features

- Station lists for Japan and South Korea, loaded live from the community-run [Radio Browser](https://www.radio-browser.info/) directory. It looks up the directory's current API servers once a day (with built-in fallbacks) and fails over between them. Lists are cached in the browser (IndexedDB): a cached list shows at once, and if it is older than 6 hours a fresh one is fetched in the background. If the directory can't be reached, the cached list stays.
- Plays both plain Icecast/Shoutcast streams and HLS (`.m3u8`) streams. HLS uses [hls.js](https://github.com/video-dev/hls.js) where the browser can't play HLS itself. It is served from this site ([`vendor/`](vendor/), Apache License 2.0) and loads only when needed. If it can't load, the player says so and the station isn't marked as failed.
- A "hi-fi console" design: bands for Japan and Korea, a channel table, and a now-playing deck with an on-air lamp, a KST/JST clock (Korea and Japan share one time zone) and a level meter. The meter is decorative, because browsers can't analyse audio from other sites' streams.
- The song that's on air, under the station name and on the lock screen, when the station publishes it. [`nowplaying.js`](nowplaying.js) asks the streaming platform's API (Zeno, radio.co, AzuraCast, laut.fm, LISTEN.moe), reads ID3 tags in HLS streams, reads the stream's ICY metadata (a short extra request every 20 seconds), or reads the Icecast status page. Each of these needs the station's server to allow requests from other sites, so some stations show no song. Most big Korean and Japanese broadcasters don't publish one in their streams.
- Station logos from the directory, shown on uniform plates. Stations without a usable logo get a monogram tile. Better logos for well-known stations and networks (KBS, MBC, CBS, EBS, NHK-FM and others) are set by hand in [`logos.js`](logos.js).
- City and character for stations the directory leaves blank, filled in by [`meta.js`](meta.js): a hand-made table of the big networks (KBS, MBC, SBS, CBS, EBS, NHK, J-WAVE and others), cities and genres found in station names, cleaned-up directory regions, and the nearest city to a station's coordinates. Internet-only stations on a hand-checked list show **Online** as their city.
- Search by name, genre tag, city or website. `Esc` clears the search, and a second `Esc` leaves the box. Search ignores spaces, punctuation and full-width letters, and knows native-script names for the big networks, so `케이비에스`, `ニッポン放送` or `jwave` work. The matching part of a station's name, city or character is highlighted. Filter by character (news, pop, jazz and classical, anime and games). Sort by popularity, votes, name or quality.
- Favorites and recently played channels, saved in `localStorage`, plus a random-station button. Saved stations are refreshed from the directory, so changed stream URLs are picked up.
- The last station you played is ready in the player when you come back.
- Reliable playback: a stream that doesn't start within 15 seconds is reported as "No signal", and a live stream that drops is reconnected automatically. After a failure the player offers **Retry**.
- Stations that failed recently are left out of the Japan and Korea lists, so they get another chance later: after 6 hours when the stream answered with an error, after 1 hour when it was only too slow to start (that may have been the connection). Tick **Show no signal** to list them anyway. Favorites and Recent still show them, marked **No signal**; click the mark to try the station again. Next, previous and random skip past them, and keep going when a station turns out to be dead. Failures while the device is offline, or when the browser blocks autoplay, don't count against a station; playback resumes when the connection returns.
- Sleep timer (15, 30, 60 or 90 minutes) that fades out and stops.
- Light and dark themes. The theme button in the header (or `T`) switches between auto (follows the system setting), light and dark, and remembers the choice.
- On phones, a mini player docked at the bottom that expands into a sheet with the full controls. The open sheet works like a dialog: keyboard focus stays inside it, and returns to the expand button when it closes. On iPhone and iPad the volume slider is hidden, because iOS only allows the hardware buttons to change the volume.
- Media keys and lock-screen controls through the Media Session API.
- Installable as an app (PWA). The page shell works offline; the streams still need a connection. On a connection that barely works, the cached page is shown after 3 seconds instead of waiting for the network.
- The Geist fonts are served from this site (in [`fonts/`](fonts/), SIL Open Font License), so no requests go to Google.
- Keyboard shortcuts: `Space` play/stop, `N`/`P` next/previous, `F` favorite, `M` mute, `S` sleep timer, `T` theme, `Shift+↑/↓` volume, `/` search. In the channel table, `↑`/`↓` move between channels, `Home`/`End` jump to the first and last, and `Enter` plays; `↓` in the search box goes to the first result.
- Deep links: `#jp`, `#kr`, `#fav`, `#recent`, and links to one station such as `#jp/<station-uuid>`. The character filter and search are kept in the address too (`#kr?g=jazz&q=fm`), so a filtered list can be shared by copying the address. The **Share** button copies the current station's link.

## Publish on GitHub Pages

The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys the site on every push to `main`.

1. Push this repository to GitHub.
2. On GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to *GitHub Actions*.
4. Push to `main`, or run the workflow from the **Actions** tab. After about a minute the site is live at `https://<your-username>.github.io/<repo-name>/`.

The workflow first lints the JavaScript (ESLint) and the HTML (html-validate) and runs the unit tests, and deploys only if all pass. Pull requests are checked but not deployed; only the deploy job has permission to publish. It publishes every file in the repository except `.git*`, `.github`, `README.md`, the tests and the lint tooling (`package.json`, `package-lock.json`, `eslint.config.js`, `.htmlvalidate.json`).

To run the same checks locally:

```sh
npm install
npm run lint
npm test
```

## Code layout

- [`app.js`](app.js): the page itself (an ES module): lists, table, playback, deck and events.
- [`lib/`](lib/): modules without page state, covered by the tests in [`test/`](test/): search folding and highlighting (`text.js`), links (`route.js`), station data and the meta.js lookups (`stations.js`), and storage (`store.js`).
- [`meta.js`](meta.js), [`logos.js`](logos.js): hand-made data. [`nowplaying.js`](nowplaying.js): song lookups.
- [`sw.js`](sw.js): the service worker. Add new site files to its `SHELL_FILES` list and bump `SHELL`.

## Run locally

Any static file server works, for example:

```sh
python -m http.server 8000
# open http://localhost:8000
```

## Notes

- GitHub Pages serves over HTTPS. Browsers may block stations that only offer `http://` streams (marked **HTTP** in the list). The player tries the `https://` version of these streams first. **HTTPS only** hides them, and is on by default on HTTPS pages; untick it to see them.
- Some broadcasters restrict their streams to listeners inside their country. These stations can fail outside Japan or Korea.
- A few streams pass the directory's check but can't be played in a browser at all, such as NHK WORLD-JAPAN's old per-language playlists. They are listed in `STATION_HIDDEN` in [`meta.js`](meta.js) and left out of the lists.
