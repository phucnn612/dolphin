import { container, documentXml, esc, ns, pictureRun, rels } from './examExports.js';
import { toWordMath } from './wordMath.js';
import { tokenizeMath, normalizeUnicodeToLatex, normalizeWordMangledMath } from '../../../shared/math/mathUtils.js';
import { decodeTextEntities, isRichHtml } from '../../../shared/utils/richText.js';

const TAG = /<(\/?)(b|strong|i|em|u|s|sub|sup|mark|code|pre|br|p|div|span)\b([^>]*)>/gi;

/** Question content → pieces of text with their formatting, and { br } line breaks. */
function segments(content) {
  if (!isRichHtml(content)) return [{ text: content }];
  const out = [], style = { b: 0, i: 0, u: 0, s: 0, sub: 0, sup: 0, mark: 0, code: 0 }, codes = [];
  let at = 0, lineStart = true, skipBreak = false;
  const push = raw => {
    if (!raw) return;
    const text = decodeTextEntities(raw);
    out.push({ text, ...Object.fromEntries(Object.entries(style).filter(([, n]) => n > 0).map(([k]) => [k, true])) });
    lineStart = text.endsWith('\n'); skipBreak = false;
  };
  const newLine = () => { if (!lineStart) { out.push({ br: true }); lineStart = true; } };
  for (const match of content.matchAll(TAG)) {
    push(content.slice(at, match.index));
    at = match.index + match[0].length;
    const [, closing, raw, attributes] = match;
    const name = { strong: 'b', em: 'i', div: 'p' }[raw.toLowerCase()] || raw.toLowerCase();
    if (name === 'br') {
      // The break that follows a code block is already made by the block itself.
      if (skipBreak) skipBreak = false; else { out.push({ br: true }); lineStart = true; }
    } else if (name === 'p') newLine();
    else if (name === 'code' || name === 'pre') {
      if (!closing) {
        const block = name === 'pre' || /rt-block/.test(attributes);
        codes.push(block);
        if (block) newLine();
        style.code++;
      } else {
        style.code--;
        if (codes.pop()) { newLine(); skipBreak = true; }
      }
    } else if (name in style) style[name] += closing ? -1 : 1;
  }
  push(content.slice(at));
  while (out.at(-1)?.br) out.pop();
  return out;
}

const properties = f => {
  const xml = (f.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') +
    (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '') +
    (f.color ? '<w:color w:val="' + f.color + '"/>' : '') + (f.size ? '<w:sz w:val="' + f.size + '"/>' : f.code ? '<w:sz w:val="22"/>' : '') +
    (f.mark ? '<w:highlight w:val="yellow"/>' : '') + (f.u ? '<w:u w:val="single"/>' : '') +
    (f.sub ? '<w:vertAlign w:val="subscript"/>' : f.sup ? '<w:vertAlign w:val="superscript"/>' : '');
  return xml ? '<w:rPr>' + xml + '</w:rPr>' : '';
};
const BREAK = '<w:r><w:br/></w:r>';
const textRun = (text, format = {}) => String(text).split('\n')
  .map(line => (line ? '<w:r>' + properties(format) + '<w:t xml:space="preserve">' + esc(line.replace(/\t/g, '    ')) + '</w:t></w:r>' : ''))
  .join(BREAK);

async function contentRuns(zip, pictures, content, format = {}) {
  let runs = '';
  for (const segment of segments(String(content ?? ''))) {
    if (segment.br) { runs += BREAK; continue; }
    const style = { ...format, ...segment };
    if (segment.code) { // code is never read as maths
      for (const part of segment.text.split(/(\[IMG:[^\]]*\])/)) {
        runs += part.startsWith('[IMG:') ? await picture(zip, pictures, part.slice(5, -1).trim()) : textRun(part, style);
      }
      continue;
    }
    // The same reading of maths and pictures as on screen.
    for (const token of tokenizeMath(normalizeUnicodeToLatex(normalizeWordMangledMath(segment.text)))) {
      if (token.type === 'text') runs += textRun(token.content, style);
      else if (token.type === 'image') runs += await picture(zip, pictures, token.content);
      else runs += toWordMath('$' + token.content + '$') || textRun(token.content, style);
    }
  }
  return runs;
}

