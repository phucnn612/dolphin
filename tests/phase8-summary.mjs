// node tests/phase8-summary.mjs word.json output.json shard0.json shard1.json ...
import {readFileSync,writeFileSync} from 'node:fs';
const [word,output,...files]=process.argv.slice(2);
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const real=read(word).stats;
if(!real?.documents)throw Error('Missing DOCX report');
const rows=files.flatMap(f=>{
    const report=read(f);
    if(report.phase!==8)throw Error('Expected phase 8 results');
    return report.results;
});
const synthetic={},failures=[];
for(const kind of ['word','group','math','calculus','pdf','scan','photo']){
    const cases=rows.filter(r=>r.kind===kind).sort((a,b)=>a.i-b.i);
    const total=['math','word','pdf'].includes(kind)?200:100;
    if(cases.length!==total||cases.some((r,i)=>r.i!==i))throw Error('Missing or repeated '+kind+' sample');
    const time=cases.map(r=>r.ms).sort((a,b)=>a-b);
    const count=fn=>cases.filter(fn).length;
    synthetic[kind]={total,pass:count(r=>r.pass),holdout:count(r=>r.holdout),passedHoldout:count(r=>r.holdout&&r.pass),
        flagged:count(r=>r.flagged),medianMs:(time[total/2-1]+time[total/2])/2,
        checks:Object.fromEntries(['count','stem','choices','key','structure'].map(field=>[field,count(r=>r[field])]))};
    failures.push(...cases.filter(r=>!r.pass));
}
const summary={real,synthetic,passed:rows.filter(r=>r.pass).length,failures};
writeFileSync(output,JSON.stringify(summary,null,2)+'\n');
console.log('Real Word:',real.documents,'Synthetic:',summary.passed,'/',rows.length);
