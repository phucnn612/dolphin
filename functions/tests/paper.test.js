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
