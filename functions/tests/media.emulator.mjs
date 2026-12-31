import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {sweepMedia} from '../examMedia.js';
import {createExamService} from '../examService.js';

if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Local emulator only');
initializeApp({projectId:'demo-dolphin-access'});
const db=getFirestore(), service=createExamService(db);
const teacher='media-teacher', student='media-student';
await db.collection('users').doc(teacher).set({role:'teacher'});
await db.collection('users').doc(student).set({role:'student'});
const data='data:image/jpeg;base64,'+'/9j/AAAA'.repeat(100000);
const {url}=await service.storeExamImage(teacher,{data});
const {examId}=await service.publishExam(teacher,{
    title:'Local',duration:10,attemptLimit:1,reviewSettings:{mode:'never'},examFlow:{mode:'all'},
    questions:[{type:'single',content:'Q',options:['A','B'],correctAnswer:1}],
    originalPaper:{pages:[url],starts:[1]},
});
const get=uid=>service.getExamImage(uid,{imageId:url.split('/').pop()});
await assert.rejects(get(student),{code:'permission-denied'});
const attempt=await service.startAttempt(student,{examId});
assert.equal((await get(student)).data,data);
assert.equal(attempt.exam.originalPaper.pages[0],url);
assert.equal((await service.submitAttempt(student,{attemptId:attempt.attemptId,answers:{0:1}})).score,10);
await assert.rejects(get(student),{code:'permission-denied'});
assert.equal((await get(teacher)).data,data);
const abandoned=await service.storeExamImage(teacher,{data});
const orphan=db.collection('examMedia').doc(abandoned.url.split('/').pop());
await sweepMedia(db,()=>Date.now()+86400000*2);
assert.equal((await orphan.get()).exists,false);
assert.equal((await orphan.collection('parts').get()).size,0);
assert.equal((await get(teacher)).data,data);
await service.deleteExam(teacher,{examId});
assert.equal((await get(teacher)).data,data,'a taken exam keeps its pictures');
const unused=await service.storeExamImage(teacher,{data});
const draft=await service.publishExam(teacher,{title:'Untaken',duration:10,attemptLimit:1,reviewSettings:{mode:'never'},examFlow:{mode:'all'},
    questions:[{type:'single',content:'[IMG: '+unused.url+']',options:['A','B'],correctAnswer:1}]});
await service.deleteExam(teacher,{examId:draft.examId});
const gone=db.collection('examMedia').doc(unused.url.split('/').pop());
assert.equal((await gone.get()).exists,false);
assert.equal((await gone.collection('parts').get()).size,0);
console.log('PASS private media on Firestore emulator');
await db.terminate();
