// Normalize illumination with a local paper estimate. Keep the original pixels for crops.
export function evenLight(gray,w,h){
    const size=48, cols=Math.ceil(w/size),rows=Math.ceil(h/size);
    const tile=new Uint8Array(cols*rows);
    for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
        const k=Math.floor(y/size)*cols+Math.floor(x/size);
        tile[k]=Math.max(tile[k],gray[y*w+x]);
    }
    for(let y=0;y<h;y++){
        const v=Math.max(0,y/size-.5), j=Math.floor(v), next=Math.min(j+1,rows-1);
        for(let x=0;x<w;x++){
            const u=Math.max(0,x/size-.5), i=Math.floor(u), right=Math.min(i+1,cols-1);
            const a=tile[j*cols+i]*(1-u+i)+tile[j*cols+right]*(u-i);
            const b=tile[next*cols+i]*(1-u+i)+tile[next*cols+right]*(u-i);
            const white=Math.max(120,a*(1-v+j)+b*(v-j));
            gray[y*w+x]=Math.min(255,gray[y*w+x]*255/white);
        }
    }
}
// Map the unit square to four clockwise corners in source pixels.
export function projection([[x0,y0],[x1,y1],[x2,y2],[x3,y3]]){
    const dx=x0-x1+x2-x3,dy=y0-y1+y2-y3;
    const a=x1-x2,b=x3-x2,c=y1-y2,d=y3-y2,det=a*d-b*c;
    const g=(dx*d-b*dy)/det,h=(a*dy-dx*c)/det;
    if(!Number.isFinite(g+h)||det>=-1||Math.min(1+g,1+h,1+g+h)<.05)throw Error('Chọn lại bốn góc theo chiều kim đồng hồ.');
    return (u,v)=>[(x0+(x1*(1+g)-x0)*u+(x3*(1+h)-x0)*v)/(1+g*u+h*v),
        (y0+(y1*(1+g)-y0)*u+(y3*(1+h)-y0)*v)/(1+g*u+h*v)];
}
export function rectify(canvas,points,bend=0){
    if(!Number.isFinite(bend)||Math.abs(bend)>.12)throw Error('Độ cong ngoài giới hạn.');
    const project=projection(points);
    const dist=(i,j)=>Math.hypot(points[i][0]-points[j][0],points[i][1]-points[j][1]);
    const w=Math.round(Math.max(dist(0,1),dist(2,3))),h=Math.round(Math.max(dist(0,3),dist(1,2)));
    if(Math.min(w,h)<100 || w*h>12000000)throw Error('Vùng ảnh quá nhỏ hoặc quá lớn.');
    const src=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
    const out=document.createElement('canvas');out.width=w;out.height=h;
    const ctx=out.getContext('2d'),dest=ctx.createImageData(w,h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const u=x/w,v=y/h;
        // A gentle cylindrical bow, tapering to zero at all four edges.
        const [sx,sy]=project(u,v+bend*16*u*(1-u)*v*(1-v));
        const offset=4*(Math.min(src.height-1,Math.max(0,Math.round(sy)))*src.width+Math.min(src.width-1,Math.max(0,Math.round(sx))));
        for(let k=0;k<4;k++)dest.data[4*(y*w+x)+k]=src.data[offset+k];
    }
    ctx.putImageData(dest,0,0);
    return new Promise((resolve,reject)=>out.toBlob(b=>b?resolve(new File([b],'de-da-can.jpg',{type:b.type})):reject(Error('Không lưu được ảnh.')),'image/jpeg',.97));
}
