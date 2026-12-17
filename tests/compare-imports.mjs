// Compare local, manually collected outputs. Never upload source documents.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
const [reference,...files]=process.argv.slice(2);
if(!files.length)throw Error('Expected reference.json and one or more results.json');
function load(file){
    const list=JSON.parse(readFileSync(file,'utf8'));
    const map=new Map(list.map(row=>[row.id,row]));
    if(!map.size||map.size!==list.length||[...map.keys()].some(id=>typeof id!=='string'||!id.trim()))throw Error('Missing or duplicate id in '+file);
    return map;
}
const gold=load(reference);
const clean=v=>typeof v==='string'?v.normalize('NFC').replace(/\s+/g,' ').trim():Array.isArray(v)?v.map(clean):v;
for(const file of files){
    const observed=load(file), scores={}, failures=[];
    let edits=0,ms=0,timed=0,reviewed=0;
    for(const [id,expected] of gold){
        const row=observed.get(id);
        if(!expected.stem||!Array.isArray(expected.options)||expected.key==null)throw Error('Incomplete reference '+id);
        for(const field of ['stem','options','key','formulas','images','position']){
            if(expected[field]===undefined)continue;
            const s=scores[field]??={matched:0,total:0};
            s.total++;
            if(isDeepStrictEqual(clean(expected[field]),clean(row?.[field])))s.matched++;
            else failures.push({id,field});
        }
        if(Number.isFinite(row?.ms)&&row.ms>=0){ms+=row.ms;timed++;}
        if(Number.isInteger(row?.edits)&&row.edits>=0){edits+=row.edits;reviewed++;}
    }
    console.log(JSON.stringify({file,scores,extra:[...observed.keys()].filter(id=>!gold.has(id)),failures,edits,reviewed,ms,timed}));
}
