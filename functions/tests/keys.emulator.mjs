import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {createExamService} from '../examService.js';

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Local emulator only');
initializeApp({projectId:'demo-dolphin-keys'});
const db=getFirestore(),api=createExamService(db);
try{
    const teacher='owner';
    for(const id of [teacher,'s1','s2','s3'])await db.collection('users').doc(id).set({role:id===teacher?'teacher':'student'});
    const {examId}=await api.publishExam(teacher,{title:'Test keys',duration:15,attemptLimit:1,shuffleOptions:true,shuffleQuestions:true,
        reviewSettings:{mode:'always'},questions:['First','Second'].map(content=>({content,type:'single',options:['A','B','C'],correctAnswer:0}))});
    const take=async uid=>{
        const {exam,attemptId}=await api.startAttempt(uid,{examId});
        const answers={};
        for(const [i,q] of exam.questions.entries()){
            assert.ok(!q.optionIds&&!('sourceId' in q)&&!('correctAnswer' in q));
            answers[i]=q.options.indexOf(q.content==='First'?'B':'A');
        }
        return ()=>api.submitAttempt(uid,{attemptId,answers});
    };
    const submissions=[];
    for(const uid of ['s1','s2']){
        const submit=await take(uid);
        const result=await submit();
        assert.equal(result.score,5);
        submissions.push(result.submissionId);
    }
    const ongoing=await take('s3');
    const run=(action,input={})=>api.manageKeys(teacher,{examId,action,...input});
    await assert.rejects(api.manageKeys('s1',{examId,action:'open'}),{code:'permission-denied'});
    const draft={version:0,edit:{index:0,key:1}};
    assert.equal((await run('open')).version,0);
    assert.ok((await run('preview',{...draft,submissions})).results.every(r=>r.previous===5&&r.score===10));
    await run('save',draft);
    await assert.rejects(run('save',draft),{code:'failed-precondition'});
    assert.equal((await ongoing()).score,10);
    await run('apply',{version:1,submissions});
    const score=async()=> (await db.collection('submissions').doc(submissions[0]).get()).data().score;
    assert.equal(await score(),10);
    const {history}=await run('open');
    await run('save',{version:1,edit:{index:0,key:history[0].before}});
    await run('apply',{version:2,submissions});
    assert.equal(await score(),5);
    console.log('PASS owner, active and submitted attempts, version conflict, shuffled key update, undo');
}finally{await db.terminate();}
