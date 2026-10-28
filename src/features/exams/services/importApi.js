import { getToken } from 'firebase/app-check';
import { auth, appCheck } from '@/shared/config/firebase';

// POST /api/import/<method> with the same login + App Check headers as examApi.js.
const apiError = (code, message) => Object.assign(new Error(message), { code: `functions/${code}` });

/** Largest file sent for AI extraction (the server accepts ~4 MB of base64). */
export const AI_MAX_BYTES = 3 * 1024 * 1024;

const toBase64 = (buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
};

/** Scanned PDF / photo of an exam → { text, warnings }: text in Dolphin's import format, for the preview. */
export async function extractDocument(file) {
    if (file.size > AI_MAX_BYTES) throw apiError('invalid-argument', 'File quá lớn để trích xuất bằng AI (tối đa 3 MB). Hãy tách bớt trang.');
    const user = auth.currentUser;
    if (!user) throw apiError('unauthenticated', 'Vui lòng đăng nhập.');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` };
    if (appCheck) headers['X-Firebase-AppCheck'] = (await getToken(appCheck, false)).token;
    const mimeType = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '');
    let response;
    try {
        response = await fetch('/api/import/extractDocument', {
            method: 'POST', headers, body: JSON.stringify({ mimeType, data: toBase64(await file.arrayBuffer()) }), signal: AbortSignal.timeout(90000),
        });
    } catch {
        throw apiError('unavailable', 'Không kết nối được máy chủ hoặc AI phản hồi quá lâu. Vui lòng thử lại.');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) throw apiError(body?.error?.code || 'internal', body?.error?.message || 'Chưa xử lý được yêu cầu. Vui lòng thử lại.');
    return body;
}
