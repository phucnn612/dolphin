// An OCR column must have question anchors on both sides of a persistent gap.
export function twoColumns(items,width) {
    if(items.length<6||!width)return null;
    const anchors=items.filter(r=>/^(?:câu|cau|bài|question)\s*\d+[.:)]/i.test(r.str.trim()));
    if(anchors.length<2)return null;
    const starts=anchors.map(r=>r.x).sort((a,b)=>a-b);
    let right=0,gap=0;
    starts.forEach((x,i)=>{if(i&&x-starts[i-1]>gap){gap=x-starts[i-1];right=x;}});
    if(gap<width*.2||right>width*.85)return null;
    const cut=right-width*.025;
    if(items.some(r=>r.x<cut&&r.x+r.w>right))return null;
    const cols=[items.filter(r=>r.x<cut),items.filter(r=>r.x>=cut)];
    return cols.every(c=>c.length>=3)?cols:null;
}

export function zoneOf(text){
    const s=text.trim();
    if(/^(đáp án|answer key|lời giải|hướng dẫn giải|giải thích)\b/i.test(s))return 'Đáp án hoặc lời giải';
    if(/▧|\[IMG:/.test(s))return 'Hình';
    if(/(\S+\s*\|\s*){2,}|\t.+\t/.test(s))return 'Bảng';
    if(/\\(?:frac|sqrt|o?i{1,3}nt|sum|begin)|[√∫∬∭∮∯∰∑∏∂∇=^]|[A-Z][a-z]?\d.*(?:→|->)/.test(s))return 'Công thức';
    if(/^[A-Ha-h][.)]/.test(s))return 'Phương án';
    return 'Nội dung câu';
}

// Find the four extreme paper points on a darker background. Reject low
// contrast and tiny quadrilaterals so the manual selection stays available.
export function paperCorners(canvas){
    const {width:w,height:h}=canvas;
    const data=canvas.getContext('2d').getImageData(0,0,w,h).data;
    const gray=(x,y)=>data[4*(y*w+x)+1];
    const step=Math.max(1,Math.floor(Math.max(w,h)/450));
    const corners=[gray(0,0),gray(w-1,0),gray(w-1,h-1),gray(0,h-1)].sort((a,b)=>a-b);
    const threshold=Math.max(140,corners[1]+32);
    const best=[-Infinity,-Infinity,-Infinity,-Infinity],points=[];
    for(let y=step;y<h-step;y+=step)for(let x=step;x<w-step;x+=step){
        if(Math.min(gray(x,y),gray(x+step,y),gray(x-step,y),gray(x,y+step),gray(x,y-step))<threshold)continue;
        const u=x/w,v=y/h;
        [-u-v,u-v,u+v,v-u].forEach((score,i)=>{
            if(score>best[i]){points[i]=[u,v];best[i]=score;}
        });
    }
    const area=points.reduce((a,[x,y],i)=>a+x*points[(i+1)%4][1]-y*points[(i+1)%4][0],0)/2;
    if(area<.28||area>.985)throw Error('Không xác định rõ mép giấy. Hãy chọn bốn góc.');
    return points;
}

export function expandInk(canvas,box,lines){
    const {width:w,height:h}=canvas;
    const x0=Math.floor(box.x*w),x1=Math.min(w-1,Math.ceil((box.x+box.w)*w));
    const y0=Math.floor(box.y*h),y1=Math.min(h-1,Math.ceil((box.y+box.h)*h));
    const ctx=canvas.getContext('2d');
    function edge(start,dir,vertical){
        const side=vertical?w:h;
        let at=start,blank=0;
        while(at>=0&&at<side&&Math.abs(at-start)<Math.min(side*.05,150)){
            const pixels=(vertical?ctx.getImageData(at,y0,1,Math.max(1,y1-y0)):ctx.getImageData(x0,at,Math.max(1,x1-x0),1)).data;
            let ink=false;
            for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>100&&Math.min(pixels[i],pixels[i+1],pixels[i+2])<150){ink=true;break;}
            if(!ink&&++blank>=3)break;
            if(ink)blank=0;
            at+=dir;
        }
        return Math.min(side,Math.max(0,at));
    }
    const x=edge(x0,-1,true)/w,y=edge(y0,-1,false)/h;
    const right=edge(x1,1,true)/w,bottom=edge(y1,1,false)/h;
    if(lines.some(l=>l.page===box.page&&l.bottom>y&&l.top<bottom&&/đáp án|hướng dẫn giải|lời giải|answer key/i.test(l.text)))
        throw Error('Có thể chạm lời giải. Hãy chỉnh khung bằng tay.');
    return {...box,x,y,w:right-x,h:bottom-y};
}
