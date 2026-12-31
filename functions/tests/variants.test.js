import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseExpression, evaluate, formatValue, paramsProblem, variantsProblem, generate, instantiate, defaultValues, seededRandom, variantFor } from '../variants.js';
import { createExamService } from '../examService.js';
import { alignKeys } from '../keyManager.js';
import { memoryDb } from './memoryDb.js';
import { DERIVATIVE, INTEGRAL, PHYSICS, VARIANT_SAMPLES } from '../samples/variantSamples.js';

const calc = (source, scope = {}) => evaluate(parseExpression(source), scope);

test('the expression grammar handles precedence, functions and constants', () => {
  assert.equal(calc('2+3*4^2'), 50);
  assert.equal(calc('-2^2'), -4);
  assert.equal(calc('(1+2)*3 % 4'), 1);
  assert.equal(calc('2^3^2'), 512);
  assert.equal(calc('sqrt(16) + abs(-3) + round(pi, 2)'), 10.14);
  assert.equal(calc('max(1, 7, 3) - min(4, 2)'), 5);
  assert.equal(calc('gcd(12, 18) + lcm(4, 6) + fact(5) + comb(5, 2)'), 6 + 12 + 120 + 10);
  assert.equal(calc('a*x0 + b', { a: 3, x0: 2, b: -1 }), 5);
  assert.equal(calc('a >= 2 and not (b == 3) or 0', { a: 2, b: 4 }), 1);
  assert.equal(calc('ln(e)'), 1);
  assert.ok(Number.isNaN(calc('1/0 + undefinedName')));
  assert.ok(Number.isNaN(calc('0^-1')));
  assert.ok(Number.isNaN(calc('2^1000')));
});

