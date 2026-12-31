// The wrong-answer export (what the student picked, the key, a Word file) and partial-credit rounding.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import JSZip from 'jszip';
import { scoreAnswers } from '../functions/questionTypes.js';

const { DOMParser } = createRequire(import.meta.url)('@xmldom/xmldom');
let server, wrongAnswersFileName, wrongAnswerItems, wrongAnswersDocx, reviewGroups;
before(async () => {
  globalThis.DOMParser = DOMParser;
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
  ({ wrongAnswerItems, wrongAnswersFileName } = await server.ssrLoadModule('/src/features/exams/utils/wrongAnswers.js'));
  ({ wrongAnswersDocx } = await server.ssrLoadModule('/src/features/exams/services/wrongAnswersDocx.js'));
  ({ reviewGroups } = await server.ssrLoadModule('/src/features/exams/utils/reviewResults.js'));
});
after(() => server.close());

const questions = [
  { type: 'single', content: 'Đúng rồi', options: ['a', 'b'], correctAnswer: 0 },
  { type: 'multiple', content: 'Chọn <b>hai</b> số, x<sup>2</sup> &lt; 9 và $\\frac{1}{2}$', options: ['1', '2', '3'], correctAnswer: [2, 0] },
  { type: 'single', content: 'Bỏ trống', options: ['a', 'b'], correctAnswer: 1, explanation: 'Vì b.' },
  { type: 'multi_true_false', content: 'Xét', options: ['p', 'q', 'r'], correctAnswer: [true, false, true] },
  { type: 'short_answer', content: 'Số?', acceptedAnswers: ['4'], answerKind: 'number', options: [] },
  { type: 'single', content: '<code class="rt-block">x = 1</code><br><code class="rt-block">print(x)</code><br>In gì?', options: ['1', '2'], correctAnswer: 0 },
];
const answers = { 0: 0, 1: [1], 3: [true, true, null], 4: { value: '5' }, 5: 1 };

test('lists only questions without full credit, with the pick and the key', () => {
  const items = wrongAnswerItems(reviewGroups(questions, answers).incorrect, answers);
  assert.deepEqual(items.map(i => [i.number, i.status]), [[2, 'Sai'], [3, 'Chưa chọn'], [4, 'Đúng một phần'], [5, 'Sai'], [6, 'Sai']]);
  assert.deepEqual([items[0].picked, items[0].key], ['B', 'A, C']);
  assert.deepEqual([items[1].picked, items[1].key], ['Chưa chọn', 'B']);
  assert.deepEqual(items[2].lines.map(l => [l.picked, l.key]), [['Đúng', 'Đúng'], ['Đúng', 'Sai'], ['Chưa chọn', 'Đúng']]);
  assert.equal(items[3].picked, '5');
});

test('writes a Word file that keeps formatting, maths and code lines', async () => {
  const items = wrongAnswerItems(reviewGroups(questions, answers).incorrect, answers);
  const zip = await JSZip.loadAsync(await wrongAnswersDocx({ title: 'Đề <1>', student: 'An & Bình', score: 2.5 }, items));
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(zip.file('word/styles.xml'));
  assert.ok(xml.includes('Đề &lt;1&gt;') && xml.includes('An &amp; Bình') && !xml.includes('Đúng rồi'));
  assert.match(xml, /<w:b\/><\/w:rPr><w:t xml:space="preserve">hai</);
  assert.match(xml, /<w:vertAlign w:val="superscript"\/>/);
  assert.ok(xml.includes('&lt; 9') && !xml.includes('&amp;lt;'));
  assert.ok(xml.includes('<m:f>'), 'the fraction is a Word equation');
  assert.match(xml, /Câu 6 \(Sai\)\. <\/w:t><\/w:r><w:r><w:br\/><\/w:r>/);
  assert.match(xml, />x = 1<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r>.*?>print\(x\)<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r>.*?>In gì\?</);
  assert.equal(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length, 0);
});

test('integrals keep their body and blackboard letters in Word', async () => {
  const items = [{ number: 1, status: 'Sai', content: '$\\int_0^1 x\\,dx$ trên $\\mathbb{R}$', lines: [], explanation: '' }];
  const zip = await JSZip.loadAsync(await wrongAnswersDocx({ title: 'T', student: 'S', score: 0 }, items));
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(!xml.includes('<m:e></m:e></m:nary>') && xml.includes('ℝ'));
});

test('a matching question lists every answer, and each row names its pick by letter', async () => {
  const matching = [{ type: 'dropdown', content: 'Ghép', options: ['Việt Nam', 'Nhật'], choices: ['Tokyo', 'Hà Nội', 'Seoul'], correctAnswer: [1, 0] }];
  const items = wrongAnswerItems(reviewGroups(matching, { 0: [1, 2] }).incorrect, { 0: [1, 2] });
  assert.deepEqual(items[0].choices.map(c => c.label + ' ' + c.text), ['A. Tokyo', 'B. Hà Nội', 'C. Seoul']);
  assert.deepEqual(items[0].lines.map(l => [l.picked, l.key]), [['B. Hà Nội', 'B. Hà Nội'], ['C. Seoul', 'A. Tokyo']]);
  const zip = await JSZip.loadAsync(await wrongAnswersDocx({ title: 'T', student: 'S', score: 5 }, items));
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(['Các đáp án:', 'Tokyo', 'Seoul'].every(t => xml.includes(t)));
});

test('the file name says what, which exam, whose and when, without forbidden characters', () => {
  assert.equal(wrongAnswersFileName({ examTitle: 'Toán 12: giữa/kỳ?', studentName: 'Nguyễn Minh Anh' }, new Date(2026, 0, 5)),
    'Câu sai - Toán 12 giữa kỳ - Nguyễn Minh Anh - 05-01-2026');
  assert.equal(wrongAnswersFileName({ examTitle: 'Đề', studentName: '' }, new Date(2026, 11, 31)), 'Câu sai - Đề - 31-12-2026');
});

test('partial credit is rounded to 2 decimals; a fully correct paper still scores 10', () => {
  const statements = { type: 'multi_true_false', options: ['a', 'b', 'c'], correctAnswer: [true, true, true] };
  const two = { 0: [true, true, false], 1: [true, true, false] };
  assert.deepEqual(scoreAnswers([statements, statements], two), { score: 6.7, correct: 1.34, gradable: 2 });
  const thirds = Array.from({ length: 3 }, () => ({ ...statements, points: 10 / 3 }));
  assert.equal(scoreAnswers(thirds, { 0: [true, true, true], 1: [true, true, true], 2: [true, true, true] }).score, 10);
  assert.equal(scoreAnswers(thirds, { 0: [true, false, false] }).score, 1.11);
});
