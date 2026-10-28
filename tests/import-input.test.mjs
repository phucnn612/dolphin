// Every kind of input file: scanned and two-column PDFs, Word tables and text boxes, legacy .doc,
// and the preview helpers that let a teacher fix a code ⇄ maths guess in one click.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { DOMParser: XmlDOMParser } = require('@xmldom/xmldom');

let server, pdfx, docx, profile, review, parser;
before(async () => {
  // DOCX is XML; xmldom stands in for the browser's DOMParser (as in math-render.test.mjs).
  const probe = new XmlDOMParser().parseFromString('<a/>', 'text/xml');
  for (const proto of [Object.getPrototypeOf(probe), Object.getPrototypeOf(probe.documentElement)]) {
    for (const name of ['getElementsByTagNameNS', 'getElementsByTagName']) {
      const original = proto[name];
      proto[name] = function (...args) { return Array.from(original.apply(this, args)); };
    }
  }
  // MathType's AlternateContent lookup calls querySelector on elements; xmldom has none.
  Object.getPrototypeOf(probe.documentElement).querySelector = () => null;
  globalThis.DOMParser = class {
    parseFromString(s, type) {
      const d = new XmlDOMParser({ onError: () => {} }).parseFromString(s, type);
      d.querySelector = () => null;
      return d;
    }
  };
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
  pdfx = await server.ssrLoadModule('/src/features/exams/parsers/pdfExtractor.js');
  docx = await server.ssrLoadModule('/src/features/exams/parsers/docxExtractor.js');
  profile = await server.ssrLoadModule('/src/features/exams/parsers/inputProfile.js');
  review = await server.ssrLoadModule('/src/features/exams/utils/codeReview.js');
  parser = await server.ssrLoadModule('/src/features/exams/parsers/structureDetector.js');
});
after(() => server?.close());

/** A pdf.js document stand-in: pages of { str, x, y } text items. */
const fakePdf = (pages, width = 600) => ({
  numPages: pages.length,
  async getPage(n) {
    return {
      async getOperatorList() {},
      commonObjs: { has: () => false },
      getViewport: () => ({ width }),
      async getTextContent() {
        return { items: pages[n - 1].map(([str, x, y]) => ({ str, transform: [1, 0, 0, 10, x, y], width: str.length * 5, height: 10, fontName: 'f' })) };
      },
    };
  },
});
const plainLines = (html) => html.split('\n').map((l) => l.replace(/<[^>]+>/g, ''));

test('a PDF without a text layer is reported as a scan, with a message the teacher can act on', async () => {
  await assert.rejects(pdfx.extractPdfToHtml(fakePdf([[], [[' ', 10, 700]]])), (e) => profile.isImportProblem(e, 'pdf-scan') && /ảnh scan/.test(e.message));
  const report = {};
  await pdfx.extractPdfToHtml(fakePdf([[['Câu 1. Một cộng một bằng mấy?', 50, 700]], []]), report);
  assert.deepEqual(report.profile, { kind: 'pdf-text', textPages: 1, totalPages: 2, scannedPages: [2] });
});

