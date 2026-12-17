import {readAnswerTable,readVariants,sectionId} from './answerTable.js';
import {plain} from '../utils/examStudio.js';
import {questionProblem} from '../../../../functions/questionTypes.js';

export function appendices(html){
  const report={}, solutions=new Map(), keys=new Map();
  const lines=html.replace(/<\/(p|tr|div)>|<br\s*\/?>/gi,'\n').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const texts=lines.map(plain);
  let section='', current=null, firstSolution=lines.length;
  const put=(map,k,v)=>map.set(k,map.has(k)&&map.get(k)!==v?null:v);
  for(const [i,s] of texts.entries()){
    if(/^(?:phần|part|nhóm)\s+[0-9ivx]+\b/i.test(s)){section=sectionId(s);current=null;continue;}
    if(/^(?:hướng dẫn giải|lời giải chi tiết|giải chi tiết|hướng dẫn chấm|solutions?)\s*[:.]?$/i.test(s)){
      firstSolution=Math.min(firstSolution,i);section='';current=null;continue;
    }
    const q=s.match(/^(?:câu|question|bài)\s*(\d+)\s*[).:-]?\s*(.*)$/i);
    let body=s;
    if(q){
      current=section?section+':'+Number(q[1]):Number(q[1]);
      body=q[2];
      if(solutions.has(current))solutions.set(current,null);
    }
    if(!current)continue;
    const mark=body.match(/^(?:chọn|đáp án|answer|đáp số)\s*[:.]?\s*(.+)$/i);
    if(mark){put(keys,current,mark[1].trim());continue;}
    if(/^([A-H]|[ĐS]{4})[.]?$/i.test(body)){put(keys,current,body.replace(/\.$/,''));continue;}
    if(!body&&!/\[IMG:/.test(lines[i]))continue;
    const clean=lines[i].replace(/<\/?(?:p|div)\b[^>]*>/gi,'').replace(/^(?:câu|question|bài)\s*\d+\s*[).:-]?\s*/i,'');
    if(solutions.get(current)!==null)solutions.set(current,[solutions.get(current),clean].filter(Boolean).join('<br>'));
  }
  const parts=texts.slice(0,firstSolution);
  const table=readVariants(parts,report)||readAnswerTable(parts);
  if(!report.variants)for(const [k,v] of table.keys)put(keys,k,v);
  return {keys,solutions,variants:report.variants};
}
function withKey(q,raw){
  if(!raw||q.type==='essay')return null;
  const s=String(raw).trim();
  if(q.type==='short_answer')return {...q,acceptedAnswers:s.split('|').map(x=>x.trim())};
  if(q.type==='multi_true_false'){
    const marks=s.toUpperCase().replace(/[\s,;|/]/g,'');
    return /^[ĐDSTF]+$/.test(marks)?{...q,correctAnswer:[...marks].map(x=>'ĐDT'.includes(x))}:null;
  }
  if(q.type==='dropdown')return {...q,correctAnswer:s.split('|').map(x=>q.choices.indexOf(x.trim()))};
  const letters=s.toUpperCase().replace(/[\s,;/]/g,'');
  if(!/^[A-H]+$/.test(letters)||q.type!=='multiple'&&letters.length!==1)return null;
  const picks=[...letters].map(x=>x.charCodeAt(0)-65);
  return {...q,correctAnswer:q.type==='multiple'?picks:picks[0]};
}
export function attach(rows,source,code='',overwrite=false){
  if(source.variants&&code==='@auto'){
    const codes=[...new Set(rows.map(q=>q.examCode))];
    const next=rows.slice(),warnings=[];
    let answers=0,solutions=0;
    for(const id of codes){
      if(!id||!Object.hasOwn(source.variants,id)){warnings.push('Thiếu bảng mã '+(id||'chưa xác định'));continue;}
      const positions=rows.flatMap((q,i)=>q.examCode===id?[i]:[]);
      const found=attach(positions.map(i=>rows[i]),codes.length>1?{...source,solutions:new Map()}:source,id,overwrite);
      found.next.forEach((q,j)=>{next[positions[j]]=q;});
      answers+=found.answers;solutions+=found.solutions;
      warnings.push(...found.warnings.map(w=>'Mã '+id+' · '+w));
    }
    if(codes.length>1&&source.solutions.size)warnings.push('Ghép lời giải riêng cho từng mã.');
    return {next,warnings,answers,solutions};
  }
  if(source.variants&&!Object.hasOwn(source.variants,code))throw Error('Chọn mã đề của bảng đáp án.');
  const counts=new Map(), warnings=[];
  const ids=(q,i)=>[q.num||i+1,...(q.section?[q.section+':'+(q.num||i+1)]:[])];
  rows.forEach((q,i)=>ids(q,i).forEach(id=>counts.set(id,(counts.get(id)||0)+1)));
  let answers=0,solutions=0;
  const next=rows.map((q,i)=>{
    const candidates=ids(q,i).reverse().filter(id=>counts.get(id)===1);
    if(!candidates.length||counts.get(q.num||i+1)>1 && (source.variants||source.keys.has(q.num||i+1)||source.solutions.has(q.num||i+1))){
      warnings.push('Trùng số câu '+q.num);return q;}
    const find=map=>map.get(candidates.find(k=>map.has(k)));
    const key=source.variants?(candidates.includes(q.num||i+1)?source.variants[code][q.num||i+1]:undefined):find(source.keys);
    const explanation=find(source.solutions);
    let out=q;
    if(key!==undefined){
      const changed=withKey(q,key);
      if(!changed||questionProblem(changed))warnings.push('Không ghép được đáp án câu '+(i+1));
      else if(!overwrite && !questionProblem(q) && JSON.stringify(q.type==='short_answer'?q.acceptedAnswers:q.correctAnswer)!==JSON.stringify(q.type==='short_answer'?changed.acceptedAnswers:changed.correctAnswer))warnings.push('Khác đáp án câu '+(i+1));
      else {out={...changed,keyConflict:false};answers++;}
    }
    if(explanation && (!q.explanation||overwrite)){out={...out,explanation};solutions++;}
    else if(explanation!==undefined && explanation!==q.explanation)warnings.push('Kiểm tra lời giải câu '+(i+1));
    return out;
  });
  return {next,answers,solutions,warnings};
}
