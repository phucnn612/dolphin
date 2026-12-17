import {useState,useMemo,useEffect} from 'react';
import {compose,duplicates,levels,matrix,plain,profile,variant} from '../utils/examStudio';
import {loadDraft,writeDraft} from '../services/draftStore';
import {questionProblem,scorePlanError} from '../../../../functions/questionTypes.js';
import {classify} from '../services/importApi';
import {TYPE_LABELS} from '../utils/questionEditing';

export default function Bank({uid,rows,title,onLoad,locked}) {
    const key='dolphin-bank-v1-'+uid;
    const [items,setItems]=useState(null);
    const [note,setNote]=useState('');
    const [busy,setBusy]=useState(false);
    const [tags,setTags]=useState({subject:'',grade:'',chapter:'',lesson:'',level:''});
    const [counts,setCounts]=useState(new Map());
    const [codes,setCodes]=useState(2);
    const [filter,setFilter]=useState('');
    const [suggested,setSuggested]=useState(null);
    const [start,setStart]=useState(1),[last,setLast]=useState('');
    const slice=rows.slice(start-1,Number(last||rows.length));
    const subject=useMemo(()=>profile(rows).subject,[rows]);
    const pool=useMemo(()=>matrix(items||[]),[items]);
    const run=async fn=>{
        setBusy(true);setNote('');
        try{await fn();}catch(e){setNote(e.message||'Không thực hiện được.');}
        finally{setBusy(false);}
    };
    useEffect(()=>{
        let live=true;
        if(uid)loadDraft(key).then(data=>{if(live)setItems(data||[]);}).catch(()=>{if(live)setNote('Không mở được ngân hàng trên máy này.');});
        return ()=>{live=false;};
    },[key,uid]);
    const save=async next=>{
        await writeDraft(key,next);
        setItems(next);setCounts(new Map());
    };
    const add=async()=>{
        if(!slice.length||start<1||Number(last)>rows.length||slice.some(q=>q.sheetOnly))throw Error('Chọn khoảng câu hợp lệ, có nội dung.');
        const possible=duplicates(slice,items);
        if(possible.length&&!confirm('Có '+possible.length+' câu trùng hoặc gần giống. Vẫn lưu tất cả?'))return;
        const batch=crypto.randomUUID();
        const updated=slice.map((q,i)=>({...q,...tags,subject:tags.subject||q.subject||subject,grade:tags.grade||q.grade||'',groupBatch:q.groupBatch||batch,
            level:suggested?.source===rows&&suggested.start===start?levels[suggested.values[i]-1]||tags.level:tags.level}));
        await save(items.concat(updated));
        setNote('Đã thêm '+updated.length+' câu vào ngân hàng trên máy.');
    };
    const suggest=async()=>{
        if(!slice.length||slice.length>100)throw Error('Chọn 1–100 câu để phân loại.');
        if(!confirm('Gửi chữ trong phần câu hỏi đã chọn đến Gemini để gợi ý mức độ? Không gửi hình, đáp án hay lời giải riêng.'))return;
        const {levels:values}=await classify(slice.map(q=>plain(q.content).slice(0,1200)));
        setSuggested({source:rows,start,values});
    };
    async function output(kind){
        const {download,exportCodes,spreadsheet,excelRows,docx}=await import('../services/examExports');
        if(kind==='word')download(await docx(rows,title||'Đề thi'),'de-thi.docx');
        if(kind==='excel')download(await spreadsheet(excelRows(rows)),'de-va-dap-an.xlsx');
        if(kind==='codes'){
            const invalid=rows.findIndex(q=>q.keyConflict||q.ocrKeyReview||questionProblem(q)||[q.content,...q.options||[]].some(s=>
                !s.replace(/<[^>]*>/g,'').trim()||/\[cần bổ sung/i.test(s)));
            if(invalid>=0)throw Error('Kiểm tra nội dung và đáp án câu '+(invalid+1)+' trước khi tạo mã đề.');
            const error=scorePlanError(rows);
            if(error)throw Error(error);
            if(codes<2||codes>20||!Number.isInteger(codes))throw Error('Chọn 2–20 mã đề.');
            const sets=[],seen=new Set();
            for(let i=0;i<codes*12&&sets.length<codes;i++){
                const next=variant(rows);
                const signature=JSON.stringify(next.map(q=>[q.content,q.options,q.choices]));
                if(seen.has(signature))continue;
                seen.add(signature);sets.push(next);
            }
            if(sets.length<codes)throw Error('Không tạo đủ mã khác nhau. Giảm số mã hoặc kiểm tra câu cố định.');
            download(await exportCodes(sets,title||'Đề thi'),'ma-de-va-dap-an.zip');
        }
        setNote('Đã tạo tệp. Kiểm tra công thức, hình và đáp án trước khi chia sẻ.');
    }
    return <details className="studio">
        <summary>Ngân hàng câu hỏi, ma trận và xuất đề</summary>
        <p>Ngân hàng trên trình duyệt này · {items?.length||0} câu. Mỗi nhóm ngữ liệu được tính là một đơn vị theo câu đầu tiên.</p>
        <fieldset disabled={busy||!items||locked}>
            {!!rows.length && <>
                <div className="action-row">
                    <label>Từ câu <input type="number" min="1" value={start} onChange={e=>setStart(+e.target.value)}/></label>
                    <label>Đến câu <input type="number" min="1" value={last} placeholder={String(rows.length)} onChange={e=>setLast(e.target.value)}/></label>
                    {Object.entries({subject:'Môn',grade:'Lớp',chapter:'Chương',lesson:'Bài'}).map(([k,label])=>
                        <label key={k}>{label} <input value={tags[k]} placeholder={k==='subject'?subject:''} onChange={e=>setTags({...tags,[k]:e.target.value})}/></label>)}
                    <select aria-label="Mức độ" value={tags.level} onChange={e=>{setTags({...tags,level:e.target.value});setSuggested(null);}}>
                        <option value="">Chưa phân loại</option>{levels.map(v=><option key={v}>{v}</option>)}
                    </select>
                    <button type="button" onClick={()=>run(suggest)}>AI gợi ý mức độ</button>
                    <button type="button" onClick={()=>run(add)}>Lưu vào ngân hàng</button>
                </div>
                {suggested?.source===rows&&suggested.start===start&&<p>{suggested.values.map((n,i)=>(i+start)+'. '+levels[n-1]).join(' · ')}</p>}
            </>}
            {!!items?.length&&<>
                <h3>Ma trận đề con</h3>
                <input placeholder="Lọc môn, bài, mức độ" aria-label="Lọc ma trận" value={filter} onChange={e=>setFilter(e.target.value)}/>
                {[...pool].map(([k,blocks])=>{
                    const fields=JSON.parse(k),type=fields.pop();
                    const label=[...fields,TYPE_LABELS[type]?.label||type].filter(Boolean).join(' · ');
                    if(!label.toLowerCase().includes(filter.toLowerCase()))return null;
                    return <div key={k} className="action-row">
                        <label>{label} <input type="number" min="0" max={blocks.length} value={counts.get(k)??0}
                            onChange={e=>setCounts(new Map(counts).set(k,+e.target.value))}/> / {blocks.length}</label>
                        <details><summary>Xem nhóm</summary>{blocks.map((block,i)=><p key={i}>{plain(block[0].content).slice(0,120)} · {block.length} câu <button type="button"
                            onClick={()=>confirm('Bỏ nhóm này khỏi ngân hàng?')&&run(()=>save(items.filter(q=>!block.includes(q))))}>Bỏ nhóm</button></p>)}</details>
                    </div>;
                })}
                <button type="button" onClick={()=>run(()=>onLoad(compose(pool,counts)))}>Tạo đề con từ ma trận</button>
            </>}
        </fieldset>
        {!!rows.length&&<fieldset className="action-row" disabled={busy||locked}>
            <button type="button" onClick={()=>run(()=>output('word'))}>Xuất Word</button>
            <button type="button" onClick={()=>run(()=>output('excel'))}>Excel kèm đáp án</button>
            <label>Số mã <input type="number" min="2" max="20" value={codes} onChange={e=>setCodes(+e.target.value)}/></label>
            <button type="button" onClick={()=>run(()=>output('codes'))}>Xuất ZIP mã đề và đáp án</button>
        </fieldset>}
        {locked&&<p>Chỉ dùng cho đề đã tách thành câu hỏi.</p>}
        <p role="status">{busy?'Đang xử lý…':note}</p>
    </details>;
}
