/*
 * Now playing: finds out which song a station is playing, without a server of our own.
 *
 * Browsers don't expose the song titles that Icecast/Shoutcast streams carry, so this asks for
 * them separately, using the first source that works for the station:
 *   1. the streaming platform's own now-playing API (Zeno, radio.co, AzuraCast, laut.fm, LISTEN.moe);
 *   2. ID3 tags in HLS streams (hls.js and Safari turn them into metadata text-track cues);
 *   3. the stream's in-band ICY metadata: a short second request with `Icy-MetaData: 1`, read until
 *      the first `StreamTitle='…'` block and then dropped, repeated every POLL ms;
 *   4. the Icecast server's status page (/status-json.xsl).
 * Every source needs the station's server to allow cross-origin requests. Many do, some don't:
 * for those nothing is shown.
 *
 * NowPlaying.watch(station, url, audio, onSong) starts watching and calls onSong({ title, artist, art })
 * whenever the song changes, or onSong(null) when it is unknown. NowPlaying.stop() ends it.
 */
window.NowPlaying = (() => {
  'use strict';

  const POLL = 20000;
  const POLL_HIDDEN = 60000; // background tabs throttle timers anyway
  const ICY_MAX_BYTES = 96 * 1024; // give up if no metadata turns up in this much of the stream
  const REQUEST_TIMEOUT = 10000;
  const JUNK = /^(unknown|unknown artist|n\/a|none|null|undefined|-+|\s*)$/i;
  const OFFLINE = /\b(offline|off air)\b/i;

  let session = null;
  const hooked = new WeakSet(); // metadata text tracks already listened to

  const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

  /** Normalize what a source reports. Returns null when there is nothing worth showing. */
  function song(station, title, artist, art) {
    title = clean(title);
    artist = clean(artist);
    if (OFFLINE.test(title) && !artist) return null;
    if (!artist) {
      // ICY and Icecast titles are usually "Artist - Title".
      const m = title.match(/^(.+?) [-–—] (.+)$/);
      if (m) { artist = m[1].trim(); title = m[2].trim(); }
    }
    if (JUNK.test(artist)) artist = '';
    if (JUNK.test(title)) title = '';
    if (!title && artist) { title = artist; artist = ''; }
    if (!title) return null;
    // Some stations only send their own name.
    const name = clean(station.name).toLowerCase();
    if (!artist && title.toLowerCase() === name) return null;
    return { title, artist, art: /^https:\/\//i.test(art || '') ? art : '' };
  }

  function timeoutSignal(sess) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
    const onAbort = () => ctrl.abort();
    sess.ctrl.signal.addEventListener('abort', onAbort, { once: true });
    return { signal: ctrl.signal, done: () => { clearTimeout(timer); sess.ctrl.signal.removeEventListener('abort', onAbort); } };
  }

  async function getJson(sess, url) {
    const t = timeoutSignal(sess);
    try {
      const res = await fetch(url, { signal: t.signal, cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      t.done();
    }
  }

  // ---------- ICY in-band metadata ----------
  const MARKER = new TextEncoder().encode("StreamTitle='");
  const CLOSE = new TextEncoder().encode("';");
  const MAX_BLOCK = 255 * 16; // the largest metadata block a server can send

  function indexOf(buf, pat, from) {
    outer: for (let i = Math.max(0, from); i <= buf.length - pat.length; i++) {
      for (let j = 0; j < pat.length; j++) if (buf[i + j] !== pat[j]) continue outer;
      return i;
    }
    return -1;
  }

  /** Metadata is usually UTF-8, but older servers send the local legacy encoding. */
  function decode(bytes, cc) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      const legacy = cc === 'KR' ? 'euc-kr' : cc === 'JP' ? 'shift_jis' : 'windows-1252';
      return new TextDecoder(legacy).decode(bytes);
    }
  }

  /**
   * Read the stream until its first metadata block. The `icy-metaint` header says where that is,
   * but most servers don't let the page read it, so without it the bytes are searched for the
   * StreamTitle marker instead.
   */
  async function icy(sess, url) {
    const t = timeoutSignal(sess);
    let reader = null;
    try {
      const res = await fetch(url, { headers: { 'Icy-MetaData': '1' }, signal: t.signal, cache: 'no-store', credentials: 'omit' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const metaint = Number(res.headers.get('icy-metaint')) || 0;
      reader = res.body.getReader();
      let buf = new Uint8Array(0);
      let searched = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) throw new Error('stream ended');
        const next = new Uint8Array(buf.length + value.length);
        next.set(buf);
        next.set(value, buf.length);
        buf = next;

        // Find the metadata block: at `metaint` if known, otherwise wherever the marker turns up.
        let block = null;
        if (metaint) {
          if (buf.length > metaint) {
            const len = buf[metaint] * 16;
            if (buf.length >= metaint + 1 + len) block = buf.subarray(metaint + 1, metaint + 1 + len);
          }
        } else {
          const at = indexOf(buf, MARKER, searched - MARKER.length);
          if (at !== -1) block = buf.length - at >= MAX_BLOCK || indexOf(buf, CLOSE, at) !== -1 ? buf.subarray(at, at + MAX_BLOCK) : null;
          else searched = buf.length;
        }
        if (block) {
          // Decode only the title, so audio bytes after a short block can't spoil the text encoding.
          const start = indexOf(block, MARKER, 0);
          if (start === -1) return null; // an empty block: no title right now
          const from = start + MARKER.length;
          let end = indexOf(block, CLOSE, from);
          if (end === -1) end = block.indexOf(0, from);
          return song(sess.station, decode(block.subarray(from, end === -1 ? block.length : end), sess.station.cc));
        }
        if (buf.length > (metaint ? metaint + 1 + MAX_BLOCK : ICY_MAX_BYTES)) throw new Error('no ICY metadata');
      }
    } finally {
      if (reader) reader.cancel().catch(() => {});
      t.done();
    }
  }

  // ---------- Icecast status page ----------
  async function icecastStatus(sess, url) {
    const u = new URL(url);
    const data = await getJson(sess, u.origin + '/status-json.xsl');
    const sources = [].concat((data && data.icestats && data.icestats.source) || []);
    const pathOf = (s) => { try { return new URL(s.listenurl).pathname; } catch { return ''; } };
    let src = sources.find((s) => pathOf(s) === u.pathname);
    if (!src) {
      // Mount not listed under this path: only trust the page if every mount plays the same thing.
      const titled = sources.filter((s) => s.title || s.yp_currently_playing);
      const keys = new Set(titled.map((s) => `${s.artist}|${s.title || s.yp_currently_playing}`));
      if (keys.size === 1) src = titled[0];
    }
    if (!src) throw new Error('mount not found');
    return song(sess.station, src.title || src.yp_currently_playing, src.artist);
  }

  // ---------- platform APIs ----------
  const azuracast = (code) => async (sess, url) => {
    const d = await getJson(sess, `${new URL(url).origin}/api/nowplaying/${encodeURIComponent(code)}`);
    const s = d && d.now_playing && d.now_playing.song;
    if (!s) throw new Error('not AzuraCast');
    return song(sess.station, s.title || s.text, s.artist, s.art);
  };

  const radioCo = (id) => async (sess) => {
    const d = await getJson(sess, `https://public.radio.co/stations/${id}/status`);
    const t = d && d.current_track;
    if (!t) throw new Error('no track');
    return song(sess.station, t.title, '', t.artwork_url_large || t.artwork_url);
  };

  const lautFm = (name) => async (sess) => {
    const d = await getJson(sess, `https://api.laut.fm/station/${encodeURIComponent(name)}/current_song`);
    return song(sess.station, d && d.title, d && d.artist && d.artist.name);
  };

  /** Ask the first source that works, then keep asking it every POLL ms. */
  function poll(sess, sources) {
    let i = 0;
    let worked = false;
    const tick = async () => {
      while (i < sources.length) {
        try {
          const result = await sources[i](sess, sess.url);
          if (!sess.alive) return;
          worked = true;
          sess.emit(result);
          break;
        } catch {
          if (!sess.alive) return;
          if (worked) break; // a source that worked before: treat a failure as a blip and retry later
          i++;
        }
      }
      if (i >= sources.length) return; // nothing available for this station
      sess.timer = setTimeout(tick, document.hidden ? POLL_HIDDEN : POLL);
    };
    tick();
  }

  // Zeno.fm pushes title changes over server-sent events.
  function zeno(sess, mount) {
    const es = new EventSource(`https://api.zeno.fm/mounts/metadata/subscribe/${encodeURIComponent(mount)}`);
    es.onmessage = (e) => {
      try { sess.emit(song(sess.station, JSON.parse(e.data).streamTitle)); } catch { /* ping or junk */ }
    };
    sess.cleanups.push(() => es.close());
  }

  // LISTEN.moe pushes track changes over a WebSocket that wants a heartbeat.
  function listenMoe(sess, kpop) {
    let ws = null;
    let beat = 0;
    let retry = 0;
    const connect = () => {
      ws = new WebSocket(kpop ? 'wss://listen.moe/kpop/gateway_v2' : 'wss://listen.moe/gateway_v2');
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.op === 0 && msg.d && msg.d.heartbeat) {
          clearInterval(beat);
          beat = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ op: 9 })); }, msg.d.heartbeat);
        } else if (msg.op === 1 && /^TRACK_UPDATE/.test(msg.t || '') && msg.d && msg.d.song) {
          const s = msg.d.song;
          const artists = (s.artists || []).map((a) => a.nameRomaji || a.name).filter(Boolean).join(', ');
          const cover = s.albums && s.albums[0] && s.albums[0].image;
          sess.emit(song(sess.station, s.title, artists, cover ? `https://cdn.listen.moe/covers/${cover}` : ''));
        }
      };
      ws.onclose = () => {
        clearInterval(beat);
        if (sess.alive) retry = setTimeout(connect, 15000);
      };
    };
    connect();
    sess.cleanups.push(() => { clearInterval(beat); clearTimeout(retry); if (ws) { ws.onclose = null; ws.close(); } });
  }

  /** HLS: ID3 frames become metadata cues on the audio element, active when their audio plays. */
  function cues(sess, audio) {
    const tracks = audio.textTracks;
    if (!tracks) return;
    const onCue = (e) => {
      const frames = {};
      for (const cue of e.target.activeCues || []) {
        const v = cue.value;
        if (v && v.key && typeof v.data === 'string') frames[v.key] = v.data;
      }
      let title = frames.TIT2 || '';
      const m = title.match(/StreamTitle='(.*?)'/);
      if (m) title = m[1];
      if (title || frames.TPE1) sess.emit(song(sess.station, title, frames.TPE1));
    };
    const hook = (track) => {
      if (!track || track.kind !== 'metadata' || hooked.has(track)) return;
      hooked.add(track);
      if (track.mode === 'disabled') track.mode = 'hidden';
      track.addEventListener('cuechange', onCue);
      sess.cleanups.push(() => { track.removeEventListener('cuechange', onCue); hooked.delete(track); });
    };
    for (let i = 0; i < tracks.length; i++) hook(tracks[i]);
    const onAdd = (e) => hook(e.track);
    tracks.addEventListener('addtrack', onAdd);
    sess.cleanups.push(() => tracks.removeEventListener('addtrack', onAdd));
  }

  function stop() {
    if (!session) return;
    session.alive = false;
    clearTimeout(session.timer);
    session.ctrl.abort();
    for (const fn of session.cleanups) { try { fn(); } catch { /* already gone */ } }
    session = null;
  }

  function watch(station, url, audio, onSong) {
    stop();
    let u;
    try { u = new URL(url); } catch { return; }
    let last = '';
    const sess = session = {
      station, url, alive: true, timer: 0, cleanups: [], ctrl: new AbortController(),
      emit(result) {
        if (!sess.alive) return;
        const key = result ? `${result.artist}\u0000${result.title}` : '';
        if (key === last) return;
        last = key;
        onSong(result);
      },
    };

    const host = u.hostname.toLowerCase();
    const path = u.pathname;
    let m;
    if (station.hls || /\.m3u8$/i.test(path)) {
      cues(sess, audio);
    } else if (/(^|\.)zeno\.fm$/.test(host) && (m = path.match(/^\/([\w-]+)/))) {
      zeno(sess, m[1]);
    } else if (host === 'listen.moe') {
      listenMoe(sess, /^\/kpop/i.test(path));
    } else {
      const sources = [];
      if ((m = path.match(/\/(s[0-9a-f]{9,10})\/listen/i)) && /radio\.co$/.test(host)) sources.push(radioCo(m[1]));
      if ((m = path.match(/^\/listen\/([\w-]+)\//))) sources.push(azuracast(m[1]));
      if (/(^|\.)laut\.fm$/.test(host)) {
        const name = host === 'stream.laut.fm' ? path.split('/')[1] : host.split('.')[0];
        if (name) sources.push(lautFm(name));
      }
      sources.push(icy, icecastStatus);
      poll(sess, sources);
    }
  }

  return { watch, stop };
})();
