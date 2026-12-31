import test from 'node:test';
import assert from 'node:assert/strict';
import { checksProblem, lockAnsweredMains, checkResults, lockedMains, mainOf } from '../checks.js';
import { scoreAnswers, scorePlanError, PUBLIC_QUESTION_FIELDS } from '../questionTypes.js';
import { attemptQuestions } from '../policy.js';
import { alignKeys, identify } from '../keyManager.js';
import { createExamService } from '../examService.js';
import { CHECKS } from '../monitorConfig.js';
import { memoryDb } from './memoryDb.js';

const main = { type: 'single', content: 'Đạo hàm của $x^3$ là?', options: ['$3x^2$', '$x^2$', '$3x$'], correctAnswer: 0 };
const stepCheck = { type: 'single', content: 'Quy tắc đã dùng?', options: ['Lũy thừa', 'Dây chuyền'], correctAnswer: 0, check: 'formula', checkApproved: true };
const explainCheck = { type: 'essay', content: 'Giải thích ngắn cách làm.', check: 'explain', checkApproved: true };
const other = { type: 'single', content: 'Câu 2', options: ['A', 'B'], correctAnswer: 1 };
export const CHECK_EXAM = [main, stepCheck, explainCheck, other];

test('checks must follow a main question, carry no points and be approved before delivery', () => {
  assert.equal(checksProblem(CHECK_EXAM, true), '');
  assert.match(checksProblem([stepCheck, main], true), /ngay sau câu chính/);
  assert.match(checksProblem([main, { ...stepCheck, check: 'hint' }], true), /không hợp lệ/);
  assert.match(checksProblem([main, { ...stepCheck, points: 1 }], true), /không tính điểm/);
  assert.match(checksProblem([main, { ...stepCheck, checkApproved: false }], true), /chưa duyệt/);
  assert.equal(checksProblem([main, { ...stepCheck, checkApproved: false }], false), '', 'unused drafts do not block publication');
  assert.match(checksProblem([main, { ...stepCheck, type: 'dropdown' }], true), /chỉ hỗ trợ/);
  assert.match(checksProblem([main, stepCheck, stepCheck, stepCheck, stepCheck], true), /tối đa 3/);
  assert.equal(mainOf(CHECK_EXAM, 2), 0);
  assert.ok(PUBLIC_QUESTION_FIELDS.includes('check') && !PUBLIC_QUESTION_FIELDS.includes('checkApproved'));
});

test('checks never change the score or the score plan', () => {
  const withPoints = [{ ...main, points: 6 }, stepCheck, { ...other, points: 4 }];
  assert.equal(scorePlanError(withPoints), '');
  assert.match(scorePlanError([{ ...main, points: 6 }, { ...stepCheck, points: 1 }, { ...other, points: 4 }]), /không tính điểm/);
  const right = scoreAnswers(withPoints, { 0: 0, 1: 1, 2: 1 });
  const wrongCheck = scoreAnswers(withPoints, { 0: 0, 1: 0, 2: 1 });
  assert.deepEqual(right, wrongCheck);
  assert.equal(right.score, 10); assert.equal(right.gradable, 2);
  assert.equal(scoreAnswers(CHECK_EXAM, { 0: 0, 1: 1, 3: 1 }).score, 10);
});

test('once a check is answered on the server its main question is final', () => {
  const stored = { 0: 0, 1: 1 };
  assert.deepEqual(lockAnsweredMains(CHECK_EXAM, stored, { 0: 2, 1: 0, 3: 1 }), { 0: 0, 1: 0, 3: 1 });
  assert.deepEqual(lockAnsweredMains(CHECK_EXAM, { 1: 1 }, { 0: 2 }), {}, 'an unanswered main stays unanswered');
  assert.deepEqual(lockAnsweredMains(CHECK_EXAM, { 0: 0 }, { 0: 2, 1: 1 }), { 0: 2, 1: 1 }, 'the main may change in the same save as the first check answer');
  assert.deepEqual(lockAnsweredMains(CHECK_EXAM, { 0: 0, 2: '   ' }, { 0: 1 }), { 0: 1 }, 'blank text is not an answer');
  assert.deepEqual([...lockedMains([{ type: 'single' }, { type: 'single', check: true }], { 1: 0 })], [0]);
});

test('results are reported per check for the teacher', () => {
  const report = checkResults(identify(CHECK_EXAM), { 0: 0, 1: 1, 2: 'Dùng quy tắc lũy thừa' });
  assert.deepEqual(report, { asked: 2, correct: 0, wrong: 1, pending: 1, unanswered: 0,
    items: [{ q: 2, main: 1, kind: 'formula', result: 'wrong' }, { q: 3, main: 1, kind: 'explain', result: 'pending' }] });
});

