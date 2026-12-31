import {useState} from 'react';
import {manageKeys} from '../services/examApi';

const letter=i=>String.fromCharCode(65+i);
function display(type,key){
    if(type==='short_answer')return key.join(' | ');
    if(type==='multi_true_false')return key.map(x=>x?'Đ':'S').join('');
    if(Array.isArray(key))return key.map(letter).join(',');
    return letter(key);
}
function decode(type,value){
    if(type==='short_answer')return value.split('|').map(v=>v.trim());
    const text=value.toUpperCase().replace(/[\s,;]/g,'');
    if(type==='multi_true_false'&&/^[ĐDS]+$/.test(text))return [...text].map(x=>x!=='S');
    if(/^[A-Z]+$/.test(text)){
        const keys=[...text].map(x=>x.charCodeAt(0)-65);
        if(type==='dropdown'||type==='multiple')return keys;
        if(keys.length===1)return keys[0];
    }
    throw Error('Kiểm tra định dạng đáp án.');
}

export default function KeyReview({examId,submissions,refresh}){
    const [data,setData]=useState(null),[index,setIndex]=useState(0),[value,setValue]=useState('');
    const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[note,setNote]=useState('');
    const request=input=>manageKeys({examId,...input});
    const run=async fn=>{
        setBusy(true);setNote('');
        try{await fn();}catch(e){setNote(e.message+' Tải lại để kiểm tra hoặc tiếp tục chấm theo đáp án hiện tại.');}
        finally{setBusy(false);}
    };
    const choose=(i,source=data,key=source.keys[i].key)=>{
        setIndex(i);setValue(display(source.keys[i].type,key));setPreview(null);
    };
    async function open(){
        setPreview(null);
        const d=await request({action:'open'});
        const i=d.keys.findIndex(x=>x.type!=='essay');
        if(i<0)throw Error('Đề chỉ có câu tự luận.');
        setData(d);choose(i,d);
    }
    async function calculate(action,version,edit){
        const results=[];
        for(let i=0;i<submissions.length;i+=5){
            setNote('Đang xử lý '+i+'/'+submissions.length+' bài');
            const batch=submissions.slice(i,i+5);
            const response=await request({action,version,edit,submissions:batch.map(s=>s.id)});
            results.push(...response.results.map((r,k)=>({...r,name:batch[k].studentName})));
        }
        setNote('');
        return results;
    }
    async function inspect(){
        const key=data.keys[index].computed ? data.keys[index].key : decode(data.keys[index].type,value);
        const edit=JSON.stringify(key)===JSON.stringify(data.keys[index].key)?null:{index,key};
        const results=await calculate('preview',data.version,edit);
        setPreview({edit,results});
    }
    async function apply(){
        if(!confirm('Cập nhật đáp án và chấm lại '+submissions.length+' bài?'))return;
        const {edit}=preview;
        setPreview(null);
        const version=edit?(await request({action:'save',version:data.version,edit})).version:data.version;
        await calculate('apply',version);
        await refresh();
    }
    return <details className="studio">
        <summary>Sửa đáp án và chấm lại theo mã đề</summary>
        <fieldset disabled={busy}>
            <button type="button" onClick={()=>run(open)}>Tải đáp án gốc và lịch sử</button>
            {data&&<>
                <p>Phiên bản {data.version} · Nhập A, B hoặc A,C cho câu chọn nhiều, ĐSSĐ cho đúng sai. Dùng | để tách đáp án ngắn. Danh sách thả xuống dùng chữ cái theo thứ tự gốc.</p>
                <div className="action-row">
                    <select aria-label="Câu gốc" value={index} onChange={e=>choose(+e.target.value)}>
                        {data.keys.map(({type,key,computed},i)=>type!=='essay'&&<option key={i} value={i}>Câu {i+1} · {computed ? 'Theo công thức' : display(type,key)}</option>)}
                    </select>
                    {data.keys[index].computed
                        ? <span>Đáp án được tính theo công thức của từng mã đề. Để đổi công thức, hãy sửa đề gốc và xuất bản lại.</span>
                        : <input aria-label="Đáp án mới" value={value} onChange={e=>{setPreview(null);setValue(e.target.value);}}/>}
                    <button type="button" onClick={()=>run(inspect)}>Xem trước thay đổi điểm</button>
                </div>
                {preview&&<>
                    <p>{preview.results.filter(r=>r.score!==r.previous).length}/{submissions.length} bài thay đổi điểm.</p>
                    <div className="max-h-48 overflow-auto">{preview.results.map(r=><p key={r.id}>{r.name} · {r.previous} → {r.score}</p>)}</div>
                    <button type="button" onClick={()=>run(apply)}>Xác nhận và chấm lại</button>
                </>}
                {data.history.map(h=><p key={h.version}>{new Date(h.at).toLocaleString('vi-VN')} · Câu {h.index+1} · {display(data.keys[h.index].type,h.before)} → {display(data.keys[h.index].type,h.after)}{' '}
                    <button type="button" disabled={data.keys[h.index].computed} onClick={()=>choose(h.index,data,h.before)}>Dùng lại đáp án cũ</button></p>)}
            </>}
        </fieldset>
        <p role="status">{note}</p>
    </details>;
}
