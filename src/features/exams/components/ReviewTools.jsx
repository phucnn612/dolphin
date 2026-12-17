import {useMemo,useState} from 'react';
import {cleanRows,groupRange,comparePapers,sharedParts} from '../parsers/intake';
import {plainToRichHtml,htmlToPlain} from '@/shared/utils/richText';
import {auditQuestions} from '../utils/examAudit';
import {getQuestionIssues} from '../utils/questionEditing';

export default function ReviewTools({rows,apply,selectPaper}){
    const [start,from]=useState(1),[end,to]=useState(1);
    const [name,setName]=useState(''),[sub,setSub]=useState(''),[text,setText]=useState('');
    const [note,setNote]=useState('');
    const codes=useMemo(()=>[...new Set(rows.map(q=>q.examCode).filter(Boolean))],[rows]);
    const comparisons=useMemo(()=>comparePapers(rows),[rows]);
    const sections=[...new Set(rows.map(q=>q.section).filter(Boolean))];
    const grade=rows.find(q=>q.grade)?.grade;
    const fix=()=>{
        const {next,changes}=cleanRows(rows);
        if(!changes)return setNote('Không phát hiện lỗi có thể sửa an toàn.');
        if(confirm('Sửa '+changes+' vị trí bằng cách bỏ ký tự ẩn và cố định đáp án tham chiếu vị trí?')){
            apply(next);setNote('Đã sửa '+changes+' vị trí, giữ nguyên đáp án đúng.');
        }
    };
    const group=()=>{
        try{
            const next=groupRange(rows,start,end,name,sub,text.trim()?plainToRichHtml(text.trim()):'');
            if(!name.trim()&&!confirm('Bỏ nhóm đã chọn và giữ ngữ liệu trong từng câu?'))return;
            if(text.trim()&&rows.slice(start-1,end).some(q=>q.sharedLines)&&!confirm('Thay ngữ liệu cũ của các câu đã chọn?'))return;
            apply(next);setNote('Đã cập nhật nhóm.');
        }catch(e){setNote(e.message);}
    };
    const read=()=>{
        const q=rows[start-1];
        if(!q)return;
        setName(q.group||'');setSub(q.subgroup||'');setText(htmlToPlain(sharedParts(q)[0]));
    };
    const inspect=()=>{
        const errors=rows.filter(q=>getQuestionIssues(q).length||q.keyConflict||q.ocrKeyReview).length;
        const warnings=auditQuestions(rows).filter(list=>list.length).length;
        setNote('Nghiêm trọng · '+errors+' câu. Cần kiểm tra · '+warnings+' câu. Gợi ý · '+rows.filter(q=>!q.explanation).length+' câu chưa có lời giải.');
    };
    return <details className="studio" open={codes.length>1||undefined}>
        <summary>Kiểm tra, nhóm câu và mã đề{grade?' · Lớp '+grade:''}{codes.length?' · Mã '+codes.join(', '):''}</summary>
        {!!sections.length&&<p>{sections.map(s=>{
            const part=rows.filter(q=>q.section===s);
            return 'Phần '+s+' · '+part.length+' câu';
        }).join(' / ')}</p>}
        {comparisons.map(c=><p key={c.code}>{c.code} so với {c.base} · Khớp {c.matched} · Thiếu {c.missing} · Thêm {c.extra} · Khác đáp án {c.conflicts}</p>)}
        {codes.length>1&&selectPaper&&<div className="action-row">{codes.map(code=>
            <button type="button" key={code} onClick={()=>{if(confirm('Chỉ giữ mã '+code+' trong bản xem trước?'))selectPaper(code);}}>Chọn mã {code}</button>)}</div>}
        {rows.some(q=>q.group)&&<details><summary>Danh sách nhóm</summary>
            <div className="max-h-48 overflow-auto">{rows.map((q,i)=>q.group&&<p key={i}>Câu {i+1} · {[q.section,q.group,q.subgroup].filter(Boolean).join(' / ')}</p>)}</div>
        </details>}
        <div className="action-row">
            <button type="button" onClick={inspect}>Thống kê lỗi</button>
            <button type="button" onClick={fix}>Sửa tất cả lỗi an toàn</button>
        </div>
        <details>
            <summary>Chia nhóm và sửa ngữ liệu</summary>
            <div className="action-row">
                <label>Từ <input type="number" min="1" max={rows.length} value={start} onChange={e=>from(+e.target.value)}/></label>
                <label>Đến <input type="number" min="1" max={rows.length} value={end} onChange={e=>to(+e.target.value)}/></label>
                <button type="button" onClick={read}>Đọc nhóm câu đầu</button>
                <input placeholder="Tên nhóm, để trống để bỏ nhóm" value={name} onChange={e=>setName(e.target.value)}/>
                <input placeholder="Nhóm con" value={sub} onChange={e=>setSub(e.target.value)}/>
            </div>
            <textarea rows={3} className="w-full" placeholder="Ngữ liệu chung mới, bỏ trống để giữ nguyên" value={text} onChange={e=>setText(e.target.value)}/>
            <button type="button" onClick={group}>Áp dụng nhóm</button>
        </details>
        <p role="status">{note}</p>
    </details>;
}
