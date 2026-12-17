// Golden corpus for document import: every file in tests/fixtures/import is parsed the way the
// "Dán văn bản" tab and the .txt upload do it, and checked against the `#!` lines at its top.
// The *-lines.txt files measure the code ⇄ maths classifier line by line.
//
//   #! questions: 2                 number of questions
//   #! options: [4, 4]              option count per question
//   #! answers: [1, [0, 2]]         correctAnswer per question
//   #! types: ["single"]            question type per question
//   #! code: [true, false]          the stem holds a code block
//   #! optionCode: [[true, false]]  each option is inline code
//   #! optionText: [["1", "2"]]     plain text of each option (null = not checked)
//   #! explanation: [true]          an explanation was found
//   #! verbatim: ["my_list[0] = 5"] text that must sit, unchanged, inside a code region
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { installMiniDom } from './helpers/miniDom.mjs';

const DIR = new URL('./fixtures/import/', import.meta.url);
let server, parser, txt, mu, kind, richText;

before(async () => {
  installMiniDom();
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
  parser = await server.ssrLoadModule('/src/features/exams/parsers/questionParser.js');
  txt = await server.ssrLoadModule('/src/features/exams/parsers/txtExtractor.js');
  mu = await server.ssrLoadModule('/src/shared/math/mathUtils.js');
  kind = await server.ssrLoadModule('/src/features/exams/parsers/textKind.js');
  richText = await server.ssrLoadModule('/src/shared/utils/richText.js');
});
after(() => server?.close());

const read = (name) => readFileSync(new URL(name, DIR), 'utf8').replace(/\r\n?/g, '\n');
const lines = (name) => read(name).split('\n').filter((l) => l.trim());

