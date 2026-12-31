import { apiError, requestAi } from '@/shared/utils/aiApi';

/** Largest file sent for AI extraction (the server accepts ~4 MB of base64). */
export const AI_MAX_BYTES = 3 * 1024 * 1024;

const toBase64 = (buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
};

/** Scanned PDF / photo of an exam → { text, warnings }: text in Dolphin's import format, for the preview. */
export async function extractDocument(file, { mode = 'document', signal } = {}) {
    if (file.size > AI_MAX_BYTES) throw apiError('invalid-argument', 'File quá lớn để trích xuất bằng AI (tối đa 3 MB). Hãy tách bớt trang.');
    return requestAi('extractDocument', {mode,mimeType:file.type || (/\.pdf$/i.test(file.name)?'application/pdf':''), data:toBase64(await file.arrayBuffer())},signal);
}
export function classify(stems){
    return requestAi('extractDocument', {mode:'difficulty',stems});
}
