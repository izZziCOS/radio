# JP · KR Radio

A static website for listening to live Japanese 🇯🇵 and South Korean 🇰🇷 radio stations. No build step, no backend. It runs on GitHub Pages.

## Features

- Station lists for Japan and South Korea, loaded live from the community-run [Radio Browser](https://www.radio-browser.info/) directory. It uses several API mirrors and fails over between them, and caches results in the browser for 6 hours.
- Plays both plain Icecast/Shoutcast streams and HLS (`.m3u8`) streams. HLS uses [hls.js](https://github.com/video-dev/hls.js), which loads only when needed.
- A "hi-fi console" design: bands for Japan and Korea, a channel table, and a now-playing deck with an on-air lamp, a Tokyo/Seoul clock and a level meter. The meter is decorative, because browsers can't analyse audio from other sites' streams.
- Station logos from the directory, shown on uniform plates. Stations without a usable logo get a monogram tile. To add better logos by hand, edit [`logos.js`](logos.js).
- Search by name, genre tag or city. Filter by character (news, pop, jazz and classical, anime and games). Sort by popularity, votes, name or quality.
- Favorites and recently played channels, saved in `localStorage`, plus a random-station button. Saved stations are refreshed from the directory, so changed stream URLs are picked up.
- The last station you played is ready in the player when you come back.
- Reliable playback: a stream that doesn't start within 15 seconds is reported as "No signal", and a live stream that drops is reconnected automatically.
- Stations that failed recently are marked **No signal**. Next, previous and random skip past them, and keep going when a station turns out to be dead.
- Sleep timer (15, 30, 60 or 90 minutes) that fades out and stops.
- Media keys and lock-screen controls through the Media Session API.
- Installable as an app (PWA). The page shell works offline; the streams still need a connection.
- Keyboard shortcuts: `Space` play/stop, `N`/`P` next/previous, `F` favorite, `M` mute, `S` sleep timer, `Shift+↑/↓` volume, `/` search.
- Deep links: `#jp`, `#kr`, `#fav`, `#recent`, and links to one station such as `#jp/<station-uuid>`. The **Share** button copies the current station's link.

## Publish on GitHub Pages

The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys the site on every push to `main`.

1. Push this repository to GitHub.
2. On GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to *GitHub Actions*.
4. Push to `main`, or run the workflow from the **Actions** tab. After about a minute the site is live at `https://<your-username>.github.io/<repo-name>/`.

If you add a file the page needs, also add it to the "Collect site files" step of the workflow.

## Run locally

Any static file server works, for example:

```sh
python -m http.server 8000
# open http://localhost:8000
```

## Notes

- GitHub Pages serves over HTTPS. Browsers may block stations that only offer `http://` streams (marked **HTTP** in the list). The player tries the `https://` version of these streams first. Tick **Secure (HTTPS) streams only** to hide them.
- Some broadcasters restrict their streams to listeners inside their country. These stations can fail outside Japan or Korea.
