import {useState} from 'react';

export default function ImportProfiles({uid,fileName,settings,onApply}){
    const key='dolphin-import-profiles-v1-'+uid;
    const [profiles,setProfiles]=useState(()=>{
        try{
            const list=JSON.parse(localStorage.getItem(key));
            if(Array.isArray(list))return list.filter(p=>typeof p?.name==='string'&&typeof p.prefix==='string'&&
                typeof p.heading==='string'&&typeof p.pattern==='string').slice(0,20);
        }catch{ /* Storage is optional. */ }
        return [];
    });
    const [name,setName]=useState('');
    const [pattern,setPattern]=useState('');
    const [undo,setUndo]=useState(null);
    const [deleted,setDeleted]=useState(null);
    const [note,setNote]=useState('');
    function store(next){
        try{
            localStorage.setItem(key,JSON.stringify(next));
            setProfiles(next);setNote('Đã lưu thay đổi trên máy.');
        }catch{setNote('Không thể ghi mẫu vào trình duyệt này.');}
    }
    function choose(p){
        setUndo(settings);onApply(p);setName(p.name);setPattern(p.pattern);
        setNote('Đã chọn mẫu '+p.name+'. Áp dụng khi nhập tệp tiếp theo.');
    }
    return <details>
        <summary>Mẫu nhận diện của tôi ({profiles.length})</summary>
        <p>Mẫu lưu tiền tố câu, cách đọc phương án, tiêu đề đáp án, tùy chọn MathType và OCR theo tài khoản trên máy này.</p>
        <label>Tên mẫu <input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Gợi ý nếu tên tệp chứa <input maxLength={60} value={pattern} onChange={e=>setPattern(e.target.value)}/></label>
        <button type="button" disabled={!name.trim()||!uid} onClick={()=>{
            const rest=profiles.filter(p=>p.name!==name.trim());
            if(rest.length>=20)return setNote('Đã đủ 20 mẫu. Hãy xóa một mẫu trước khi thêm.');
            store([{...settings,name:name.trim(),pattern:pattern.trim()},...rest]);
        }}>Lưu hoặc cập nhật mẫu</button>
        {undo&&<button type="button" onClick={()=>{onApply(undo);setUndo(null);setNote('Đã phục hồi tùy chọn đọc.');}}>Hoàn tác chọn mẫu</button>}
        {profiles.map(p=><div key={p.name}>
            <button type="button" onClick={()=>choose(p)}>
                {p.pattern&&fileName?.toLowerCase().includes(p.pattern.toLowerCase())?'Gợi ý · ':''}{p.name}
            </button>
            <button type="button" onClick={()=>{setDeleted(p);store(profiles.filter(v=>v!==p));}}>Xóa mẫu {p.name}</button>
        </div>)}
        {deleted&&profiles.length<20&&!profiles.some(p=>p.name===deleted.name)&&
            <button type="button" onClick={()=>{store([deleted,...profiles]);setDeleted(null);}}>Khôi phục mẫu {deleted.name}</button>}
        <span role="status">{note}</span>
    </details>;
}
