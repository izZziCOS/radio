/*
 * Deep links: #jp, #kr, #fav, #recent, optionally followed by /<station uuid>, and then by the
 * filters as a query: ?g=<character>&q=<search>. For example #kr/<uuid>?g=jazz&q=fm.
 */

function decode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** { view, id, genre, query } from a location hash. `view` is upper case; missing parts are defaults. */
export function parseHash(hash) {
  const raw = hash.replace(/^#/, '');
  const qi = raw.indexOf('?');
  const path = qi === -1 ? raw : raw.slice(0, qi);
  const params = new URLSearchParams(qi === -1 ? '' : raw.slice(qi + 1));
  const [view, id] = path.split('/');
  return {
    view: (view || 'JP').toUpperCase(),
    id: id ? decode(id) : null,
    genre: params.get('g') || 'all',
    query: params.get('q') || '',
  };
}

/** The hash for a view, an optional station id and optional filters. */
export function buildHash({ view, id = null, genre = 'all', query = '' }) {
  const params = new URLSearchParams();
  if (genre && genre !== 'all') params.set('g', genre);
  if (query) params.set('q', query);
  const qs = params.toString();
  return '#' + view.toLowerCase() + (id ? '/' + encodeURIComponent(id) : '') + (qs ? '?' + qs : '');
}
