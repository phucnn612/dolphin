// Drawing PDF pages: the cover of a card and the reader.
async function library() {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

export async function openPdf(bytes) {
  // pdf.js takes the buffer over, so it gets a copy. Uploaded files are untrusted: no eval.
  return (await library()).getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
}

/**
 * Opens a PDF of which only some parts are here: pdf.js asks for the bytes of the page being drawn.
 * `onError` hears about a failed read; `retry` repeats what failed.
 */
export function openParts(parts, onError) {
  let task = null, closed = false, failed = [];
  const attempt = async run => {
    try { await run(); } catch (error) {
      if (closed) return;
      failed.push(run);
      onError(error);
    }
  };
  const opened = new Promise((resolve, reject) => {
    attempt(async () => {
      const [pdfjs, { first, length }] = await Promise.all([library(), parts.ends()]);
      if (closed) return;
      const range = new pdfjs.PDFDataRangeTransport(length, first.slice());
      range.requestDataRange = (begin, end) => attempt(async () => {
        const bytes = await parts.read(begin, end);
        if (!closed) range.onDataRange(begin, bytes);
      });
      task = pdfjs.getDocument({ range, disableStream: true, disableAutoFetch: true, isEvalSupported: false });
      task.promise.then(resolve, reject);
    });
  });
  return {
    opened,
    retry() { const again = failed; failed = []; again.forEach(attempt); },
    close() { closed = true; parts.close(); task?.destroy(); },
  };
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
