import { getToken } from 'firebase/app-check';
import { auth, appCheck } from '@/shared/config/firebase';

// POST /api/import/<method> with the same login + App Check headers as examApi.js.
export const apiError = (code, message) => Object.assign(new Error(message), { code: `functions/${code}` });

export async function requestAi(method, payload, signal) {
    const user = auth.currentUser;
    if (!user) throw apiError('unauthenticated', 'Vui lòng đăng nhập.');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` };
    if (appCheck) headers['X-Firebase-AppCheck'] = (await getToken(appCheck, false)).token;
    let response;
    try {
        response = await fetch('/api/import/' + method, {
            method: 'POST', headers, body: JSON.stringify(payload), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000),
        });
    } catch {
        throw apiError('unavailable', 'Không kết nối được máy chủ hoặc AI phản hồi quá lâu. Vui lòng thử lại.');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw apiError(body?.error?.code || 'internal', body?.error?.message || 'Chưa xử lý được yêu cầu. Vui lòng thử lại.');
    return body;
}
