const choice=/^(CƠ|[A-H])[.)]\s*\S/;
const rows=data=>(data.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
const numbers=text=>text.match(/[-−+]?\d+(?:[.,]\d+)?/g)?.join('|')||'';
export function ambiguous(text){
    return /(?:\d[OlIM]|[OlI]\d)(?!\p{L})|(?:^|\s)[0-9]+x[0-9]+(?:\s|$)/u.test(text);
}
export function compareOcr(data,alternate){
    const lines=rows(data), second=rows(alternate||{});
    const byHeight=new Map();
    for(const l of second){
        if(!l.bbox)continue;
        const key=Math.floor(l.bbox.y0/32);
        if(!byHeight.has(key))byHeight.set(key,[]);
        byHeight.get(key).push(l);
    }
    let retry=false;
    for(let i=0;i<lines.length;i++){
        const line=lines[i],text=line.text.trim(),label=text.match(choice)?.[1];
        const suspect=ambiguous(text)||/^[A-H][.)]\s*\d{2,}[.,]?\d*$/.test(text)||line.words?.some(w=>/\d/.test(w.text)&&w.confidence<85);
        if(suspect)retry=true;
        if(ambiguous(text)||line.words?.some(w=>/\d/.test(w.text)&&w.confidence<70))line.check=true;
        if(!line.bbox)continue;
        const {x0,y0,y1}=line.bbox;
        const bucket=Math.floor(y0/32);
        const nearby=[bucket,bucket-1,bucket+1].flatMap(k=>byHeight.get(k)||[]).find(l=>l.bbox&&Math.abs(l.bbox.x0-x0)<(y1-y0)&&
            Math.abs(l.bbox.y0-y0)<(y1-y0)*.45);
        if(nearby && numbers(text)!==numbers(nearby.text)){
            line.check=true;
            line.alternative=nearby.text.trim().slice(0,180);
        }
        if(label!=='A'||i+3>=lines.length)continue;
        const group=lines.slice(i,i+4);
        const letters=group.map(l=>l.text.trim().match(choice)?.[1]);
        if(!letters.every(Boolean)||letters.filter((v,k)=>v!=='ABCD'[k]).length!==1)continue;
        const j=letters.findIndex((v,k)=>v!=='ABCD'[k]);
        if(j!==2||!['G','CƠ'].includes(letters[j])||group.some(l=>!l.bbox||Math.abs(l.bbox.x0-x0)>2*(y1-y0)))continue;
        const target=group[j];
        target.check=true;retry=true;
        // Repair only the label. Never infer an answer or replace a number.
        if(alternate && !lines[i+4]?.text.trim().match(choice)){
            target.text=target.text.replace(/^(\s*)(?:G|CƠ)([.)])/,'$1C$2');
            target.recovered=true;
        }
    }
    return retry;
}
