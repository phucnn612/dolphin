import test from 'node:test';
import assert from 'node:assert/strict';
import {DOMParser} from '@xmldom/xmldom';
import JSZip from 'jszip';
import {docx} from '../src/features/exams/services/examExports.js';
import {decodeMtef} from '../src/shared/math/mtef.js';
import {numericValue,scoreQuestion,shuffleQuestionOptions} from '../functions/questionTypes.js';
import {identify,alignKeys,keyManager} from '../functions/keyManager.js';
import {publicQuestions} from '../functions/policy.js';
import {paperParts,headerInfo,groupRange,sharedParts,cleanRows,comparePapers} from '../src/features/exams/parsers/intake.js';
import {zoneOf,twoColumns,paperCorners,expandInk} from '../src/features/exams/parsers/zones.js';

const single={content:'Test',options:['A','B','C'],correctAnswer:0,type:'single'};
const reverse=a=>[...a].reverse();

test('regrading follows immutable positions even with identical options, stems and shuffled rows',()=>{
    const original=identify([single,{...single,type:'multiple',correctAnswer:[0,2]},
        {...single,type:'dropdown',choices:['red','blue'],correctAnswer:[0,1,1]},
        {...single,type:'multi_true_false',correctAnswer:[false,true,false]},
        {...single,options:['x','x','y']}]);
    const attempt=original.map(q=>shuffleQuestionOptions(q,reverse)).reverse();
    const keys=[2,[0,1],[0,0,1],[true,false,false],1];
    const changed=original.map((q,i)=>({...q,correctAnswer:keys[i]}));
    const result=alignKeys(attempt,changed);
    assert.deepEqual(result.map(q=>q.correctAnswer),[1,[false,false,true],[0,1,1],[2,1],0]);
    assert.ok(publicQuestions(result).every(q=>!('sourceId' in q)&&!('optionIds' in q)&&!('correctAnswer' in q)));
    assert.throws(()=>alignKeys([single],identify([single])));
    assert.deepEqual(alignKeys(result,original),attempt);
});

test('teacher key actions check owner and version, preview without writes, apply and restore',async()=>{
    const store=new Map();
    const ref=(c,id)=>({id,path:c+'/'+id,collection:k=>({doc:n=>ref(c+'/'+id+'/'+k,n)})});
    const tx={get:async r=>({data:()=>store.get(r.path)}),update:(r,v)=>store.set(r.path,{...store.get(r.path),...v}),set:(r,v)=>store.set(r.path,v)};
    const manage=keyManager({runTransaction:f=>f(tx)},ref,()=>123);
    const [q]=identify([single]);
    store.set('examSecrets/e',{teacherId:'t',questions:[q]});
    store.set('submissionSecrets/s',{teacherId:'t',questions:[shuffleQuestionOptions(q,reverse)],answers:{0:1}});
    store.set('submissions/s',{teacherId:'t',examId:'e',score:0});
    const input={examId:'e',version:0,edit:{index:0,key:1}};
    const batch={submissions:['s']};
    await assert.rejects(manage('other',{...input,action:'save'}),{code:'permission-denied'});
    await assert.rejects(manage('t',{...input,edit:{index:0,key:5},action:'save'}));
    const preview=await manage('t',{...input,...batch,action:'preview'});
    assert.equal(preview.results[0].score,10);
    assert.equal(store.get('submissions/s').score,0);
    await manage('t',{...input,action:'save'});
    await assert.rejects(manage('t',{...input,action:'save'}),{code:'failed-precondition'});
    await manage('t',{...batch,examId:'e',version:1,action:'apply'});
    assert.equal(store.get('submissions/s').score,10);
    const key=store.get('examSecrets/e/keyHistory/1').before;
    await manage('t',{examId:'e',version:1,edit:{index:0,key},action:'save'});
    await manage('t',{...batch,examId:'e',version:2,action:'apply'});
    assert.equal(store.get('submissions/s').score,0);
});

