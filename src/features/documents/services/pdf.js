// Drawing PDF pages: the cover of a card and the reader.
export async function openPdf(bytes) {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // pdf.js takes the buffer over, so it gets a copy. Uploaded files are untrusted: no eval.
  return pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
}

export async function drawPage(pdf, number, width, canvas = document.createElement('canvas')) {
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}

/** First page as a small JPEG data URL, under the server's 60 000 character limit. */
export async function coverImage(pdf) {
  for (const [width, quality] of [[360, 0.75], [360, 0.5], [260, 0.45], [180, 0.4]]) {
    const url = (await drawPage(pdf, 1, width)).toDataURL('image/jpeg', quality);
    if (url.length <= 60000) return url;
  }
  throw new Error('Không tạo được ảnh bìa cho file này.');
}
