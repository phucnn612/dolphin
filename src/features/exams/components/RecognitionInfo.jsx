export default function RecognitionInfo({q,entry,issues,index}) {
    const info=[q.section && 'Phần '+q.section,q.group,q.fixedQuestion&&'Cố định câu',q.fixedOptions&&'Giữ thứ tự đáp án',q.num && q.num!==index+1 && 'Câu gốc '+q.num].filter(Boolean);
    const boxes=entry?.boxes||[];
    const scores=[q.content,...(q.options ?? [])].map((value,i)=>{
        const found=boxes.filter(b=>b.field===i);
        const measured=found.map(b=>b.confidence).filter(Number.isFinite);
        if(!value || /\[(?:không đọc được|cần bổ sung)/i.test(value)) return 0;
        if(measured.length) return Math.round(Math.min(...measured));
        return found.length ? 90 : entry?.anchor===-1 ? 60 : 85;
    });
    const level=Math.min(...scores,issues?.length || q.keyConflict ? 40 : 100);
    if(!entry && !info.length && !q.keyConflict) return null;
    return <div className="text-xs flex gap-2 flex-wrap mb-1 text-slate-600">
        {info.length>0 && <span>{info.join(' · ')}</span>}
        {entry && <details><summary className={'cursor-pointer '+(level<55?'text-red-700':level<80?'text-amber-700':'text-green-700')}>
            Độ tin cậy ước tính {level}/100</summary>
            {scores.map((s,i)=><span key={i} className="mr-3">{i?String.fromCharCode(64+i):'Nội dung'} {s}/100</span>)}
            <p>Điểm gợi ý dựa trên OCR, AI, khung và lỗi cấu trúc. Điểm cao vẫn cần đối chiếu.</p>
        </details>}
    </div>;
}