test('shuffling keeps checks right after their main question; disabled checks are not delivered', () => {
  const rows = identify([main, stepCheck, other, { ...main, content: 'Q4' }, explainCheck, { ...other, content: 'Q6' }]);
  let r = 7;
  const random = n => (r = (r * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 50; i++) {
    const got = attemptQuestions({ shuffleQuestions: true, verifyUnderstanding: true }, rows, random);
    for (const [k, q] of got.entries()) if (q.check) assert.ok(!got[k - 1].check || got[k - 1].sourceId === q.sourceId - 1);
    assert.equal(got[got.findIndex(q => q.sourceId === 1) - 1].sourceId, 0);
    assert.equal(got[got.findIndex(q => q.sourceId === 4) - 1].sourceId, 3);
  }
  const off = attemptQuestions({}, rows);
  assert.equal(off.length, 4);
  assert.ok(off.every(q => !q.check));
  assert.equal(alignKeys(off, rows).length, 4, 'regrading works when checks were never delivered');
});

test('the API delivers approved checks with extra time, locks the main and reports results to the teacher only', async () => {
  const { db, rows } = memoryDb({ 'users/t': { displayName: 'T' }, 'users/s': { displayName: 'S' } });
  let time = 5_000_000;
  const api = createExamService(db, () => time);
  const input = { title: 'Xác minh', duration: 10, attemptLimit: 0, reviewSettings: { mode: 'never' }, examFlow: { mode: 'all' }, questions: CHECK_EXAM };
  await assert.rejects(api.publishExam('t', { ...input, verifyUnderstanding: true, questions: [main, { ...stepCheck, checkApproved: false }] }), { code: 'invalid-argument' });
  const off = await api.publishExam('t', input);
  assert.equal(rows.get('exams/' + off.examId).questionCount, 2);
  const plain = await api.startAttempt('s', { examId: off.examId });
  assert.equal(plain.exam.questions.length, 2);
  assert.equal(plain.deadline, time + 10 * 60000);

  const { examId } = await api.publishExam('t', { ...input, verifyUnderstanding: true });
  const session = await api.startAttempt('s', { examId });
  assert.equal(session.deadline, time + 10 * 60000 + 2 * CHECKS.bonusMs);
  assert.deepEqual(session.exam.questions.map(q => q.check), [undefined, 'formula', 'explain', undefined]);
  assert.doesNotMatch(JSON.stringify(session), /checkApproved|correctAnswer/);
  await api.saveAnswers('s', { attemptId: session.attemptId, revision: 1, answers: { 0: 0 } });
  await api.saveAnswers('s', { attemptId: session.attemptId, revision: 2, answers: { 0: 0, 1: 0 } });
  await api.saveAnswers('s', { attemptId: session.attemptId, revision: 3, answers: { 0: 2, 1: 0, 3: 1 } });
  assert.deepEqual(rows.get('attempts/' + session.attemptId).answers, { 0: 0, 1: 0, 3: 1 });
  const result = await api.submitAttempt('s', { attemptId: session.attemptId, answers: { 0: 1, 1: 0, 2: 'Lũy thừa', 3: 1 } });
  assert.equal(result.score, 10, 'the main answer stayed final and checks did not count');
  assert.equal(rows.get('submissions/' + session.attemptId).totalQuestions, 2);
  const report = rows.get('integrityReports/' + session.attemptId);
  assert.equal(report.teacherId, 't');
  assert.deepEqual([report.checks.asked, report.checks.correct, report.checks.pending], [2, 1, 1]);
  assert.doesNotMatch(JSON.stringify(rows.get('submissions/' + session.attemptId)), /checks|formula/);
});

test('strict delivery marks check positions so locked mains display as such', async () => {
  const { db } = memoryDb({ 'users/t': { displayName: 'T' }, 'users/s': { displayName: 'S' } });
  const api = createExamService(db);
  const { examId } = await api.publishExam('t', { title: 'x', duration: 5, attemptLimit: 0, reviewSettings: { mode: 'always' }, examFlow: { mode: 'single', allowBack: true },
    securityLevel: 'strict', isAntiCheat: true, verifyUnderstanding: true, questions: CHECK_EXAM });
  const pageId = '11111111-1111-4111-8111-111111111111';
  const session = await api.startAttempt('s', { examId, pageId });
  assert.deepEqual(session.exam.delivery.checks, [1, 2]);
  const next = await api.saveAnswers('s', { attemptId: session.attemptId, pageId, fromPage: 0, nextPage: 1, revision: 1, answers: { 0: 0 } });
  assert.equal(next.exam.questions[0].check, 'formula');
  const back = await api.saveAnswers('s', { attemptId: session.attemptId, pageId, fromPage: 1, nextPage: 0, revision: 2, answers: { 1: 0 } });
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId, fromPage: 0, revision: 3, answers: { 0: 2 } });
  assert.equal(back.userAnswers[1], 0);
  const done = await api.submitAttempt('s', { attemptId: session.attemptId, pageId, fromPage: 0, answers: { 0: 2 } });
  assert.equal(done.correctCount, 1, 'the main kept its answer from before the check');
});

test('clearing an explanation for editing cannot change a main answer already finalized by the server', async () => {
  const { db } = memoryDb({ 'users/t': { displayName: 'T' }, 'users/s': { displayName: 'S' } });
  const api = createExamService(db);
  const { examId } = await api.publishExam('t', { title: 'Xác minh', duration: 15, attemptLimit: 0,
    reviewSettings: {mode:'never'}, verifyUnderstanding: true, questions:[main,explainCheck] });
  const {attemptId} = await api.startAttempt('s', {examId});
  await api.saveAnswers('s', {attemptId, revision:1, answers:{0:0,1:'Lũy thừa'}});
  await api.saveAnswers('s', {attemptId, revision:2, answers:{0:0,1:''}});
  const resumed = await api.startAttempt('s', {examId});
  assert.deepEqual(resumed.finalMains, [0]);
  const result = await api.submitAttempt('s', {attemptId, answers:{0:1,1:'Áp dụng quy tắc lũy thừa'}});
  assert.equal(result.score,10);
});
