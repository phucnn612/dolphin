import { shuffleQuestionOptions } from '../../../../functions/questionTypes.js';
import { perQuestion } from './perQuestion.js';

export const levels = ['Nhận biết','Thông hiểu','Vận dụng'];
const subjects = [
  ['Hóa học',/hóa học|hoá học|phản ứng|dung dịch|este|mol\b|chuỗi phản ứng|hóa trị|hữu cơ/giu],
  ['Vật lí',/vật l[íý]|vận tốc|gia tốc|dao động|điện trường|cường độ|con lắc|tần số/giu],
  ['Sinh học',/sinh học|gen\b|tế bào|đột biến|di truyền|quần thể|sinh vật/giu],
  ['Tiếng Anh',/tiếng anh|english|choose the|following|passage|underlined|question\s*\d+|\bthe\b/giu],
  ['Toán',/môn toán|hàm số|tích phân|đồ thị|phương trình|đạo hàm|tam giác|tập hợp|\\frac|\\int\b/giu],
  ['Lịch sử',/lịch sử|cách mạng|chiến tranh|khởi nghĩa|hiệp định/giu],
  ['Địa lí',/địa l[íý]|khí hậu|dân số|đồng bằng|atlat|dân cư/giu],
  ['Ngữ văn',/ngữ văn|tác giả|bài thơ|biện pháp tu từ|nghị luận/giu],
  ['Tin học',/tin học|thuật toán|ngôn ngữ lập trình|cơ sở dữ liệu|python/giu]
];
export const plain = s => String(s||'').replace(/\[IMG:[^\]]*\]/g,' ').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim();
export function profile(rows){
  const body=rows.slice(0,80).map(q=>plain(q.content)).join(' ').slice(0,70000);
  const [subject,hits]=subjects.map(([s,re])=>[s,body.match(re)?.length||0]).sort((a,b)=>b[1]-a[1])[0];
  const nums=new Map(), gaps=[],repeated=[];
  let prior;
  rows.forEach(q=>{
    if(!q.num)return;
    const key=JSON.stringify([q.examCode,q.section,q.num]);
    if(nums.has(key))repeated.push(q.num);
    if(prior && prior.examCode===q.examCode && prior.section===q.section && q.num>prior.num+1)gaps.push((prior.num+1)+'–'+(q.num-1));
    prior=q;nums.set(key,true);
  });
  return {subject:hits?subject:'',gaps,repeated};
}
export function pointsFor(rows, mode, values){
  const sizes=new Map(),group=(q,i)=>pointKey(q,i,mode);
  rows.forEach((q,i)=>{if(q.type!=='essay')sizes.set(group(q,i),(sizes.get(group(q,i))||0)+1);});
  return rows.map((q,i)=>{
    const out={...q};
    if(mode==='equal'||q.type==='essay')delete out.points;
    else out.points=Number(values.get(group(q,i)))/sizes.get(group(q,i));
    return out;
  });
}
export function creditFor(rows,values){
  return rows.map(q=>{
    const out={...q};
    if(q.type==='multi_true_false'){
      if(!values)delete out.creditSteps;
      else if(values.length===q.options.length)out.creditSteps=values;
    }
    return out;
  });
}
const wordsOf=perQuestion(q=>{const text=tokens(q);return {text,words:new Set(text.split(' '))};});
const tokens=q=>plain([q.content,...(q.options||[])].join(' ')).toLowerCase().normalize('NFC').replace(/\s+/g,' ').trim();
export function duplicates(list,existing=[]){
  const known=[], matches=[];
  for(const [i,q] of [...existing,...list].entries()){
    const {text,words}=wordsOf(q);
    if(i>=existing.length && text) {
      const j=known.findIndex(k=>{
        if(k.text===text)return true;
        if(words.size<7||Math.min(k.words.size,words.size)<.85*Math.max(k.words.size,words.size))return false;
        let common=0;
        for(const w of words)if(k.words.has(w))common++;
        return common/(words.size+k.words.size-common)>=.85;
      });
      if(j!==-1)matches.push([i-existing.length,j-existing.length]);
    }
    known.push({text,words});
  }
  return matches;
}
export function shuffle(items, random=Math.random){
  const a=items.slice();
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
const matrixKey=q=>JSON.stringify([q.subject,q.grade,q.chapter,q.lesson,q.level,q.type]);
export function units(rows){
  const blocks=[];
  rows.forEach(q=>{
    const prev=blocks.at(-1)?.[0];
    if(q.group && prev?.group===q.group && prev.section===q.section && prev.groupBatch===q.groupBatch)blocks.at(-1).push(q);
    else blocks.push([q]);
  });
  return blocks;
}
// Count a shared reading passage as one unit, even if it contains several question types.
export function matrix(rows){
  const map=new Map();
  for(const block of units(rows)){
    const key=matrixKey(block[0]);
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(block);
  }
  return map;
}
export function compose(pool,counts,random=Math.random){
  const out=[];
  for(const [key,blocks] of pool){
    const n=Number(counts.get(key)||0);
    if(!Number.isInteger(n)||n<0||n>blocks.length)throw Error('Số nhóm cần lấy vượt số nhóm có sẵn.');
    if(n===0)continue;
    const fixed=blocks.filter(b=>b.some(q=>q.fixedQuestion));
    if(n<fixed.length)throw Error('Thiếu chỗ cho các nhóm cố định.');
    const chosen=new Set([...fixed,...shuffle(blocks.filter(b=>!fixed.includes(b)),random).slice(0,n-fixed.length)]);
    const free=shuffle([...chosen].filter(b=>!fixed.includes(b)),random);
    for(const block of blocks.filter(b=>chosen.has(b))){
      const id=crypto.randomUUID();
      for(const q of fixed.includes(block)?block:free.pop()){
        const row={...q,num:out.length+1};
        if(row.group)row.groupBatch=id;
        delete row.points;
        out.push(row);
      }
    }
  }
  if(!out.length||out.length>500)throw Error('Chọn từ 1 đến 500 câu cho mỗi đề con.');
  return out;
}
export function variant(rows, random=Math.random){
  const out=[];
  let blocks=[],section;
  const flush=()=>{for(const block of shuffle(blocks,random))out.push(...block);blocks=[];};
  for(const block of units(rows)){
    if(block[0].section!==section)flush();
    section=block[0].section;
    if(block.some(q=>q.fixedQuestion)){flush();out.push(...block);}
    else blocks.push(block);
  }
  flush();
  return out.map((q,i)=>({...(!q.fixedOptions&&q.options?.length?shuffleQuestionOptions(q,a=>shuffle(a,random)):q),num:i+1}));
}

export function pointKey(q,i,mode){
  return mode==='question'?i:mode==='group'?JSON.stringify([q.section,q.groupBatch,q.group]):q.section||'';
}
export function answerText(q){
  const letter=i=> Number.isInteger(i)&&i>=0 ? String.fromCharCode(65+i):'';
  switch(q.type){
    case 'essay':return '';
    case 'short_answer':return (q.acceptedAnswers||[]).join(' | ')+(q.units?.[q.correctUnit]?' '+q.units[q.correctUnit]:'');
    case 'multi_true_false':return q.correctAnswer.map(x=>x===true?'Đ':x===false?'S':'?').join('');
    case 'multiple':return q.correctAnswer.map(letter).join(',');
    case 'dropdown':return q.correctAnswer.map(x=>q.choices[x]??'?').join(' | ');
    default:return letter(q.correctAnswer);
  }
}
// Suggest only isolated word corrections. A changed answer or a number must
// never become a global substitution rule.
export function learnedCorrections(rows,entries){
  if(!entries||rows.length!==entries.length)return [];
  const candidates=new Map();
  rows.forEach((row,i)=>{
    const source=entries[i].original;
    if(!source||source.num!==row.num||source.section!==row.section||source.examCode!==row.examCode)return;
    const a=source.content,b=row.content;
    if(!a||!b||a===b||a.length+b.length>4000||/[<>$[\]\\]/.test(a+b))return;
    const words=s=>s.normalize('NFC').split(/([\p{L}\p{M}\d]+)/u);
    const before=words(a),after=words(b);
    if(before.length!==after.length)return;
    const diff=before.flatMap((v,j)=>after[j]!==v?[j]:[]);
    if(diff.length!==1||diff[0]%2!==1)return;
    const find=before[diff[0]],value=after[diff[0]];
    if(![find,value].every(v=>/^\p{L}{3,32}$/u.test(v)))return;
    if(!candidates.has(find))candidates.set(find,new Set());
    candidates.get(find).add(value);
  });
  return [...candidates].filter(([,v])=>v.size===1).slice(0,12).map(([find,v])=>({find,value:[...v][0],word:true}));
}
export function replaceText(rows,find,value,word=false){
  if(!find || /[<>]/.test(find+value))throw Error('Nhập cụm chữ thuần cần thay.');
  const target=word&&/^\p{L}{3,32}$/u.test(find)?new RegExp('(?<![\\p{L}\\p{M}\\d])'+find+'(?![\\p{L}\\p{M}\\d])','gu'):find;
  let hits=0;
  const replace=s=>s.split(/(<[^>]*>|\[IMG:[^\]]*\]|&(?:#\d+|\w+);)/gi).map((part,i)=>
    i%2 ? part : part.replaceAll(target,()=>{hits++;return value;})).join('');
  const next=rows.map(q=>{
    const row={...q,content:replace(q.content)};
    if(q.explanation)row.explanation=replace(q.explanation);
    if(q.options)row.options=q.options.map(replace);
    if(q.choices)row.choices=q.choices.map(replace);
    return row;
  });
  return {next,hits};
}
export function moveImage(rows,source,field,token,target){
  if(!/^\[IMG:[^\]]+\]$/.test(token)||source===target||!rows[target])return rows;
  const next=rows.slice(), q=next[source];
  if(field==='content')next[source]={...q,content:q.content.replace(token,'')};
  else next[source]={...q,options:q.options.map((v,i)=>i===field?v.replace(token,''):v)};
  next[target]={...next[target],content:next[target].content+'<br>'+token};
  return next;
}

export function partition(html,report){
  if(report?.bankRows)return html;
  const lines=html.split(/\n|(?=<p>)/i);
  const parts=new Set();
  let skip=false;
  const kept=[];
  for(const line of lines){
    if(!line.trim())continue;
    const text=plain(line);
    if(/^(?:ma trận (?:đề|kiểm tra)|bảng (?:ma trận|đặc tả)|hướng dẫn chấm|biểu điểm)(?:\s|$|:)/i.test(text)){
      const rubric=/^(?:hướng dẫn chấm|biểu điểm)/i.test(text);
      parts.add(rubric?'Hướng dẫn chấm':'Ma trận');
      skip=true;continue;
    }
    if(/^(?:đề (?:kiểm tra|thi|chính thức)|exam paper|môn (?:thi|kiểm tra))\b/i.test(text))skip=false;
    if(/^(?:bảng )?(?:đáp án|answer key|lời giải chi tiết|hướng dẫn giải)\s*[:.]?$/i.test(text)){
      parts.add(/giải/i.test(text)?'Lời giải':'Đáp án');skip=false;
    }
    if(!skip)kept.push(line);
  }
  if(parts.size)report.parts=[...parts];
  if(!parts.has('Ma trận')&&!parts.has('Hướng dẫn chấm'))return html;
  const result=kept.join('\n');
  return /(?:câu|question|bài)\s*\d+/i.test(plain(result)) ? result : html;
}

export function ruleLines(html, prefix){
  if(prefix && typeof prefix==='object'){
    const {heading,brackets}=prefix;
    prefix=prefix.prefix;
    if(brackets)html=html.replace(/(^|<p\b[^>]*>|<br\s*\/?>|\n|\t)(\s*)(?:\[([A-H])\]|\(([A-H])\))\s*/g,
      (_,boundary,space,a,b)=>boundary+space+(a||b)+'. ');
    if(heading?.trim()){
      const title=heading.trim().toLowerCase();
      html=html.replace(/(^|<p\b[^>]*>|<br\s*\/?>|\n)([^<\n]{1,64})(?=<\/p>|<br|\n|$)/gi,
        (all,tag,s)=>s.trim().toLowerCase()===title?tag+'ĐÁP ÁN':all);
    }
  }
  if(!prefix?.trim())return html;
  const literal=prefix.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return html.replace(new RegExp('(^|<p[^>]*>|<br\\s*/?>|\\n)(\\s*(?:<(?:b|strong)>\\s*)*)'+literal+'\\s*(\\d+)\\s*[.):–-]','gim'),'$1$2Câu $3.');
}
