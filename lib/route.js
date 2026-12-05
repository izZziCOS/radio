/* Deep links: #jp, #kr, #fav, #recent, optionally followed by /<station uuid>. */

function decode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** { view, id } from a location hash. `view` is upper case; missing parts are defaults. */
export function parseHash(hash) {
  const [view, id] = hash.replace(/^#/, '').split('/');
  return { view: (view || 'JP').toUpperCase(), id: id ? decode(id) : null };
}

/** The hash for a view and an optional station id. */
export function buildHash({ view, id = null }) {
  return '#' + view.toLowerCase() + (id ? '/' + encodeURIComponent(id) : '');
}
