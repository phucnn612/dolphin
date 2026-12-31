// 2.2.5 – understanding checks against AI-assisted answers: server-chosen, veiled until the main
// question has an answer, matched to the student's own data, never scored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamService } from '../examService.js';
import { checksProblem, pickChecks, withheldChecks } from '../checks.js';
import { seededRandom, generate } from '../variants.js';
import { alignKeys } from '../keyManager.js';
import { CHECKS } from '../monitorConfig.js';
import { memoryDb } from './memoryDb.js';

const main = { type: 'single', content: 'Đạo hàm của $x^3$ là', options: ['$3x^2$', '$x^2$'], correctAnswer: 0 };
const check = (kind, extra = {}) => ({ type: 'single', content: 'Xác minh ' + kind + ' $\\int_0^1 SECRETFORMULA$', options: ['Đúng', 'Sai'], correctAnswer: 0, check: kind, checkApproved: true, ...extra });
const pool = [main, check('formula'), check('next_step'), check('intermediate'), check('why_wrong'), { ...main, content: 'Câu 2' }, check('explain')];
const input = extra => ({ title: 'Xác minh 2.2', duration: 10, attemptLimit: 0, reviewSettings: { mode: 'never' }, examFlow: { mode: 'all' }, verifyUnderstanding: true, questions: pool, ...extra });
const users = () => memoryDb({ 'users/t': { displayName: 'T' }, 'users/s1': { displayName: 'A' }, 'users/s2': { displayName: 'B' } });

test('pools: a main may hold up to six approved checks when the server picks, three otherwise; equivalents need their own data', () => {
  assert.match(checksProblem(pool, true), /tối đa 3/);
  assert.equal(checksProblem(pool, true, 2), '');
  assert.match(checksProblem([main, ...Array.from({ length: 7 }, () => check('formula'))], true, 2), /tối đa 6/);
  assert.match(checksProblem(pool, true, 9), /không hợp lệ/);
  assert.match(checksProblem([main, check('equivalent')], true), /tham số/);
  assert.match(checksProblem([main, check('equivalent', { params: { inherit: true } })], true), /dùng chung/);
  assert.ok(CHECKS.kinds.includes('equivalent'));
});

test('the server picks each attempt\'s checks with its own seed; the choice never changes', () => {
  const picked = pickChecks(pool, 2, seededRandom('a'));
  assert.equal(picked.filter(q => q.check).length, 3, 'two for the first main, the only one for the second');
  assert.deepEqual(pickChecks(pool, 2, seededRandom('a')), picked);
  const variety = new Set(Array.from({ length: 30 }, (_, i) => pickChecks(pool, 1, seededRandom('s' + i)).map(q => q.check).join()));
  assert.ok(variety.size > 1, 'students receive different checks');
  assert.deepEqual(pickChecks(pool, 0, seededRandom('x')), pool);
});

test('an unmonitored attempt receives checks veiled, without text or formulas, until the main has an answer', async () => {
  const { db, rows } = users();
  const api = createExamService(db);
  const { examId } = await api.publishExam('t', input({ checksPerMain: 2, mathDictionary: {} }));
  const session = await api.startAttempt('s1', { examId });
  const checks = session.exam.questions.map((q, i) => [q, i]).filter(([q]) => q.check);
  assert.equal(checks.length, 3);
  assert.ok(checks.every(([q]) => q.pending === true && q.content === '' && q.options.every(o => o === '')));
  assert.doesNotMatch(JSON.stringify(session), /SECRETFORMULA|Xác minh (formula|next_step|intermediate|why_wrong|explain)/);
  assert.equal(session.exam.questionCount, 5, 'the lobby counts the questions this student will receive');
  const attempt = rows.get('attempts/' + session.attemptId);
  assert.equal(attempt.deadline - attempt.startedAt, 10 * 60000 + 3 * CHECKS.bonusMs, 'extra time for the checks actually delivered');
  const first = checks[0][1];
  // An answer to a veiled check is not kept.
  await api.saveAnswers('s1', { attemptId: session.attemptId, revision: 1, answers: { [first]: 0 }, pending: [first] });
  assert.equal(rows.get('attempts/' + session.attemptId).answers[first], undefined);
  const saved = await api.saveAnswers('s1', { attemptId: session.attemptId, revision: 2, answers: { 0: 0 }, pending: checks.map(([, i]) => i) });
  const revealed = Object.keys(saved.reveal.questions).map(Number);
  const second = session.exam.questions.findIndex(q => q.content === 'Câu 2');
  assert.deepEqual(revealed, checks.filter(([, i]) => i < second).map(([, i]) => i), 'only the checks of the answered main open');
  assert.match(saved.reveal.questions[first].content, /SECRETFORMULA/);
  assert.equal(saved.reveal.questions[first].correctAnswer, undefined);
  const resumed = await api.startAttempt('s1', { examId });
  assert.deepEqual(resumed.exam.questions.filter(q => q.check).map(q => !!q.pending), checks.map(([, i]) => i > second), 'reopening shows the same checks, opened ones stay open');
});