function loadFixture(name) {
  const expect = {};
  const body = [];
  for (const line of read(name).split('\n')) {
    const m = line.match(/^#!\s*(\w+)\s*:\s*(.*)$/);
    if (m) expect[m[1]] = JSON.parse(m[2]);
    else body.push(line);
  }
  return { expect, text: body.join('\n') };
}

const codeRegions = (html) => [...String(html ?? '').matchAll(/<(code|pre)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => richText.decodeTextEntities(m[2].replace(/<[^>]+>/g, '')));

const fixtures = readdirSync(DIR).filter((f) => /\.(txt|md)$/.test(f) && !f.endsWith('-lines.txt'));

for (const name of fixtures) {
  test(`fixture ${name}`, () => {
    const { expect, text } = loadFixture(name);
    const qs = parser.parseQuestionsFromHtml(txt.plainTextToHtml(text));
    const plain = (h) => richText.htmlToPlain(h).trim();
    if ('questions' in expect) assert.equal(qs.length, expect.questions, `question count: ${qs.map((q) => plain(q.content)).join(' | ')}`);
    expect.options?.forEach((n, i) => assert.equal(qs[i]?.options?.length, n, `options of question ${i + 1}: ${JSON.stringify(qs[i]?.options)}`));
    expect.answers?.forEach((a, i) => assert.deepEqual(qs[i]?.correctAnswer, a, `answer of question ${i + 1}`));
    expect.types?.forEach((t, i) => assert.equal(qs[i]?.type, t, `type of question ${i + 1}`));
    expect.code?.forEach((c, i) => assert.equal(/rt-block|<pre\b/.test(qs[i]?.content || ''), c, `code block in question ${i + 1}: ${qs[i]?.content}`));
    expect.optionCode?.forEach((row, i) => row.forEach((c, j) => assert.equal(/<code\b/.test(qs[i]?.options?.[j] || ''), c, `option ${j + 1} of question ${i + 1} is code: ${qs[i]?.options?.[j]}`)));
    expect.optionText?.forEach((row, i) => row && assert.deepEqual(qs[i]?.options?.map(plain), row, `option text of question ${i + 1}`));
    expect.explanation?.forEach((e, i) => assert.equal(!!qs[i]?.explanation, e, `explanation of question ${i + 1}`));
    const code = qs.flatMap((q) => [q.content, q.explanation, ...(q.options || [])].flatMap(codeRegions)).join('\n');
    for (const piece of expect.verbatim || []) assert.ok(code.includes(piece), `"${piece}" kept verbatim inside code:\n${code}`);
  });
}

test('classifier: no maths line is ever code, and rendering keeps maths', () => {
  const wrong = lines('math-lines.txt').filter((l) => kind.classifyText(l).kind === 'code');
  assert.deepEqual(wrong, []);
});

test('classifier: at least 95% of real code lines are code, and rendering never rewrites them', () => {
  const all = lines('code-lines.txt');
  const missed = all.filter((l) => kind.classifyText(l).kind !== 'code');
  assert.ok(all.length >= 50 && missed.length / all.length <= 0.05, `missed ${missed.length}/${all.length}: ${missed.join(' | ')}`);
  const rewritten = all.filter((l) => !missed.includes(l) && mu.normalizeUnicodeToLatex(l) !== l);
  assert.deepEqual(rewritten, []);
});

test('classifier: statements maths can also write are ambiguous alone and code inside a listing', () => {
  for (const l of lines('ambiguous-lines.txt')) {
    assert.equal(kind.classifyText(l).kind, 'ambiguous', l);
    assert.equal(kind.classifyText(l, { inListing: true }).kind, 'code', l);
  }
});

test('rendering never turns program names into subscripts', () => {
  for (const [text, expected] of [
    ['my_list[0] = 5', 'my_list[0] = 5'],
    ['total_sum = 0', 'total_sum = 0'],
    ['int a_b = 1;', 'int a_b = 1;'],
    ['print(f"{x^2}")', 'print(f"{x^2}")'],
    ['Biến total_sum lưu tổng', 'Biến total_sum lưu tổng'],
    ['Tính x^2 với a_b', 'Tính $x^2$ với $a_b$'],
  ]) assert.equal(mu.normalizeUnicodeToLatex(text), expected, text);
});

const parseExam = text => parser.parseQuestionsFromHtml(txt.plainTextToHtml(text));
const twoQuestions = 'Câu 1. Một?\nA. 2 B. 3\nCâu 2. Hai?\nA. 4 B. 5';

test('labelled keys match short exams and numbered solutions do not create new questions', () => {
  for (const footer of [
    'Đáp án: 1-B 2-A', 'Đáp án\n1-B 2-A', 'HẾT\nCâu | 1 | 2\nĐáp án | B | A', 'Câu 1 2\nĐáp án B A',
  ]) {
    const qs = parseExam(twoQuestions + '\n' + footer + '\nLỜI GIẢI CHI TIẾT\nCâu 1. Chọn B\nVì ba.\nCâu 2. Chọn A\nVì bốn.');
    assert.deepEqual(qs.map(q => q.correctAnswer), [1, 0]);
    assert.deepEqual(qs.map(q => q.explanation), ['Vì ba.', 'Vì bốn.']);
    assert.equal(qs[1].options[1], '5');
  }
});

test('shared reading ranges keep two questions together and stop before the third',()=>{
  const rows=parseExam('Đọc đoạn sau và trả lời câu 1 đến 2\nNgữ liệu chung\nCâu 1. Một?\nA. 1 B. 2\nCâu 2. Hai?\nA. 2 B. 3\nCâu 3. Ba?\nA. 4 B. 5');
  assert.equal(rows.length,3);
  assert.ok(rows[0].group && rows[0].group===rows[1].group);
  assert.match(rows[1].content,/Ngữ liệu chung/);
  assert.doesNotMatch(rows[2].content,/Ngữ liệu chung/);
});

test('multiple exam codes stay separate, absent code never guesses, circled options are read',()=>{
  const source='Câu 1. Một?\nA. 2 B. 3\nCâu 2. Hai?\nA. 4 B. 5\nĐÁP ÁN\nCâu | 101 | 102\n1 | A | B\n2 | B | A';
  const report={};
  const qs=parser.parseQuestionsFromHtml(txt.plainTextToHtml(source),report);
  assert.deepEqual(qs.map(q=>q.correctAnswer),[-1,-1]);
  assert.deepEqual(report.variants['101'],{1:'A',2:'B'});
  const horizontal=source.split('ĐÁP ÁN')[0]+'ĐÁP ÁN\nMã đề | 1 | 2\n101 | A | B\n102 | B | A';
  assert.deepEqual(parseExam('Mã đề: 101\n'+horizontal).map(q=>q.correctAnswer),[0,1]);
  assert.deepEqual(parseExam('Mã đề: 102\n'+source).map(q=>q.correctAnswer),[1,0]);
  assert.equal(parseExam('Câu 1. Chọn?\nA. 1\nⒷ 2')[0].correctAnswer,1);
  assert.equal(parseExam('Câu 1. Chọn?\n✓ A. 1\nB. 2')[0].correctAnswer,0);
});

test('a standalone chemical reaction uses mhchem',()=>{
  const rows=parseExam('Câu 1. Phản ứng?\nA. 2H2 + O2 → 2H2O\nB. Không\nĐáp án: A');
  assert.match(rows[0].options[0],/\\ce\{/);
});

test('numbering restarted by section needs an unambiguous key', () => {
  const input = 'PHẦN I. Trắc nghiệm\nCâu 1. Một?\nA. 2 B. 3\nPHẦN II. Trắc nghiệm\nCâu 1. Hai?\nA. 4 B. 5\nHẾT\n';
  assert.deepEqual(parseExam(input + 'ĐÁP ÁN\n1-A').map(q => q.correctAnswer), [-1, -1]);
  assert.deepEqual(parseExam(input + 'ĐÁP ÁN\nPhần I.\n1-B\nPhần II.\n1-A').map(q => q.correctAnswer), [1, 0]);
});

test('mixed sections infer true/false and short answers without custom tags', () => {
  const qs = parseExam(`PHẦN I. Trắc nghiệm
Câu 1. Thử?
A. 1 B. 2
Lời giải
Chọn B
Giải thích chi tiết: Hai.
PHẦN II. Câu trắc nghiệm đúng sai
Câu 1. Xét các ý
a) Có b) Không c) Ba d) Bốn
Đáp án: ĐSĐS
PHẦN III. Câu trắc nghiệm trả lời ngắn
Câu 1. Tính giá trị
Đáp án: 42
Câu 2. Thủ đô Việt Nam?
Đáp án: Hà Nội | Ha Noi
----HẾT----`);
  assert.deepEqual(qs.map(q => q.type), ['single', 'multi_true_false', 'short_answer', 'short_answer']);
  assert.equal(qs[0].explanation, 'Hai.');
  assert.deepEqual(qs[1].correctAnswer, [true, false, true, false]);
  assert.deepEqual(qs[2].acceptedAnswers, ['42']);
  assert.deepEqual(qs[3].acceptedAnswers, ['Hà Nội', 'Ha Noi']);
});

test('only a specific mark selects an answer, including among bold Word labels', () => {
  const [q] = parser.parseQuestionsFromHtml('<p>Câu 1. Thủ đô?</p><p><b>A.</b> Huế</p><p><b><u>B.</u></b> Hà Nội</p>');
  assert.equal(q.correctAnswer, 1);
  const [tf] = parser.parseQuestionsFromHtml('<p>Câu 1. Xét các ý</p><p><u>a)</u> Một b) Hai <u>c)</u> Ba d) Bốn</p>');
  assert.deepEqual(tf.correctAnswer, [true, false, true, false]);
});

test('missing and invalid answers remain unresolved in the editor', async () => {
  const { getQuestionIssues } = await server.ssrLoadModule('/src/features/exams/utils/questionEditing.js');
  const qs = parseExam(twoQuestions + '\nĐáp án: D\nCâu 3. Nhiều [Loại: Chọn nhiều]\nA. X B. Y\nCâu 4. Xét\na) Có b) Không c) Ba d) Bốn\nĐáp án: a-Đ, c-S');
  assert.deepEqual(qs.map(q => q.correctAnswer), [-1, -1, [], [true, null, false, null]]);
  for (const q of qs) assert.ok(getQuestionIssues(q).length);
});

test('bulk answer paste checks numbers and preserves existing keys on any conflict', async () => {
  const { fillMissingKeys } = await server.ssrLoadModule('/src/features/exams/parsers/answerTable.js');
  const qs = parseExam(twoQuestions + '\nĐáp án: B');
  for (const key of ['AB', '1-A 2-B', '1. A']) assert.deepEqual(fillMissingKeys(qs, key).map(q => q.correctAnswer), [0, 1]);
  for (const key of ['ABB', '1-C', '3-B', '1-A 1-B', '1-A 2-A', 'bad text']) assert.throws(() => fillMissingKeys(qs, key));
  assert.deepEqual(qs.map(q => q.correctAnswer), [-1, 1]);
});

test('short answers are matched by question number in a vertical end table', () => {
  const qs = parseExam('PHẦN III. Trả lời ngắn\nCâu 1. Kết quả?\nCâu 2. Thủ đô?\nHẾT\nCâu | Đáp án\n2 | Hà Nội | Ha Noi\n1 | 42');
  assert.deepEqual(qs.map(q => q.acceptedAnswers), [['42'], ['Hà Nội', 'Ha Noi']]);
});

test('phase 7 recovers unnumbered questions but preserves multi-line numbered stems',()=>{
    const rows=parseExam('Hà Nội thuộc nước nào?\nA. Việt Nam\nB. Nhật Bản\nĐáp án: A\nChọn giá trị lớn nhất?\nA. 13\nB. 19\nĐáp án: B');
    assert.deepEqual(rows.map(q=>[q.num,q.correctAnswer,q.inferredNumber]),[[1,0,true],[2,1,true]]);
    const nested=parseExam('Câu 1. Tính tuổi\nMột bạn sinh năm 2001.\nBạn bao nhiêu tuổi vào năm 2021?\nA. 20\nB. 21');
    assert.equal(nested.length,1);
});
test('phase 7 distinguishes two complete exam codes from a variant table',async()=>{
    const rows=parseExam('Mã đề 101\nCâu 1. Tính?\nA. 1\nB. 2\nMã đề 102\nCâu 1. Tính?\nA. 2\nB. 1');
    assert.deepEqual(rows.map(q=>q.examCode),['101','102']);
    const {attach,appendices}=await server.ssrLoadModule('/src/features/exams/parsers/appendices.js');
    const table=appendices(txt.plainTextToHtml('Câu | 101 | 102\n1 | B | A'));
    const result=attach(rows,table,'@auto');
    assert.deepEqual(result.next.map(q=>q.correctAnswer),[1,0]);
});
test('phase 7 chart stimulus is shared only through the named question range',()=>{
    const rows=parseExam('Quan sát biểu đồ và trả lời câu 1 đến câu 2\nTháng một\nCâu 1. Một?\nA. 3\nB. 2\nCâu 2. Hai?\nA. 7\nB. 8\nCâu 3. Ba?\nA. 4\nB. 5');
    assert.equal(rows[0].sharedLines,2);
    assert.equal(rows[1].sharedLines,2);
    assert.ok(!rows[2].sharedLines);
});

test('phase 8 recovers complete unpunctuated quartets while retaining isolated variables',()=>{
    for(const s of ['A 1\nB 2\nC 3\nD 4','A 1 B 2 C 3 D 4']){
        const [q]=parseExam('Câu 1. Chọn số?\n'+s+'\nĐáp án: C');
        assert.deepEqual(q.options.map(x=>x.trim()),['1','2','3','4']);
        assert.equal(q.correctAnswer,2);
    }
    const [q]=parseExam('Câu 1. Xét các điểm\nA thuộc đường tròn\nB nằm ngoài đường tròn\nA. Có\nB. Không');
    assert.match(q.content,/A thuộc/);
});

test('a printed key outside the question range is reported, not reassigned',()=>{
    const report={};
    const [q]=parser.parseQuestionsFromHtml(txt.plainTextToHtml('Câu 1. Số?\nA. 1\nB. 2\nĐÁP ÁN\n1-A 2-B'),report);
    assert.equal(q.correctAnswer,0);
    assert.deepEqual(report.unmatchedKeys,[2]);
});
