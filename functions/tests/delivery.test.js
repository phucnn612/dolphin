// 2.2.3 – server-side delivery and consistency: only what is on screen leaves the server, and
// late, repeated or out-of-order requests never lose or overwrite newer answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamService } from '../examService.js';
import { memoryDb } from './memoryDb.js';

const page = '11111111-1111-4111-8111-111111111111';
const many = n => Array.from({ length: n }, (_, i) => ({ type: 'single', content: 'Câu riêng số ' + (i + 1), options: ['A' + i, 'B' + i], correctAnswer: i % 2, explanation: 'Lời giải ' + i }));
async function setup(extra = {}) {
  const { db, rows } = memoryDb({ 'users/t': { displayName: 'T' }, 's/x': {}, 'users/s': { displayName: 'S', shortId: '9001' } });
  let time = 1_000_000;
  const api = createExamService(db, () => time);
  const { examId } = await api.publishExam('t', { title: 'Đề', duration: 60, attemptLimit: 0, reviewSettings: { mode: 'never' },
    securityLevel: 'strict', isAntiCheat: true, examFlow: { mode: 'single', allowBack: true }, questions: many(160), ...extra });
  const session = await api.startAttempt('s', { examId, pageId: page });
  return { api, rows, examId, session, attempt: () => rows.get('attempts/' + session.attemptId), advance: ms => { time += ms; } };
}

test('a 160-question monitored exam sends one question at a time, never keys or explanations', async () => {
  const { api, session } = await setup();
  assert.equal(session.exam.questionCount, 160);
  assert.equal(session.exam.questions.length, 1);
  const text = JSON.stringify(session);
  assert.match(text, /Câu riêng số 1"/);
  assert.doesNotMatch(text, /Câu riêng số 2"|correctAnswer|Lời giải|explanation/);
  assert.ok(text.length < 4000, 'payload stays small: ' + text.length);
  let index = 0;
  for (const next of [1, 2, 3, 2]) {
    const turned = await api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: index, nextPage: next, revision: next + 10 * index + 1, answers: { [index]: 1 } });
    assert.equal(turned.exam.questions.length, 1);
    assert.match(turned.exam.questions[0].content, new RegExp('Câu riêng số ' + (next + 1) + '$'));
    index = next;
  }
});

test('late, repeated and out-of-order saves never replace newer answers', async () => {
  const { api, attempt, session } = await setup();
  const save = (revision, answer) => api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, revision, answers: { 0: answer } });
  assert.equal((await save(3, 1)).saved, true);
  assert.equal((await save(2, 0)).saved, false, 'an older request arriving late is ignored');
  assert.equal((await save(3, 0)).saved, false, 'a repeated request is ignored');
  assert.equal(attempt().answers[0], 1);
  assert.equal(attempt().revision, 3);
});

test('submitting with a save still pending keeps the submitted answers; a save arriving afterwards is refused', async () => {
  const { api, attempt, session } = await setup();
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, revision: 1, answers: { 0: 0 } });
  const result = await api.submitAttempt('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, answers: { 0: 0 } });
  await assert.rejects(api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, revision: 9, answers: { 0: 1 } }), { code: 'failed-precondition' });
  assert.equal(attempt().answers[0], 0);
  assert.deepEqual(await api.submitAttempt('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, answers: { 0: 1 } }), result, 'a repeated submit returns the first result');
});

test('a reload that keeps its writer ID resumes at once; another window still waits for the lease', async () => {
  const { api, attempt, examId } = await setup();
  const again = await api.startAttempt('s', { examId, pageId: page });
  assert.equal(again.sessionVersion, 1, 'same writer: no new session');
  assert.equal(attempt().recoveries ?? 0, 0);
  assert.equal(attempt().timeline.at(-1).k, 'resume');
  await assert.rejects(api.startAttempt('s', { examId, pageId: '22222222-2222-4222-8222-222222222222' }), { code: 'session-conflict' });
});

test('time is decided by the server: saves after the deadline are refused and the attempt closes with what it holds', async () => {
  const { api, attempt, session, examId, advance } = await setup();
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, revision: 1, answers: { 0: 0 } });
  advance(61 * 60000);
  await assert.rejects(api.saveAnswers('s', { attemptId: session.attemptId, pageId: page, fromPage: 0, revision: 2, answers: { 0: 1 } }), { code: 'failed-precondition' });
  const info = await api.getExamInfo('s', { examId });
  assert.equal(info.autoSubmitted.submissionId, session.attemptId);
  assert.equal(attempt().status, 'submitted');
  assert.equal(attempt().answers[0], 0);
});