test('a monitored page of a check is veiled before the main is answered and opens with the save that answers it', async () => {
  const { db } = users();
  const api = createExamService(db);
  const { examId } = await api.publishExam('t', input({ securityLevel: 'strict', isAntiCheat: true, examFlow: { mode: 'single', allowBack: true }, checksPerMain: 1 }));
  const pageId = '11111111-1111-4111-8111-111111111111';
  const session = await api.startAttempt('s1', { examId, pageId });
  const early = await api.saveAnswers('s1', { attemptId: session.attemptId, pageId, fromPage: 0, nextPage: 1, revision: 1, answers: {} });
  assert.equal(early.exam.questions[0].pending, true);
  assert.doesNotMatch(JSON.stringify(early), /SECRETFORMULA/);
  const back = await api.saveAnswers('s1', { attemptId: session.attemptId, pageId, fromPage: 1, nextPage: 0, revision: 2, answers: {} });
  assert.equal(back.exam.delivery.index, 0);
  const open = await api.saveAnswers('s1', { attemptId: session.attemptId, pageId, fromPage: 0, nextPage: 1, revision: 3, answers: { 0: 0 } });
  assert.equal(open.exam.questions[0].pending, undefined);
  assert.match(open.exam.questions[0].content, /SECRETFORMULA/);
});

test('a check can inherit the main question\'s data; an equivalent check gets its own; truth of each statement follows the data', () => {
  const vars = [{ name: 'a', min: 2, max: 9, step: 1, value: 3 }];
  const mainQ = { type: 'short_answer', answerKind: 'number', acceptedAnswers: ['9'], content: 'Tính [[a]]^2', params: { vars, answer: 'a^2' } };
  const inherit = { ...check('intermediate'), type: 'short_answer', answerKind: 'number', acceptedAnswers: ['6'], content: 'Tính 2*[[a]]', options: undefined, params: { vars, answer: '2*a', inherit: true } };
  const equivalent = { ...check('equivalent'), type: 'short_answer', answerKind: 'number', acceptedAnswers: ['9'], content: 'Tính [[a]]^2', options: undefined, params: { vars, answer: 'a^2' } };
  const { db } = users();
  return (async () => {
    const api = createExamService(db);
    const { examId } = await api.publishExam('t', input({ personalVariants: true, questions: [mainQ, inherit, equivalent] }));
    for (const uid of ['s1', 's2']) {
      const s = await api.startAttempt(uid, { examId });
      const [m, inh, eq] = (await db.collection('attempts').doc(s.attemptId).get()).data().questions;
      assert.equal(inh.variant.values.a, m.variant.values.a, 'inherited data matches the main question');
      assert.equal(Number(inh.acceptedAnswers[0]), 2 * m.variant.values.a);
      assert.notEqual(eq.variant.values.a, m.variant.values.a);
    }
    const first = generate(equivalent, 'same-draw');
    assert.notEqual(generate(equivalent, 'same-draw', {}, first.variant.values).variant.values.a, first.variant.values.a);
    const one = { ...equivalent, params: { ...equivalent.params, vars: [{ name: 'a', value: 3, values: [3] }] } };
    assert.equal(generate(one, 'one-value', {}, { a: 3 }).acceptedAnswers[0], '9');
    const truthQ = { type: 'multi_true_false', content: 'Với a=[[a]]', options: ['a chẵn', 'a > 5'], correctAnswer: [true, false],
      params: { vars, truth: ['a % 2 == 0', 'a > 5'] } };
    for (let i = 0; i < 40; i++) {
      const g = generate(truthQ, 'seed' + i);
      assert.deepEqual(g.correctAnswer, [g.variant.values.a % 2 === 0, g.variant.values.a > 5]);
    }
    const student = { ...generate(truthQ, 'appeal'), sourceId: 0, optionIds: [1, 0] };
    const shuffled = { ...student, options: [student.options[1], student.options[0]], correctAnswer: [student.correctAnswer[1], student.correctAnswer[0]] };
    const corrected = [{ ...truthQ, sourceId: 0, optionIds: [0, 1], params: { ...truthQ.params, truth: ['a % 2 == 1', 'a > 5'] } }];
    assert.deepEqual(alignKeys([shuffled], corrected)[0].correctAnswer, [student.variant.values.a > 5, student.variant.values.a % 2 === 1], 'regrading recomputes each statement for the student\'s data');
  })();
});

test('withheld checks follow the answers and finalized mains', () => {
  assert.deepEqual([...withheldChecks(pool, {})], [1, 2, 3, 4, 6]);
  assert.deepEqual([...withheldChecks(pool, { 0: 1 })], [6]);
  assert.deepEqual([...withheldChecks(pool, {}, [0])], [6], 'a finalized main keeps its checks open even if the answer is later cleared');
});

test('the last of more than 50 veiled checks opens when its main is answered first', async () => {
  const { db } = users();
  const api = createExamService(db);
  const questions = Array.from({ length: 60 }, () => [main, check('formula')]).flat();
  const { examId } = await api.publishExam('t', input({ questions }));
  const { attemptId } = await api.startAttempt('s1', { examId });
  const pending = questions.flatMap((q, i) => q.check ? [i] : []);
  const saved = await api.saveAnswers('s1', { attemptId, revision: 1, answers: { 118: 0 }, pending });
  assert.deepEqual(Object.keys(saved.reveal.questions), ['119']);
});
