// node tests/exam-progress.browser.mjs <path to playwright package>
// Uses local Firestore fixtures; never connects to the production project.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || 'playwright');

const firestore = `
export const db = {};
export const auth = {};
export const app={};
export const getFirestore=()=>db;
export const collection = (_, name) => ({name});
export const doc = (_, name, id) => ({name: name || _.name, id: id || 'attempt-fixture'});
export const where = (field, op, value) => ({field, op, value});
export const query = (ref, ...filters) => ({...ref, filters});
export const serverTimestamp = () => new Date();
const all = () => JSON.parse(localStorage.getItem('test-submissions') || '[]');
const snap = data => ({id: data.id, data: () => data, exists: () => true});
export const getDocs = async ref => {
  const docs = all().filter(s => (ref.filters || []).every(f => s[f.field] === f.value)).map(snap);
  return {docs, size: docs.length, forEach: fn => docs.forEach(fn)};
};
export const getDoc = async () => snap({
 title: 'Recovery exam', teacherId: 'teacher', teacherName: 'Teacher', duration: 5,
 attemptLimit: 1, securityLevel: 'off', accessType: 'public', examFlow: {mode:'single', allowBack:true},
 questions: [{type:'essay', content:'First question'}, {type:'essay', content:'Second question'}]
});
export const setDoc = async (ref, data) => localStorage.setItem('test-submissions', JSON.stringify([...all().filter(s=>s.id!==ref.id), {...data,id:ref.id}]));
export const updateDoc = async () => {};
`;
const mount = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Routes, Route} from 'react-router-dom';
import {AuthContext} from '/src/features/auth/context/AuthContext.js';
import TakeExam from '/src/features/exams/pages/TakeExam.jsx';
import StudentDashboard from '/src/features/exams/pages/StudentDashboard.jsx';
import ReviewExam from '/src/features/exams/pages/ReviewExam.jsx';
import '/src/app/styles/index.css';
const route = new URLSearchParams(location.search).get('route') || '/student';
const uid = new URLSearchParams(location.search).get('uid') || 'student-a';
createRoot(document.getElementById('root')).render(
 React.createElement(AuthContext.Provider, {value:{currentUser:{uid,displayName:'Student A',shortId:'1234'}}},
 React.createElement(MemoryRouter,{initialEntries:[route]},React.createElement(Routes,null,
 React.createElement(Route,{path:'/student',element:React.createElement(StudentDashboard)}),
 React.createElement(Route,{path:'/student/exam/:examId',element:React.createElement(TakeExam)}),
 React.createElement(Route,{path:'/student/review/:submissionId',element:React.createElement(ReviewExam)})))))
