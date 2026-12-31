// Every kind of input file: scanned and two-column PDFs, Word tables and text boxes, legacy .doc,
// and the preview helpers that let a teacher fix a code ⇄ maths guess in one click.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { installMiniDom } from './helpers/miniDom.mjs';

const require = createRequire(import.meta.url);
const { DOMParser: XmlDOMParser } = require('@xmldom/xmldom');

let server, pdfx, docx, profile, review, parser, xlsx, questions, safety;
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
  installMiniDom();
  const HtmlParser = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString(s, type) {
      if (type === 'text/html') return new HtmlParser().parseFromString(s, type);
      const d = new XmlDOMParser({ onError: () => {} }).parseFromString(s, type);
      d.querySelector = () => null;
      return d;
    }
  };
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
  xlsx = await server.ssrLoadModule('/src/features/exams/parsers/xlsxExtractor.js');
  questions = await server.ssrLoadModule('/src/features/exams/parsers/questionParser.js');
  safety = await server.ssrLoadModule('/src/features/exams/utils/examSafety.js');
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

test('text PDF has three ordered columns, multi-page stem and no repeated margins', async()=>{
  const pages=[
    [['ĐỀ KIỂM TRA',30,790],['Câu 1. Đọc dữ liệu sau',20,701],['Trang 1/2',20,27]],
    [['ĐỀ KIỂM TRA',30,790],['và chọn số lớn nhất.',20,701],['A. 1',20,665],['B. 2',20,643],['Đáp án: B',20,621],['Trang 2/2',20,27]],
  ];
  const doc=fakePdf(pages),get=doc.getPage;
  doc.getPage=async n=>({...await get(n),getViewport:()=>({width:600,height:800})});
  const report={lines:[]};
  const html=await pdfx.extractPdfToHtml(doc,report);
  assert.doesNotMatch(html,/Trang|ĐỀ KIỂM TRA/);
  assert.equal(report.removedMargins,4);
  const parser=await server.ssrLoadModule('/src/features/exams/parsers/questionParser.js');
  const {mapSource}=await server.ssrLoadModule('/src/features/exams/parsers/documentLayout.js');
  const qs=parser.parseQuestionsFromHtml(html);
  assert.equal(qs.length,1);
  assert.match(qs[0].content,/chọn số/);
  assert.deepEqual(mapSource(report.lines,qs)[0].boxes.filter(b=>!b.field).map(b=>b.page),[1,2]);
  const cols=[1,2,3].map(i=>['Câu '+i+'. Đọc số','A. 1','B. 2','Đáp án: A']);
  const mixed=cols[0].flatMap((_,j)=>cols.map((c,i)=>[c[j],i*200+20,700-20*j]));
  assert.deepEqual(plainLines(await pdfx.extractPdfToHtml(fakePdf([mixed]))),cols.flat());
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
  assert.equal(profile.profileFromFileName('DE.XLSX'), 'xlsx');
  assert.throws(() => profile.profileFromFileName('de.xls'), (e) => profile.isImportProblem(e, 'unsupported'));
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

test('Excel sample imports as five gradable types without treating the title as a question', async () => {
  const data = readFileSync(new URL('../public/mau-de-thi.xlsx', import.meta.url));
  const qs = await xlsx.extractXlsxQuestions(data);
  assert.deepEqual(qs.map(q => q.type), ['single', 'multiple', 'multi_true_false', 'short_answer', 'essay']);
  assert.deepEqual(qs[0].options, ['30', '45', '60', '90']);
  assert.equal(qs[0].correctAnswer, 2);
  assert.deepEqual(qs[1].correctAnswer, [0, 2]);
  assert.deepEqual(qs[2].correctAnswer, [true, false, true, false]);
  assert.deepEqual(qs[3].acceptedAnswers, ['Hà Nội', 'Ha Noi']);
  assert.equal(qs[4].explanation, 'Có thể nêu hiện tượng héo lá.');
  safety.validateQuestions(qs);
  assert.equal(safety.scoreQuestion(qs[3], { value: 'Ha Noi' }), 1);
  await assert.rejects(xlsx.extractXlsxQuestions(new Uint8Array(10)), /bảng tính/);
});

test('Word sample imports as every question type, each with its key', async () => {
  const data = readFileSync(new URL('../public/mau-de-thi.docx', import.meta.url));
  const qs = questions.parseQuestionsFromHtml(await docx.extractDocxToHtml(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
  assert.deepEqual(qs.map(q => q.type), ['single', 'multiple', 'multi_true_false', 'short_answer', 'short_answer', 'dropdown', 'essay']);
  assert.equal(qs[0].correctAnswer, 2);
  assert.equal(qs[0].explanation, 'Mỗi giờ có 60 phút.');
  assert.deepEqual(qs[1].correctAnswer, [0, 2]);
  assert.deepEqual(qs[2].correctAnswer, [true, false, true, false]);
  assert.deepEqual(qs[3].acceptedAnswers, ['Hà Nội', 'Ha Noi']);
  assert.doesNotMatch(JSON.stringify(qs), /Loại:|MẪU ĐỀ THI/);
  safety.validateQuestions(qs);
});

test('Excel preserves sparse columns, multiline cells and visible sheet order', async () => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:r"><sheets><sheet name="A" r:id="a"/><sheet name="B" state="hidden" r:id="b"/><sheet name="C" r:id="c"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="a" Target="/xl/worksheets/a.xml"/><Relationship Id="c" Target="worksheets/c.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst><si><r><t>Câu </t></r><r><t>hỏi</t></r></si></sst>');
  const sheet = (value) => '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>A</t></is></c><c r="C1" t="inlineStr"><is><t>B</t></is></c><c r="E1" t="str"><v>Đáp án</v></c></row><row r="2"><c r="A2" t="str"><v>' + value + '</v></c><c r="B2"><v>2</v></c><c r="C2"><v>3</v></c><c r="E2" t="str"><v>B</v></c></row></sheetData></worksheet>';
  zip.file('xl/worksheets/a.xml', sheet('Dòng 1&#10;Câu 2. &lt;b&gt;'));
  zip.file('xl/worksheets/c.xml', sheet('Câu sau'));
  const qs = await xlsx.extractXlsxQuestions(await zip.generateAsync({ type: 'arraybuffer' }));
  assert.deepEqual(qs.map(q => q.content), ['Dòng 1<br>Câu 2. &lt;b&gt;', 'Câu sau']);
  assert.deepEqual(qs.map(q => q.correctAnswer), [1, 1]);
  zip.file('xl/worksheets/c.xml', sheet(''));
  await assert.rejects(xlsx.extractXlsxQuestions(await zip.generateAsync({ type: 'arraybuffer' })), /“C”, dòng 2/);
});

test('Word options in adjacent cells retain underlined answer letters', async () => {
  const marked = '<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B.</w:t></w:r><w:r><w:t xml:space="preserve"> Hà Nội</w:t></w:r></w:p>';
  const body = para('Câu 1. Thủ đô Việt Nam?') + '<w:tbl><w:tr>' + cell(para('A. Huế')) + cell(marked) + '</w:tr></w:tbl>';
  const [q] = questions.parseQuestionsFromHtml(await docx.extractDocxToHtml(await makeDocx(body)));
  assert.deepEqual(q.options, ['Huế', 'Hà Nội']);
  assert.equal(q.correctAnswer, 1);
});

async function styledWord(body, styles, numbering = '') {
  const zip = await JSZip.loadAsync(await makeDocx(body));
  zip.file('word/styles.xml', '<w:styles ' + W + '>' + styles + '</w:styles>');
  if (numbering) zip.file('word/numbering.xml', '<w:numbering ' + W + '>' + numbering + '</w:numbering>');
  return docx.extractDocxToHtml(await zip.generateAsync({ type: 'arraybuffer' }));
}

test('Word character style inheritance, explicit off and cycle-safe paragraph styles', async () => {
  const styles = [
    '<w:style w:styleId="Base"><w:rPr><w:u w:val="single"/></w:rPr></w:style>',
    '<w:style w:styleId="Answer"><w:basedOn w:val="Base"/></w:style>',
    '<w:style w:styleId="P"><w:basedOn w:val="Q"/><w:rPr><w:i/></w:rPr></w:style>',
    '<w:style w:styleId="Q"><w:basedOn w:val="P"/></w:style>',
  ].join('');
  const opt = (s, off) => '<w:p><w:r><w:rPr><w:rStyle w:val="Answer"/>' + (off ? '<w:u w:val="none"/>' : '') + '</w:rPr><w:t>' + s + '</w:t></w:r></w:p>';
  const html = await styledWord('<w:p><w:pPr><w:pStyle w:val="P"/></w:pPr><w:r><w:t>Câu 1. Chọn số chẵn?</w:t></w:r></w:p>' + opt('A. Một', true) + opt('B. Hai', false), styles);
  assert.match(html, /<i>Câu 1/);
  assert.doesNotMatch(html, /<u>A/);
  assert.match(html, /<u>B/);
  assert.equal(questions.parseQuestionsFromHtml(html)[0].correctAnswer, 1);
});

test('Word resolves linked numbering, restarts, replaced levels and styled paragraphs', async () => {
  const style = (id, num, level) => '<w:style w:styleId="' + id + '"><w:pPr><w:numPr><w:ilvl w:val="' + level + '"/><w:numId w:val="' + num + '"/></w:numPr></w:pPr></w:style>';
  const styles = style('ListBase', 2, 0) + style('Question', 3, 0) + style('Answer', 3, 1);
  const numbering = [
    '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="Câu %1."/></w:lvl>',
    '<w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl></w:abstractNum>',
    '<w:abstractNum w:abstractNumId="1"><w:numStyleLink w:val="ListBase"/></w:abstractNum>',
    '<w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>',
    '<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/></w:lvlOverride>',
    '<w:lvlOverride w:ilvl="1"><w:lvl w:ilvl="1"><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%2."/></w:lvl></w:lvlOverride></w:num>',
  ].join('');
  const entry = (id, s) => '<w:p><w:pPr><w:pStyle w:val="' + id + '"/></w:pPr><w:r><w:t>' + s + '</w:t></w:r></w:p>';
  const pair = entry('Answer', 'Một') + entry('Answer', 'Hai');
  const body = entry('Question', 'Chẵn?') + pair + entry('Question', 'Lẻ?') + pair + para('ĐÁP ÁN') + para('7-B 8-A');
  const html = await styledWord(body, styles, numbering);
  assert.deepEqual(plainLines(html).slice(0, 6), ['Câu 7. Chẵn?', 'A. Một', 'B. Hai', 'Câu 8. Lẻ?', 'A. Một', 'B. Hai']);
  const qs = questions.parseQuestionsFromHtml(html);
  assert.deepEqual(qs.map(q => q.correctAnswer), [1, 0]);
  safety.validateQuestions(qs);
});

test('LaTeX import keeps nested maths, multiple keys, true/false, short answers and solutions separate', async () => {
  const { extractTexQuestions } = await server.ssrLoadModule('/src/features/exams/parsers/texExtractor.js');
  assert.equal(profile.profileFromFileName('de.TEX'), 'tex');
  const qs = extractTexQuestions(new TextEncoder().encode(String.raw`\begin{ex}[Cấp độ 1] % comment
Giá trị của $\frac{1}{2} + \frac{1}{2}$?
\choice
{$\frac{1}{2}$}
{\True $1$}
{$2$}
{$3$}
\loigiai{Ta có $\frac{2}{2}=1$.}
\end{ex}
\begin{cau}
Xét các số.
\choiceTF{\True $1<2$}{$2=1$}{\True $3>2$}{$0=1$}
\end{cau}
\begin{bt}
Điền @blanks(3) vào chỗ trống.
\shortans[oly]{$3{,}14$}
\end{bt}
\begin{ex}
Chọn số chẵn.
\choice{\True $2$}{$3$}{\True $4$}{$5$}
\end{ex}
\begin{bt}
Chứng minh bất đẳng thức $x^2 \geq 0$.
\loigiai{Bình phương một số thực luôn không âm.}
\end{bt}`));
  assert.deepEqual(qs.map(q => q.type), ['single', 'multi_true_false', 'short_answer', 'multiple', 'essay']);
  assert.equal(qs[0].content, 'Giá trị của $\\frac{1}{2} + \\frac{1}{2}$?');
  assert.equal(qs[0].options[0], '$\\frac{1}{2}$');
  assert.equal(qs[0].explanation, 'Ta có $\\frac{2}{2}=1$.');
  assert.equal(qs[0].correctAnswer, 1);
  assert.deepEqual(qs[1].correctAnswer, [true, false, true, false]);
  assert.equal(qs[2].content, 'Điền ……… vào chỗ trống.');
  assert.deepEqual(qs[2].acceptedAnswers, ['3,14']);
  assert.deepEqual(qs[3].correctAnswer, [0, 2]);
  assert.ok(!qs[4].content.includes(qs[4].explanation));
  safety.validateQuestions(qs);
});

test('LaTeX never assumes an unmarked key and reports invalid blocks and external figures', async () => {
  const { extractTexQuestions } = await server.ssrLoadModule('/src/features/exams/parsers/texExtractor.js');
  const report = {};
  const parse = text => extractTexQuestions(new TextEncoder().encode(text), report);
  assert.throws(() => parse('\\begin{ex} Hỏi? \\end{bt}'), /Câu 1/);
  assert.throws(() => parse('\\begin{cau} Hỏi? \\choice{A}{B\\end{cau}'), /Thiếu dấu/);
  const [q] = parse('\\begin{ex} Hỏi? \\includegraphics{test.png} \\choice{1}{2}\\end{ex}');
  assert.equal(q.correctAnswer, -1);
  assert.match(q.content, /Cần chèn hình/);
  assert.match(report.warning, /TikZ/);
});

test('Word reads MathML inside a run, prefers OMML over bitmap fallback and uses a displayable image only once', async () => {
  const zip = new JSZip();
  const namespaces = W + ' xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="urn:relationships" xmlns:a="urn:drawing"';
  const drawing = id => '<w:drawing><a:blip r:embed="' + id + '"/></w:drawing>';
  const alt = (choice, fallback) => '<mc:AlternateContent><mc:Choice>' + choice + '</mc:Choice><mc:Fallback>' + fallback + '</mc:Fallback></mc:AlternateContent>';
  const math = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mn>1</mn><mn>2</mn></mfrac></math>';
  const omml = '<m:oMath><m:r><m:t>42</m:t></m:r></m:oMath>';
  const body = '<w:p><w:r><w:t>Câu 1. Chọn phân số</w:t>' + alt(drawing('wmf'), drawing('png')) + '</w:r></w:p>' +
    '<w:p><w:r><w:t>A.</w:t>' + alt(math, drawing('wmf')) + '</w:r></w:p>' +
    '<w:p><w:r><w:t>B.</w:t></w:r>' + alt(omml, drawing('png')) + '</w:p>' + para('Đáp án: A');
  zip.file('word/document.xml', '<w:document ' + namespaces + '><w:body>' + body + '</w:body></w:document>');
  zip.file('word/_rels/document.xml.rels', '<Relationships><Relationship Id="wmf" Target="media/a.wmf"/><Relationship Id="png" Target="media/b%201.png"/></Relationships>');
  zip.file('word/media/a.wmf', Buffer.from([1, 2, 3]));
  zip.file('word/media/b 1.png', Buffer.from([4, 5, 6]));
  const html = await docx.extractDocxToHtml(await zip.generateAsync({type:'arraybuffer'}));
  assert.equal(html.match(/\[IMG:/g)?.length, 1);
  assert.ok(!html.includes('wmf'));
  const [q] = questions.parseQuestionsFromHtml(html);
  assert.ok(q.content.includes('[IMG: data:image/png;base64,BAUG]'));
  assert.deepEqual(q.options.map(v => v.trim()), ['$\\frac{1}{2}$', '$42$']);
  assert.equal(q.correctAnswer, 0);
});

test('a coloured Word option identifies an answer without exposing the colour in the option', async () => {
  const body = para('Câu 1. Một cộng một?') + para('A. 1') +
    '<w:p><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>B. 2</w:t></w:r></w:p>' + para('C. 3');
  const [q] = questions.parseQuestionsFromHtml(await docx.extractDocxToHtml(await makeDocx(body)));
  assert.equal(q.correctAnswer, 1);
  assert.ok(!q.options[1].includes('FF0000'));
});

test('table keys, starred inline options and a shared passage with image survive shuffling', () => {
  const p = lines => questions.parseQuestionsFromHtml(lines.map(v => '<p>' + v + '</p>').join(''));
  const qs = p(['Câu hỏi chùm 1. Dùng hình sau cho câu 1 đến câu 2.', '[IMG: data:image/png;base64,BAUG]',
    'Câu 1. Hỏi gì?', 'A.1 *B.2 C.3', 'Câu 2. Chọn hình?', 'A.', '[IMG: data:image/png;base64,AAAA]', 'B. Không có',
    'Câu 3. Khác?', 'A. Đỏ B. Cam', 'HẾT', 'Câu | 1 | 2 | 3', 'Chọn | B | A | B']);
  assert.deepEqual(qs.map(q => q.correctAnswer), [1, 0, 1]);
  assert.deepEqual(qs.map(q => q.content.includes('BAUG')), [true, true, false]);
  assert.ok(qs[1].options[0].includes('[IMG: data:image/png;base64,AAAA]'));
  assert.deepEqual(qs[0].options.map(o => o.trim()), ['1','2','3']);
  assert.equal(p(['Câu 1. Hỏi?', 'A.1 *B.2 C.3'])[0].correctAnswer, 1);
  safety.validateQuestions(qs);
});

test('Word Đúng/Sai grid keeps statements separate from ticks, including an ambiguous row', async () => {
  const grid = rows => '<w:tbl>' + rows.map(row => '<w:tr>' + row.map(v => '<w:tc>' + para(v) + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>';
  const rows = [['Mệnh đề', 'Đúng', 'Sai'], ['Một', '✓', ''], ['Hai', '', 'x'], ['Ba', 'x', ''], ['Bốn', '', '✔']];
  const readGrid = async report => {
    const body = para('Câu 1. Xác định tính đúng sai.') + grid(rows);
    const html = await docx.extractDocxToHtml(await makeDocx(body), report);
    const [q] = questions.parseQuestionsFromHtml(html);
    assert.equal(q.type, 'multi_true_false', html);
    assert.deepEqual(q.options.map(v => v.trim()), ['Một', 'Hai', 'Ba', 'Bốn']);
    return q.correctAnswer;
  };
  assert.deepEqual(await readGrid({}), [true, false, true, false]);
  rows[2][1] = 'x';
  const report = {};
  assert.deepEqual(await readGrid(report), [true, null, true, false]);
  assert.match(report.warning, /kiểm tra đáp án/);
  rows[1][1] = rows[3][1] = '';
  assert.deepEqual(await readGrid({}), [null, null, null, false]);
});

test('whole-option answer formatting does not disclose the key to students', () => {
  const [q] = questions.parseQuestionsFromHtml('<p>Câu 1. Chọn số.</p><p>A. Một <u>chữ</u></p><p><u>B. Hai</u></p>');
  assert.equal(q.correctAnswer, 1);
  assert.equal(q.options[1].trim(), 'Hai');
  assert.ok(q.options[0].includes('<u>chữ</u>'));
});

test('MathType OLE stream imports as editable nested LaTeX, with previews for unsupported versions', async () => {
  const { default: CFB } = await import('cfb');
  const { default: katex } = await import('katex');
  const ch = s => [...s].flatMap(x => [2, 0, 131, x.charCodeAt(0) & 255, x.charCodeAt(0) >> 8]);
  const line = (...values) => [1, 0, ...values.flat(), 0];
  const tmpl = (id, ...slots) => [3, 0, id, 0, 0, ...slots.flat(), 0];
  const square = [...ch('x'), ...tmpl(28, [1,1], line(ch('2')))];
  const radical = tmpl(10, line(square, ch('+1')), [1,1]);
  const ratio = tmpl(11, line(radical), line(ch('2')));
  const matrix = [5,0,0,0,0,2,2,0,0, ...'1234'.split('').flatMap(n => line(ch(n))), 0];
  const sum = tmpl(16, line(ch('i')), line(ch('n')), line(ch('i=1')), ch('∑'));
  const native = expr => {
    const mtef = [5,1,0,6,0,68,83,77,84,54,0,0,19,65,0,17,1,65,0,18,0,1,0x21,0xf0,0,1,1,0,10,...line(expr),0];
    const header = Buffer.alloc(28);
    header.writeUInt16LE(28);
    header.writeUInt32LE(mtef.length, 8);
    const ole = CFB.utils.cfb_new();
    CFB.utils.cfb_add(ole, 'Equation Native', Buffer.concat([header, Buffer.from(mtef)]));
    return CFB.write(ole, {type:'buffer'});
  };
  const zip = new JSZip();
  const objects = [native(ratio), native(matrix), native(sum), Buffer.from([1,2,3])];
  objects.forEach((buf,i) => zip.file('word/embeddings/o' + i + '.bin', buf));
  const object = (label,i) => '<w:p><w:r><w:t>' + label + '</w:t><w:object><v:imagedata r:id="preview"/><o:OLEObject ProgID="Equation.DSMT4" r:id="r' + i + '"/></w:object></w:r></w:p>';
  const body = object('Câu 1. Tính ',0) + object('A. ',1) + object('B. ',2) + object('C. ',3) + para('Đáp án: A');
  zip.file('word/document.xml', '<w:document ' + W + ' xmlns:v="urn:schemas-microsoft-com:vml" xmlns:r="urn:relationships" xmlns:o="urn:schemas-microsoft-com:office:office"><w:body>' + body + '</w:body></w:document>');
  zip.file('word/media/preview.png', Buffer.from([4,5,6]));
  zip.file('word/_rels/document.xml.rels', '<Relationships><Relationship Id="preview" Target="media/preview.png"/>' + objects.map((_,i) => '<Relationship Id="r' + i + '" Target="embeddings/o' + i + '.bin"/>').join('') + '</Relationships>');
  const report = {};
  const html = await docx.extractDocxToHtml(await zip.generateAsync({type:'arraybuffer'}), report);
  assert.equal(report.mathTypeCount, 3, JSON.stringify(report) + html);
  assert.equal(report.mathTypeFallback, 1);
  assert.equal(html.match(/\[IMG:/g)?.length, 1);
  const [q] = questions.parseQuestionsFromHtml(html);
  assert.ok(q.content.includes('$\\frac{\\sqrt{x^{2}+1}}{2}$'), q.content);
  assert.ok(q.options[0].includes('\\begin{matrix}1 &amp; 2 \\\\ 3 &amp; 4\\end{matrix}') || q.options[0].includes('\\begin{matrix}1 & 2 \\\\ 3 & 4\\end{matrix}'), q.options[0]);
  assert.ok(q.options[1].includes('\\sum_{i=1}^{n} i'), q.options[1]);
  assert.ok(q.options[2].includes('[IMG: data:image/png'));
  for (const part of [q.content,...q.options.slice(0,2)]) katex.renderToString(part.split('$')[1].replaceAll('&amp;', '&'), {throwOnError:true});
  const {decodeMtef} = await server.ssrLoadModule('/src/shared/math/mtef.js');
  assert.throws(() => decodeMtef([3,1,0,0,0,0,0,0]));
  assert.throws(() => decodeMtef([5,1,0,0,0,0,0,1,0,3]));
});

test('OCR replaces only scanned pages, keeping selectable text and order across pages', async () => {
  const page = num => ['Câu ' + num + '. Chọn số chẵn.', 'A. 3', 'B. 4', 'Đáp án: B'].map((s,i) => [s, 30, 700-i*18]);
  const calls = [];
  const html = await pdfx.extractPdfToHtml(fakePdf([page(1), [['Trang 2',10,10]], page(3)]), {}, null, async (_page,n,total) => {
    calls.push([n,total]);
    return '<p>Câu 2. Chọn số lẻ.</p><p>A. 1</p><p>B. 2</p><p>Đáp án: A</p>';
  });
  assert.deepEqual(calls, [[2,3]]);
  assert.deepEqual(questions.parseQuestionsFromHtml(html).map(q => [q.num, q.correctAnswer]), [[1,1],[2,0],[3,1]]);
  assert.ok(!html.includes('Trang 2'));
});

test('review geometry separates choices, excludes answer lines and follows continued questions across pages', async () => {
  const {mapSource, dragBox} = await server.ssrLoadModule('/src/features/exams/parsers/documentLayout.js');
  const row = (text, page, top) => ({text,page,top,bottom:top+.02, parts:[{x:.1,right:.9,offset:0,end:text.length}]});
  const lines = [row('Câu 1. Chọn phương án',1,.1),row('Phần tiếp của câu hỏi',2,.05),
    row('A. Mùa xuân B. Mùa thu',2,.12),row('Đáp án: B',2,.16),row('Lời giải: bí mật',2,.2),
    row('Câu 2. Tính 5 + 3',2,.25),row('A. 8',2,.30),row('B. 9 Đáp án: A',2,.35)];
  const q = num => ({num, content:'Đề', options:['a','b']});
  const entries = mapSource(lines,[q(1),q(2)]);
  assert.deepEqual(entries[0].boxes.map(b => [b.page,b.field]),[[1,0],[2,0],[2,1],[2,2]]);
  assert.equal(entries[1].anchor,5);
  assert.ok(entries[0].boxes.every(b => b.y + b.h < .16));
  const [,,a,b] = entries[0].boxes;
  assert.ok(a.x+a.w < b.x);
  assert.ok(entries[1].boxes.at(-1).x + entries[1].boxes.at(-1).w < .49);
  const moved = dragBox(a,'move',2,-1);
  assert.equal(moved.y,0);
  assert.equal(moved.x+moved.w,1);
  const resized = dragBox(b,'se',.02,.03);
  assert.ok(resized.w > b.w && resized.h > b.h);
  assert.equal(resized.field,2);
});

test('Word review reports a conflict between the explicit key and the marked option', () => {
  const report = {};
  const [q] = questions.parseQuestionsFromHtml('<p>Câu 7. Hỏi?</p><p><u>A.</u> Một</p><p>B. Hai</p><p>Đáp án: B</p>', report);
  assert.deepEqual(report.conflicts, [7]);
  assert.equal(q.correctAnswer, 1);
});

test('phase 8 keeps two columns in each section and joins explicit continuations',async()=>{
  const section=(n,y)=>[['PHẦN '+n+'. '+ 'TRẮC NGHIỆM '.repeat(6),20,y],
    ...['Câu N. Chọn một đáp án','A. a','B. b','Đáp án: A'].flatMap((s,i)=>
      [0,1].map(side=>[s.replace('N.',(n*2-1+side)+'.'),20+300*side,y-25*(i+1)]))];
  const pdf=fakePdf([[...section(1,750),...section(2,450)]]);
  const html=await pdfx.extractPdfToHtml(pdf);
  assert.deepEqual(questions.parseQuestionsFromHtml(html).map(q=>q.num),[1,2,3,4]);
  const doc=fakePdf([[['Câu 1. Tính tích phân sau đây',10,700]],
    [['Câu 1 (tiếp theo)',15,750],['trên miền D.',15,700],['A. 1',15,650],['B. 2',15,600]]]);
  const get=doc.getPage;
  doc.getPage=async n=>({...await get(n),getViewport:()=>({width:600,height:800})});
  const rows=questions.parseQuestionsFromHtml(await pdfx.extractPdfToHtml(doc));
  assert.equal(rows.length,1);
  assert.doesNotMatch(rows[0].content,/tiếp theo/);
  assert.match(rows[0].content,/miền D/);
});
