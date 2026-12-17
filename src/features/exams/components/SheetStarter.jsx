import { useState } from 'react';

export default function SheetStarter({onCreate}) {
    const [size,setSize] = useState('40');
    const [choices,setChoices] = useState(4);
    const n = Number(size);
    const create = () => onCreate(Array.from({length:n},(_,i) => ({
        num:i+1, type:'single', sheetOnly:true, content:'Xem câu ' + (i+1) + ' trong đề gốc',
        options:Array.from({length:choices},(_,j) => String.fromCharCode(65+j)), correctAnswer:-1,
    })));
    return <details className="w-full border rounded p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Tạo phiếu theo số câu cho đề nguyên bản</summary>
        <p className="text-xs my-2">Phù hợp khi bản scan khó đọc. Bạn có thể dán bảng đáp án và sửa từng câu sau khi tạo.</p>
        <div className="flex flex-wrap items-center gap-3">
            <label>Số câu <input className="border rounded p-1 w-20" type="number" min="1" max="500" value={size} onChange={e => setSize(e.target.value)}/></label>
            <label>Số phương án <select className="border rounded p-1" value={choices} onChange={e => setChoices(+e.target.value)}>
                {[2,3,4,5,6,7,8].map(k => <option key={k}>{k}</option>)}
            </select></label>
            <button className="text-blue-700 font-semibold disabled:opacity-50" type="button"
                disabled={!Number.isInteger(n) || n < 1 || n > 500} onClick={create}>Tạo phiếu trống</button>
        </div>
    </details>;
}