test('teacher input is never executed: anything outside the grammar is refused', () => {
  for (const source of ['constructor', 'process.exit()', 'a; b', 'x[0]', '`1`', "'1'", 'this', 'globalThis.fetch()', 'require("fs")',
    '(() => 1)()', 'a = 1', 'new Date()', 'x.__proto__', 'eval(1)', 'Function("1")', '1'.repeat(300)]) {
    let refused;
    try {
      // Names parse as plain variables that do not exist: they evaluate to NaN, never to code.
      refused = Number.isNaN(evaluate(parseExpression(source), {}));
    } catch { refused = true; }
    assert.ok(refused, source);
  }
  assert.ok(Number.isNaN(calc('constructor + toString + valueOf', {})));
  assert.throws(() => parseExpression('__proto__'));
  const source = readFileSync(new URL('../variants.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\beval\s*\(|new Function|Function\s*\(|import\s*\(/);
});

test('values are formatted for students with fixed decimals, signs and an optional comma', () => {
  assert.equal(formatValue(2.5), '2.5');
  assert.equal(formatValue(1 / 3), '0.3333');
  assert.equal(formatValue(1 / 3, { decimals: 2, comma: true }), '0,33');
  assert.equal(formatValue(3, { signed: true }), '+3');
  assert.equal(formatValue(-3, { signed: true }), '-3');
  assert.equal(formatValue(-0.00001), '0');
  assert.equal(formatValue(1e22).includes('e'), true);
});

test('only placeholders change: formulas, MathType markers, images and HTML stay as written', () => {
  const q = {
    type: 'essay', content: '<p>Cho <b>$\\frac{x}{[[n]]}$</b> và [MATH_3] <img src="https://dolphin.invalid/media/abcdefghijklmnopqrst"> {{không phải}} [ [n] ]</p>',
    params: { vars: [{ name: 'n', values: [7], value: 7 }] },
  };
  assert.equal(paramsProblem(q), '');
  assert.equal(instantiate(q, { n: 7 }).content, '<p>Cho <b>$\\frac{x}{7}$</b> và [MATH_3] <img src="https://dolphin.invalid/media/abcdefghijklmnopqrst"> {{không phải}} [ [n] ]</p>');
  assert.equal(instantiate(q, { n: 7 }).params, undefined);
  assert.deepEqual(instantiate(q, { n: 7 }).variant, { values: { n: 7 } });
});

test('bad declarations are explained to the teacher before publication', () => {
  const base = DERIVATIVE;
  const withParams = patch => ({ ...base, params: { ...base.params, ...patch } });
  assert.equal(paramsProblem(base), '');
  assert.match(paramsProblem(withParams({ answer: '2*a*y' })), /chưa khai báo: y/);
  assert.match(paramsProblem(withParams({ vars: [{ name: 'a', min: 1, max: 9, step: 1, value: 10 }] })), /mặc định/);
  assert.match(paramsProblem(withParams({ vars: [{ name: 'sqrt', values: [1], value: 1 }] })), /Tên biến không hợp lệ/);
  assert.match(paramsProblem(withParams({ vars: [...base.params.vars, base.params.vars[0]] })), /trùng/);
  assert.match(paramsProblem(withParams({ vars: [{ name: 'a', min: 1, max: 9, step: 0, value: 1 }] })), /Miền giá trị/);
  assert.match(paramsProblem(withParams({ answer: '2*a*(x0' })), /Thiếu/);
  assert.match(paramsProblem(withParams({ conditions: ['b == 0'] })), /mặc định không thỏa/);
  assert.match(paramsProblem({ ...base, content: 'Không có chỗ điền' }), /Chưa có chỗ điền/);
  assert.match(paramsProblem({ ...base, answerKind: 'text' }), /dạng số/);
  assert.match(paramsProblem({ ...base, type: 'dropdown' }), /hỗ trợ tham số/);
  assert.match(paramsProblem({ ...INTEGRAL, options: ['[[k*m]]', '[[m*k]]', 'x', 'y'] }), /trùng/);
  // A condition that almost never holds: nearly every draw would fall back to the defaults.
  const strict = { ...INTEGRAL, params: { ...INTEGRAL.params, vars: [{ name: 'k', min: 2, max: 2000, step: 2, value: 2 }, { name: 'm', min: 1, max: 600, step: 1, value: 3 }], conditions: ['k == 2 and m == 3'] } };
  assert.equal(paramsProblem(strict), '');
  assert.match(variantsProblem(strict), /Điều kiện quá chặt/);
  assert.equal(variantsProblem(DERIVATIVE), '');
  for (const sample of VARIANT_SAMPLES) assert.equal(variantsProblem(sample), '', sample.content);
  assert.equal(variantsProblem({ type: 'single', content: 'x', options: ['a'], correctAnswer: 0 }), '');
});

test('draws are deterministic per seed, satisfy every condition and carry the matching key', () => {
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const d = generate(DERIVATIVE, 'attempt-' + i);
    const { a, b, x0 } = d.variant.values;
    assert.notEqual(b, 0);
    assert.ok(a >= 1 && a <= 9 && Number.isInteger(a));
    assert.deepEqual(d.acceptedAnswers, [String(2 * a * x0 + b)]);
    assert.equal(d.content, `Cho $f(x)=${a}x^2 ${b > 0 ? '+' + b : b}x$. Tính $f'(${x0})$.`);
    seen.add(JSON.stringify(d.variant.values));
    const i2 = generate(INTEGRAL, 'attempt-' + i);
    const { k, m } = i2.variant.values;
    assert.equal(i2.options[i2.correctAnswer], formatValue(k * m * m / 2));
    assert.equal(new Set(i2.options).size, 4);
    const p = generate(PHYSICS, 'attempt-' + i);
    assert.equal(Number(p.acceptedAnswers[0]), Math.round(Math.sqrt(2 * p.variant.values.g * p.variant.values.h) * 100) / 100);
  }
  assert.ok(seen.size > 100, 'students receive different data');
  assert.deepEqual(generate(DERIVATIVE, 'same'), generate(DERIVATIVE, 'same'));
  assert.deepEqual(variantFor(DERIVATIVE, { personal: false, seed: 'x' }).variant.values, defaultValues(DERIVATIVE.params));
  assert.equal(variantFor({ type: 'essay', content: 'x' }, { personal: true, seed: 'x' }).variant, undefined);
  const r = seededRandom('abc');
  assert.deepEqual([r(), r()], (() => { const s = seededRandom('abc'); return [s(), s()]; })());
});

function setup() {
  const { db, rows } = memoryDb({ 'users/t': { displayName: 'T' }, 'users/s1': { displayName: 'A' }, 'users/s2': { displayName: 'B' } });
  return { api: createExamService(db), rows };
}
const examInput = extra => ({ title: 'Giải tích · biến thể', duration: 20, attemptLimit: 0, reviewSettings: { mode: 'always' }, examFlow: { mode: 'all' },
  questions: [DERIVATIVE, INTEGRAL, PHYSICS, { type: 'single', content: 'Câu thường', options: ['A', 'B'], correctAnswer: 0 }], ...extra });

test('the server draws each student\'s data, grades with that student\'s key and keeps the version for appeals', async () => {
  const { api, rows } = setup();
  await assert.rejects(api.publishExam('t', examInput({ questions: [{ ...DERIVATIVE, params: { ...DERIVATIVE.params, answer: 'nope(' } }] })), { code: 'invalid-argument' });
  const { examId } = await api.publishExam('t', examInput({ personalVariants: true }));
  assert.equal(rows.get('exams/' + examId).personalVariants, true);
  assert.doesNotMatch(JSON.stringify(rows.get('exams/' + examId).questions), /params|2\*a\*x0/);
  const one = await api.startAttempt('s1', { examId });
  const two = await api.startAttempt('s2', { examId });
  assert.doesNotMatch(JSON.stringify([one, two]), /params|variant|acceptedAnswers|correctAnswer|\[\[/);
  const secretOne = rows.get('attempts/' + one.attemptId).questions, secretTwo = rows.get('attempts/' + two.attemptId).questions;
  assert.notDeepEqual(secretOne.map(q => q.variant?.values), secretTwo.map(q => q.variant?.values));
  assert.deepEqual((await api.startAttempt('s1', { examId })).exam.questions, one.exam.questions, 'resuming keeps the same variant');
  const own = Object.fromEntries(secretOne.map((q, i) => [i, q.type === 'short_answer' ? { value: q.acceptedAnswers[0] } : q.correctAnswer]));
  const result = await api.submitAttempt('s1', { attemptId: one.attemptId, answers: own });
  assert.equal(result.score, 10);
  const other = secretTwo[0].acceptedAnswers[0] === secretOne[0].acceptedAnswers[0] ? null : { 0: { value: secretTwo[0].acceptedAnswers[0] } };
  if (other) assert.ok((await api.submitAttempt('s2', { attemptId: two.attemptId, answers: other })).score < 10, "another student's key is wrong here");
  const kept = rows.get('submissionSecrets/' + one.attemptId);
  assert.deepEqual(kept.variant, { personal: true, engine: 1 });
  assert.ok(kept.questions[0].variant.values);
  const review = await api.getReview('t', { submissionId: one.attemptId });
  assert.deepEqual(review.submission.examSnapshot[0].variant, secretOne[0].variant);
  assert.equal(review.submission.examSnapshot[0].params, undefined);
});

test('without the option every student receives the teacher\'s default values', async () => {
  const { api, rows } = setup();
  const { examId } = await api.publishExam('t', examInput());
  const one = await api.startAttempt('s1', { examId }), two = await api.startAttempt('s2', { examId });
  assert.deepEqual(one.exam.questions, two.exam.questions);
  assert.equal(one.exam.questions[0].content, "Cho $f(x)=3x^2 +2x$. Tính $f'(2)$.");
  assert.equal(rows.get('attempts/' + one.attemptId).variant.personal, false);
});

test('a corrected master is applied to each student\'s own numbers when regrading', () => {
  const master = [{ ...INTEGRAL, sourceId: 0, optionIds: [0, 1, 2, 3] }];
  const student = generate(master[0], 'appeal');
  const shuffled = { ...student, sourceId: 0, optionIds: [2, 0, 3, 1], options: [2, 0, 3, 1].map(k => student.options[k]), correctAnswer: 1 };
  const fixed = [{ ...master[0], correctAnswer: 3 }];
  const [regraded] = alignKeys([shuffled], fixed);
  assert.equal(regraded.correctAnswer, 2);
  const numeric = [{ ...DERIVATIVE, sourceId: 0 }];
  const copy = { ...generate(numeric[0], 's'), sourceId: 0 };
  const corrected = [{ ...numeric[0], params: { ...DERIVATIVE.params, answer: '2*a*x0 + b + 1' } }];
  assert.equal(Number(alignKeys([copy], corrected)[0].acceptedAnswers[0]), Number(copy.acceptedAnswers[0]) + 1);
});

test('a fixed numeric key cannot replace an answer computed for each variant', async () => {
  const { api, rows } = setup();
  const { examId } = await api.publishExam('t', examInput({ personalVariants: true }));
  for (const action of ['preview', 'save']) {
    await assert.rejects(api.manageKeys('t', { examId, action, version: 0, edit: { index: 0, key: ['42'] } }),
      { code: 'invalid-argument', message: /công thức/ });
  }
  assert.equal(rows.get('examSecrets/' + examId).keyVersion ?? 0, 0);
  const saved = await api.manageKeys('t', { examId, action: 'save', version: 0, edit: { index: 1, key: 1 } });
  assert.equal(saved.version, 1, 'the multiple-choice key is still editable');
});
