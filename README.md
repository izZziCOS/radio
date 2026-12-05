# JP · KR Radio

A static website for listening to live Japanese 🇯🇵 and South Korean 🇰🇷 radio stations. No build step, no backend. It runs on GitHub Pages.

## Features

- Station lists for Japan and South Korea, loaded live from the community-run [Radio Browser](https://www.radio-browser.info/) directory. It uses several API mirrors and fails over between them, and caches results in the browser for 6 hours.
- Plays both plain Icecast/Shoutcast streams and HLS (`.m3u8`) streams. HLS uses [hls.js](https://github.com/video-dev/hls.js), which loads only when needed.
- A "hi-fi console" design: bands for Japan and Korea, a channel table, and a now-playing deck with an on-air lamp, a Tokyo/Seoul clock and a level meter. The meter is decorative, because browsers can't analyse audio from other sites' streams.
- Station logos from the directory, shown on uniform plates. Stations without a usable logo get a monogram tile. To add better logos by hand, edit [`logos.js`](logos.js).
- Search by name, genre tag or city. Filter by character (news, pop, jazz and classical, anime and games). Sort by popularity, votes, name or quality.
- Favorites and recently played channels, saved in `localStorage`, plus a random-station button.
- Media keys and lock-screen controls through the Media Session API.
- Keyboard shortcuts: `Space` play/stop, `N`/`P` next/previous, `F` favorite, `M` mute, `Shift+↑/↓` volume, `/` search.
- Deep links: `#jp`, `#kr`, `#fav`, `#recent`.

## Publish on GitHub Pages

1. Push this repository to GitHub.
2. On GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to *Deploy from a branch*. Choose branch `main` and folder `/ (root)`, then save.
4. After about a minute the site is live at `https://<your-username>.github.io/<repo-name>/`.

## Run locally

Any static file server works, for example:

```sh
python -m http.server 8000
# open http://localhost:8000
```

## Notes

- GitHub Pages serves over HTTPS. Browsers may block stations that only offer `http://` streams (marked **HTTP** in the list). The player tries the `https://` version of these streams first. Tick **Secure (HTTPS) streams only** to hide them.
- Some broadcasters restrict their streams to listeners inside their country. These stations can fail outside Japan or Korea.