async function picture(zip, pictures, data) {
  try { return await pictureRun(zip, pictures, data); }
  catch { return textRun('[Hình không đọc được]', { i: true }); }
}

const paragraph = (runs, { indent = 0, before = 0, after = 60, center = false, keepNext = false, rule = false } = {}) =>
  '<w:p><w:pPr>' + (keepNext ? '<w:keepNext/>' : '') +
  (rule ? '<w:pBdr><w:top w:val="single" w:sz="4" w:space="8" w:color="BFBFBF"/></w:pBdr>' : '') +
  '<w:spacing w:before="' + before + '" w:after="' + after + '"/>' + (indent ? '<w:ind w:left="' + indent + '"/>' : '') +
  (center ? '<w:jc w:val="center"/>' : '') + '</w:pPr>' + runs + '</w:p>';

const styles = '<w:styles xmlns:w="' + ns + 'wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>' +
  '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>' +
  '<w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>';

/** A4 Word file of the questions answered wrongly. `items` come from wrongAnswerItems(). */
export async function wrongAnswersDocx({ title, student, score, note }, items) {
  const zip = container([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles']]);
  const pictures = [], out = [];
  const rich = (content, format) => contentRuns(zip, pictures, content, format);
  const skipped = items.filter(item => item.status === 'Chưa chọn').length;

  out.push(paragraph(textRun('CÁC CÂU LÀM SAI', { b: true, size: 30 }), { center: true }));
  out.push(paragraph(textRun(title, { b: true }), { center: true, after: 200 }));
  out.push(paragraph(textRun('Họ và tên: ', { b: true }) + textRun(student)));
  out.push(paragraph(textRun('Điểm: ', { b: true }) + textRun(score + ' / 10')));
  out.push(paragraph(textRun('Số câu chưa đúng: ', { b: true }) + textRun(items.length + (skipped ? ' (' + skipped + ' câu chưa chọn)' : '')), { after: note ? 60 : 200 }));
  if (note) out.push(paragraph(textRun(note, { i: true }), { after: 200 }));

  for (const item of items) {
    // A code listing or a picture that opens the question starts on its own line.
    const ownLine = /^\s*(?:<pre|<code class="rt-block"|\[IMG:)/.test(item.content) ? BREAK : '';
    out.push(paragraph(textRun('Câu ' + item.number + ' (' + item.status + '). ', { b: true }) + ownLine + await rich(item.content),
      { before: 200, after: 100, rule: true, keepNext: true }));
    if (item.choices) {
      out.push(paragraph(textRun('Các đáp án:', { i: true }), { indent: 397, keepNext: true }));
      for (const choice of item.choices) {
        out.push(paragraph(textRun(choice.label + ' ') + await rich(choice.text), { indent: 794, keepNext: true }));
      }
    }
    for (const line of item.lines) {
      out.push(paragraph(textRun(line.label + ' ') + await rich(line.text), { indent: 397, keepNext: true }));
      if (line.key !== undefined) {
        out.push(paragraph(textRun('Bạn chọn: ') + await rich(line.picked) + textRun('     Đáp án: ') + await rich(line.key, { b: true }),
          { indent: 794, keepNext: true }));
      }
    }
    if (item.key !== undefined) {
      out.push(paragraph(textRun('Bạn chọn: ') + await rich(item.picked), { before: 60, keepNext: true }));
      out.push(paragraph(textRun('Đáp án đúng: ') + await rich(item.key, { b: true })));
    }
    if (item.explanation.trim()) out.push(paragraph(textRun('Giải thích: ', { b: true, i: true }) + await rich(item.explanation), { before: 60 }));
  }

  zip.file('word/styles.xml', styles);
  // Pictures first: each picture run refers to rId1, rId2, … in the order it was added.
  zip.file('word/_rels/document.xml.rels', rels([...pictures, ['styles', 'styles.xml']]));
  zip.file('word/document.xml', documentXml(out.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
