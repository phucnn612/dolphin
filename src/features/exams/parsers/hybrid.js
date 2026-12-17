// Same-page intersections larger than the tolerance for padded text lines.
export function conflicts(entries){
    const pages=new Map(), hits=new Set();
    entries.forEach((entry,index)=>{
        for(const b of entry.boxes){
            if(!pages.has(b.page))pages.set(b.page,[]);
            pages.get(b.page).push({b,index});
        }
    });
    for(const list of pages.values()){
        list.sort((a,b)=>a.b.y-b.b.y);
        for(let i=0;i<list.length;i++){
            const {b,index}=list[i];
            for(let j=i+1;j<list.length && list[j].b.y<b.y+b.h;j++){
                const c=list[j].b;
                if(index===list[j].index&&b.field===c.field)continue;
                const w=Math.min(b.x+b.w,c.x+c.w)-Math.max(b.x,c.x);
                const h=Math.min(b.y+b.h,c.y+c.h)-c.y;
                if(w>0&&h>0&&w*h>.2*Math.min(b.w*b.h,c.w*c.h)){hits.add(b);hits.add(c);}
            }
        }
    }
    return hits;
}
export function hybridSelection(entries,hits,unsafe){
    return entries.map(entry=>{
        const pending={...entry.pending};
        const fields=new Set(entry.boxes.filter(b=>b.confidence<75||b.region==='Hình'||b.region==='Công thức'||b.kind==='image').map(b=>b.field));
        for(const field of fields){
            const value=q=>field?q.options[field-1]:q.content;
            if(pending[field]||value(entry.q)!==value(entry.original))continue;
            if(entry.boxes.some(b=>b.field===field&&(hits.has(b)||unsafe(b))))continue;
            pending[field]='replace';
        }
        return {...entry,pending};
    });
}
