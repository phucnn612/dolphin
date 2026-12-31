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