test('a two-column PDF page is read column by column', async () => {
  const left = ['Câu 1. Trái một', 'A. 1', 'B. 2', 'Câu 2. Trái hai', 'A. 3', 'B. 4'];
  const right = ['Câu 3. Phải một', 'A. 5', 'B. 6', 'Câu 4. Phải hai', 'A. 7', 'B. 8'];
  const items = left.flatMap((s, i) => [[s, 40, 700 - i * 20], [right[i], 340, 700 - i * 20]]);
  assert.deepEqual(plainLines(await pdfx.extractPdfToHtml(fakePdf([items]))), [...left, ...right]);
  // One column (lines span the page) keeps the stream order.
  const wide = [['Câu 1. Một dòng rất dài chạy hết chiều ngang của trang giấy này', 40, 700], ['A. 1', 40, 680]];
  assert.deepEqual(plainLines(await pdfx.extractPdfToHtml(fakePdf([wide]))), ['Câu 1. Một dòng rất dài chạy hết chiều ngang của trang giấy này', 'A. 1']);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const cell = (inner) => `<w:tc><w:tcPr/>${inner}</w:tc>`;
async function makeDocx(bodyXml) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${bodyXml}</w:body></w:document>`);
  return zip.generateAsync({ type: 'arraybuffer' });
}

test('Word tables: short rows stay rows (answer keys), real content is read cell by cell', async () => {
  const key = `<w:tbl><w:tr>${['1', '2', '3'].map((t) => cell(para(t))).join('')}</w:tr><w:tr>${['B', 'C', 'A'].map((t) => cell(para(t))).join('')}</w:tr></w:tbl>`;
  const long = `<w:tbl><w:tr>${cell(para('Câu 1. Một câu hỏi khá dài nằm trong ô bảng của đề') + para('A. 1'))}${cell(para('Câu 2. Câu khác'))}</w:tr></w:tbl>`;
  const html = await docx.extractDocxToHtml(await makeDocx(key + long));
  assert.deepEqual(plainLines(html), ['1 | 2 | 3', 'B | C | A', 'Câu 1. Một câu hỏi khá dài nằm trong ô bảng của đề', 'A. 1', 'Câu 2. Câu khác']);
  const entries = parser.findAnswerKeyEntries('1 | 2 | 3\nB | C | A').map((e) => [e.num, e.letters.join()]);
  assert.deepEqual(entries, [[1, 'B'], [2, 'C'], [3, 'A']]);
});

test('Word text boxes are read once, without the Fallback copy', async () => {
  const box = (text) => `<w:txbxContent>${para(text)}</w:txbxContent>`;
  const shape = `<w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice><w:drawing>${box('Câu 1. Trong hộp?')}</w:drawing></mc:Choice><mc:Fallback><w:pict>${box('Câu 1. Trong hộp?')}</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
  const html = await docx.extractDocxToHtml(await makeDocx(para('Đề') + shape));
  assert.deepEqual(plainLines(html).filter((l) => l.trim()), ['Đề', 'Câu 1. Trong hộp?']);
});

test('empty Word files, legacy .doc and unknown formats get their own message', async () => {
  await assert.rejects(docx.extractDocxToHtml(await makeDocx(para(' '))), (e) => profile.isImportProblem(e, 'empty'));
  assert.throws(() => profile.profileFromFileName('de-thi.doc'), (e) => profile.isImportProblem(e, 'doc-legacy') && /\.docx/.test(e.message));
  assert.throws(() => profile.profileFromFileName('de.xlsx'), (e) => profile.isImportProblem(e, 'unsupported'));
  assert.equal(profile.profileFromFileName('De.PDF'), 'pdf');
  assert.equal(profile.profileFromFileName('de.md'), 'txt');
});

test('preview: code, maths and lines to check are flagged; one click switches a stem', () => {
  const q = { content: 'Kết quả?<br>x = x + 1', options: ['$x^2$', '3'] };
  assert.deepEqual(review.reviewQuestionKinds(q), { code: false, math: true, ambiguous: ['x = x + 1'] });
  const asCode = review.stemToCode(q.content);
  assert.equal(asCode, 'Kết quả?<br><code class="rt-block">x = x + 1</code>');
  assert.equal(review.stemHasCode(asCode), true);
  assert.equal(review.stemToText(asCode), q.content);
  assert.equal(review.stemToCode('Đoạn code:<br>a = 1<br>b = a &lt; 2<br>Giải thích ở dưới'), 'Đoạn code:<br><code class="rt-block">a = 1\nb = a &lt; 2</code><br>Giải thích ở dưới');
  assert.equal(review.stemToText('Câu<br><code class="rt-block">a\n  b</code>'), 'Câu<br>a<br>  b');
  assert.deepEqual(review.reviewQuestionKinds({ content: 'Đoạn code<br><code class="rt-block">x = x + 1</code>', options: [] }), { code: true, math: false, ambiguous: [] });
});
