// Restrict recovery to visible text. Never interpret a marker inside code or image data.
const plain=s=>String(s||'').replace(/\[IMG:[^\]]+\]/g,'▧').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const codeHeader=/^(?:mã\s*đề(?:\s*thi)?|ma de|exam code)\s*[:#-]?\s*([A-Z0-9_-]{2,12})$/i;
export function headerInfo(html) {
    const text=plain(html.slice(0,3200)).split(/(?:câu|question|bài)\s*\d+\s*[.:]/i)[0];
    const grade=text.match(/(?:lớp|khối|grade)\s*(1[0-2]|[1-9])\b/i)?.[1];
    const code=text.match(/(?:mã\s*đề(?:\s*thi)?|ma de|exam code)\s*[:#-]?\s*(\d{2,6})\b/i)?.[1];
    return {...(grade&&{grade}),...(code&&{examCode:code})};
}
export function paperParts(html) {
    if(!/mã\s*đề|ma de|exam code/i.test(html)||html.includes('data-bank-row'))return [];
    const lines=html.split(/(?=<p[ >])|\n/i),parts=[];
    let active,header='';
    for(const line of lines){
        const code=plain(line).match(codeHeader)?.[1];
        if(code){active={code,html:''};parts.push(active);}
        else if(active)active.html+=line+'\n';
        else header+=line+'\n';
    }
    if(parts.length<2||new Set(parts.map(p=>p.code)).size!==parts.length||
        /(?:câu|question)\s*\d+\s*[.:]/i.test(plain(header))||
        !parts.every(p=>/(?:câu|bài|question)\s*\d+\s*[.:]/i.test(plain(p.html))))return [];
    return parts;
}
export function inferNumbers(lines,report) {
    let num=0,appendix=false,openStem=false;
    for(let i=0;i<lines.length;i++){
        const line=lines[i],s=line.plain.trim();
        if(/^(?:phần|part|section)\s+\w+/i.test(s)){num=0;openStem=false;continue;}
        if(/^(?:lời giải chi tiết|hướng dẫn giải|bảng đáp án|answer key)\s*[:.]?$/i.test(s))appendix=true;
        if(appendix||/<(?:code|pre)\b/i.test(line.html))continue;
        const start=s.match(/^(?:(?:câu|question|bài)\s*)?(\d+)\s*[.):]/i);
        if(start){num=+start[1];openStem=true;continue;}
        if(/^\*?\s*(?:[A-H][.):]|đáp án|answer\s*:)/i.test(s))openStem=false;
        if(openStem)continue;
        if(!s||/^(?:[A-H][.):]|đáp án|lời giải|giải thích)/i.test(s))continue;
        const choices=lines.slice(i+1,i+5).map(l=>l.plain.trim().match(/^\*?\s*([A-D])[.)]\s*\S/)?.[1]||'').join('');
        if(!choices.startsWith('AB')||(!/[?？]$/.test(s)&&!(choices==='ABCD'&&/^(tính|chọn|xác định|tìm|select|choose|which)\s/i.test(s))))continue;
        if(i&&/^(?:câu|bài|question)\s*\d+[.:]/i.test(lines[i-1].plain.trim()))continue;
        if(num>9998)continue;
        const prefix='Câu '+(++num)+'. ';
        openStem=true;line.inferredNumber=true;
        line.plain=prefix+line.plain;line.html=prefix+line.html;
        (report.inferred??=[]).push(num);
    }
}

export function cleanRows(rows) {
    let changes=0;
    const clean=s=>{
        if(!s||/<(?:pre|code)\b/.test(s))return s;
        const next=s.split(/(\[IMG:[^\]]*\]|<[^>]+>|\$\$?[^$]+\$\$?)/g).map((v,i)=>i%2?v:v.replace(/[\u200b\ufeff\u00ad]/g,'')).join('');
        if(next!==s)changes++;
        return next;
    };
    const next=rows.map(q=>{
        const row={...q,content:clean(q.content)};
        if(q.options)row.options=q.options.map(clean);
        if(q.explanation)row.explanation=clean(q.explanation);
        if(!q.fixedOptions&&row.options?.some(s=>/(?:tất cả|cả hai).{0,24}(?:trên|dưới)|[A-H]\s+(?:và|hoặc)\s+[A-H]\b/.test(plain(s)))){
            row.fixedOptions=true;changes++;
        }
        return row;
    });
    return {next,changes};
}

export function sharedParts(q) {
    const lines=(q.content||'').split('<br>');
    if(!Number.isInteger(q.sharedLines)||q.sharedLines<1||q.sharedLines>=lines.length)return ['',q.content];
    return [lines.slice(0,q.sharedLines).join('<br>'),lines.slice(q.sharedLines).join('<br>')];
}
export function groupRange(rows,start,end,group,subgroup,passage) {
    if(![start,end].every(Number.isInteger)||start<1||end<start||end>rows.length)throw Error('Khoảng câu không hợp lệ.');
    const first=rows[start-1];
    if(rows.slice(start-1,end).some(q=>q.examCode!==first.examCode||q.section!==first.section))throw Error('Chọn câu trong cùng phần và mã đề.');
    const id=group.trim().slice(0,80);
    return rows.map((q,i)=>{
        if(i<start-1||i>=end)return q;
        const row={...q};
        if(!id){delete row.group;delete row.groupBatch;delete row.subgroup;return row;}
        row.group=id;row.groupBatch='manual';row.subgroup=subgroup.trim().slice(0,80);
        if(passage){
            row.content=passage+'<br>'+sharedParts(q)[1];
            row.sharedLines=passage.split('<br>').length;
        }
        return row;
    });
}

export function comparePapers(rows) {
    const byCode=new Map();
    for(const q of rows){
        if(!q.examCode)continue;
        if(!byCode.has(q.examCode))byCode.set(q.examCode,[]);
        byCode.get(q.examCode).push(q);
    }
    const groups=[...byCode];
    if(groups.length<2)return [];
    const norm=v=>String(v).replace(/\s+/g,' ').trim().normalize('NFC');
    const signature=q=>JSON.stringify([q.type,norm(q.content),(q.options||[]).map(norm).sort()]);
    const key=q=>{
        if(['single','true_false'].includes(q.type))return q.options?.[q.correctAnswer];
        if(q.type==='multiple')return JSON.stringify(q.correctAnswer.map(i=>q.options[i]).sort());
        if(q.type==='multi_true_false')return JSON.stringify(q.options.map((o,i)=>[o,q.correctAnswer[i]]).sort());
        return JSON.stringify(q.acceptedAnswers??q.correctAnswer);
    };
    const [base,original]=groups.shift();
    return groups.map(([code,list])=>{
        const pool=new Map();
        for(const q of original){
            const id=signature(q);
            if(!pool.has(id))pool.set(id,[]);
            pool.get(id).push(q);
        }
        let matched=0,conflicts=0;
        for(const q of list){
            const prior=pool.get(signature(q))?.pop();
            if(prior){matched++;if(key(q)!==key(prior))conflicts++;}
        }
        return {base,code,matched,conflicts,missing:original.length-matched,extra:list.length-matched};
    });
}
