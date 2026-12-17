import { useState } from 'react';
import { TYPE_OPTIONS } from '../utils/questionEditing';
import { batchEdit } from '../utils/bulkEdit';

const actions={group:'Nhóm ngữ liệu',pin:'Cố định vị trí câu',unpin:'Bỏ cố định câu',lock:'Cố định đáp án',unlock:'Cho phép đảo đáp án',numbers:'Đánh số gốc lại',keys:'Thay đáp án',type:'Đổi loại câu',merge:'Gộp câu',split:'Tách câu'};
const hints={group:'Tên nhóm, để trống để bỏ nhóm',numbers:'Số đầu tiên',keys:'Ví dụ ABCD',split:'Cụm chữ mở đầu câu sau'};
export default function BulkReview({questions,onApply,locked}) {
    const [start,setStart]=useState(1),[end,setEnd]=useState(questions.length);
    const [action,setAction]=useState('group'),[value,setValue]=useState('');
    const [error,setError]=useState('');
    const apply=()=>{
        try{
            const params={start,end,action,value};
            const next=batchEdit(questions,params);
            if(['keys','type','merge','split'].includes(action) &&
                !window.confirm('Áp dụng cho câu '+start+' đến '+end+'? Hãy kiểm tra lại đáp án sau khi sửa.')) return;
            onApply(next,params);
            setEnd(Math.min(end,next.length));
            setError('');
        }catch(e){setError(e.message);}
    };
    return <details className="border rounded p-2 text-sm">
        <summary className="cursor-pointer font-semibold">Chỉnh sửa hàng loạt</summary>
        <div className="dr-flex mt-2">
            <label>Từ câu <input className="border p-1 w-16" type="number" value={start} onChange={e=>setStart(+e.target.value)}/></label>
            <label>đến <input className="border p-1 w-16" type="number" value={end} onChange={e=>setEnd(+e.target.value)}/></label>
            <select aria-label="Thao tác hàng loạt" className="dr-select" value={action} onChange={e=>{
                setAction(e.target.value);setValue(e.target.value==='type'?'single':'');setError('');
            }}>
                {Object.entries(actions).filter(([id])=>!locked||id==='keys'||id==='group').map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
            {hints[action] && <input className="border p-1 rounded" aria-label={hints[action]} placeholder={hints[action]} value={value} onChange={e=>setValue(e.target.value)}/>}
            {action==='type' && <select className="dr-select" aria-label="Loại mới" value={value} onChange={e=>setValue(e.target.value)}>
                {TYPE_OPTIONS.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}
            </select>}
            <button type="button" onClick={apply} className="font-semibold text-blue-700">Áp dụng hàng loạt</button>
        </div>
        {action==='split' && <p>Câu đầu chuyển thành tự luận. Các phương án và đáp án theo câu sau.</p>}
        {action==='group' && <p>Nhóm câu liền nhau trong cùng phần sẽ đi cùng nhau khi đảo.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
    </details>;
}
