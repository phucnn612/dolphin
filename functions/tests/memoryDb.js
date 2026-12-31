// Test helper (not a test file).
/** In-memory Firestore stand-in: transactions, merge writes and nested collections. */
export function memoryDb(initial = {}) {
  let n = 0;
  const rows = new Map(Object.entries(initial));
  const write = (path, value, options) => rows.set(path, options?.merge ? { ...(rows.get(path) || {}), ...value } : value);
  const tx = {
    get: r => r.get(),
    set: (r, v, options) => write(r.path, v, options),
    update: (r, v) => { if (!rows.has(r.path)) throw Object.assign(Error('missing ' + r.path), { code: 'not-found' }); rows.set(r.path, { ...rows.get(r.path), ...v }); },
    delete: r => rows.delete(r.path),
    commit: async () => {},
  };
  const collection = name => ({
    doc: (key = 'id' + (++n)) => {
      const path = name + '/' + key;
      return { id: key, path, get: async () => ({ id: key, exists: rows.has(path), data: () => rows.get(path) }), collection: sub => collection(path + '/' + sub) };
    },
  });
  return { db: { collection, batch: () => tx, runTransaction: fn => fn(tx) }, rows };
}
