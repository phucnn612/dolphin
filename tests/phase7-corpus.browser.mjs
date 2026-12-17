// node tests/phase7-corpus.browser.mjs playwright report.json [count-per-category]
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import JSZip from 'jszip';
import CFB from 'cfb';
const {chromium}=createRequire(import.meta.url)(process.argv[2]||'playwright');
const phase8=process.argv.includes('--phase8');
const limit=Number(process.argv[4]||200);
const shard=Number(process.argv[5]||0),shards=Number(process.argv[6]||1);
if(!Number.isInteger(shard)||!Number.isInteger(shards)||shard<0||shard>=shards||shards>16||limit<1||!Number.isInteger(limit))throw Error('Invalid partition');
const server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null},cacheDir:'node_modules/.vite-qa7-'+shard});
const stats={}, results=[];
let browser;
function formula(n){
  const line=x=>[1,0,...x,0],ch=x=>[...String(x)].flatMap(c=>[2,0,131,c.charCodeAt(0),0]);
  const m=[5,1,0,6,0,68,83,77,84,54,0,0,...line([3,0,11,0,0,...line(ch(n)),...line(ch(2)),0]),0];
  const h=Buffer.alloc(28);h.writeUInt16LE(28);h.writeUInt32LE(m.length,8);
  const ole=CFB.utils.cfb_new();
  CFB.utils.cfb_add(ole,'Equation Native',Buffer.concat([h,Buffer.from(m)]));
  return CFB.write(ole,{type:'buffer'});
}
async function word(lines,n,math,calculus){
  const integral='<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:nary><m:naryPr><m:chr m:val="∫"/></m:naryPr><m:sub><m:r><m:t>0</m:t></m:r></m:sub><m:sup><m:r><m:t>'+n+'</m:t></m:r></m:sup><m:e><m:r><m:t>1 dx</m:t></m:r></m:e></m:nary></m:oMath>';
  const z=new JSZip();
  const object='<w:object><o:OLEObject ProgID="Equation.DSMT4" r:id="eq"/></w:object>';
  const body=lines.map((s,i)=>'<w:p><w:r><w:t>'+s+'</w:t>'+(math&&!i?object:'')+'</w:r>'+(calculus&&!i?integral:'')+'</w:p>').join('');
  z.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="urn:relationships" xmlns:o="urn:schemas-microsoft-com:office:office"><w:body>'+body+'</w:body></w:document>');
  if(math){
    z.file('word/embeddings/e.bin',formula(n));
    z.file('word/_rels/document.xml.rels','<Relationships><Relationship Id="eq" Target="embeddings/e.bin"/></Relationships>');
  }
  return z.generateAsync({type:'base64'});
}
try{
  await server.listen();
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage(), source=await browser.newPage();
  const url=server.resolvedUrls.local[0];
  await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await page.goto(url);
  await page.evaluate(async()=>{
    const {readExam,readPdf}=await import('/src/features/exams/parsers/batchFiles.js');
    const {withLocalOcr}=await import('/src/features/exams/parsers/scanOcr.js');
    const {parseQuestionsFromHtml}=await import('/src/features/exams/parsers/questionParser.js');
    const pdf=await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    pdf.GlobalWorkerOptions.workerSrc=(await import('/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    let read;
    const report={lines:[]};
    await new Promise((resolve,reject)=>{
      window.ocr=withLocalOcr(reader=>new Promise(end=>{read=reader;window.end=end;resolve();}),report,()=>{},new AbortController().signal).catch(reject);
    });
    window.runCase=async({b64,kind})=>{
      const data=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
      const load=async()=>pdf;
      let rows;
      if(kind==='scan'||kind==='photo'){
        for(const k of Object.keys(report))delete report[k];
        report.lines=[];
        let html;
        if(kind==='scan')html=await readPdf(data,load,report,read);
        else{
          const bitmap=await createImageBitmap(new Blob([data]));
          try{html=await read(bitmap,1,1);}finally{bitmap.close();}
        }
        rows=parseQuestionsFromHtml(html,report);
      }else rows=(await readExam(new File([data],kind==='pdf'?'sample.pdf':'sample.docx'),load)).rows;
      return rows.map(q=>({flag:!!(q.ocrUncertain||q.ocrKeyReview),content:q.content,num:q.num,options:q.options,key:q.correctAnswer,group:q.group}));
    };
  });
  for(const kind of ['math','word','group','pdf','scan','photo',...(phase8?['calculus']:[])]){
    const count=Math.min(limit,kind==='photo'||kind==='group'||kind==='calculus'||(phase8&&kind==='scan')?100:200);
    for(let i=shard;i<count;i+=shards){
      const n=101+i*2, expected=[],lines=[];
      if(kind==='group')lines.push('Dựa vào bảng sau để trả lời câu 1 đến câu 2.','Dữ liệu chung '+n);
      for(let j=1;j<=(kind==='group'?2:1);j++){
        const key=(i+j)%4, options=Array.from({length:4},(_,k)=>String(n+j+((k-key+4)%4)));
        if(kind==='calculus')options[key]=String(n);
        if(phase8&&kind==='math')options[key]=String(n/2);
        const stem=kind==='calculus'?'Tính tích phân':kind==='math'?'Tính giá trị biểu thức '+(phase8?'sau':n):'Chọn số nhỏ nhất trong dãy '+n+' sau đây.';
        lines.push('Câu '+j+'. '+stem,...options.map((v,k)=>'ABCD'[k]+'. '+v),'Đáp án: '+'ABCD'[key]);
        expected.push({key,options,stem});
      }
      const t=Date.now();
      const result={kind,i,holdout:i%5===4};
      try{
        let b64;
        if(['pdf','photo','scan'].includes(kind)){
          await source.setContent('<style>@page{margin:0;size:900px 500px}body{margin:0;font:26px/64px Arial}canvas{width:900px;height:500px}</style>');
          const image=await source.evaluate(({lines,kind,i})=>{
            if(kind==='pdf'){document.body.style.padding='24px';document.body.innerText=lines.join('\n');return;}
            const c=document.createElement('canvas');c.width=1350;c.height=750;document.body.append(c);
            const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
            if(kind==='photo'){
              const g=ctx.createLinearGradient(0,0,1300,60);g.addColorStop(0,'#bdbdbd');g.addColorStop(1,'white');
              ctx.fillStyle=g;ctx.fillRect(0,0,c.width,c.height);ctx.rotate((i%7-3)*.009);
            }
            ctx.font=(39+i%4)+'px Arial';ctx.fillStyle='black';lines.forEach((s,j)=>ctx.fillText(s,65,95+j*105));
            return kind==='photo'?c.toDataURL('image/jpeg',.73).split(',')[1]:'';
          },{lines,kind,i});
          b64=image||(await source.pdf({preferCSSPageSize:true,printBackground:true})).toString('base64');
        }else b64=await word(lines,n,kind==='math',kind==='calculus');
        const rows=await page.evaluate(input=>window.runCase(input),{b64,kind});
        if(phase8)result.flagged=rows.some(q=>q.flag);
        const every=fn=>rows.length===expected.length&&rows.every((q,k)=>q.num===k+1&&fn(q,expected[k]));
        const clean=s=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
        Object.assign(result,{count:rows.length===expected.length,stem:every((q,e)=>clean(q.content).includes(e.stem)),
          choices:every((q,e)=>JSON.stringify(q.options.map(clean))===JSON.stringify(e.options)),key:every((q,e)=>q.key===e.key),
          structure:kind==='calculus'?every(q=>q.content.replace(/\s/g,'').includes('\\int_{0}^{'+n+'}1dx')):kind==='math'?every(q=>q.content.includes('\\frac{'+n+'}{2}')):kind==='group'?every(q=>q.group&&q.group===rows[0].group&&q.content.includes('Dữ liệu chung')):true});
        if(phase8 && !result.structure)result.formula=rows[0]?.content.slice(0,160);
        if(!result.choices||!result.key)result.actual=rows.map(q=>[q.key,q.options.map(v=>v.slice(0,22))]);
      }catch(e){result.error=e.message.slice(0,180);}
      result.ms=Date.now()-t;
      result.pass=['count','stem','choices','key','structure'].every(k=>result[k]);
      results.push(result);
      const bucket=stats[kind]??={total:0,pass:0,holdout:0,passedHoldout:0};
      bucket.total++;bucket.pass+=+result.pass;bucket.holdout+=+result.holdout;bucket.passedHoldout+=+(result.holdout&&result.pass);
      if(bucket.total%25===0||i+shards>=count){
        console.log(kind,i+1,bucket.pass);
        fs.writeFileSync(process.argv[3],JSON.stringify({phase:phase8?8:7,stats,results}));
      }
    }
  }
  await page.evaluate(()=>{window.end();return window.ocr;});
  console.log(stats);
  if(results.some(r=>r.error)||results.some(r=>!['scan','photo'].includes(r.kind)&&!r.pass))process.exitCode=1;
}finally{await browser?.close();await server.close();}
