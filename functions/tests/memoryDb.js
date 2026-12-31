// Test helper (not a test file).
/** In-memory Firestore stand-in: transactions, merge writes and nested collections. */
export function memoryDb(initial = {}) {
  let n = 0;
  const rows = new Map(Object.entries(initial));
  // FieldValue.increment, the only special value the services write.
  const added = (path, value) => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v?.operand === 'number' ? (rows.get(path)?.[k] || 0) + v.operand : v]));
  const write = (path, value, options) => rows.set(path, options?.merge ? { ...(rows.get(path) || {}), ...added(path, value) } : value);
  const tx = {
    get: r => r.get(),
    set: (r, v, options) => write(r.path, v, options),
    update: (r, v) => { if (!rows.has(r.path)) throw Object.assign(Error('missing ' + r.path), { code: 'not-found' }); rows.set(r.path, { ...rows.get(r.path), ...v }); },
    delete: r => rows.delete(r.path),
    commit: async () => {},
  };
  const document = (name, key) => {
    const path = name + '/' + key;
    const ref = { id: key, path, get: async () => ({ id: key, ref, exists: rows.has(path), data: () => rows.get(path) }), collection: sub => collection(path + '/' + sub) };
    return ref;
  };
  // where / orderBy / limit, as Firestore does them: a row without the field never matches.
  const query = (name, filters = [], order = null, max = Infinity, fields = null) => ({
    where: (field, op, value) => query(name, [...filters, [field, op, value]], order, max, fields),
    orderBy: (field, direction = 'asc') => query(name, filters, [field, direction === 'desc' ? -1 : 1], max, fields),
    limit: count => query(name, filters, order, count, fields),
    select: (...names) => query(name, filters, order, max, names),
    get: async () => {
      let found = [...rows].filter(([path]) => path.startsWith(name + '/') && !path.slice(name.length + 1).includes('/'))
        .filter(([, row]) => filters.every(([f, op, v]) => (op === '==' ? row[f] === v : typeof row[f] === typeof v && (op === '<' ? row[f] < v : row[f] > v))));
      if (order) found = found.filter(([, row]) => row[order[0]] !== undefined).sort((a, b) => (a[1][order[0]] - b[1][order[0]]) * order[1]);
      return { docs: found.slice(0, max).map(([path, row]) => ({ id: path.slice(name.length + 1), ref: document(name, path.slice(name.length + 1)), data: () => (fields ? Object.fromEntries(fields.filter(f => f in row).map(f => [f, row[f]])) : row) })) };
    },
  });
  const collection = name => ({
    doc: (key = 'id' + String(++n).padStart(18, '0')) => document(name, key),
    ...query(name),
  });
  // getAll(...refs, { fieldMask }): the mask is applied, so a field left out of it is really missing.
  const getAll = (...args) => {
    const mask = args.at(-1)?.fieldMask;
    return Promise.all((mask ? args.slice(0, -1) : args).map(async r => {
      const found = await r.get(), row = found.data();
      return mask && row ? { ...found, data: () => Object.fromEntries(mask.filter(f => f in row).map(f => [f, row[f]])) } : found;
    }));
  };
  return { db: { collection, getAll, batch: () => tx, runTransaction: fn => fn(tx) }, rows };
}
