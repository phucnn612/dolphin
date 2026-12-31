import { ExamError } from './policy.js';
import { ApiError } from './httpApi.js';

// POST /api/import/<method>: same checks and error shape as the exam API (httpApi.js).
export const IMPORT_METHODS = ['extractDocument', 'askAssistant'];

const STATUS = {
  'invalid-argument': 400, 'failed-precondition': 400, unauthenticated: 401, 'permission-denied': 403,
  'not-found': 404, 'resource-exhausted': 429, unavailable: 503, internal: 500,
};

const reply = (status, code, message) => ({ status, body: { error: { code, message } } });

/** Pure request handler: the caller is identified and App Check passes before the model is called. */
export function createImportHttpHandler({ service, verifyUser, verifyAppCheck, log = () => {} }) {
  return async function handle({ method, name, headers = {}, body }) {
    if (method !== 'POST') return reply(405, 'invalid-argument', 'Chỉ nhận yêu cầu POST.');
    if (!IMPORT_METHODS.includes(name)) return reply(404, 'not-found', 'Không có chức năng này.');
    try {
      const uid = await verifyUser(headers.authorization);
      await verifyAppCheck(headers['x-firebase-appcheck']);
      await service.rateLimit(uid, name);
      const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      return { status: 200, body: await service[name](uid, input) };
    } catch (error) {
      if (error instanceof ApiError) return reply(error.status, error.code, error.message);
      if (error instanceof ExamError) return reply(STATUS[error.code] ?? 400, error.code, error.message);
      log('Import API failed', { name, code: error?.code || 'internal' });
      return reply(500, 'internal', 'Chưa xử lý được yêu cầu. Vui lòng thử lại.');
    }
  };
}
