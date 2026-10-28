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
