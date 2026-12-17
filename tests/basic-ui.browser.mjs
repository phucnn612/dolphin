// node tests/basic-ui.browser.mjs [path to playwright]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
const {chromium} = createRequire(import.meta.url)(process.argv[2] || 'playwright');
const mock = `
export const db = {}, auth = {}, appCheck = null;
export const collection=()=>({}), query=collection, where=collection, doc=collection,
  updateDoc=collection, addDoc=collection, deleteDoc=collection, writeBatch=collection;
export const getDocs=async()=>({docs:[],size:0,forEach:()=>{}});
export const onSnapshot=()=>()=>{};
`;
const mount = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {AuthContext} from '/src/features/auth/context/AuthContext.js';
import AppLayout from '/src/app/layouts/AppLayout.jsx';
import AppRoutes from '/src/app/router/AppRoutes.jsx';
import '/src/app/styles/index.css';
const h=React.createElement;
const currentUser=location.search ? {uid:'preview',displayName:'Nguyễn Minh Anh',shortId:'123'} : null;
createRoot(document.getElementById('root')).render(h(AuthContext.Provider,{value:{currentUser}},
  h(MemoryRouter,{},h(AppLayout,{},h(AppRoutes)))));
`;
const server = await createServer({
  server:{host:'127.0.0.1',port:0},cacheDir:'node_modules/.vite-basic-ui',
  plugins:[{
    name:'ui-test',enforce:'pre',
    resolveId(id,importer) {
      if(id==='../services/examApi' && importer?.endsWith('StudentDashboard.jsx')) return '\0student-service';
      if(id==='firebase/firestore'||id.replaceAll('\\','/').replace(/\.js$/, '').endsWith('/shared/config/firebase'))return '\0ui-db';
    },
    load(id) {
      if(id==='\0ui-db')return mock;
      if(id==='\0student-service')return 'export const finishExpiredAttempts=async()=>({closed:[]}),getExamInfo=async()=>({});';
    },
    configureServer(vite) {
      vite.middlewares.use('/__ui',async (_req,res)=>{
        res.setHeader('Content-Type','text/html');
        res.end(await vite.transformIndexHtml('/__ui',`<!doctype html><html lang="vi"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">${mount}</script></body></html>`));
      });
    }
  }]
});
let browser;
try {
  await server.listen();
  browser=await chromium.launch({channel:'msedge',headless:true});
  const base=server.resolvedUrls.local[0], errors=[];
  const page=await browser.newPage();
  page.setDefaultTimeout(30000);
  await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message);});
  const link=name=>page.getByRole('link',{name,exact:true});
  const button=name=>page.getByRole('button',{name,exact:true});
  async function inspect(name) {
    await page.evaluate(()=>document.fonts.ready);
    const oversize=await page.evaluate(()=>[...document.querySelectorAll('#root *')].filter(el=>el.getBoundingClientRect().right>innerWidth+2 && el.getBoundingClientRect().width).map(el=>[el.className,Math.round(el.getBoundingClientRect().right)]).slice(0,6));
    if(process.env.DOLPHIN_SHOTS)await page.screenshot({path:process.env.DOLPHIN_SHOTS+'/'+name+'.png'});
    assert.deepEqual(oversize,[],name+' overflows the viewport');
    const empty=await page.locator('button:visible').evaluateAll(nodes=>nodes.filter(n=>!n.innerText.trim()).map(n=>n.outerHTML.slice(0,100)));
    assert.deepEqual(empty,[],name+' has a button with no visible text');
    assert.equal(await page.locator('img:visible, svg:visible, canvas:visible').count(),0);
  }
  for(const width of [1160,360]){
    await page.setViewportSize({width,height:790});
    await page.goto(base+'__ui');
    await link('Nhập đề từ tệp').waitFor();
    await inspect('home'+width);
    await button('Hướng dẫn').click();
    await page.keyboard.press('Escape');
    await link('Nhập đề từ tệp').click();
    await button('Tiếp tục với Google').waitFor();
    await inspect('login'+width);
    await page.goto(base+'__ui?user');
    await link('Nhập đề từ tệp').click();
    await button('Chọn tệp').waitFor();
    await inspect('file'+width);
    await page.locator('input[accept*=".xlsx"]').setInputFiles({
      name:'sample.txt',mimeType:'text/plain',buffer:Buffer.from('Câu 1. Hai cộng hai bằng bao nhiêu?\nA. 3\nB. 4\nĐáp án: B')
    });
    await page.getByText('Xem trước (',{exact:false}).first().waitFor();
    await inspect('preview'+width);
    if(width>600){
      await page.getByText('Kiểm tra, nhóm câu và mã đề',{exact:true}).click();
      await button('Thống kê lỗi').click();
      await page.getByText(/Nghiêm trọng · 0 câu/).first().waitFor();
      await page.getByText('Chia nhóm và sửa ngữ liệu',{exact:true}).click();
      await page.locator('details').filter({has:page.getByText('Chia nhóm và sửa ngữ liệu',{exact:true})}).last().getByPlaceholder('Tên nhóm, để trống để bỏ nhóm').fill('Đọc hiểu');
      await page.getByPlaceholder('Ngữ liệu chung mới, bỏ trống để giữ nguyên').fill('Dữ liệu minh họa');
      await button('Áp dụng nhóm').click();
      await page.getByText('Đã cập nhật nhóm.').waitFor();
      const bankRows=await page.evaluate(async()=>{
        const {parseQuestionsFromHtml}=await import('/src/features/exams/parsers/questionParser.js');
        const row=(n,key)=>'<section data-bank-row="'+n+':'+key+'"><p>Câu '+n+'. Nội dung<br>A X<br>C. Z<br>B. Y<br>D. W</p><!--end-stem-->Đáp án nằm riêng</section>';
        return parseQuestionsFromHtml(row(1,'-')+row(2,'B'),{bankRows:2}).map(q=>[q.options.join(''),q.correctAnswer]);
      });
      assert.deepEqual(bankRows,[['XYZW',-1],['XYZW',1]]);
      const checks=await page.evaluate(async()=>{
        const {attach,appendices}=await import('/src/features/exams/parsers/appendices.js');
        const {expandFiles}=await import('/src/features/exams/parsers/batchFiles.js');
        const src=appendices('<p>Câu | 101 | 102</p><p>1 | B | A</p><p>2 | A | B</p>');
        const row={num:1,content:'Test',type:'single',options:['X','Y'],correctAnswer:0};
        const conflict=attach([row],src,'101');
        const forced=attach([row],src,'101',true);
        const ambiguous=attach([{...row,section:'I'},{...row,section:'II'}],src,'101',true);
        let rejected=false;
        try{await expandFiles([new File(['invalid'],'invalid.zip')]);}catch{rejected=true;}
        return [conflict.warnings.length,conflict.next[0].correctAnswer,forced.next[0].correctAnswer,
          ambiguous.warnings.length,ambiguous.answers,rejected];
      });
      assert.deepEqual(checks,[1,0,1,2,0,true]);
      await page.getByText('Tìm và thay thế, chỉnh hình và công thức',{exact:true}).click();
      await page.getByLabel('Cụm từ cần tìm').fill('cộng');
      await page.getByLabel('Thay bằng',{exact:true}).fill('thêm');
      await button('Nhớ cách sửa').click();
      await page.getByLabel('Cụm từ cần tìm').fill('');
      await page.getByLabel('Cách sửa đã lưu').selectOption('0');
      assert.equal(await page.getByLabel('Cụm từ cần tìm').inputValue(),'cộng');
      await page.getByText('Ghép tệp đáp án hoặc lời giải',{exact:true}).click();
      await page.getByLabel('Tệp đáp án hoặc lời giải',{exact:true}).setInputFiles({
        name:'solutions.txt',mimeType:'text/plain',buffer:Buffer.from('LỜI GIẢI CHI TIẾT\nCâu 1. Cộng thêm hai được bốn.')
      });
      await button('Xác nhận ghép').click();
      await button('XÁC NHẬN THÊM 1 CÂU HỎI').click();
      await page.getByText('Chia điểm · Chia đều',{exact:false}).first().click();
      await page.locator('details.studio').filter({hasText:'Thang 10 cho câu tự chấm'}).locator('input[type=number]').first().fill('10');
      await button('Áp dụng điểm').click();
      await button('Xem như học sinh / In PDF').click();
      await page.locator('.trial-paper').getByText(/10 điểm/).waitFor();
      await page.locator('.trial-paper').getByText('Ngữ liệu chung',{exact:true}).waitFor();
      assert.doesNotMatch(await page.locator('.trial-paper').innerText(),/Cộng thêm hai/);
      await button('Đóng bản thử').click();
      await page.getByText('Ngân hàng câu hỏi, ma trận và xuất đề',{exact:true}).click();
      await button('Lưu vào ngân hàng').click();
      await page.getByText(/Đã thêm 1 câu vào ngân hàng/).waitFor();
      const download=page.waitForEvent('download');
      await button('Xuất Word').click();
      assert.equal((await download).suggestedFilename(),'de-thi.docx');
      await button('Hoàn tác').click();
      await page.getByText('Chia điểm · Chia đều',{exact:false}).first().waitFor();
      await button('Làm lại').click();
      await button('Nhập tài liệu').click();
      const txt=n=>({name:n+'.txt',mimeType:'text/plain',buffer:Buffer.from('Câu '+n+'. Tính giá trị.\nA. 5\nB. 6\nĐáp án: A')});
      await page.locator('input[multiple][accept*=".xlsx"]').setInputFiles([txt(2),txt(3)]);
      await page.getByText('Xem trước (2 câu nhận diện)').waitFor();
    }

    await button('Soạn câu hỏi').click();
    await inspect('manual'+width);
    await page.locator('.teacher-links').getByText('Đề thi của tôi').click();
    await page.locator('.teacher-exam-table').waitFor();
    await inspect('manage'+width);
    await page.locator('.teacher-links').getByText('Học sinh').click();
    await button('Vào thi').waitFor();
    await inspect('student'+width);
    await button('Mở trợ lý Dolphin AI').click();
    await button('Thu nhỏ').waitFor();
    await inspect('chat'+width);
    await button('Đóng').click();
    await link('Bạn bè').click();
    await button('Gửi lời mời kết bạn').waitFor();
    await inspect('friends'+width);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS basic UI');
} finally {
  await browser?.close();
  await server.close();
}
