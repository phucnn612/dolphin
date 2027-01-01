import { ExamError } from './policy.js';

// Everything a student or teacher may call. Anything else is 404 before touching data.
export const METHODS = ['storeExamImage','getExamImage','getExamImages','publishExam', 'getExamInfo', 'getExamSettings', 'startAttempt', 'saveAnswers', 'submitAttempt', 'finishExpiredAttempts', 'getReview', 'deleteExam', 'updateExamSettings', 'manageKeys', 'recalculateSubmission', 'recalculateSubmissions', 'reviewIntegrity', 'listExams', 'findUser', 'shareExam', 'listSharedExams',
  'createDocument', 'uploadDocumentPart', 'publishDocument', 'updateDocument', 'listDocuments', 'getDocumentPart', 'getDocumentLink', 'deleteDocument'];

// Many small calls make up one file or picture: these have their own, larger rate limit.
const CHUNKED = ['storeExamImage', 'getExamImage', 'getExamImages', 'uploadDocumentPart', 'getDocumentPart', 'getDocumentLink'];

const STATUS = {
  'session-conflict': 409, 'invalid-argument': 400, 'failed-precondition': 400, unauthenticated: 401, 'permission-denied': 403,
  'not-found': 404, 'resource-exhausted': 429, unavailable: 503, internal: 500,
};

/** Error raised by the HTTP layer itself (login, App Check). */
export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const reply = (status, code, message) => ({ status, body: { error: { code, message } } });

/** Who is calling, once both the login and App Check pass. Together: each may have to fetch Google's keys first. */
export async function identify({ verifyUser, verifyAppCheck }, headers) {
  const [uid] = await Promise.all([verifyUser(headers.authorization), verifyAppCheck(headers['x-firebase-appcheck'])]);
  return uid;
}

/**
 * Pure request handler: no Firebase imports, so the same checks run in tests and on Vercel.
 * Order matters: the caller is identified and App Check passes before any data is read.
 */
export function createExamHttpHandler({ service, verifyUser, verifyAppCheck, log = () => {} }) {
  return async function handle({ method, name, headers = {}, body }) {
    if (method !== 'POST') return reply(405, 'invalid-argument', 'Chỉ nhận yêu cầu POST.');
    if (!METHODS.includes(name)) return reply(404, 'not-found', 'Không có chức năng này.');
    try {
      const uid = await identify({ verifyUser, verifyAppCheck }, headers);
      // Together, to save one trip to the database on every call.
      await Promise.all([service.checkMaintenance(), service.rateLimit(uid, CHUNKED.includes(name) ? name : '')]);
      const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
      return { status: 200, body: await service[name](uid, input) };
    } catch (error) {
      if (error instanceof ApiError) return reply(error.status, error.code, error.message);
      if (error instanceof ExamError) return reply(STATUS[error.code] ?? 400, error.code, error.message);
      log('Exam API failed', { name, code: error?.code || 'internal' });
      return reply(500, 'internal', 'Chưa xử lý được yêu cầu. Vui lòng thử lại.');
    }
  };
}
