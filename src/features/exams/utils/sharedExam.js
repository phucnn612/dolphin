import { securityLevel } from './examSecurity.js';

/** Whether one of the teacher's exams is on the "Đề thi" page (the server decides the same way). */
export const isShared = exam => exam.publicAt > 0 && exam.accessType !== 'restricted' && securityLevel(exam) === 'off' && !exam.hasPassword;

/** What sharing an exam changes in it, for the question asked first. */
export function shareQuestion(exam) {
  const changes = [
    exam.accessType === 'restricted' && 'Bỏ danh sách học sinh được chỉ định, ai cũng vào làm được.',
    securityLevel(exam) !== 'off' && 'Tắt bảo mật cấp cao.',
    exam.hasPassword && 'Bỏ mật khẩu đề thi.',
  ].filter(Boolean);
  return [`Đăng "${exam.title}" lên trang Đề thi? Mọi người đã đăng nhập đều thấy và làm được.`,
    ...(changes.length ? ['', 'Đề này sẽ thay đổi:', ...changes.map(change => '• ' + change)] : [])].join('\n');
}
