import { getToken } from 'firebase/app-check';
import { auth, appCheck } from '@/shared/config/firebase';

// Errors keep the callable-style code ("functions/failed-precondition") the pages already check.
const apiError = (code, message) => Object.assign(new Error(message), { code: `functions/${code}` });

const call = name => async input => {
  const user = auth.currentUser;
  if (!user) throw apiError('unauthenticated', 'Vui lòng đăng nhập.');
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` };
  if (appCheck) headers['X-Firebase-AppCheck'] = (await getToken(appCheck, false)).token;
  let response;
  try {
    response = await fetch(`/api/exam/${name}`, {
      method: 'POST', headers, keepalive: input?.heartbeat === true, body: JSON.stringify(input ?? {}), signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw apiError('unavailable', 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw apiError(body?.error?.code || 'internal', body?.error?.message || 'Chưa xử lý được yêu cầu. Vui lòng thử lại.');
  }
  return body;
};
export const storeExamImage = call('storeExamImage');
const askExamImage = call('getExamImage');
/** The picture as a data URL. It comes straight from the file store; a network that blocks it gets it through the server. */
export async function getExamImage(input) {
  const { url, data } = await askExamImage({ ...input, link: true });
  if (!url) return { data };
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`Image: ${response.status}`);
    const blob = await response.blob();
    return { data: await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }) };
  } catch { return askExamImage(input); }
}
export const publishExam = call('publishExam');
export const getExamInfo = call('getExamInfo');
export const startAttempt = call('startAttempt');
export const saveAnswers = call('saveAnswers');
export const submitAttempt = call('submitAttempt');
export const finishExpiredAttempts = call('finishExpiredAttempts');
export const getReview = call('getReview');
export const deleteExam = call('deleteExam');
export const listExams = call('listExams');
export const findUser = call('findUser');
export const shareExam = call('shareExam');
export const listSharedExams = call('listSharedExams');
export const updateExamSettings = call('updateExamSettings');
export const manageKeys = call('manageKeys');
export const recalculateSubmission = call('recalculateSubmission');
export const reviewIntegrity = call('reviewIntegrity');
export const createDocument = call('createDocument');
export const uploadDocumentPart = call('uploadDocumentPart');
export const publishDocument = call('publishDocument');
export const updateDocument = call('updateDocument');
export const listDocuments = call('listDocuments');
export const getDocumentPart = call('getDocumentPart');
export const getDocumentLink = call('getDocumentLink');
export const deleteDocument = call('deleteDocument');
