import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePaper } from '../policy.js';
import { createExamService } from '../examService.js';

const paper = { pages:['https://i.ibb.co/abc/p1.jpg','https://i.ibb.co/xyz/p2.jpg'], starts:[1,2] };
const input = {
  title:'Đề gốc', duration:15, attemptLimit:1, examFlow:{mode:'all'}, reviewSettings:{mode:'always'},
  questions:[
    {type:'single',num:7,content:'Ẩn đáp án',options:['crop-1','crop-2'],correctAnswer:1},
    {type:'multiple',num:8,content:'Q2',options:['1','2','3'],correctAnswer:[0,2]},
  ],
  originalPaper:{...paper, privateNote:'do not return'},
};

test('paper requires fixed flow, valid image hosts and complete 1-based map', () => {
  assert.deepEqual(validatePaper(input),paper);
  for (const props of [{shuffleOptions:true},{shuffleQuestions:true},{examFlow:{mode:'single'}},
    ...[{starts:[1]},{starts:[0,1]},{starts:[1,3]},{pages:['data:image/png;base64,a']},
      {pages:['https://i.ibb.co.evil.org/a/b.jpg','https://i.ibb.co/x/p.jpg']}].map(p=>({originalPaper:{...paper,...p}}))])
    assert.throws(()=>validatePaper({...input,...props}),{code:'invalid-argument'});
});

test('publish, start, resume, grade and authorized review use the same page map', async () => {
  const {db,rows}=fakeDatabase();
  const service=createExamService(db);
  const {examId}=await service.publishExam('t',input);
  assert.doesNotMatch(JSON.stringify(rows.get('exams/'+examId)),/ibb\.co|Ẩn đáp án|crop-/);
  assert.equal((await service.getExamInfo('s',{examId})).originalPaper,undefined);
  const attempt=await service.startAttempt('s',{examId});
  assert.deepEqual(attempt.exam.originalPaper,paper);
  assert.doesNotMatch(JSON.stringify(attempt),/correctAnswer|privateNote|Ẩn đáp án|crop-/);
  assert.deepEqual((await service.getExamInfo('s',{examId})).activeAttempt.exam.originalPaper,paper);
  const result=await service.submitAttempt('s',{attemptId:attempt.attemptId,answers:{0:1,1:[0,2]}});
  assert.equal(result.score,10);
  const review=await service.getReview('s',{submissionId:result.submissionId});
  assert.deepEqual(review.submission.originalPaper,paper);
});

function fakeDatabase(){
  let n = 0;
  const rows = new Map([['users/t',{displayName:'T'}],['users/s',{displayName:'S'}]]);
  const tx = {
    get:r => r.get(),
    set:(r,v) => rows.set(r.path,v),
    update:(r,v) => rows.set(r.path,{...rows.get(r.path),...v}),
    commit:async()=>{},
  };
  const db = {
    collection:name=>({doc:(id='id'+(++n))=>{
      const path=name+'/'+id;
      return {id,path,get:async()=>({id,exists:rows.has(path),data:()=>rows.get(path)})};
    }}),
    batch:()=>tx,runTransaction:fn=>fn(tx),
  };
  return {db,rows};
}

test('strict attempt grants a single writer, hides the paper before resume and keeps the log',async()=>{
  const {db,rows}=fakeDatabase();
  let time=100000;
  const api=createExamService(db,()=>time);
  const {examId}=await api.publishExam('t',{...input,securityLevel:'strict',isAntiCheat:true});
  const one='11111111-1111-4111-8111-111111111111',two='22222222-2222-4222-8222-222222222222';
  const start=pageId=>api.startAttempt('s',{examId,pageId});
  await assert.rejects(start(),{code:'failed-precondition'});
  await assert.rejects(start('-'.repeat(36)),{code:'failed-precondition'});
  const {attemptId}=await start(one);
  assert.equal((await start(one)).sessionVersion, 1);
  const info=(await api.getExamInfo('s',{examId})).activeAttempt;
  assert.equal(info.exam.questions,undefined);assert.equal(info.exam.originalPaper,undefined);
  assert.equal(info.userAnswers,undefined);assert.equal(info.activePage,undefined);
  const conflict={code:'session-conflict'};
  await assert.rejects(start(two),conflict);
  const save={attemptId,pageId:one,fromPage:0,revision:1,answers:{0:1}};
  await api.saveAnswers('s',save);
  time+=30000;
  const events=[{code:'pointer',at:time,awayMs:null},{code:'print',at:time+1,awayMs:null}];
  await api.saveAnswers('s',{attemptId,pageId:one,heartbeat:true,violations:events});
  time+=20000;
  await assert.rejects(start(two),conflict);
  time+=26000;
  const next=await start(two);
  assert.deepEqual(next.userAnswers,{0:1});assert.equal(next.revision,1);
  assert.equal(next.cheatCount,2);
  await assert.rejects(api.saveAnswers('s',{...save,revision:2}),conflict);
  await assert.rejects(api.submitAttempt('s',save),conflict);
  await assert.rejects(api.saveAnswers('s',{...save,heartbeat:true}),conflict);
  await api.saveAnswers('s',{...save,pageId:two,revision:2,leave:true});
  assert.equal((await start(one)).sessionVersion, 3);
  await api.submitAttempt('s',{...save,violations:[]});
  assert.deepEqual(rows.get('submissions/'+attemptId).violations,events);
  assert.equal(rows.get('submissions/'+attemptId).recoveries,1);
});

