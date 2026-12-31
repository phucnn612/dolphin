import {test} from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {parseNumber,scorePlanError,scoreAnswers,scoreQuestion} from '../functions/questionTypes.js';
import {validateQuestions,publicQuestions} from '../functions/policy.js';
import {pointsFor,creditFor,variant,compose,matrix,profile,replaceText,ruleLines,moveImage,duplicates} from '../src/features/exams/utils/examStudio.js';
import {decodeMtef} from '../src/shared/math/mtef.js';
import {projection,evenLight} from '../src/features/exams/parsers/scanRepair.js';
import {docx,spreadsheet,excelRows,exportCodes} from '../src/features/exams/services/examExports.js';
import {createImportService} from '../functions/importService.js';

const a={num:1,section:'I',type:'single',content:'Tính tích phân của hàm số',options:['X','Y'],correctAnswer:0};
const b={num:1,section:'II',type:'multi_true_false',content:'Hàm số',options:['x','y','z','t'],correctAnswer:[true,false,false,true]};
test('server weighted score and custom credit remain private where appropriate',()=>{
    const rows=creditFor(pointsFor([a,b],'section',new Map([['I',3],['II',7]])),[.1,.25,.5,1]);
    validateQuestions(rows);
    assert.equal(scorePlanError(rows),'');
    assert.equal(scoreAnswers(rows,{0:0,1:[true,false,true,true]}).score,6.5);
    assert.equal(scoreAnswers(rows,{0:0,1:[true,false,false,true]}).score,10);
    assert.equal(scoreQuestion(rows[1],[]),0);
    assert.equal(publicQuestions(rows)[0].points,3);
    assert.ok(!('correctAnswer' in publicQuestions(rows)[0]));
    assert.throws(()=>validateQuestions([rows[0],b]));
    assert.throws(()=>validateQuestions(creditFor(rows,[1,.2,.3,1])));
    assert.equal(scoreAnswers([a,b],{0:0}).score,5);
});
test('bank samples full groups and keeps pinned options and keys',()=>{
    const rows=[{...a,group:'X',fixedQuestion:true},{...a,group:'X',num:2},{...a,num:3,fixedOptions:true}];
    const pool=matrix(rows);
    const sample=compose(pool,new Map([...pool.keys()].map(k=>[k,1])),()=>0);
    assert.equal(sample.length,2);
    const mixed=variant(rows,()=>0);
    assert.equal(mixed[0].options[mixed[0].correctAnswer],'X');
    assert.deepEqual(mixed[2].options,rows[2].options);
    assert.throws(()=>compose(pool,new Map([...pool.keys()].map(k=>[k,3]))));
});
test('literal replacements keep markup and media intact',()=>{
    const tag='[IMG: data:image/png;base64,AAAA]';
    const rows=[{...a,content:'<b>AAAA</b>'+tag},b];
    const {hits,next}=replaceText(rows,'AAAA','B');
    assert.equal(hits,1);assert.equal(next[0].content,'<b>B</b>'+tag);
    assert.equal(moveImage(rows,0,'content',tag,1)[1].content,b.content+'<br>'+tag);
    assert.match(ruleLines('<p>Bài tập 18: thử</p>','Bài tập'),/Câu 18\./);
    assert.equal(duplicates([a,a]).length,1);
    assert.equal(profile([a,b]).subject,'Toán');
    assert.deepEqual(profile([a,{...a,num:4}]).gaps,['2–3']);
});
test('short numeric answers support integer fractions and reject malformed inputs',()=>{
    assert.equal(parseNumber(' -3 / 4 '),-.75);
    assert.equal(parseNumber('1/-2'),-.5);
    for(const s of ['1/0','2/3/4','3.5/7','/2','3/'])assert.ok(Number.isNaN(parseNumber(s)));
});
test('legacy Equation Editor fraction, strict fallback and perspective',()=>{
    const slot=c=>[1,2,131,c.charCodeAt(0),0,0];
    const bytes=[3,1,0,3,0,1,3,14,0,0,...slot('x'),...slot('y'),0,0,0];
    assert.equal(decodeMtef(bytes),'\\frac{x}{y}');
    assert.throws(()=>decodeMtef(bytes.slice(0,9)));
    const map=projection([[0,0],[90,0],[100,90],[0,90]]);
    assert.deepEqual(map(0,0),[0,0]);assert.ok(Math.abs(map(1,1)[0]-100)<1e-6);
    assert.throws(()=>projection([[1,0],[1,0],[1,0],[1,0]]));
    const gray=new Uint8Array(256).fill(180);gray[10]=30;evenLight(gray,16,16);
    assert.ok(gray[0]>240&&gray[10]<60);
});
test('export separates student files and answer workbook, no Excel formulas',async()=>{
    const row={...a,explanation:'PrivateSolution',content:'=2+2 <b>test</b>'};
    const word=await JSZip.loadAsync(await docx([row],'Title'));
    const text=await word.file('word/document.xml').async('string');
    assert.ok(text.includes('Title')&&!text.includes('PrivateSolution'));
    const excel=await JSZip.loadAsync(await spreadsheet(excelRows([row])));
    const sheet=await excel.file('xl/worksheets/sheet1.xml').async('string');
    assert.ok(sheet.includes('PrivateSolution')&&!sheet.includes('<f>'));
    const multi=await JSZip.loadAsync(await exportCodes([[a,b],[b,a]],'Đề'));
    assert.deepEqual(Object.keys(multi.files),['101.docx','102.docx','dap-an.xlsx']);
});
test('Gemini level classification accepts only bounded ordered results',async()=>{
    // No open attempts: the 2.2 exam guard queries attempts before any AI call.
    const none={where:()=>none,select:()=>none,get:async()=>({docs:[]})};
    const db={collection:()=>({doc:()=>({get:async()=>({data:()=>({role:'teacher'})})}),where:()=>none})};
    const service=createImportService(db,{generate:async()=>JSON.stringify({text:'1,3'})});
    assert.deepEqual(await service.extractDocument('user',{mode:'difficulty',stems:['A','B']}),{levels:[1,3]});
    await assert.rejects(service.extractDocument('user',{mode:'difficulty',stems:['A']}));
});
