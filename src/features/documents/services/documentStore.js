// A PDF travels to and from the server as base64 parts; the server stores them as bytes.
import { createDocument, uploadDocumentPart, publishDocument, getDocumentPart, deleteDocument } from '@/features/exams/services/examApi';

export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A 30 MB file has about thirty parts: a few travel at once. All are settled before an error is passed on. */
async function inParallel(from, count, task, onProgress) {
  let next = from, done = from, failed = false;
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
    await inParallel(0, Math.ceil(data.length / chunkSize),
      index => uploadDocumentPart({ documentId, index, data: data.slice(index * chunkSize, (index + 1) * chunkSize) }), onProgress);
    await publishDocument({ documentId });
  } catch (error) {
    await deleteDocument({ documentId }).catch(() => {});
    throw error;
  }
}

export async function fetchPdf(documentId, onProgress) {
  const parts = [];
  // Every part but the last is a multiple of 4 characters, so each decodes on its own.
  const read = async index => {
    const part = await getDocumentPart({ documentId, index });
    parts[index] = Uint8Array.from(atob(part.data), c => c.charCodeAt(0));
    return part.chunks;
  };
  const chunks = await read(0);
  onProgress?.(1 / chunks);
  await inParallel(1, chunks, read, onProgress);
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  parts.reduce((at, part) => { bytes.set(part, at); return at + part.length; }, 0);
  return bytes;
}
