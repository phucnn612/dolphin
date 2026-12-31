import { ExamImageAccess } from './ExamImageAccess';
import { examImages } from '../utils/examImages';
import { useContext, useEffect, useRef, useState } from 'react';

function ProtectedImage({imageId,...props}) {
    const ref=useRef(null);
    const pageId=useContext(ExamImageAccess);
    const [data,setData]=useState(()=>examImages.peek(imageId,pageId));
    const [retry,setRetry]=useState(0);
    useEffect(()=>{
        if(!ref.current) return undefined; // already shown
        let live=true;
        const load=async()=>{
            try {
                const result=await examImages.load(imageId,pageId);
                if(live) setData(result);
            } catch { if(live) setData(false); }
        };
        // scrollMargin: the paper scrolls inside the page, where rootMargin has no effect.
        const observer=new IntersectionObserver(entries=>{
            if(entries.some(e=>e.isIntersecting)){observer.disconnect();load();}
        },{rootMargin:'1200px',scrollMargin:'1200px'});
        observer.observe(ref.current);
        return ()=>{live=false;observer.disconnect();};
    },[imageId,pageId,retry]);
    if(data===false) return <button type="button" className="text-red-700 underline" onClick={()=>{setData(null);setRetry(retry+1);}}>Tải lại ảnh</button>;
    if(!data) return <span ref={ref} style={{display:'inline-block',minHeight:24}}>Đang tải ảnh…</span>;
    // The picture is here already: drawn with the text around it, without a blank moment first.
    return <img {...props} loading="eager" decoding="sync" src={data}/>;
}

export default function ExamImage({src,...props}) {
    const match=src?.match(/^https:\/\/dolphin\.invalid\/media\/([A-Za-z0-9]{20})$/);
    if(match) return <ProtectedImage key={src} imageId={match[1]} {...props}/>;
    return <img src={src} {...props}/>;
}
