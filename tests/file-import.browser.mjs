// Run with node tests/file-import.browser.mjs [absolute path to playwright]
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createServer } from 'vite';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.argv[2] || 'playwright');

// Mount the real teacher page without an account or any Firestore data.
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, watch: null },
  cacheDir: 'node_modules/.vite-file-test',
  optimizeDeps: {include: ['pdfjs-dist','tesseract.js','cfb','wmf-emf-renderer']},
  plugins: [{
    name: 'file-import-test',
    enforce: 'pre',
    resolveId(id,importer) {
      if(id==='firebase/firestore' && importer?.endsWith('TeacherDashboard.jsx')) return '\0draft-db';
    },
    load(id) {
      if(id==='\0draft-db')return 'export const collection=()=>({}),query=collection,where=collection,doc=collection,updateDoc=collection,getDocs=async()=>({docs:[],forEach:()=>{}});';
      if (id.replaceAll('\\','/').endsWith('/features/exams/services/importApi.js')) return `
        export const AI_MAX_BYTES=3000000;
        export async function classify(stems){return {levels:stems.map(()=>1)};}
        export async function extractDocument(blob,{mode}){
            const bmp=await createImageBitmap(blob);
            window.sentCrop={width:bmp.width,height:bmp.height,mode};
            bmp.close();
            if(mode==='layout')return {regions:[
              {kind:'stem',rect:[45,50,96,550],text:'Câu 1. Hai cộng hai?',confidence:92},
              {kind:'option',rect:[100,50,165,250],text:'A. 3',confidence:70},
              {kind:'option',rect:[175,50,245,250],text:'B. 4',confidence:85},
              {kind:'key',rect:[260,50,320,250],text:'B',confidence:92}
            ]};
            const text={math:'x^2',options:'A. Một\\nB. Hai\\nĐáp án: B',questions:'Câu 6. Test?\\nA. A\\nB. B\\nĐáp án: A'}[mode];
            return {text,warnings:['Kiểm tra ảnh']};
        }`;
    },
    configureServer(server) {
      server.middlewares.use('/__file-import', async (_req, res) => {
        const html = `<!doctype html><html><body><div id="root"></div><script type="module">
          import React from 'react';
          import '/src/app/styles/index.css';
          import 'katex/dist/katex.min.css';
          import { createRoot } from 'react-dom/client';
          import { MemoryRouter } from 'react-router-dom';
          import { AuthContext } from '/src/features/auth/context/AuthContext';
          import TeacherDashboard from '/src/features/exams/pages/TeacherDashboard.jsx';
          const h = React.createElement;
          createRoot(document.querySelector('#root')).render(h(MemoryRouter, {},
            h(AuthContext.Provider, {value:{currentUser:location.search.includes('draft')?{uid:location.search.includes('profiles')?'profile-user':'draft-user',displayName:'Test'}:null}}, h(TeacherDashboard))));
        </script></body></html>`;
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml('/__file-import', html));
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context=await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(80000);
  const errors = [];
  const ocrFiles = new Set();
  page.on('pageerror', err => { errors.push(err.message); console.error(err.message); });
  const base = server.resolvedUrls.local[0];
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  page.on('response', res => {if (res.ok() && res.url().includes('/ocr/')) ocrFiles.add(res.url().split('/ocr/')[1]);});
  await page.goto(base + '__file-import');
  const button = name => page.getByRole('button', { name });
  await button('Nhập tài liệu').click();
  const input = page.locator('input[multiple][accept*=".xlsx"]');
  const template = page.getByRole('link', {name:'Tải file Excel mẫu'});
  const data = await page.request.get(new URL(await template.getAttribute('href'), base).href, {maxRetries: 2});
  await input.setInputFiles({name:'de.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer:await data.body()});
  await page.getByText('Xem trước (5 câu nhận diện)').waitFor();
  await button('XÁC NHẬN THÊM 5 CÂU HỎI').click();
  await button('Nhập tài liệu').click();
  await input.setInputFiles({name:'thieu.txt', mimeType:'text/plain', buffer:Buffer.from('Câu 1. Chọn số chẵn?\nA. 1\nB. 2')});
  await button('Sửa câu đầu tiên').click();
  const choices = page.locator('#preview-editor input[type=radio]');
  assert.equal(await choices.count(), 2);
  assert.equal(await choices.first().isChecked(), false);
  await choices.last().check();
  await button('Xong').click();
  await button('XÁC NHẬN THÊM 1 CÂU HỎI').click();

  await button('Nhập tài liệu').click();
  await input.setInputFiles({name:'bang.txt', mimeType:'text/plain', buffer:Buffer.from('Câu 1. Số lẻ?\nA. 1 B. 2\nCâu 2. Số chẵn?\nA. 1 B. 2')});
  await page.getByText('Dán đáp án còn thiếu').click();
  await page.getByLabel('Bảng đáp án').fill('1-A 2-B');
  await button('Điền đáp án').click();
  await button('XÁC NHẬN THÊM 2 CÂU HỎI').click();

  await button('Nhập tài liệu').click();
  const tex = page.getByRole('link', {name:'Tải file LaTeX mẫu'});
  const texFile = await page.request.get(new URL(await tex.getAttribute('href'), base).href, {maxRetries: 2});
  await input.setInputFiles({name:'de.tex', mimeType:'application/x-tex', buffer:await texFile.body()});
  await page.getByText('Xem trước (5 câu nhận diện)').waitFor();
  await button('XÁC NHẬN THÊM 5 CÂU HỎI').click();

  await button('Nhập tài liệu').click();
  const zip = new JSZip();
  const word = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  zip.file('word/styles.xml', '<w:styles '+word+'><w:style w:styleId="Key"><w:rPr><w:u w:val="single"/></w:rPr></w:style></w:styles>');
  const cell = (text, mark) => '<w:tc><w:p><w:r>' + (mark ? '<w:rPr><w:rStyle w:val="Key"/></w:rPr>' : '') + '<w:t>' + text + '</w:t></w:r></w:p></w:tc>';
  const row = cell('A.') + cell('Huế') + cell('B.', true) + cell('Hà Nội');
  zip.file('word/document.xml', '<w:document '+word+'><w:body><w:p><w:r><w:t>Câu 1. Thủ đô Việt Nam?</w:t></w:r></w:p><w:tbl><w:tr>' + row + '</w:tr></w:tbl></w:body></w:document>');
  await input.setInputFiles({name:'de.docx', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer:await zip.generateAsync({type:'nodebuffer'})});
  await page.getByText('Xem trước (1 câu nhận diện)').waitFor();
  await button('Đối chiếu Word').click();
  await page.locator('.dr-word .dr-current').filter({hasText:'Thủ đô Việt Nam'}).waitFor({timeout:12000});
  await page.locator('.dr-dialog').getByRole('button',{name:'Hủy',exact:true}).click();
  await button('XÁC NHẬN THÊM 1 CÂU HỎI').click();

  const source = await browser.newPage();
  await source.setContent('<p>Question 1. Which is even?</p><p>A. 1</p><p>B. 2</p><p>Answer: B</p>');
  const pdf = await source.pdf();
  // Exercise PDF.js with an actual printed document. Block all external
  // requests and use distinct colours to check the crop and its question.
  await source.setContent(`<style>body{font:18px Arial} p{margin:12px} canvas{vertical-align:middle}</style>
    <p>Question 1. Which picture is red?</p>
    <p><canvas width="125" height="64"></canvas></p>
    <p>A. Blue</p>
    <p><u>B.</u> Red</p>
    <p>Question 2. Which picture is green?</p>
    <p>A. <canvas width="88" height="54"></canvas></p>
    <p>B. <canvas width="88" height="54"></canvas></p>
    <p>Answer: A</p>
    <p>Question 3. Evaluate x<sup>2</sup> for x = 3.</p>
    <p>A. 6</p><p>B. 9</p><p>Answer: B</p>
    <p>Question 4. How many sides?</p>
    <svg width="120" height="80"><path d="M5 75 L60 4 L115 75 Z" stroke="black" stroke-width="3" fill="orange"/></svg>
    <p>A. 3</p><p>B. 4</p><p>Answer: A</p>
    <p>Question 5. Evaluate <span style="vertical-align:middle;display:inline-block;text-align:center;font-size:14px;line-height:18px"><span style="display:block;border-bottom:2px solid black;width:22px">1</span><span style="display:block">2</span></span></p><p>A. 0.5</p><p>B. 1</p><p>Answer: A</p>`);
  await source.evaluate(() => document.querySelectorAll('canvas').forEach((c, i) => {
    const ctx = c.getContext('2d');
    ctx.fillStyle = ['red', 'green', 'blue'][i];
    ctx.fillRect(0, 0, c.width, c.height);
    const img = document.createElement('img');
    img.src = c.toDataURL();
    img.style.verticalAlign = 'middle';
    c.replaceWith(img);
  }));
  await source.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
  const illustrated = await source.pdf({printBackground:true});
  const result = await page.evaluate(async data => {
    const pdfjs = await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    const worker = await import('/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const {extractPdfToHtml} = await import('/src/features/exams/parsers/pdfExtractor.js');
    const {parseQuestionsFromHtml} = await import('/src/features/exams/parsers/questionParser.js');
    const pdf = await pdfjs.getDocument({data:Uint8Array.from(data)}).promise;
    const report = {};
    try {
      const html = await extractPdfToHtml(pdf, report, pdfjs.OPS);
      const qs = parseQuestionsFromHtml(html);
      const color = async s => {
        const img = new Image();
        const match = s.match(/\[IMG: (data:image\/[^\]]+)\]/);
        if (!match) return null;
        img.src = match[1];
        await img.decode();
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(img, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0,3);
      };
      return {report, html:html.replace(/\[IMG:[^\]]+\]/g,'[image]'), keys:qs.map(q=>q.correctAnswer),
        colors:await Promise.all([qs[0]?.content,...(qs[1]?.options || [])].map(s=>color(s || ''))),
        vector:qs[3]?.content.includes('[IMG:')};
    } finally { await pdf.destroy(); }
  }, [...illustrated]);
  assert.equal(result.report.imageCount, 4);
  assert.deepEqual(result.keys, [1, 0, 1, 0, 0]);
  assert.ok(result.html.includes("\\frac{1}{2}"));
  assert.deepEqual(result.colors, [[255,0,0],[0,128,0],[0,0,255]]);
  assert.match(result.html, /<sup>2<\/sup>/);
  assert.ok(result.vector);
  await source.setContent('<canvas width="1500" height="1900" style="width:750px;height:950px"></canvas>');
  await source.evaluate(() => {
    const c = document.querySelector('canvas');
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,c.width,c.height);
    ctx.font = '46px Arial';
    ctx.fillStyle = 'black';
    ['Câu 1. Chọn số lớn nhất trong các số sau.', 'A. 12', 'B. 32', 'C. 16', 'D. 20', 'Đáp án: B',
     'Câu 2. Tính x + 2 = 8', 'A. 5', 'B. 6', 'C. 7', 'D. 9', 'Đáp án: B']
      .forEach((s,i) => ctx.fillText(s,90,130+i*105));
  });
  const scan = await source.pdf({printBackground:true});
  await source.close();
  await button('Nhập tài liệu').click();
  await input.setInputFiles({ name:'de.pdf', mimeType:'application/pdf', buffer:pdf });
  await page.getByText('Xem trước (1 câu nhận diện)').waitFor();
  await button('XÁC NHẬN THÊM 1 CÂU HỎI').click();
  await button('Nhập tài liệu').click();
  await page.reload();
  await button('Nhập tài liệu').click();
  await input.setInputFiles({name:'hinh.pdf', mimeType:'application/pdf', buffer:illustrated});
  await page.getByText('Xem trước (5 câu nhận diện)').waitFor();
  await page.getByText(/Đã tách 4 hình từ PDF/).waitFor();
  await button('Đối chiếu câu 2').click();
  const dialog = page.getByRole('dialog',{name:'Đối chiếu đề'});
  const action = name => dialog.getByRole('button',{name,exact:true});
  await dialog.locator('.dr-paper canvas').waitFor({timeout:20000});
  assert.equal(await dialog.locator('.dr-box').count(), 3);
  await action('A').click();
  const readMode = async mode => {
    await dialog.getByLabel('Cách đọc vùng').selectOption(mode);
    await action('Đọc vùng bằng AI').click();
    await dialog.getByLabel('Kết quả đọc vùng').waitFor({timeout:15000});
  };
  await readMode('math');
  assert.ok(await dialog.evaluate(d => window.sentCrop.width < d.querySelector('.dr-paper canvas').width && window.sentCrop.mode==='math'));
  await action('Thay nội dung vùng').click();
  await readMode('options');
  await action('Thay phương án và đáp án').click();
  await dialog.getByLabel('Cách đọc vùng').waitFor({state:'hidden',timeout:5000});
  await action('Nội dung câu').click();
  await readMode('questions');
  await action('Thêm câu nhận diện').click();
  assert.equal(await dialog.getByLabel('Chọn câu đối chiếu').locator('option').count(),6);
  await action('Hủy').click();
  await button('Đối chiếu câu 2').click();
  await dialog.locator('.dr-paper canvas').waitFor();
  await action('A').click();
  if (process.env.REVIEW_SCREENSHOT) await page.screenshot({path:process.env.REVIEW_SCREENSHOT});
  const focus = dialog.locator('.dr-selected');
  const before = await focus.boundingBox();
  const handle = await focus.locator('[data-corner=se]').boundingBox();
  await page.mouse.move(handle.x+5, handle.y+5);
  await page.mouse.down();
  await page.mouse.move(handle.x+20,handle.y+7,{steps:4});
  await page.mouse.up();
  assert.ok((await focus.boundingBox()).width > before.width + 8);
  assert.equal(await action('Thay bằng ảnh').getAttribute('aria-pressed'),'true');
  await action('Câu sau').click();
  await action('Câu trước').click();
  await action('Áp dụng').click();
  await dialog.waitFor({state:'hidden',timeout:20000});
  await button('Đối chiếu câu 2').click();
  await dialog.locator('.dr-paper canvas').waitFor();
  await action('A').click();
  assert.ok(Math.abs((await focus.boundingBox()).width - before.width - 15) < 3);
  await action('Nội dung câu').click();
  const paper = await dialog.locator('.dr-paper').boundingBox();
  const right = paper.x + paper.width * .78;
  await page.mouse.move(right,paper.y+150);
  await page.mouse.down();
  await page.mouse.move(right+60,paper.y+195,{steps:3});
  await page.mouse.up();
  assert.equal(await dialog.locator('.dr-box').count(),4);
  await action('Bỏ vùng').click();
  assert.equal(await dialog.locator('.dr-box').count(),3);
  await action('Bỏ chọn ảnh').click();
  await action('Giữ ảnh toàn đề').click();
  await action('Áp dụng').click();
  await dialog.waitFor({state:'hidden',timeout:20000});

  await button('XÁC NHẬN THÊM 5 CÂU HỎI').click();
  await button('Nhập tài liệu').click();
  await button('Duyệt đề nguyên bản').click({timeout:5000});
  const modal = page.getByRole('dialog',{name:'Duyệt đề nguyên bản'});
  await modal.locator('.dr-paper canvas').waitFor({timeout:15000});
  assert.ok(await button('Dùng đề nguyên bản').isDisabled());
  const count = await modal.getByLabel('Trang duyệt').locator('option').count();
  for (let i=0; i<count; i++) await button('Đã kiểm tra trang').click({timeout:10000});
  await button('Dùng đề nguyên bản').click({timeout:5000});
  await button('Bỏ chế độ nguyên bản').click({timeout:5000});
  await input.setInputFiles({name:'scan.pdf', mimeType:'application/pdf', buffer:scan});
  await button('Đọc trên máy').click();
  await page.getByText(/Đã đọc bản scan trên máy/).first().waitFor({timeout:150000});
  await page.getByText('Xem trước (2 câu nhận diện)').waitFor({timeout:5000});
  await button('Đối chiếu và cắt đề').click();
  await dialog.locator('.dr-paper canvas').waitFor({timeout:20000});
  assert.ok(await dialog.locator('.dr-box').count() >= 3);
  await action('Hủy').click();
  assert.deepEqual([...ocrFiles].sort(), ['eng.traineddata.gz', 'tesseract-core-lstm.wasm.js', 'vie.traineddata.gz', 'worker.min.js']);
  assert.ok((await page.locator('body').innerText()).includes('Đã giữ 1 dòng toán dưới dạng ảnh.'));
  await button('XÁC NHẬN THÊM 2 CÂU HỎI').click({timeout:7000});
  // Exercise the same importer with a local user and real IndexedDB.
  page.on('dialog',d=>d.accept());
  await page.goto(base+'__file-import?draft=1');
  await button('Nhập tài liệu').click();
  await input.setInputFiles({name:'layout.pdf',mimeType:'application/pdf',buffer:scan});
  await button('Đối chiếu và cắt đề').click({timeout:10000});
  await action('Nhận diện trang bằng AI').click({timeout:10000});
  await dialog.locator('.dr-box.dr-check').waitFor({timeout:10000});
  assert.equal(await dialog.locator('.dr-box').count(),3);
  await action('Áp dụng').click();
  await page.getByText(/Độ tin cậy ước tính 70/).waitFor({timeout:5000});
  await page.getByText('Chỉnh sửa hàng loạt',{exact:true}).click();
  await page.getByLabel('Thao tác hàng loạt').selectOption('lock');
  await button('Áp dụng hàng loạt').click();
  await page.getByText('Giữ thứ tự đáp án',{exact:true}).waitFor({timeout:5000});
  await button('XÁC NHẬN THÊM 1 CÂU HỎI').click({timeout:5000});
  await button('Duyệt đề nguyên bản').click();
  await modal.locator('.dr-paper canvas').waitFor({timeout:15000});
  assert.ok(await modal.locator('.dr-box').count()>=1);
  await button('Đã kiểm tra trang').click();
  await modal.getByText('Đã lưu nháp',{exact:true}).waitFor({timeout:12000});
  const saved=await page.evaluate(async()=>{
    const {loadDraft}=await import('/src/features/exams/services/draftStore.js');
    const work=await loadDraft('dolphin-exam-draft-draft-user');
    return [work?.paperSource?.file?.name,Object.keys(work?.paperWork?.confirmed||{})];
  });
  assert.deepEqual(saved,['layout.pdf',['1']]);
  await page.reload();
  await page.getByRole('button',{name:'Khôi phục',exact:true}).click({timeout:12000});
  await modal.locator('.dr-paper canvas').waitFor({timeout:15000});
  assert.ok(await modal.locator('.dr-box').count()>=1);
  assert.match(await modal.innerText(),/Đã duyệt 1\//);
  await modal.getByRole('button',{name:'Hủy',exact:true}).click();
  // Build an answer sheet without waiting for OCR.
  await page.goto(base+'__file-import');
  await button('Nhập tài liệu').click();
  await input.setInputFiles({name:'scan.pdf',mimeType:'application/pdf',buffer:scan});
  await page.getByText('Tạo phiếu theo số câu cho đề nguyên bản').click({timeout:15000});
  await page.getByLabel('Số câu',{exact:true}).fill('3');
  await button('Tạo phiếu trống').click();
  await page.getByText('Dán đáp án còn thiếu').click();
  await page.getByLabel('Bảng đáp án').fill('ABC');
  await button('Điền đáp án').click();
  await button('XÁC NHẬN THÊM 3 CÂU HỎI').click({timeout:5000});
  await button('Duyệt đề nguyên bản').click();
  await modal.locator('.dr-paper canvas').waitFor({timeout:15000});
  const view = await modal.locator('.dr-paper').boundingBox();
  const x = view.x+view.width*.35, y = view.y+40;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+60,y+25,{steps:3});
  await page.mouse.up();
  assert.equal(await modal.locator('.dr-box').count(),1);
  await button('Xem trước khi che').click();
  assert.ok(await button('Đã kiểm tra trang').isDisabled());
  await button('Xem bản đã che').click();
  await modal.getByRole('button',{name:'Hủy',exact:true}).click();

  // Verify CFB in a browser without Node buffers or filesystem APIs.
  const {default: CFB} = await import('cfb');
  const native = Buffer.alloc(28);
  const bytes = Buffer.from([5,1,0,6,0,68,83,77,84,54,0,0,10,1,0,2,0,131,120,0,3,0,28,0,0,1,1,1,0,2,0,136,50,0,0,0,0,0]);
  native.writeUInt16LE(28);
  native.writeUInt32LE(bytes.length, 8);
  const ole = CFB.utils.cfb_new();
  CFB.utils.cfb_add(ole, 'Equation Native', Buffer.concat([native,bytes]));
  const equation = await page.evaluate(async data => {
    const {readMathType} = await import('/src/shared/math/mtef.js');
    return readMathType({async: async () => Uint8Array.from(data)});
  }, [...CFB.write(ole, {type:'buffer'})]);
  assert.equal(equation, 'x^{2}');
  // Minimal classic WMF with a rectangle and a diagonal, generated locally.
  const converted = await page.evaluate(async () => {
    const {renderMetafiles} = await import('/src/features/exams/parsers/officeImages.js');
    const body = [5,0,0x20b,0,0,5,0,0x20c,120,200,7,0,0x41b,110,190,10,10,
      5,0,0x214,10,10,5,0,0x213,110,190,3,0,0];
    const data = new Uint16Array([1,9,0x300,9+body.length,0,0,7,0,0,...body]);
    const uri = 'data:image/x-wmf;base64,' + btoa(String.fromCharCode(...new Uint8Array(data.buffer)));
    const report = {};
    const html = await renderMetafiles('[IMG: ' + uri + ']',report);
    return [report.metafiles, html.startsWith('[IMG: data:image/png;base64,')];
  });
  assert.deepEqual(converted, [1,true]);
  // Account-scoped profiles and cache must survive closing the page.
  const fresh=await context.newPage();
  fresh.on('pageerror',err=>errors.push(err.message));
  await fresh.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await fresh.goto(base+'__file-import?draft=1&profiles=1');
  await fresh.getByRole('button',{name:'Nhập tài liệu'}).click();
  await fresh.getByText('Tùy chọn đọc tệp và nhập nhiều đề',{exact:true}).click();
  await fresh.getByText(/Mẫu nhận diện của tôi/).click();
  await fresh.getByLabel('Tên mẫu',{exact:true}).fill('Giải tích');
  await fresh.getByLabel('Tiền tố câu tùy chỉnh').fill('Mục');
  await fresh.getByRole('button',{name:'Lưu hoặc cập nhật mẫu'}).click();
  await fresh.evaluate(async()=>{
    const {pageReader,pauseControl}=await import('/src/features/exams/services/ocrProgress.js');
    const control=pauseControl(new AbortController().signal),report={lines:[]};
    const file=new File(['scan data'],'sample.pdf');
    const reader=await pageReader({file,uid:'draft-user',remember:true,report,read:async()=>{
      report.lines.push({text:'Câu 1'});return '<p>Câu 1</p>';
    },control,progress:()=>{}});
    await reader({},1,2);
  });
  await fresh.close();
  await page.goto(base+'__file-import?draft=1&profiles=1&resume=1');
  await button('Nhập tài liệu').click();
  await page.getByText('Tùy chọn đọc tệp và nhập nhiều đề',{exact:true}).click();
  await page.getByText(/Mẫu nhận diện của tôi/).click();
  await page.getByRole('button',{name:'Giải tích',exact:true}).click();
  assert.equal(await page.getByLabel('Tiền tố câu tùy chỉnh').inputValue(),'Mục');
  assert.deepEqual(await page.evaluate(async()=>{
    const {pageReader,pauseControl,clearScan}=await import('/src/features/exams/services/ocrProgress.js');
    const uid='draft-user',file=new File(['scan data'],'sample.pdf'),result=[];
    for(let i=0;i<2;i++){
      const reader=await pageReader({file,uid,remember:true,report:{lines:[]},read:async()=>'fresh',
        control:pauseControl(new AbortController().signal),progress:info=>result.push(info.reused)});
      await reader({},1,2);
      await clearScan(uid);
    }
    return result;
  }),[true,false]);
  assert.deepEqual(errors, []);
  console.log('Passed: template download, XLSX, unset TXT key, manual correction, bulk answer paste, TeX, styled DOCX table, local PDF worker, Vietnamese OCR, MathType OLE, crop and layout AI, bulk edit, IndexedDB recovery, page masks and answer sheets.');
} finally {
  await browser?.close();
  await server.close();
}
