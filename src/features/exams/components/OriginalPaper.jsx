import ExamImage from '@/shared/components/ExamImage';
import { useState } from 'react';
import './OriginalPaper.css';

export function OriginalPaper({paper,page,onPage}) {
    const [zoom,setZoom] = useState(100);
    const [failed,setFailed] = useState(null);
    const url = paper.pages[page-1];
    const [retry,setRetry] = useState(0);
    return <section aria-label="Đề nguyên bản" className="original-view">
        <div className="original-controls">
            <button type="button" disabled={page<=1} aria-label="Trang đề trước" onClick={() => onPage(page-1)}>‹</button>
            <select value={page} aria-label="Trang đề" onChange={e => onPage(+e.target.value)}>
                {paper.pages.map((_,i) => <option key={i} value={i+1}>Trang {i+1}/{paper.pages.length}</option>)}
            </select>
            <button type="button" disabled={page>=paper.pages.length} aria-label="Trang đề sau" onClick={() => onPage(page+1)}>›</button>
            <button type="button" disabled={zoom<=60} aria-label="Thu nhỏ đề" onClick={() => setZoom(zoom-20)}>−</button>
            <button type="button" aria-label="Vừa chiều rộng" onClick={() => setZoom(100)}>{zoom}%</button>
            <button type="button" disabled={zoom>=300} aria-label="Phóng to đề" onClick={() => setZoom(zoom+20)}>+</button>
        </div>
        <div className="original-scroll" key={page}>
            {failed === url ? <p role="alert" className="p-4">Không tải được trang đề. <button type="button" className="underline"
                onClick={() => { setRetry(retry+1); setFailed(null); }}>Thử lại</button></p> :
                <ExamImage key={retry} referrerPolicy="no-referrer" alt={'Đề thi trang ' + page} draggable={false}
                    src={url} onError={() => setFailed(url)} style={{width:zoom+'%'}}/>}
        </div>
    </section>;
}

export function PaperChoices({question,answer,index,onAnswer}) {
    const type = question.type || 'single';
    return <div className="paper-choices">
        {question.options.map((option,i) => {
            const letter = String.fromCharCode(65+i);
            if (type === 'multi_true_false') return <div key={i}>
                {letter.toLowerCase()}) {[true,false].map(v => <button key={String(v)} type="button"
                    aria-pressed={answer?.[i] === v} onClick={() => onAnswer(index,i,type,v)}>{v ? 'Đúng' : 'Sai'}</button>)}
            </div>;
            return <button key={i} type="button" className={type === 'multiple' ? 'choice-multiple' : undefined} aria-pressed={type === 'multiple' ? !!answer?.includes(i) : answer === i}
                onClick={() => onAnswer(index,i,type)}>{type === 'true_false' ? option : letter}</button>;
        })}
    </div>;
}
