import test from 'node:test';
import assert from 'node:assert/strict';
import { perQuestion } from '../src/features/exams/utils/perQuestion.js';
import { duplicates } from '../src/features/exams/utils/examStudio.js';
import { auditQuestions } from '../src/features/exams/utils/examAudit.js';

test('only an edited question is checked again', () => {
  const checked = [];
  const check = perQuestion(q => { checked.push(q.content); return [q.content]; });
  const a = { content: 'a' }, b = { content: 'b' };
  const first = [a, b].map(check), second = [a, { ...b, content: 'c' }].map(check);
  assert.deepEqual(checked, ['a', 'b', 'c']);
  assert.equal(second[0], first[0], 'the same result object, so its row is not drawn again');
  assert.deepEqual(second[1], ['c']);
});

test('remembered checks still follow an edit', () => {
  const q = content => ({ type: 'single', content, options: ['1', '2'], correctAnswer: 0 });
  const wrong = /Công thức|Phân số/;
  const one = q('Tính $\\frac{1}{}$'), two = q('Tính tổng của các số');
  for (let i = 0; i < 2; i++) assert.match(auditQuestions([one, two])[0].join(), wrong);
  assert.doesNotMatch(auditQuestions([{ ...one, content: 'Tính $\\frac{1}{2}$' }, two])[0].join(), wrong);
  assert.deepEqual(duplicates([one, two]), []);
  assert.deepEqual(duplicates([one, { ...two, content: one.content }]), [[1, 0]]);
});