test('limited arithmetic is opt-in, with precedence, constants and invalid input checks',()=>{
    const q={type:'short_answer',answerKind:'number',acceptedAnswers:['9']};
    assert.equal(scoreQuestion(q,'sqrt(81)'),0);
    assert.equal(scoreQuestion({...q,allowExpression:true},'sqrt(81)'),1);
    assert.equal(numericValue('2^3^2',true),512);
    assert.equal(numericValue('-2^2',true),-4);
    assert.equal(numericValue('π/2 + pi/2',true),Math.PI);
    for(const s of ['0/0','1/0','2^999','Math.PI','sqrt(-1)','2(4)','1+(3','2+','()','1'.repeat(400)]){
        assert.ok(Number.isNaN(numericValue(s,true)),s);
    }
});

test('Word contains editable native fraction, powers, radicals and fallback invalid source',async()=>{
    globalThis.DOMParser=DOMParser;
    try{
        const zip=await JSZip.loadAsync(await docx([{...single,content:'$\\frac{x^2}{\\sqrt{2}}$ and $\\badxyz$'}],'T'));
        const xml=await zip.file('word/document.xml').async('string');
        for(const token of ['<m:oMath>','<m:f>','<m:sSup>','<m:rad>','\\badxyz'])assert.ok(xml.includes(token),token);
    }finally{delete globalThis.DOMParser;}
});
test('classic MathType integral and sum',()=>{
    const slot=c=>[1,2,131,c.charCodeAt(0),0,0];
    for(const [id,expected] of [[21,'\\int'],[22,'\\iint'],[29,'\\sum'],[31,'\\prod']]){
        const expr=[3,1,0,3,0,1,3,id,id>=29?2:0,0,...slot('x'),0,0,0];
        assert.equal(decodeMtef(expr),expected+' x');
    }
});
test('group context, per-code comparison, safe edits and metadata',()=>{
    const rows=groupRange([single,single],1,2,'Bài đọc','Đoạn một','Dữ liệu<br>Hình');
    assert.deepEqual(sharedParts(rows[0]),['Dữ liệu<br>Hình','Test']);
    assert.equal(groupRange(rows,2,2,'','','')[1].group,undefined);
    assert.equal(cleanRows([{...single,content:'a\u200bb $c\u200bd$'}]).next[0].content,'ab $c\u200bd$');
    assert.equal(comparePapers([{...single,examCode:'101'},{...shuffleQuestionOptions(single,reverse),examCode:'102'}])[0].conflicts,0);
    assert.deepEqual(headerInfo('Mã đề 301 · Lớp 12'),{examCode:'301',grade:'12'});
    assert.equal(paperParts('<p>Mã đề 101</p><p>Câu 1. A?</p><p>Mã đề 102</p><p>Câu 1. B?</p>').length,2);
});
test('geometry finds uneven columns and paper corners and avoids cropping keys',()=>{
    const items=[0,370].flatMap((x,i)=>['Câu '+(i+1)+'. Hỏi','A. 1','B. 2'].map(str=>({x,w:290,str})));
    assert.deepEqual(twoColumns(items,1000).map(c=>c.length),[3,3]);
    assert.equal(zoneOf('A. x = 2'),'Công thức');
    const data=new Uint8ClampedArray(100*100*4);
    for(let y=8;y<92;y++)for(let x=10;x<88;x++)data[(100*y+x)*4+1]=255;
    const canvas={width:100,height:100,getContext:()=>({getImageData:()=>({data})})};
    assert.equal(paperCorners(canvas).length,4);
    const box={x:.1,y:.1,w:.5,h:.5,page:1};
    assert.ok(expandInk(canvas,box,[]).w>box.w);
    assert.throws(()=>expandInk(canvas,box,[{text:'Đáp án: B',page:1,top:.59,bottom:.63}]));
});
