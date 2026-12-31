// Turns the file a user picked into a PDF, entirely in the browser: nothing is sent elsewhere.
// PDF is kept as is; pictures, text and Word (.docx) pages are drawn and packed with jsPDF.
import { pageSlices } from '../utils/pageSlices.js';

export const MAX_BYTES = 30 * 1024 * 1024;
const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
export const ACCEPT = ['pdf', 'docx', 'txt', 'md', ...PICTURES].map(ext => '.' + ext).join(',');
const MAX_PAGES = 120;
const PT_PER_PX = 0.75;
const A4 = { width: 595.28, height: 841.89 };

const white = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
};

/** An off-screen frame where scripts cannot run and the site's own styles do not apply. */
function sandbox() {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1400px;height:900px;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  doc.body.style.cssText = 'margin:0;background:#fff';
  return { doc, remove: () => frame.remove() };
}

/** Photograph one rendered sheet and cut it into pages. */
async function paginate(sheet, scale, addPage) {
  const { domToSvg } = await import('modern-screenshot');
  const style = sheet.ownerDocument.defaultView.getComputedStyle(sheet);
  const width = sheet.offsetWidth, height = sheet.scrollHeight;
  const pageHeight = parseFloat(style.minHeight) || width * A4.height / A4.width;
  const top = parseFloat(style.paddingTop) || 0, bottom = parseFloat(style.paddingBottom) || 0;
  const origin = sheet.getBoundingClientRect().top;
  const boundaries = Array.from(sheet.querySelectorAll('p:not(td p), li, tr, h1, h2, h3, h4, h5, h6, table, img'),
    node => node.getBoundingClientRect().bottom - origin);
  const slices = height <= pageHeight + 2 ? [[0, height]] : pageSlices({
    end: Math.max(0, ...boundaries) || height, first: pageHeight - bottom, limit: pageHeight - top - bottom, boundaries,
  });

  const image = new Image();
  image.src = await domToSvg(sheet, { width, height, backgroundColor: '#fff' });
  await image.decode();
  const ratio = image.naturalWidth / width;
  for (const [i, [from, to]] of slices.entries()) {
    const { canvas, context } = white(width * scale, pageHeight * scale);
    const tall = Math.min(to - from, pageHeight);
    context.drawImage(image, 0, from * ratio, image.naturalWidth, tall * ratio, 0, (i ? top : 0) * scale, canvas.width, tall * scale);
    await addPage(canvas, width * PT_PER_PX, pageHeight * PT_PER_PX);
  }
}

async function drawWord(file, scale, addPage) {
  const { renderAsync } = await import('docx-preview');
  const frame = sandbox();
  try {
    // altChunk is raw HTML inside a .docx: never rendered.
    await renderAsync(await file.arrayBuffer(), frame.doc.body, frame.doc.head,
      { inWrapper: false, ignoreLastRenderedPageBreak: false, useBase64URL: true, renderAltChunks: false });
    await Promise.all(Array.from(frame.doc.images, img => img.decode().catch(() => {})));
    const sheets = frame.doc.querySelectorAll('section.docx');
    if (!sheets.length) throw Error('empty');
    // docx-preview stacks an integral's limits over the sign; Word puts them beside it.
    for (const stack of frame.doc.querySelectorAll('munderover')) {
      if (stack.children.length !== 3 || !/^[\u222B-\u2233]$/.test(stack.firstElementChild.textContent)) continue;
      const beside = frame.doc.createElementNS(stack.namespaceURI, 'msubsup');
      beside.append(...stack.children);
      stack.replaceWith(beside);
    }
    for (const sheet of sheets) await paginate(sheet, scale, addPage);
  } finally { frame.remove(); }
}

