import { shareExam } from './examApi';
import { isShared, shareQuestion } from '../utils/sharedExam';

/** Asks, then puts the exam on the "Đề thi" page or takes it away. Returns its new settings, or null. */
export async function toggleShared(exam) {
  const shared = !isShared(exam);
  if (!window.confirm(shared ? shareQuestion(exam) : `Gỡ "${exam.title}" khỏi trang Đề thi? Ai có liên kết vẫn làm được đề.`)) return null;
  try { return await shareExam({ examId: exam.id, shared }); } catch (error) { window.alert(error.message); return null; }
}
