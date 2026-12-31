// A PDF travels to and from the server as base64 parts.
import { createDocument, uploadDocumentPart, publishDocument, getDocumentPart, deleteDocument } from '@/features/exams/services/examApi';

export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export async function publishPdf({ title, bytes, pages, thumb, access }, onProgress) {
  const data = toBase64(bytes);
  const { documentId, chunkSize } = await createDocument({ title, length: data.length, pages, thumb, ...access });
  try {
    const count = Math.ceil(data.length / chunkSize);
    for (let index = 0; index < count; index++) {
      await uploadDocumentPart({ documentId, index, data: data.slice(index * chunkSize, (index + 1) * chunkSize) });
      onProgress?.((index + 1) / count);
    }
    await publishDocument({ documentId });
  } catch (error) {
    await deleteDocument({ documentId }).catch(() => {});
    throw error;
  }
}

export async function fetchPdf(documentId, onProgress) {
  const parts = [];
  for (let index = 0, chunks = 1; index < chunks; index++) {
    const part = await getDocumentPart({ documentId, index });
    chunks = part.chunks;
    // Every part but the last is a multiple of 4 characters, so each decodes on its own.
    parts.push(Uint8Array.from(atob(part.data), c => c.charCodeAt(0)));
    onProgress?.((index + 1) / chunks);
  }
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  parts.reduce((at, part) => { bytes.set(part, at); return at + part.length; }, 0);
  return bytes;
}
