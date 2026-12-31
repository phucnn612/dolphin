import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamService } from '../examService.js';
import { memoryDb } from './memoryDb.js';

const exam = more => ({ schemaVersion: 2, teacherId: 't', teacherName: 'Cô Lan', title: 'Giải tích', duration: 45, questionCount: 20, archived: false,
  accessType: 'public', allowedUsers: [], securityLevel: 'off', isAntiCheat: false, hasPassword: false, questions: [{ content: 'bí mật' }], ...more });
const refused = code => ({ code });

test('sharing an exam opens it, turns security and password off, and lists it without its questions', async () => {
  const { db, rows } = memoryDb({ 'users/t': { role: 'teacher' }, 'users/s': { role: 'student' }, 'examSecrets/e': { passwordHash: 'x:y', questions: [1] },
    'exams/e': exam({ securityLevel: 'strict', isAntiCheat: true, allowMobile: true, accessType: 'restricted', allowedUsers: [{ uid: 's' }], hasPassword: true }) });
  const api = createExamService(db, () => 5000);
  assert.deepEqual((await api.listSharedExams('s')).exams, []);
  await assert.rejects(api.shareExam('s', { examId: 'e', shared: true }), refused('permission-denied'));
  await api.shareExam('t', { examId: 'e', shared: true });
  const { publicAt, accessType, allowedUsers, securityLevel, isAntiCheat, allowMobile, hasPassword } = rows.get('exams/e');
  assert.deepEqual([publicAt, accessType, allowedUsers, securityLevel, isAntiCheat, allowMobile, hasPassword], [5000, 'public', [], 'off', false, false, false]);
  assert.deepEqual(rows.get('examSecrets/e'), { passwordHash: null, questions: [1] });
  const listed = await api.listSharedExams('s');
  assert.deepEqual(listed.exams, [{ id: 'e', title: 'Giải tích', teacherName: 'Cô Lan', duration: 45, questionCount: 20, publicAt: 5000, opensAt: null, canRemove: false }]);
  assert.equal((await api.listSharedExams('t')).exams[0].canRemove, true);
  await assert.rejects(api.shareExam('s', { examId: 'e', shared: false }), refused('permission-denied'));
  await api.shareExam('t', { examId: 'e', shared: false });
  assert.deepEqual((await api.listSharedExams('s')).exams, []);
});

test('an exam restricted, monitored, deleted or ended after sharing is no longer listed', async () => {
  const { db } = memoryDb({ 'exams/open': exam({ publicAt: 10 }), 'exams/later': exam({ publicAt: 9, startDate: 9000 }),
    'exams/a': exam({ publicAt: 11, accessType: 'restricted' }), 'exams/b': exam({ publicAt: 12, securityLevel: 'strict' }),
    'exams/c': exam({ publicAt: 13, archived: true }), 'exams/d': exam({ publicAt: 14, endDate: 4000 }), 'exams/f': exam({ publicAt: null }), 'exams/g': exam({}) });
  const api = createExamService(db, () => 5000);
  assert.deepEqual((await api.listSharedExams('s')).exams.map(e => [e.id, e.opensAt]), [['open', null], ['later', 9000]]);
  assert.deepEqual((await api.listSharedExams('s', { search: 'giai tich' })).exams.map(e => e.id).sort(), ['later', 'open']);
  await assert.rejects(api.shareExam('t', { examId: 'd', shared: true }), refused('failed-precondition'));
  await assert.rejects(api.shareExam('t', { examId: 'c', shared: true }), refused('not-found'));
});

test('the list comes in pages, and an admin can take any exam away', async () => {
  const { db, rows } = memoryDb({ 'users/boss': { role: 'admin' }, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['exams/e' + i, exam({ publicAt: i + 1 })])) });
  const api = createExamService(db, () => 5000);
  const first = await api.listSharedExams('s'), second = await api.listSharedExams('s', { before: first.next });
  assert.deepEqual([first.exams.length, first.more, second.exams.length, second.more], [24, true, 6, false]);
  assert.equal(new Set([...first.exams, ...second.exams].map(e => e.id)).size, 30);
  const few = await api.listSharedExams('s', { limit: 6 });
  assert.deepEqual([few.exams.map(e => e.id), few.more], [['e29', 'e28', 'e27', 'e26', 'e25', 'e24'], true]);
  assert.equal((await api.listSharedExams('s', { limit: 999 })).exams.length, 24);
  await api.shareExam('boss', { examId: 'e3', shared: false });
  assert.equal(rows.get('exams/e3').publicAt, null);
  await assert.rejects(api.shareExam('boss', { examId: 'e3', shared: true }), refused('permission-denied'));
});
