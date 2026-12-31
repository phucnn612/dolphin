// 2.1.6 – browser side of understanding checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReveals, auditQuestions } from '../src/features/exams/utils/examAudit.js';
import { openDelivery } from '../src/features/exams/utils/examDelivery.js';
import { reviewGroups } from '../src/features/exams/utils/reviewResults.js';
import { lockedMains } from '../functions/checks.js';

const main = { type: 'single', content: 'Tính $\\int_0^1 2x\\,dx$', options: ['1', '2', 'Nguyên hàm x^2 + C'], correctAnswer: 2 };

test('the editor warns when a check quotes the main answer or is not approved yet', () => {
  const leak = { type: 'single', content: 'Vì sao đáp án là Nguyên hàm x^2 + C?', options: ['a', 'b'], correctAnswer: 0, check: 'why_wrong', checkApproved: true };
  const safe = { type: 'single', content: 'Bước tiếp theo sau khi lấy nguyên hàm?', options: ['Thay cận', 'Đạo hàm'], correctAnswer: 0, check: 'next_step' };
  assert.equal(checkReveals([main, leak], 1), true);
  assert.equal(checkReveals([main, safe], 1), false);
  const warnings = auditQuestions([main, leak, safe]);
  assert.ok(warnings[1].includes('Câu xác minh có thể làm lộ đáp án câu chính'));
  assert.ok(warnings[2].includes('Câu xác minh chưa được giáo viên duyệt'));
  assert.deepEqual(auditQuestions([main])[0].filter(w => /xác minh/.test(w)), []);
});

test('a strict delivery marks check slots and locked mains follow the answers on screen', () => {
  const exam = { questionCount: 3, delivery: { index: 1, indices: [1], types: ['single', 'single', 'essay'], checks: [1, 2] },
    questions: [{ type: 'single', content: 'Quy tắc?', options: ['A', 'B'], check: 'formula' }] };
  const opened = openDelivery(exam, true);
  assert.deepEqual(opened.questions.map(q => !!q.check), [false, true, true]);
  assert.deepEqual([...lockedMains(opened.questions, { 0: 1 })], []);
  assert.deepEqual([...lockedMains(opened.questions, { 0: 1, 2: 'vì…' })], [0]);
  assert.throws(() => openDelivery({ ...exam, delivery: { ...exam.delivery, checks: [9] } }, true));
});

test('review filters count whole graded questions and keep original answer positions', () => {
  const single = { type: 'single', options: ['A', 'B'], correctAnswer: 0 };
  const groups = reviewGroups([
    single, { ...single, check: 'formula' }, { type: 'essay' },
    { type: 'multi_true_false', options: ['x', 'y'], correctAnswer: [true, false] }, single,
  ], { 0: 0, 1: 0, 2: 'abc', 3: [true, true] });
  assert.deepEqual(groups.all.map(q => q.reviewScore), [1, null, null, 0.5, 0]);
  assert.deepEqual(groups.correct.map(q => q.originalIndex), [0]);
  assert.deepEqual(groups.incorrect.map(q => q.originalIndex), [3, 4]);
  assert.deepEqual(groups.wrong.map(q => q.originalIndex), [3]);
  assert.deepEqual(groups.skipped.map(q => q.originalIndex), [4]);
});
