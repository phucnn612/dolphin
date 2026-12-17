import test from 'node:test';
import assert from 'node:assert/strict';
import {DOMParser} from '@xmldom/xmldom';
import {toWordMath} from '../src/features/exams/services/wordMath.js';
import {conflicts,hybridSelection} from '../src/features/exams/parsers/hybrid.js';
import {compareOcr} from '../src/features/exams/parsers/ocrCheck.js';
import {pageReader,pauseControl} from '../src/features/exams/services/ocrProgress.js';
import {auditQuestions} from '../src/features/exams/utils/examAudit.js';
import {learnedCorrections,replaceText,ruleLines} from '../src/features/exams/utils/examStudio.js';

test('editable Word integral has both native bounds',()=>{
    globalThis.DOMParser=DOMParser;
    try{
        const xml=toWordMath('$\\int_0^2 x dx$');
        assert.match(xml,/<m:nary>/);
        assert.match(xml,/<m:sub>.*>0<.*<\/m:sub>/);
        assert.match(xml,/<m:sup>.*>2<.*<\/m:sup>/);
    }finally{delete globalThis.DOMParser;}
});
test('OCR flags mismatches and does not copy a second-pass number',()=>{
    const data=labels=>({blocks:[{paragraphs:[{lines:labels.map((text,i)=>({text,bbox:{x0:2,y0:20*i,y1:20*i+14}}))}]}]});
    const first=data(['A. 15','B. 189','G. 47','D. 32']);
    assert.ok(compareOcr(first));
    compareOcr(first,data(['A. 15','B. 169','C. 47','D. 32']));
    const lines=first.blocks[0].paragraphs[0].lines;
    assert.equal(lines[1].text,'B. 189');
    assert.ok(lines[1].check);
    assert.equal(lines[2].text,'C. 47');
    assert.ok(lines[2].check);
});
test('mixed mode skips conflicting fields and preserves edited fields across pages',()=>{
    const box=(page,field)=>({page,field,x:.1,y:.1,w:.2,h:.1,region:'Công thức'});
    const original={content:'X',options:['Y','Z']};
    const entries=[{original,q:{...original,options:['Y','Revised']},boxes:[box(1,0),box(2,1),box(3,2)]},
        {original,q:original,boxes:[box(1,0)]}];
    const hits=conflicts(entries);
    assert.equal(hits.size,2);
    assert.deepEqual(hybridSelection(entries,hits,()=>false).map(e=>e.pending),[{1:'replace'},{}]);
});
test('audit catches missing denominator, figure and shuffled duplicate',()=>{
    const a={content:'Xem hình bên $\\frac{3}{}$',options:['1','2'],ocrUncertain:true};
    const [first,last]=auditQuestions([a,{...a,options:['2','1']}]);
    for(const text of ['thiếu tử','chưa thấy ảnh','OCR'])assert.ok(first.some(s=>s.includes(text)));
    assert.ok(last.some(s=>s.includes('Trùng nội dung')));
});
test('template rewrites only labels at boundaries',()=>{
    assert.equal(ruleLines('<p>Mục 2: Tính (A)</p>\n<p>[A] 1</p>\n<p>Khóa</p>',
        {prefix:'Mục',heading:'Khóa',brackets:true}),'<p>Câu 2. Tính (A)</p>\n<p>A. 1</p>\n<p>ĐÁP ÁN</p>');
});
test('resuming after reload rebuilds OCR report, keyed by content and user',async()=>{
    const store=new Map();
    const storage={loadDraft:k=>store.get(k),deleteScanRecords:prefix=>{for(const id of store.keys())if(id.startsWith(prefix))store.delete(id);},writeDraft:(k,v)=>v?store.set(k,structuredClone(v)):store.delete(k)};
    let calls=0;
    async function run(uid,content){
        const report={lines:[]};
        const read=async()=>{calls++;report.lines.push({text:content});report.markedPages=new Set([1]);return content;};
        const control=pauseControl(new AbortController().signal);
        const reader=await pageReader({uid,file:new File([content],'same.pdf'),read,remember:true,storage,control,report,progress:()=>{}});
        assert.equal(await reader({},1,1),content);
        assert.equal(report.lines[0].text,content);
        assert.ok(report.markedPages.has(1));
    }
    await run('a','one');await run('a','one');assert.equal(calls,1);
    await run('b','one');await run('a','two');assert.equal(calls,3);
});
test('cancel releases a paused reader',async()=>{
    const controller=new AbortController(),control=pauseControl(controller.signal);
    control.pause();const waiting=control.ready();controller.abort();
    await assert.rejects(waiting,{name:'AbortError'});
});

test('word learning excludes numbers and never changes part of another word',()=>{
    const pairs=[['Tính tich phân','Tính tích phân'],['Tính 169','Tính 189'],['Đặt $abc$','Đặt $def$']];
    const rows=pairs.map(([,content],num)=>({num,content}));
    const entries=pairs.map(([content],num)=>({original:{num,content}}));
    assert.deepEqual(learnedCorrections(rows,entries),[{find:'tich',value:'tích',word:true}]);
    assert.equal(replaceText([{content:'tich tichphan'}],'tich','tích',true).next[0].content,'tích tichphan');
});
