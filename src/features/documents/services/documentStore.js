// A PDF goes straight to and from the file store (Cloudflare R2) with links the server signs.
// Files from before that, or a server without R2, use base64 parts through the server instead.
import { createDocument, uploadDocumentPart, publishDocument, getDocumentPart, getDocumentLink, deleteDocument } from '@/features/exams/services/examApi';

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

/** XMLHttpRequest, because fetch does not tell how much has been sent. */
const sendFile = (url, bytes, onProgress) => new Promise((resolve, reject) => {
  const request = new XMLHttpRequest();
  const failed = () => reject(new Error('Không tải được file lên. Kiểm tra mạng rồi thử lại.'));
  request.open('PUT', url);
  request.setRequestHeader('Content-Type', 'application/pdf');
  request.upload.onprogress = event => onProgress?.(event.loaded / event.total);
  request.onload = () => (request.status === 200 ? resolve() : failed());
  request.onerror = failed;
  request.send(bytes);
});

export async function publishPdf({ title, bytes, pages, thumb, access }, onProgress) {
  const length = Math.ceil(bytes.length / 3) * 4; // as base64
  const { documentId, chunkSize, uploadUrl } = await createDocument({ title, length, bytes: bytes.length, pages, thumb, ...access });
  try {
    const data = uploadUrl ? '' : toBase64(bytes);
    if (uploadUrl) await sendFile(uploadUrl, bytes, onProgress);
    else await inParallel(Math.ceil(data.length / chunkSize),
      index => uploadDocumentPart({ documentId, index, data: data.slice(index * chunkSize, (index + 1) * chunkSize) }), onProgress);
    await publishDocument({ documentId });
  } catch (error) {
    await deleteDocument({ documentId }).catch(() => {});
    throw error;
  }
}

const RANGE = 512 * 1024;

/** The parts of a file in R2: byte ranges read with a link that is renewed before it runs out. */
export function rangeReader(size, getLink = getDocumentLink, now = Date.now) {
  let link = null, until = 0;
  return async ({ documentId, index }) => {
    if (!link || now() > until) {
      until = Infinity; // parts asked for meanwhile wait for the same link
      link = getLink({ documentId }).then(({ url, seconds }) => { until = now() + (seconds - 60) * 1000; return url; });
      link.catch(() => { link = null; });
    }
    const url = await link;
    const begin = index * RANGE, end = Math.min(size, begin + RANGE);
    const bytes = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } })
      .then(async response => (response.status === 206 ? new Uint8Array(await response.arrayBuffer()) : null)).catch(() => null);
    if (bytes?.length !== end - begin) {
      link = null; // a new try starts with a new link
      throw new Error('Không tải được tài liệu. Kiểm tra mạng rồi thử lại.');
    }
    return { bytes };
  };
}

/** The reader for one document of the shelf, wherever its file is. R2 answers six ranges twice as fast as three. */
export const openDocument = ({ id, chunks, size, inFiles }) => (inFiles
  ? documentParts(id, Math.ceil(size / RANGE), rangeReader(size), 6) : documentParts(id, chunks));

/**
 * A published PDF read part by part. Each part is asked for once and kept; the newest request goes
 * first, because it is for the page the reader is looking at now.
 */
export function documentParts(documentId, chunks, getPart = getDocumentPart, atOnce = 3) {
  const parts = new Map(); // index -> promise of bytes
  let waiting = [], active = 0;
  const next = () => {
    while (active < atOnce && waiting.length) {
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
        waiting.push({ index, run: () => getPart({ documentId, index }).then(({ data, bytes }) => resolve(bytes ?? Uint8Array.from(atob(data), c => c.charCodeAt(0)))).catch(reject) });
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
