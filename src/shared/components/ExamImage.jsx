import { ExamImageAccess } from './ExamImageAccess';
import { useContext, useEffect, useRef, useState } from 'react';

function ProtectedImage({imageId,...props}) {
    const ref=useRef(null);
    const pageId=useContext(ExamImageAccess);
    const [data,setData]=useState(null);
    const [retry,setRetry]=useState(0);
    useEffect(()=>{
        let live=true;
        const load=async()=>{
            try {
                const api=await import('../../features/exams/services/examApi');
                const result=await api.getExamImage({imageId,pageId});
                if(live) setData(result.data);
            } catch { if(live) setData(false); }
        };
        const observer=new IntersectionObserver(entries=>{
            if(entries.some(e=>e.isIntersecting)){observer.disconnect();load();}
        },{rootMargin:'450px'});
        observer.observe(ref.current);
        return ()=>{live=false;observer.disconnect();};
    },[imageId,pageId,retry]);
    if(data===false) return <button type="button" className="text-red-700 underline" onClick={()=>{setData(null);setRetry(retry+1);}}>Tải lại ảnh</button>;
    if(!data) return <span ref={ref} style={{display:'inline-block',minHeight:24}}>Đang tải ảnh…</span>;
    return <img {...props} src={data}/>;
}

export default function ExamImage({src,...props}) {
    const match=src?.match(/^https:\/\/dolphin\.invalid\/media\/([A-Za-z0-9]{20})$/);
    if(match) return <ProtectedImage key={src} imageId={match[1]} {...props}/>;
    return <img src={src} {...props}/>;
}
