/* Persistence: small settings in localStorage, station lists in IndexedDB. */

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('jkradio.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('jkradio.' + key, JSON.stringify(value)); } catch { /* quota / private mode */ }
  },
  remove(key) {
    try { localStorage.removeItem('jkradio.' + key); } catch { /* private mode */ }
  },
};

/**
 * Station lists (up to 1000 stations per country) are too big to sit comfortably in localStorage,
 * so they go to IndexedDB. Without it the lists are simply not cached.
 */
export const bigStore = (() => {
  let dbp = null;
  const open = () => {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available'));
    dbp ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('jkradio', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
    return dbp;
  };
  const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
  return {
    get: (key) => run('readonly', (s) => s.get(key)).catch(() => undefined),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)).catch((err) => console.warn(err)),
  };
})();