`;
const apiFixture = `
const exam = {title:'Recovery exam',teacherId:'teacher',teacherName:'Teacher',duration:5,attemptLimit:1,securityLevel:'off',accessType:'public',questionCount:2,examFlow:{mode:'single',allowBack:true},questions:[{type:'essay',content:'First question'},{type:'essay',content:'Second question'}]};
if(new URLSearchParams(location.search).has('strict'))exam.securityLevel='strict';
export const getExamImages=async()=>({links:{}});
export const getExamImage=async ({imageId})=>{
  if(imageId!=='localPrivatePage0001') throw Error('bad id');
  return {data:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='};
};
if(new URLSearchParams(location.search).get('paper')){
  exam.examFlow={mode:'all'};
  exam.questions=[{content:'Question one',type:'single',options:['A','B']},{content:'Question two',type:'multiple',options:['A','B','C']}];
  const image='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  exam.originalPaper={pages:['https://dolphin.invalid/media/localPrivatePage0001',image],starts:[1,2]};
}
const read=()=>JSON.parse(localStorage.getItem('test-attempt')||'null');
const store=a=>localStorage.setItem('test-attempt',JSON.stringify(a));
const delivery=index=>{
  const copy={...exam,delivery:{index,types:exam.questions.map(q=>q.type),indices:[index]},questions:[exam.questions[index]]};
  if(exam.originalPaper)copy.originalPaper={...exam.originalPaper,pages:exam.originalPaper.pages.map((url,i)=>i===index?url:null)};
  return copy;
};
const publicAttempt=a=>({...a,serverNow:Date.now(),watermark:'HS-123 · 000abc',exam:exam.securityLevel==='strict'?delivery(a.page):exam});
export const getExamInfo=async()=>{const a=read();return {...exam,submissionCount:a?1:0,activeAttempt:a&&!a.submitted?publicAttempt(a):null};};
export const getExamSettings=async({examIds})=>({settings:Object.fromEntries(examIds.map(id=>[id,{attemptLimit:exam.attemptLimit,reviewSettings:exam.reviewSettings}]))});
export const startAttempt=async input=>{
  let a=read();
  if(!a)a={attemptId:'attempt-fixture',deadline:Date.now()+300000,userAnswers:{},revision:0,page:0,maxPage:0,cheatCount:0,studentName:'Student A'};
  if(exam.securityLevel==='strict'){
    if(!input.pageId)throw Error('missing writer');
    a.sessionVersion=(a.sessionVersion||0)+1;
  }
  store(a);
  return publicAttempt(a);
};
export const saveAnswers=async input=>{
if(window.network==='offline')throw Error('offline');
if(window.network==='conflict')throw Object.assign(Error('conflict'),{code:'functions/session-conflict'});
if(input.heartbeat){
  if(!input.pageId)throw Error('missing writer');
  window.events=input.violations;
  return {alive:true};
}
const a=read();
if(exam.securityLevel==='strict'){
  if(input.fromPage!==a.page){
    if(input.nextPage===a.page)return {saved:true,revision:a.revision,exam:delivery(a.page),userAnswers:a.userAnswers};
    throw Error('stale page');
  }
  a.userAnswers=input.answers;
  a.revision=input.revision;
  if(input.nextPage!==undefined)a.page=input.nextPage;
  store(a);
  if(window.loseTurn && input.nextPage!==undefined){
    window.loseTurn=false;
    throw Error('navigation response lost');
  }
  return {saved:true,revision:a.revision,exam:delivery(a.page),userAnswers:a.userAnswers};
}
if(!a.submitted&&Date.now()<=a.deadline&&input.revision>a.revision){Object.assign(a,{userAnswers:input.answers,revision:input.revision,page:input.page,maxPage:input.maxPage,cheatCount:input.cheatCount});store(a);}return {saved:true};};
export const submitAttempt=async input=>{const a=read();const answers=Date.now()<=a.deadline?input.answers:a.userAnswers;a.submitted=true;store(a);localStorage.setItem('test-submissions',JSON.stringify([{id:a.attemptId,examId:'exam-a',examTitle:exam.title,studentId:'student-a',teacherId:'teacher',answers,score:0,schemaVersion:2}]));return {score:0,correctCount:0,gradable:0};};
export const finishExpiredAttempts=async()=>{const a=read();if(!a||a.submitted||Date.now()<=a.deadline)return {closed:[]};await submitAttempt({answers:a.userAnswers});return {closed:[{attemptId:a.attemptId,examId:'exam-a',score:0}]};};
export const getReview=async()=>{const sub=JSON.parse(localStorage.getItem('test-submissions'))[0];return new URLSearchParams(location.search).get('uid')==='teacher'?{submission:{...sub,examSnapshot:exam.questions,mathDictionary:{}},exam,locked:false}:{submission:{...sub,answers:undefined},exam,locked:true};};
`;
const server = await createServer({ server: {host:'127.0.0.1',port:0}, plugins:[{
  name: 'exam-progress-fixtures', enforce: 'pre',
  resolveId(id) {
    if (/(?:@|\/src)\/shared\/config\/(?:firebase|firestore)(?:\.js)?$/.test(id.replaceAll('\\','/')))return '\0exam-fixtures';
    if (id === 'firebase/auth') return '\0auth-fixture';
    if (/\/services\/examApi(?:\.js)?$/.test(id.replaceAll('\\', '/')) || id === '../services/examApi') return '\0exam-api-fixture';
    if (id === 'firebase/firestore' || /\/src\/shared\/config\/firebase(?:\.js)?$/.test(id.replaceAll('\\', '/'))) return '\0exam-fixtures';
  },
  load(id) {
    if (id === '\0auth-fixture') return 'export const signOut = async () => {};';
    if (id === '\0exam-fixtures') return firestore;
    if (id === '\0exam-api-fixture') return apiFixture;
  },
  configureServer(server) {
    server.middlewares.use('/__exam-progress', async (_req,res) => {
      res.setHeader('Content-Type','text/html');
      res.end(await server.transformIndexHtml('/__exam-progress', `<!doctype html><html><body><div id="root"></div><script type="module">${mount}</script></body></html>`));
    });
  },
}] });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({channel:'msedge',headless:true});
  const context = await browser.newContext();
  const errors = [];
  context.on('page', page => {
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    page.on('dialog', dialog => dialog.accept());
  });
  const base = server.resolvedUrls.local[0] + '__exam-progress';
  let page = await context.newPage();
  await page.goto(base + '?route=/student/exam/exam-a');
  await page.getByRole('button',{name:'Bắt đầu thi',exact:true}).click();
  await page.getByPlaceholder('Nhập câu trả lời của bạn...').fill('First saved answer');
  await page.getByRole('button',{name:'Tiếp',exact:true}).click();
  await page.getByPlaceholder('Nhập câu trả lời của bạn...').fill('Second saved answer');
  const key = 'exam_progress_exam-a_student-a';
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.userAnswers[1] === 'Second saved answer',key);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('test-attempt'))?.userAnswers[1] === 'Second saved answer');
  const original = await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  await page.close();
  page = await context.newPage();
  await page.goto(base);
  await page.getByRole('link',{name:'Tiếp tục làm bài',exact:true}).click();
  await page.getByRole('button',{name:'Tiếp tục làm bài',exact:true}).click();
  assert.equal(await page.getByPlaceholder('Nhập câu trả lời của bạn...').inputValue(),'Second saved answer');
  const restored = await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  assert.deepEqual(restored.userAnswers,original.userAnswers);
  assert.equal(restored.deadline,original.deadline);
  assert.equal(restored.attemptId,original.attemptId);
  assert.equal(restored.page,1);
  await page.getByRole('button',{name:'Quay lại',exact:true}).click();
  await page.getByRole('button',{name:'Lưu và thoát',exact:true}).click();
  await page.getByRole('link',{name:'Tiếp tục làm bài',exact:true}).waitFor();
  await page.goto(base + '?uid=student-b');
  await page.getByRole('heading',{name:'Bài thi của bạn'}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Tiếp tục làm bài',exact:true}).count(),0);
  // Closed-tab time is not restored: an expired draft submits its saved answers.
  await page.evaluate(key => {
    const saved=JSON.parse(localStorage.getItem(key));
    saved.deadline=Date.now()-1000;
    localStorage.setItem(key,JSON.stringify(saved));
    const server=JSON.parse(localStorage.getItem('test-attempt'));server.deadline=saved.deadline;localStorage.setItem('test-attempt',JSON.stringify(server));
  },key);
  await page.goto(base + '?route=/student/exam/exam-a');
  await page.getByRole('button',{name:'Tiếp tục làm bài',exact:true}).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('test-submissions') || '[]').length === 1);
  const submitted = await page.evaluate(()=>JSON.parse(localStorage.getItem('test-submissions'))[0]);
  assert.equal(submitted.id,original.attemptId);
  assert.deepEqual(submitted.answers,original.userAnswers);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),null);
  await page.goto(base+'?route=/student/review/attempt-fixture');
  await page.getByRole('heading',{name:'Chi tiết bài làm đang khóa'}).waitFor();
  await page.goto(base+'?route=/student/review/attempt-fixture&uid=teacher');
  await page.getByRole('heading',{name:'Recovery exam'}).waitFor();
  await page.evaluate(()=>localStorage.clear());
  await page.goto(base + '?route=/student/exam/exam-a&paper=1');
  await page.getByRole('button',{name:'Bắt đầu thi',exact:true}).click();
  await page.getByText('Phiếu trả lời',{exact:true}).waitFor({timeout:10000});
  await page.locator('.original-scroll img[src^="data:image/"]').waitFor({timeout:10000});
  const choice = (i,name) => page.locator('#q-'+i).getByRole('button',{name,exact:true});
  await choice(1,'B').click();
  await choice(2,'Xem trang 2').click();
  assert.equal(await page.getByLabel('Trang đề',{exact:true}).inputValue(),'2');
  await choice(2,'A').click();
  await choice(2,'C').click();
  await page.waitForFunction(() => JSON.stringify(JSON.parse(localStorage.getItem('test-attempt')).userAnswers) === '{"0":1,"1":[0,2]}');
  await page.setViewportSize({width:375,height:720});
  await page.getByLabel('Phóng to đề',{exact:true}).click();
  assert.equal(await page.getByLabel('Vừa chiều rộng').innerText(),'120%');
  assert.ok((await page.locator('.original-sheet').boundingBox()).height > 80);
  await page.close();
  page=await context.newPage();
  await page.addInitScript(()=>{
    window.getScreenDetails=async()=>Object.assign(new EventTarget(),{screens:[{}]});
    const query=navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query=options=>options.name==='window-management'
      ? Promise.resolve(Object.assign(new EventTarget(),{state:'granted'})):query(options);
  });
  await page.clock.install();
  await page.goto(base+'?route=/student/exam/exam-a&strict=1');
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  page.setDefaultTimeout(12000);
  await page.getByRole('button',{name:'Kiểm tra màn hình',exact:true}).click();
  await page.getByRole('button',{name:'Bắt đầu thi',exact:true}).click();
  const field=page.getByPlaceholder('Nhập câu trả lời của bạn...');
  await field.fill('Bản nháp');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('exam_progress_exam-a_student-a')||'null')?.userAnswers?.[0]==='Bản nháp');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('exam_progress_exam-a_student-a')).examSnapshot),[]);
  await page.mouse.move(-10,-10);
  await page.getByRole('alertdialog').waitFor();
  assert.equal(await field.isVisible(),false);
  await page.waitForFunction(()=>window.events?.[0]?.code==='pointer');
  const resume=()=>page.getByRole('button',{name:'TIẾP TỤC LÀM BÀI',exact:true}).click();
  await page.mouse.move(100,100);
  await resume();
  assert.equal(await field.inputValue(),'Bản nháp');
  await field.press('Control+v');
  await page.getByRole('alertdialog').waitFor();
  await page.waitForFunction(()=>window.events?.[1]?.code==='clipboard');
  await resume();
  await page.emulateMedia({media:'print'});
  assert.equal(await field.isVisible(),false);
  await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await page.getByRole('alertdialog').waitFor();
  await page.waitForFunction(()=>window.events?.[2]?.code==='focus');
  await page.evaluate(()=>{window.network='offline';});
  await resume();
  await page.getByText(/Chưa xác nhận được phiên thi.*thử lại/).waitFor({timeout:3000});
  assert.equal(await field.isVisible(),false);
  await page.evaluate(()=>{window.network='online';});
  await resume();
  await page.evaluate(()=>document.exitFullscreen());
  await page.waitForFunction(()=>window.events?.[3]?.code==='fullscreen');
  assert.equal(await field.isVisible(),false);
  console.log('PASS: strict mouse leave, focus, clipboard, print shielding and fullscreen exit');
  await resume();
  await field.waitFor();
  // Student code, short attempt code, the question on screen and the time; never the name.
  assert.match(await page.locator('.exam-watermark span').first().textContent(),/^HS-123 · 000abc · Câu 1 · \d{2}:\d{2}$/);
  assert.ok(await page.locator('.exam-watermark span').count()>=6);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.exam-watermark')).pointerEvents),'none');
  await page.mouse.move(200,300);
  await page.mouse.down({button:'right'});
  assert.equal(await field.isVisible(),false);
  await page.mouse.up({button:'right'});
  await field.waitFor();
  assert.equal(await page.getByRole('alertdialog').count(),0);
  await page.mouse.down({button:'right'});
  await page.clock.fastForward(1050);
  await page.getByRole('alertdialog').waitFor();
  await page.mouse.up({button:'right'});
  await page.waitForFunction(()=>window.events?.[4]?.code==='rightHold');
  assert.equal(await page.evaluate(()=>window.events.length),5);
  await resume();
  await field.waitFor();
  assert.equal(await field.inputValue(),'Bản nháp');
  await page.getByRole('button',{name:'Tiếp',exact:true}).click();
  await page.getByText('Second question',{exact:false}).first().waitFor();
  assert.equal(await field.inputValue(),'');
  await field.fill('Bài thứ hai');
  await page.evaluate(()=>{window.loseTurn=true;});
  await page.getByRole('button',{name:'Trước',exact:true}).click();
  const retryTurn=page.getByRole('button',{name:'Thử lại',exact:true});
  await retryTurn.waitFor();
  assert.equal(await field.isVisible(),false);
  await retryTurn.click();
  await page.getByText('First question',{exact:false}).first().waitFor();
  assert.equal(await field.inputValue(),'Bản nháp');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('test-attempt')).userAnswers[1]),'Bài thứ hai');
  console.log('PASS: brief and long right holds, watermark and single question navigation');
  await page.evaluate(()=>{window.network='offline';});
  await field.fill('Giữ lại khi mất mạng');
  await page.getByText(/Chưa đồng bộ được câu trả lời/).waitFor();
  await page.clock.fastForward(42000);
  await page.getByRole('button',{name:'Kết nối lại'}).waitFor();
  assert.equal(await field.isVisible(),false);
  await page.evaluate(()=>{window.network='online';window.dispatchEvent(new Event('online'));});
  await field.waitFor();
  assert.equal(await field.inputValue(),'Giữ lại khi mất mạng');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-attempt')).userAnswers[0]==='Giữ lại khi mất mạng');
  await page.evaluate(()=>{window.network='conflict';window.dispatchEvent(new Event('online'));});
  await page.getByText(/Không thể tiếp tục ở đây/).waitFor();
  assert.equal(await field.count(),0);
  await page.evaluate(key=>{
    const next={...JSON.parse(localStorage.getItem(key)),sessionVersion:2,userAnswers:{0:'Phiên mới'}};
    localStorage.setItem(key,JSON.stringify(next));
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('visibilitychange'));
  },key);
  await page.clock.fastForward(310000);
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).userAnswers[0],key),'Phiên mới');
  assert.equal(await page.evaluate(()=>!!JSON.parse(localStorage.getItem('test-attempt')).submitted),false);
  assert.deepEqual(errors,[]);
  await page.goto(base+'?route=/student/exam/exam-a&strict=1&paper=1');
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await page.getByRole('button',{name:'Kiểm tra màn hình',exact:true}).click();
  await page.getByRole('button',{name:'Bắt đầu thi',exact:true}).click();
  await page.getByAltText('Đề thi trang 1').waitFor();
  await page.getByRole('button',{name:'Trang đề sau'}).click();
  await page.getByAltText('Đề thi trang 2').waitFor();
  assert.equal(await page.getByAltText('Đề thi trang 1').count(),0);
  await page.getByRole('button',{name:'Trang đề trước'}).click();
  await page.getByAltText('Đề thi trang 1').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: original paper delivers one image at a time');
  console.log('PASS: offline shield, answer resync and stopping writes and auto-submit on session loss');
  console.log('PASS: close/reopen, restore answers/page/deadline/attempt, save and exit, account isolation, expired auto-submit');
} finally {
  await browser?.close();
  await server.close();
}
