// The "Đề thi" page: exams their teachers chose to give to everyone signed in. They are ordinary
// exams with `publicAt` set, open to anyone and without monitoring. An exam that is restricted or
// monitored again later simply stops being listed.
import { fail, id, millis, passwordHash } from './policy.js';
import { monitored } from './strictDelivery.js';
import { rankBySearch } from './searchRank.js';

const PAGE = 24, SEARCHED = 500, FOUND = 48;
const FIELDS = ['title', 'teacherId', 'teacherName', 'duration', 'questionCount', 'publicAt', 'startDate', 'endDate', 'accessType', 'securityLevel', 'isAntiCheat', 'archived', 'hasPassword'];

const ended = (exam, time) => Boolean(millis(exam.endDate)) && millis(exam.endDate) <= time;
/** Whether an exam is on the page now. */
export const isShared = (exam, time) => exam.publicAt > 0 && !exam.archived && exam.accessType !== 'restricted' &&
  !monitored(exam) && !exam.hasPassword && !ended(exam, time);

export function sharedExams(db, now) {
  const exams = () => db.collection('exams');
  const isAdmin = async uid => (await db.collection('users').doc(uid).get()).data()?.role === 'admin';
  const card = (uid, admin, [examId, exam]) => ({
    id: examId, title: exam.title, teacherName: exam.teacherName || 'Giáo viên', duration: exam.duration, questionCount: exam.questionCount,
    publicAt: exam.publicAt, opensAt: millis(exam.startDate) > now() ? millis(exam.startDate) : null, canRemove: admin || exam.teacherId === uid,
  });
  return {
    /** Put one's own exam on the page, which opens it to everyone and turns security off, or take it away. */
    async shareExam(uid, { examId, shared } = {}) {
      if (typeof shared !== 'boolean') fail('invalid-argument', 'Yêu cầu không hợp lệ.');
      const ref = exams().doc(id(examId)), admin = !shared && await isAdmin(uid);
      return db.runTransaction(async tx => {
        const snapshot = await tx.get(ref), exam = snapshot.data();
        if (!snapshot.exists || exam.archived) fail('not-found', 'Đề thi không còn nữa.');
        if (exam.teacherId !== uid && !admin) fail('permission-denied', 'Bạn không phụ trách đề thi này.');
        if (!shared) {
          tx.update(ref, { publicAt: null });
          return { publicAt: null };
        }
        if (exam.schemaVersion !== 2) fail('failed-precondition', 'Đề thi này thuộc bản cũ, chưa đăng công khai được.');
        if (ended(exam, now())) fail('failed-precondition', 'Đề thi đã hết hạn nên không đăng được.');
        const settings = {
          publicAt: isShared(exam, now()) ? exam.publicAt : now(), accessType: 'public', allowedUsers: [],
          securityLevel: 'off', isAntiCheat: false, allowMobile: false, hasPassword: false,
          questionCount: exam.questionCount ?? exam.questions?.length ?? 0,
        };
        tx.update(ref, settings);
        if (exam.hasPassword) tx.update(db.collection('examSecrets').doc(ref.id), { passwordHash: passwordHash('') });
        return settings;
      });
    },

    async listSharedExams(uid, { before, search = '', limit } = {}) {
      const size = Number.isInteger(limit) && limit > 0 && limit < PAGE ? limit : PAGE;
      if (typeof search !== 'string' || search.length > 100) fail('invalid-argument', 'Từ khóa tìm kiếm quá dài.');
      const admin = await isAdmin(uid), asked = search.trim();
      const newest = count => exams().orderBy('publicAt', 'desc').where('publicAt', '>', 0).select(...FIELDS).limit(count);
      if (asked) {
        const { docs } = await newest(SEARCHED).get();
        const listed = docs.map(doc => [doc.id, doc.data()]).filter(([, exam]) => isShared(exam, now()));
        const found = rankBySearch(asked, listed, ([, exam]) => `${exam.title} ${exam.teacherName || ''}`).slice(0, FOUND);
        return { more: false, next: null, exams: found.map(entry => card(uid, admin, entry)) };
      }
      const listed = [];
      let cursor = Number.isFinite(before) ? before : null, more = false;
      // Exams no longer open are skipped here, so several reads may make up one page.
      for (let round = 1; ; round++) {
        const query = newest(size + 1);
        const { docs } = await (cursor === null ? query : query.where('publicAt', '<', cursor)).get();
        for (const doc of docs) {
          const exam = doc.data();
          if (isShared(exam, now())) {
            if (listed.length === size) { more = true; break; }
            listed.push([doc.id, exam]);
          }
          cursor = exam.publicAt;
        }
        if (more || docs.length <= size) break;
        if (round === 5) { more = true; break; }
      }
      return { more, next: cursor, exams: listed.map(entry => card(uid, admin, entry)) };
    },
  };
}
