// Exam pictures are only given to signed-in calls. This keeps the ones a tab has read, in memory only,
// so that going back to a question shows them at once, and asks for several at a time.

const TOGETHER = 40; // pictures per request, as on the server
const KEEP = 64e6, AHEAD = 40e6; // characters of data URLs

/** `links({ imageIds, pageId })` → { id: url }, `download(url)` and `single({ imageId, pageId })` → data URL. */
export function createExamImages({ links, download, single, wait = 15 }) {
  const kept = new Map(); // key → { promise, data }, the least recently shown first
  const queues = new Map(); // pageId → [{ imageId, resolve, reject }], sent together
  let total = 0;
  const keyOf = (imageId, pageId) => (pageId || '') + '/' + imageId;
  const drop = key => { total -= kept.get(key)?.data?.length || 0; kept.delete(key); };

  const send = async pageId => {
    const waiting = queues.get(pageId);
    queues.delete(pageId);
    for (let i = 0; i < waiting.length; i += TOGETHER) {
      const part = waiting.slice(i, i + TOGETHER);
      links({ imageIds: part.map(w => w.imageId), ...(pageId && { pageId }) }).then(
        urls => part.forEach(w => w.resolve(urls[w.imageId])), error => part.forEach(w => w.reject(error)));
    }
  };
  const link = (imageId, pageId) => new Promise((resolve, reject) => {
    if (!queues.has(pageId)) { queues.set(pageId, []); setTimeout(send, wait, pageId); }
    queues.get(pageId).push({ imageId, resolve, reject });
  });
  const read = async (imageId, pageId) => {
    const url = await link(imageId, pageId);
    // Without a link (an old picture) or on a network that blocks the store, it comes through the server.
    if (url) try { return await download(url); } catch { /* below */ }
    return single({ imageId, ...(pageId && { pageId }) });
  };

  return {
    /** The picture if this tab already has it. */
    peek: (imageId, pageId) => kept.get(keyOf(imageId, pageId))?.data || null,
    load(imageId, pageId) {
      const key = keyOf(imageId, pageId), old = kept.get(key);
      if (old) { kept.delete(key); kept.set(key, old); return old.promise; }
      const entry = { data: null };
      entry.promise = read(imageId, pageId).then(data => {
        if (kept.get(key) !== entry) return data; // forgotten meanwhile
        entry.data = data; total += data.length;
        for (const [other, { data: size }] of kept) {
          if (total <= KEEP) break;
          if (size && other !== key) drop(other);
        }
        return data;
      }, error => { if (kept.get(key) === entry) kept.delete(key); throw error; });
      kept.set(key, entry);
      return entry.promise;
    },
    /** Read the coming pictures in the background, a few at a time. Returns a function that stops it. */
    ahead(imageIds) {
      let live = true;
      (async () => {
        for (let i = 0; i < imageIds.length && live && total < AHEAD; i += 4)
          await Promise.allSettled(imageIds.slice(i, i + 4).map(imageId => this.load(imageId)));
      })();
      return () => { live = false; };
    },
    /** Forget everything, or only what one exam window (`pageId`) read. */
    forget(pageId) {
      for (const key of [...kept.keys()]) if (!pageId || key.startsWith(pageId + '/')) drop(key);
    },
  };
}

const api = () => import('../../features/exams/services/examApi');
export const examImages = createExamImages({
  links: async input => (await (await api()).getExamImages(input)).links,
  download: async url => (await api()).downloadImage(url),
  single: async input => (await (await api()).getExamImage(input)).data,
});
