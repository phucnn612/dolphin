// Detect persistent vertical whitespace. Requiring question anchors prevents
// a row of A/B/C/D options from becoming independent columns.
export function threeColumns(items,width) {
    if (!width || items.length < 9) return null;
    const runs = items.filter(i => !i.visual && i.str.trim());
    const cuts = [];
    for (const target of [1/3,2/3]) {
        let best;
        for (let n=-9;n<=9;n++) {
            const x = width*(target+n/100);
            const hits = runs.filter(r => r.x < x+width*.006 && r.x+r.w > x-width*.006).length;
            if (!best || hits < best.hits || (hits===best.hits && Math.abs(n)<Math.abs(best.n))) best={x,n,hits};
        }
        if (best.hits > Math.floor(runs.length*.025)) return null;
        cuts.push(best.x);
    }
    const result=[[],[],[]];
    for (const it of items) result[Number(it.x>=cuts[0])+Number(it.x>=cuts[1])].push(it);
    const anchors = result.map(col => col.filter(i => /^(?:câu|bài|question)\s*\d+|^\d+[.)]\s/i.test(i.str.trim())));
    if (!anchors.every(a=>a.length) || !result.every(c => c.length>=3)) return null;
    return result;
}

export function cleanMargins(rows, count, report) {
    const frequency = new Map();
    for (const {source:s} of rows) {
        if (!s || !(s.bottom<.105 || s.top>.89) || s.text.length>160) continue;
        if (/^(?:câu|bài|question|phần|đáp án|lời giải|[a-h][.)]|\d+[.)])/i.test(s.text)) continue;
        const label = s.text.trim().replace(/\s+/g,' ').toLowerCase();
        const id = (s.top>.89?'b':'t') + label;
        if (!frequency.has(id)) frequency.set(id,new Set());
        frequency.get(id).add(s.page);
    }
    return rows.filter(({source:s})=>{
        if (!s || !(s.bottom<.105 || s.top>.89)) return true;
        const label=s.text.trim().replace(/\s+/g,' ').toLowerCase();
        const repeated=frequency.get((s.top>.89?'b':'t')+label)?.size;
        const pageNumber=/^(?:[-–]\s*)?(?:trang|page)\s*\d+(?:\s*(?:\/|trên|of)\s*\d+)?(?:\s*[-–].*)?$/i.test(label);
        if (pageNumber || (repeated>=Math.max(2,Math.ceil(count*.55)) && !/▧|[=∫]/.test(label))) {
            report.removedMargins=(report.removedMargins||0)+1;
            return false;
        }
        return true;
    });
}

// Corrections are replayed for the source view, crops and masked paper.
export function orientCanvas(canvas,degrees) {
    if (!degrees) return;
    const rad = degrees*Math.PI/180;
    const tmp = document.createElement('canvas');
    tmp.width=Math.round(Math.abs(canvas.width*Math.cos(rad))+Math.abs(canvas.height*Math.sin(rad)));
    tmp.height=Math.round(Math.abs(canvas.height*Math.cos(rad))+Math.abs(canvas.width*Math.sin(rad)));
    const ctx=tmp.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,tmp.width,tmp.height);
    ctx.translate(tmp.width/2,tmp.height/2);ctx.rotate(rad);
    ctx.drawImage(canvas,-canvas.width/2,-canvas.height/2);
    canvas.width=tmp.width;canvas.height=tmp.height;
    canvas.getContext('2d').drawImage(tmp,0,0);
    tmp.width=tmp.height=0;
}

export function estimateSkew(points,width,height) {
    if (points.length<120) return 0;
    const score = angle => {
        const bins = new Uint32Array(height+width*2+4);
        const slope=Math.tan(angle*Math.PI/180);
        for(const [x,y] of points) bins[width+Math.round(y+x*slope)]++;
        return bins.reduce((s,v)=>s+v*v,0);
    };
    const base=score(0);
    let best=base,angle=0;
    for(let i=-16;i<=16;i++){
        const value=score(i/2);
        if(value>best){best=value;angle=i/2;}
    }
    return best>base*1.12 ? angle : 0;
}

export function scanAngle(canvas) {
    const tmp=document.createElement('canvas');
    const scale=Math.min(1,750/Math.max(canvas.width,canvas.height));
    tmp.width=Math.round(canvas.width*scale);tmp.height=Math.round(canvas.height*scale);
    const ctx=tmp.getContext('2d');
    ctx.drawImage(canvas,0,0,tmp.width,tmp.height);
    const {data}=ctx.getImageData(0,0,tmp.width,tmp.height);
    const points=[];
    for(let y=4;y<tmp.height-4;y++) for(let x=4;x<tmp.width-4;x+=2){
        if(data[4*(y*tmp.width+x)+1]<125) points.push([x,y]);
    }
    if(points.length>tmp.width*tmp.height*.15) return 0;
    return estimateSkew(points,tmp.width,tmp.height);
}

// Increase local contrast on faded scans without changing the original colours.
import { evenLight } from './scanRepair.js';

export async function enhanceScan(source,processor) {
    const out=document.createElement('canvas');
    const w=out.width=source.width,h=out.height=source.height;
    const ctx=out.getContext('2d');
    ctx.drawImage(source,0,0);
    const pixels=ctx.getImageData(0,0,w,h), data=pixels.data;
    if(processor){
        const processed=await processor(pixels);
        ctx.putImageData(processed,0,0);
    }else{
        enhancePixels(data,w,h);
        ctx.putImageData(pixels,0,0);
    }
    return out;
}
export function enhancePixels(data,w,h){
    const gray=new Uint8Array(w*h),hist=new Uint32Array(256);
    for(let i=0;i<gray.length;i++){
        gray[i]=(data[i*4]*3+data[i*4+1]*6+data[i*4+2])/10;
    }
    evenLight(gray,w,h);
    for(const pixel of gray)hist[pixel]++;
    let lo=0,hi=255;
    for(let sum=0;lo<200 && (sum+=hist[lo])<gray.length*.008;lo++);
    for(let sum=0;hi>lo+45 && (sum+=hist[hi])<gray.length*.03;hi--);
    for(let i=0;i<gray.length;i++){
        let v=gray[i];
        if(i>w && i<gray.length-w && v<lo+50 && [i-1,i+1,i-w,i+w].every(j=>gray[j]>hi-20)) v=hi;
        data[i*4]=data[i*4+1]=data[i*4+2]=(v-lo)*255/(hi-lo);
    }
    return data;
}