test('current teacher settings apply on resume without resetting the paper or time', async () => {
  const {db,rows}=fakeDatabase();
  const api=createExamService(db);
  const {examId}=await api.publishExam('t',{...input,securityLevel:'off'});
  const session=await api.startAttempt('s',{examId});
  const exam=rows.get('exams/'+examId);
  Object.assign(exam,{securityLevel:'strict',isAntiCheat:true});
  const info=(await api.getExamInfo('s',{examId})).activeAttempt;
  assert.equal(info.exam.securityLevel,'strict');
  assert.equal(info.exam.questions,undefined);
  await assert.rejects(api.startAttempt('s',{examId}),{code:'failed-precondition'});
  const pageId='11111111-1111-4111-8111-111111111111';
  const resumed=await api.startAttempt('s',{examId,pageId});
  assert.equal(resumed.deadline,session.deadline);
  assert.equal(resumed.exam.securityLevel,'strict');
  assert.deepEqual(resumed.exam.questions,session.exam.questions.slice(0,1));
  Object.assign(exam,{securityLevel:'normal',isAntiCheat:false});
  assert.equal((await api.startAttempt('s',{examId})).exam.securityLevel,'normal');
  await assert.rejects(api.submitAttempt('s',{attemptId:session.attemptId,pageId,answers:{}}),{code:'session-conflict'});
  await api.submitAttempt('s',{attemptId:session.attemptId,answers:{}});
});

test('strict delivery returns one question, filters math, saves on advance and prevents stale changes',async()=>{
  const {db,rows}=fakeDatabase();
  const api=createExamService(db);
  const {examId}=await api.publishExam('t',{...input,originalPaper:null,securityLevel:'strict',
    examFlow:{mode:'single',allowBack:false},mathDictionary:{Q2:'second formula',missing:'secret'}});
  const pageId='11111111-1111-4111-8111-111111111111';
  const session=await api.startAttempt('s',{examId,pageId});
  assert.equal(session.exam.questionCount,2);
  assert.equal(session.exam.questions.length,1);
  assert.doesNotMatch(JSON.stringify(session),/Q2|second formula|correctAnswer/);
  assert.deepEqual(session.exam.mathDictionary,{});
  assert.ok(session.watermark);
  const request={attemptId:session.attemptId,pageId,fromPage:0,revision:1,nextPage:1,answers:{0:1,1:[2]},
    violations:[{code:'rightHold',at:123}]};
  const result=await api.saveAnswers('s',request);
  assert.deepEqual(result.userAnswers,{0:1});
  assert.equal(result.exam.questions.length,1);
  assert.equal(result.exam.questions[0].content,'Q2');
  assert.deepEqual(result.exam.mathDictionary,{Q2:'second formula'});
  assert.doesNotMatch(JSON.stringify(result),/Ẩn đáp án|correctAnswer/);
  assert.equal((await api.saveAnswers('s',request)).exam.delivery.index,1);
  const alert=rows.get('exams/'+examId+'/alerts/'+session.attemptId);
  assert.equal(alert.code,'rightHold');
  assert.doesNotMatch(JSON.stringify(alert),/answers|questions|pageId|activePage/);
  await assert.rejects(api.saveAnswers('s',{...request,fromPage:1,nextPage:0,revision:2}),{code:'failed-precondition'});
  await assert.rejects(api.saveAnswers('s',{...request,nextPage:undefined,revision:3}),{code:'failed-precondition'});
  const again=await api.startAttempt('s',{examId,pageId});
  assert.equal(again.exam.delivery.index,1);
  const done=await api.submitAttempt('s',{...request,fromPage:1,answers:{0:0,1:[0,2]}});
  assert.equal(done.score,10);
});

test('original paper only exposes the selected image and keeps continuation pages accessible',async()=>{
  const {db}=fakeDatabase();
  const api=createExamService(db);
  const {examId}=await api.publishExam('t',{...input,securityLevel:'strict',originalPaper:{...paper,starts:[1,1]}});
  const pageId='11111111-1111-4111-8111-111111111111';
  const start=await api.startAttempt('s',{examId,pageId});
  assert.deepEqual(start.exam.originalPaper.pages,[paper.pages[0],null]);
  const save={attemptId:start.attemptId,pageId,fromPage:0,nextPage:1,answers:{0:1},revision:1};
  const next=await api.saveAnswers('s',save);
  assert.deepEqual(next.exam.originalPaper.pages,[null,paper.pages[1]]);
  assert.deepEqual(next.exam.questions,[]);
  const back=await api.saveAnswers('s',{...save,fromPage:1,nextPage:0,revision:2});
  assert.deepEqual(back.exam.delivery.indices,[0,1]);
  assert.deepEqual(back.userAnswers,{0:1});
});