async function drawText(file, scale, addPage) {
  const frame = sandbox();
  try {
    const sheet = frame.doc.createElement('div');
    sheet.style.cssText = 'box-sizing:border-box;width:794px;min-height:1123px;padding:76px;font:16px/1.5 "Times New Roman",serif;color:#000;white-space:pre-wrap;overflow-wrap:anywhere';
    for (const line of (await file.text()).replace(/\r\n?/g, '\n').split('\n')) {
      const p = frame.doc.createElement('p');
      p.style.cssText = 'margin:0;min-height:24px';
      p.textContent = line;
      sheet.append(p);
    }
    frame.doc.body.append(sheet);
    await paginate(sheet, scale, addPage);
  } finally { frame.remove(); }
}

async function drawPicture(file, scale, addPage) {
  const bitmap = await createImageBitmap(file);
  const landscape = bitmap.width > bitmap.height;
  const page = landscape ? { width: A4.height, height: A4.width } : A4;
  const px = scale * 1.6;
  const { canvas, context } = white(page.width * px, page.height * px);
  const margin = 24 * px;
  const fit = Math.min((canvas.width - 2 * margin) / bitmap.width, (canvas.height - 2 * margin) / bitmap.height);
  const width = bitmap.width * fit, height = bitmap.height * fit;
  context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  bitmap.close();
  await addPage(canvas, page.width, page.height);
}

async function pack(draw, quality, onPage) {
  const { jsPDF } = await import('jspdf');
  let pdf = null, count = 0;
  await draw(async (canvas, width, height) => {
    if (++count > MAX_PAGES) throw new Error(`File dài quá ${MAX_PAGES} trang. Hãy lưu thành PDF rồi đăng.`);
    const orientation = width > height ? 'l' : 'p';
    if (!pdf) pdf = new jsPDF({ unit: 'pt', format: [width, height], orientation, compress: true });
    else pdf.addPage([width, height], orientation);
    pdf.addImage(canvas.toDataURL('image/jpeg', quality), 'JPEG', 0, 0, width, height, undefined, 'FAST');
    canvas.width = canvas.height = 0; // free the memory before the next page
    onPage?.(count);
  });
  return new Uint8Array(pdf.output('arraybuffer'));
}

/**
 * Puts the page list of a large PDF in one place at its end. Most programs scatter it through the
 * file, and then a reader has to fetch everything before it can show page one.
 */
async function gather(bytes) {
  if (bytes.length < 1000000) return bytes; // travels in one or two parts anyway
  try {
    // A rewritten file would no longer match its digital signature.
    if (new TextDecoder('latin1').decode(bytes).includes('/ByteRange')) return bytes;
    const { PDFDocument, ParseSpeeds } = await import('pdf-lib');
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: ParseSpeeds.Fast });
    const result = await pdf.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    return result.length <= MAX_BYTES ? result : bytes;
  } catch { return bytes; } // locked or unusual files stay as they are: they open, only later
}

/** The PDF bytes for `file`. Throws an Error with a message fit to show the user. */
export async function toPdf(file, onPage) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (file.size > MAX_BYTES) throw new Error('File quá lớn (tối đa 30 MB).');
  if (extension === 'pdf') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('File này không phải PDF hợp lệ.');
    return gather(bytes);
  }
  const draw = extension === 'docx' ? drawWord : ['txt', 'md'].includes(extension) ? drawText : PICTURES.includes(extension) ? drawPicture : null;
  if (!draw) throw new Error('Chưa chuyển được loại file này. Hãy lưu thành PDF rồi đăng.');
  // A second, lighter pass when the first one is over the size limit.
  for (const [scale, quality] of [[1.7, 0.85], [1.2, 0.65]]) {
    let bytes;
    try { bytes = await pack(add => draw(file, scale, add), quality, onPage); }
    catch (error) {
      if (error.message?.startsWith('File dài')) throw error;
      console.error(error);
      throw new Error('Không đọc được file này. Hãy lưu thành PDF rồi đăng.', { cause: error });
    }
    if (bytes.length <= MAX_BYTES) return gather(bytes);
  }
  throw new Error('Bản PDF vẫn lớn hơn 30 MB. Hãy chia nhỏ tài liệu.');
}
