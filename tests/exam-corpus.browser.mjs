// node tests/exam-corpus.browser.mjs <playwright> <VNHSGE-main.zip> <report.json>
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { createServer } from 'vite';
const { chromium }=createRequire(import.meta.url)(process.argv[2]||'playwright');
const zip=await JSZip.loadAsync(fs.readFileSync(process.argv[3]));
const pairs=[], seen=new Set();
for(const path of Object.keys(zip.files).sort()){
  if(!path.includes('/Word format/')||!path.endsWith('.docx'))continue;
  const labels=zip.file(path.replace('/Word format/','/JSON format/').replace(/docx$/,'json'));
  if(!labels)continue;
  let rows;
  try{rows=JSON.parse((await labels.async('string')).replace(/^\uFEFF/,''));}catch{continue;}
  if(!Array.isArray(rows)||!rows.length||!rows.every(x=>typeof x?.Question==='string'))continue;
  const data=await zip.file(path).async('nodebuffer');
  const hash=createHash('sha256').update(data).digest('hex');
  if(seen.has(hash))continue;
  seen.add(hash);
  pairs.push({path,hash,rows,data});
}
console.log('Unique DOCX/JSON pairs',pairs.length);
if(pairs.length<100)throw Error('Cần tối thiểu 100 cặp đề và nhãn.');
const server=await createServer({server:{hmr:false,host:'127.0.0.1',port:0},cacheDir:'node_modules/.vite-corpus6',plugins:[{
  name:'corpus',configureServer(server){
    server.middlewares.use('/__corpus',async (_,res)=>{
      res.setHeader('Content-Type','text/html');
      res.end(await server.transformIndexHtml('/__corpus','<!doctype html><html><body></body></html>'));
    });
  }
}]});
let browser;
const results=[];
try{
  await server.listen();
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage(), url=server.resolvedUrls.local[0];
  await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await page.goto(url+'__corpus');
  for(const {path,hash,rows,data} of pairs){
    const result={path,hash,expected:rows.length};
    try{
      const qs=await page.evaluate(async b64=>{
        const {readBatchFile}=await import('/src/features/exams/parsers/batchFiles.js');
        const file=new File([Uint8Array.from(atob(b64),x=>x.charCodeAt(0))],'corpus.docx');
        const rows=await readBatchFile(file);
        const nonempty=s=>!s?.includes('[Cần bổ sung')&&!!s?.replace(/<[^>]+>/g,'').trim();
        return rows.map(q=>({n:q.num,k:q.options?.length||0,
          missingStem:!nonempty(q.content),missingChoice:q.options?.some(s=>!nonempty(s)),
          filled:nonempty(q.content)&&q.options?.length===4&&q.options.every(nonempty),
          a:q.type==='single'&&q.correctAnswer>=0?String.fromCharCode(65+q.correctAnswer):''}));
      },data.toString('base64'));
      Object.assign(result,{found:qs.length,missingStem:qs.filter(q=>q.missingStem).length,
        missingChoice:qs.filter(q=>q.missingChoice).length,wrongCount:qs.filter(q=>q.k!==4).length,filled:qs.filter(q=>q.filled).length,aligned:0,completeKeys:0,keys:0,correctKeys:0,labelled:0});
      rows.forEach((row,i)=>{
        const num=Number(row.Question.trim().match(/(?:Câu|Question|Bài)\s*(\d+)/i)?.[1]);
        const key=String(row.Choice||'').trim().toUpperCase();
        if(/^[A-H]$/.test(key))result.labelled++;
        if(!num||qs[i]?.n!==num||qs[i].k!==4)return;
        result.aligned++;
        if(qs[i].a&&/^[A-H]$/.test(key)){
          result.keys++;
          if(qs[i].a===key){result.correctKeys++;if(qs[i].filled)result.completeKeys++;}
        }
      });
    }catch(e){result.error=e.message.slice(0,140);}
    results.push(result);
    if(results.length%50===0)console.log('Read',results.length);
  }
  const stats={documents:results.length,errors:results.filter(r=>r.error).length,
    sameCount:results.filter(r=>r.found===r.expected).length};
  for(const k of ['expected','found','missingStem','missingChoice','wrongCount','filled','aligned','labelled','keys','correctKeys','completeKeys'])stats[k]=results.reduce((a,r)=>a+(r[k]||0),0);
  console.log(stats,results.find(r=>r.error));
  fs.writeFileSync(process.argv[4],JSON.stringify({stats,results},null,2));
  if(stats.errors||stats.found!==stats.expected||stats.sameCount!==stats.documents||
      stats.keys!==stats.correctKeys||stats.completeKeys<.99*stats.labelled||!stats.labelled)
    throw Error('Kiểm tra kết quả nhận diện và độ phủ đáp án trong báo cáo.');
}finally{await browser?.close();await server.close();}
