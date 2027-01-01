import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamService } from '../examService.js';
import { memoryDb } from './memoryDb.js';

test('a teacher lists their own exams, newest first, without any question', async () => {
  const exam = (createdAt, more) => ({ teacherId: 't', title: 'Đề ' + createdAt, duration: 10, archived: false, createdAt: new Date(createdAt), questions: [{ content: 'bí mật' }, {}], ...more });
  const { db } = memoryDb({ 'exams/a': exam(1000, { questionCount: 2 }), 'exams/b': exam(3000), 'exams/c': exam(2000, { archived: true }), 'exams/d': exam(4000, { teacherId: 'x' }) });
  const api = createExamService(db);
  const { exams } = await api.listExams('t');
  assert.deepEqual(exams.map(e => [e.id, e.createdAt, e.questionCount]), [['b', 3000, 2], ['a', 1000, 2]], 'an old exam without a stored count is counted');
  assert.doesNotMatch(JSON.stringify(exams), /bí mật|questions"/);
  assert.deepEqual((await api.listExams('t', { limit: 1 })).exams.map(e => e.id), ['b']);
});

test('finding a friend needs both name and ID, and returns no email', async () => {
  const { db } = memoryDb({ 'users/a': { displayName: 'An ', shortId: '1234', email: 'an@example.com', role: 'teacher' }, 'users/b': { displayName: 'Bình', shortId: '1234' } });
  const api = createExamService(db);
  assert.deepEqual(await api.findUser('b', { name: ' an', shortId: '1234' }), { uid: 'a', displayName: 'An ', shortId: '1234' });
  await assert.rejects(api.findUser('b', { name: 'Chi', shortId: '1234' }), { code: 'not-found' });
  await assert.rejects(api.findUser('b', { name: 'An', shortId: '9999' }), { code: 'not-found' });
  await assert.rejects(api.findUser('b', { name: '', shortId: '1234' }), { code: 'invalid-argument' });
});

test('a long history reads the settings of its exams in one call, without titles or questions', async () => {
  const exam = more => ({ schemaVersion: 2, teacherId: 't', title: 'bí mật', questions: [{}], attemptLimit: 2, reviewSettings: { mode: 'never' }, ...more });
  const { db } = memoryDb({ 'exams/a': exam(), 'exams/b': exam({ archived: true }), 'exams/old': exam({ schemaVersion: 1 }) });
  const api = createExamService(db);
  assert.deepEqual(await api.getExamSettings('s', { examIds: ['a', 'a', 'b', 'gone', 'old'] }),
    { settings: { a: { attemptLimit: 2, reviewSettings: { mode: 'never' } }, b: null, gone: null } });
  for (const examIds of [undefined, [], 'a', ['../users'], Array(101).fill('a')])
    await assert.rejects(api.getExamSettings('s', { examIds }), { code: 'invalid-argument' });
});

test('papers are recalculated together; one that fails does not stop or expose the others', async () => {
  const questions = [{ type: 'single', content: 'Câu 1', options: ['A', 'B'], correctAnswer: 1 }];
  const paper = (key, teacherId = 't') => ({ ['submissions/' + key]: { teacherId, score: 0, correctCount: 0 }, ['submissionSecrets/' + key]: { questions, answers: { 0: 1 } } });
  const { db, rows } = memoryDb({ ...paper('a'), ...paper('b'), ...paper('other', 'x') });
  const api = createExamService(db);
  const { results } = await api.recalculateSubmissions('t', { submissionIds: ['a', 'other', 'gone', 'b'] });
  assert.deepEqual(results.map(r => [r.submissionId, r.score, !!r.error]), [['a', 10, false], ['other', undefined, true], ['gone', undefined, true], ['b', 10, false]]);
  assert.equal(rows.get('submissions/a').score, 0, 'a preview writes nothing');
  await api.recalculateSubmissions('t', { submissionIds: ['a', 'other'], apply: true });
  assert.deepEqual(['a', 'b', 'other'].map(key => rows.get('submissions/' + key).score), [10, 0, 0]);
  await assert.rejects(api.recalculateSubmissions('t', { submissionIds: Array(26).fill('a') }), { code: 'invalid-argument' });
});
