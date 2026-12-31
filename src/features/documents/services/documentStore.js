// A PDF travels to and from the server as base64 parts; the server stores them as bytes.
import { createDocument, uploadDocumentPart, publishDocument, getDocumentPart, deleteDocument } from '@/features/exams/services/examApi';

export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A 30 MB file has about thirty parts: a few travel at once. All are settled before an error is passed on. */
async function inParallel(count, task, onProgress) {
  let next = 0, done = 0, failed = false;
  const results = await Promise.allSettled(Array.from({ length: 3 }, async () => {
    while (next < count && !failed) {
      const index = next++;
      try { await task(index); } catch (error) { failed = true; throw error; }
      onProgress?.(++done / count);
    }
  }));
  const bad = results.find(result => result.status === 'rejected');
  if (bad) throw bad.reason;
}

export async function publishPdf({ title, bytes, pages, thumb, access }, onProgress) {
  const data = toBase64(bytes);
  const { documentId, chunkSize } = await createDocument({ title, length: data.length, pages, thumb, ...access });
  try {
    await inParallel(Math.ceil(data.length / chunkSize),
      index => uploadDocumentPart({ documentId, index, data: data.slice(index * chunkSize, (index + 1) * chunkSize) }), onProgress);
    await publishDocument({ documentId });
  } catch (error) {
    await deleteDocument({ documentId }).catch(() => {});
    throw error;
  }
}

/**
 * A published PDF read part by part. Each part is asked for once and kept; the newest request goes
 * first, because it is for the page the reader is looking at now.
 */
export function documentParts(documentId, chunks, getPart = getDocumentPart) {
  const parts = new Map(); // index -> promise of bytes
  let waiting = [], active = 0;
  const next = () => {
    while (active < 3 && waiting.length) {
      active++;
      waiting.pop().run().finally(() => { active--; next(); });
    }
  };
  const part = index => {
    const queued = waiting.findIndex(item => item.index === index);
    if (queued >= 0) waiting.push(...waiting.splice(queued, 1));
    if (!parts.has(index)) {
      const promise = new Promise((resolve, reject) => {
        // Every part but the last is a multiple of 4 characters, so each decodes on its own.
        waiting.push({ index, run: () => getPart({ documentId, index }).then(({ data }) => resolve(Uint8Array.from(atob(data), c => c.charCodeAt(0)))).catch(reject) });
      });
      promise.catch(() => parts.delete(index)); // so it can be asked for again
      parts.set(index, promise);
      next();
    }
    return parts.get(index);
  };
  // The end of a PDF says where everything else is, so it is needed right after the beginning.
  const ends = async () => {
    const [first, last] = await Promise.all([part(0), part(chunks - 1)]);
    return { first, size: first.length, length: first.length * (chunks - 1) + last.length };
  };
  const read = async (begin, end) => {
    const { size } = await ends();
    const from = Math.floor(begin / size), to = Math.floor((end - 1) / size);
    const pieces = await Promise.all(Array.from({ length: to - from + 1 }, (_, i) => part(from + i)));
    const bytes = new Uint8Array(end - begin);
    pieces.forEach((piece, i) => {
      const start = (from + i) * size;
      const cut = piece.subarray(Math.max(0, begin - start), end - start);
      bytes.set(cut, Math.max(0, start - begin));
    });
    return bytes;
  };
  return {
    ends,
    read,
    /** The whole file, for saving it; parts already read are not fetched again. */
    async all(onProgress) {
      let done = 0;
      await Promise.all(Array.from({ length: chunks }, (_, i) => part(i).then(() => onProgress?.(++done / chunks))));
      return read(0, (await ends()).length);
    },
    close() { waiting = []; },
  };
}
