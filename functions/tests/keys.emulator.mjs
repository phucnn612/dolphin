import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {createExamService} from '../examService.js';

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Local emulator only');
initializeApp({projectId:'demo-dolphin-keys'});
const db=getFirestore(),api=createExamService(db);
// The call counter: calls made together do not wait for each other, and the 121st in a minute is refused.
{
 await api.rateLimit('limited');
 const start=Date.now();
 await Promise.all(Array.from({length:20},()=>api.rateLimit('limited')));
 console.log('20 calls at once:',Date.now()-start,'ms');
 for(let i=0;i<99;i++) await api.rateLimit('limited');
 await assert.rejects(api.rateLimit('limited'),{code:'resource-exhausted'});
 await api.rateLimit('someone-else');
}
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
    const single={type:'single',options:['A','B'],correctAnswer:0};
    const checked=await api.publishExam(teacher,{title:'Câu xác minh',duration:15,attemptLimit:1,verifyUnderstanding:true,
        reviewSettings:{mode:'always'},questions:[{...single,content:'Chính'},{...single,content:'Xác minh',check:'formula',checkApproved:true}]});
    const {attemptId}=await api.startAttempt('s1',{examId:checked.examId});
    const {submissionId}=await api.submitAttempt('s1',{attemptId,answers:{0:0,1:0}});
    const integrity=db.collection('integrityReports').doc(submissionId);
    assert.equal((await integrity.get()).data().checks.correct,1);
    await api.manageKeys(teacher,{examId:checked.examId,action:'save',version:0,edit:{index:1,key:1}});
    const apply=()=>api.manageKeys(teacher,{examId:checked.examId,action:'apply',version:1,submissions:[submissionId]});
    const graded=await apply();
    assert.equal(graded.results[0].score,10);
    assert.equal((await integrity.get()).data().checks.wrong,1);
    await integrity.delete();
    await apply();
    assert.equal((await integrity.get()).exists,false,'regrade must not restore an expired report');
    console.log('PASS regrade updates understanding checks separately and respects report expiry');
    const vars=[{name:'a',min:2,max:9,step:1,value:3}];
    const numeric={type:'short_answer',answerKind:'number',acceptedAnswers:['9'],content:'[[a]]²',params:{vars,answer:'a^2'}};
    const variant=await api.publishExam(teacher,{title:'Xác minh theo mã đề',duration:15,attemptLimit:1,verifyUnderstanding:true,
        personalVariants:true,reviewSettings:{mode:'always'},questions:[
            numeric,
            {...numeric,content:'2 × [[a]]',acceptedAnswers:['6'],check:'intermediate',checkApproved:true,params:{vars,answer:'2*a',inherit:true}},
            {type:'multi_true_false',content:'Với a=[[a]]',options:['a lẻ','a > 5'],correctAnswer:[true,false],
                params:{vars,truth:['a % 2 == 1','a > 5']}}
        ]});
    const trial=await api.startAttempt('s1',{examId:variant.examId});
    assert.equal(trial.exam.questions[1].pending,true);
    const {questions}= (await db.collection('attempts').doc(trial.attemptId).get()).data();
    const a=questions[0].variant.values.a;
    assert.equal(questions[1].variant.values.a,a);
    const mainAnswer={value:String(a*a)};
    const saved=await api.saveAnswers('s1',{attemptId:trial.attemptId,answers:{0:mainAnswer},revision:1,pending:[1]});
    assert.equal(saved.reveal.questions[1].content,'2 × '+a);
    const trialResult=await api.submitAttempt('s1',{attemptId:trial.attemptId,answers:{0:mainAnswer,1:{value:String(2*a)},2:questions[2].correctAnswer}});
    const review=await api.getReview('s1',{submissionId:trialResult.submissionId});
    assert.equal(review.submission.examSnapshot[1].content,'2 × '+a);
    assert.ok(review.submission.examSnapshot.every(q=>!q.pending));
    const keys=(action,input={})=>api.manageKeys(teacher,{examId:variant.examId,action,version:0,...input});
    assert.equal((await keys('open')).keys[2].computed,true);
    await assert.rejects(keys('save',{edit:{index:2,key:[true,true]}}),{code:'invalid-argument'});
    assert.equal((await keys('apply',{submissions:[trialResult.submissionId]})).results[0].score,10);
    assert.equal((await db.collection('integrityReports').doc(trialResult.submissionId).get()).data().checks.correct,1);
    console.log('PASS pending, inherited data, computed statements, review and regrade');
    console.log('PASS owner, active and submitted attempts, version conflict, shuffled key update, undo');
}finally{await db.terminate();}
