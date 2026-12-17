import test from 'node:test';
import assert from 'node:assert/strict';
import {threeColumns,cleanMargins,estimateSkew} from '../src/features/exams/parsers/pageLayout.js';
import {decodeMtef} from '../src/shared/math/mtef.js';
import {batchEdit,applyVariant} from '../src/features/exams/utils/bulkEdit.js';
import {attemptQuestions} from '../functions/policy.js';
import {scoreAnswers} from '../functions/questionTypes.js';
import katex from 'katex';
import 'katex/contrib/mhchem';

test('three-column detection requires anchors in each column and repeated marginal text',()=>{
    const items=[0,1,2].flatMap(n=>['Câu '+(n+1)+'. Hỏi','A. Một','B. Hai'].map(str=>({str,x:n*200+10,w:156})));
    assert.deepEqual(threeColumns(items,600).map(a=>a.length),[3,3,3]);
    assert.equal(threeColumns(items.map(i=>({...i,str:'A. Chọn'})),600),null);
    const rows=[1,2,3].flatMap(page=>['Đề mẫu','Câu 1. Không bỏ','Trang '+page+'/3'].map(text=>({source:{page,text,top:.02,bottom:.04}})));
    assert.equal(cleanMargins(rows,3,{}).length,3);
});

test('projection deskew returns the corrective angle or zero on blank paper',()=>{
    const points=Array.from({length:5},(_,i)=>Array.from({length:440},(_,x)=>[x,Math.round(i*40+Math.tan(Math.PI/60)*x)])).flat();
    assert.equal(estimateSkew(points,450,320),-3);
    assert.equal(estimateSkew([],450,320),0);
});

test('MathType 5 nested system, annotated arrow, contour integral and braces render',()=>{
    const ch=s=>[...s].flatMap(x=>[2,0,131,x.charCodeAt(0)&255,x.charCodeAt(0)>>8]);
    const line=v=>[1,0,...v,0];
    const tmpl=(n,v,...slots)=>[3,0,n,v,0,...slots.flat(),0];
    const cases=tmpl(2,1,line([4,0,0,0,...line(ch('x=2')),...line(ch('y=3')),0]));
    for(const [expr,part] of [[cases,'cases'],[tmpl(14,36,line(ch('t'))),'longrightarrow'],[tmpl(15,6,line(ch('x')),line(ch('b')),line(ch('a'))),'oiint'],[tmpl(24,1,line(ch('ab')),line(ch('2'))),'overbrace']]){
        const result=decodeMtef([5,1,0,0,0,0,0,...line(expr),0]);
        assert.ok(result.includes(part),result);
        katex.renderToString(result,{throwOnError:true});
    }
});

test('bulk keys are atomic, variants reject repeated numbers and split/merge preserve a key',()=>{
    const rows=[1,2,3].map(num=>({num,content:'Đầu. Sau',options:['A','B'],correctAnswer:0}));
    assert.throws(()=>batchEdit(rows,{start:1,end:3,action:'keys',value:'ABC'}));
    assert.deepEqual(rows.map(r=>r.correctAnswer),[0,0,0]);
    const split=batchEdit(rows,{start:1,end:1,action:'split',value:'Sau'});
    assert.equal(split[1].correctAnswer,0);
    const merged=batchEdit(split,{start:1,end:2,action:'merge'});
    assert.equal(merged[0].correctAnswer,0);
    assert.equal(merged.length,3);
    assert.throws(()=>applyVariant(split,{1:'B'}));
    assert.deepEqual(applyVariant(rows,{1:'B',3:'A'}).map(r=>r.correctAnswer),[1,-1,0]);
});

test('100 generated shuffle scenarios preserve groups, section boundaries, pins and scoring',()=>{
    for(let seed=0;seed<100;seed++) {
        let counter=seed;
        const list=Array.from({length:12},(_,i)=>({num:i+1,content:'question '+i,options:['a','b','c'],type:'single',correctAnswer:i%3,
            section:i<7?'I':'II',group:[1,2,3].includes(i)?'reading':'',fixedQuestion:i===5,fixedOptions:i===6}));
        const output=attemptQuestions({shuffleQuestions:true,shuffleOptions:true},list,max=>((counter++*47)%max));
        const at=output.findIndex(q=>q.num===2);
        assert.deepEqual(output.slice(at,at+3).map(q=>q.num),[2,3,4]);
        assert.equal(output[5].num,6);
        assert.deepEqual(output.find(q=>q.num===7).options,['a','b','c']);
        assert.ok(output.slice(7).every(q=>q.section==='II'));
        const answers=Object.fromEntries(output.map((q,i)=>[i,q.options.indexOf(['a','b','c'][(q.num-1)%3])]));
        assert.equal(scoreAnswers(output,answers).score,10);
    }
});
