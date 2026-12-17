import {conflicts,hybridSelection} from '../parsers/hybrid';
import { useEffect, useMemo, useRef, useState } from 'react';
import { plainToRichHtml } from '@/shared/utils/richText';
import { answerText,plain } from '../utils/examStudio';
import { createPortal } from 'react-dom';

import RichTextRenderer from '@/shared/components/RichTextRenderer';
import QuestionEditorCard from './QuestionEditorCard';
import { getQuestionIssues } from '../utils/questionEditing';
import { fieldName, fieldValue, setField } from '../parsers/documentLayout';
import { drawCrop, materialize, openSource } from '../parsers/sourceImages';
import PageView from './PageView';
import {expandInk} from '../parsers/zones';
import { frameWarning } from '../utils/examAudit';
import { readLayout } from '../parsers/aiLayout';
import RegionAI from './RegionAI';
import './DocumentReview.css';

function WordView({ lines, anchor, zoom }) {
    const active = useRef(null);
    useEffect(() => { active.current?.scrollIntoView({block:'center'}); }, [anchor]);
    return <article className="dr-word" style={{fontSize:zoom + '%'}}>
        {lines.map((line, i) => <div key={i} ref={i === anchor ? active : null} className={i === anchor ? 'dr-current' : ''}>
            <RichTextRenderer content={line.html} />
        </div>)}
    </article>;
}

function CropPreview({ page, box }) {
    const ref = useRef(null);
    useEffect(() => {
        if (page && box.w * page.width >= 2 && box.h * page.height >= 2) drawCrop(page, box, ref.current);
    }, [page, box]);
    return <canvas className="dr-crop" aria-label="Xem trước ảnh cắt" ref={ref} />;
}

const blank = num => {
    const q = {num, type:'single', content:'', options:['','','',''], correctAnswer:-1};
    return {q, original:q, anchor:-1, boxes:[], pending:{}, warnings:[]};
};

export default function DocumentReview({ source, questions, initialIndex, loadPdfjs, onSave, onClose, resume, onProgress, draftState }) {
    const dialog = useRef(null);
    const job = useRef(null);
    const word = source.kind === 'docx';
    const [entries, setEntries] = useState(() => resume?.entries || (questions.length ? questions.map((q,i) => {
        const saved = source.entries[i] || blank(i+1);
        const boxes = saved.boxes.filter(b => b.field <= (q.options?.length||0));
        return {...saved, q, boxes, pending:{}};
    }) : [blank(1)]));
    const [index, setIndex] = useState(initialIndex);
    const [active, setActive] = useState(entries[index].boxes.length ? 0 : -1);
    const [field, setSelectedField] = useState(entries[index].boxes[0]?.field ?? 0);
    const [page, setPage] = useState(resume?.page || entries[index].boxes[0]?.page || entries[index].page || 1);
    const [layoutLines,setLayoutLines]=useState(resume?.layoutLines || source.lines);
    const [through,setThrough]=useState(0);
    const [selection,setSelection]=useState('');
    const [sync,setSync]=useState(true);
    const left=useRef(null),right=useRef(null);
    const scrollSide=useRef(null);
    function synchronize(from,to){
        if(!sync||scrollSide.current!==from||!to.current)return;
        const a=from.current,b=to.current;
        if(a.scrollHeight>a.clientHeight)b.scrollTop=(b.scrollHeight-b.clientHeight)*a.scrollTop/(a.scrollHeight-a.clientHeight);
    }
    function capture(){
        const chosen=window.getSelection();
        if(chosen?.rangeCount&&left.current.contains(chosen.anchorNode)&&left.current.contains(chosen.focusNode))
            setSelection(chosen.toString().trim().slice(0,12000));
    }
    function insertSelection(mode){
        const value=plainToRichHtml(selection);
        if(mode==='new'){
            const next=entries.slice(), fresh=blank(entries.length+1);
            fresh.q={...fresh.q,content:value};fresh.page=page;
            next.splice(index+1,0,fresh);setEntries(next);go(index+1,next);
        }else if(mode==='option'){
            edit({...q,options:[...(q.options||[]),value]});
        }else edit(setField(q,0,value));
        setSelection('');
    }
    const [zoom, setZoom] = useState(100);
    const [documentSource, setDocumentSource] = useState(null);
    const [rendered, setRendered] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState('');
    useEffect(()=>{onProgress?.({entries,index,page,layoutLines});},[entries,index,page,layoutLines,onProgress]);
    const row = entries[index], q = row.q;
    const canvas = rendered?.page === page ? rendered.canvas : null;
    const issues = getQuestionIssues(q);
    const hits=useMemo(()=>conflicts(entries),[entries]);
    if(hits.has(row.boxes[active]))issues.push('Khung chồng lên câu hoặc phương án khác. Kiểm tra trước khi cắt.');
    const warning = frameWarning(row.boxes[active], layoutLines);
    if (warning) issues.push(warning);
    const totalPending = entries.reduce((n,e) => n + Object.keys(e.pending).length,0);

    useEffect(() => {
        const modal = dialog.current;
        modal.showModal();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            modal.close();
            document.body.style.overflow = overflow;
            job.current?.abort();
        };
    }, []);
    useEffect(() => {
        if (word) return;
        let alive = true, doc;
        openSource(source.file, loadPdfjs, source.rotations).then(result => {
            doc = result;
            if (alive) setDocumentSource(result);
            else result.destroy();
        }).catch(() => { if (alive) setError('Không mở được bản gốc. Hãy nhập lại tệp.'); });
        return () => { alive = false; doc?.destroy(); };
    }, [source.file, source.rotations, word, loadPdfjs]);
    useEffect(() => {
        if (!documentSource) return;
        let alive = true;
        const canvas = document.createElement('canvas');
        documentSource.paint(page, canvas).then(() => {
            if (alive) setRendered({page, canvas});
        }).catch(() => { if (alive) setError('Không dựng được trang ' + page + '.'); });
        return () => { alive = false; };
    }, [page, documentSource]);

    const change = patch => setEntries(prev => prev.map((e,i) => i === index ? {...e,...patch} : e));
    const select = (i, boxes = row.boxes) => {
        setActive(i);
        if (boxes[i]) {
            setPage(boxes[i].page);
            setSelectedField(boxes[i].field);
        }
    };
    function go(i, list = entries) {
        const e = list[i];
        setIndex(i);
        setSelectedField(e.boxes[0]?.field ?? 0);
        setActive(e.boxes.length ? 0 : -1);
        setPage(e.boxes[0]?.page || e.page || page);
        setError('');
    }
    function grow(){
        try{
            const boxes=row.boxes.slice();
            boxes[active]=expandInk(canvas,boxes[active],layoutLines||[]);
            setError('');adjustBoxes(boxes,active,true);
        }catch(e){setError(e.message);}
    }
    const adjustBoxes = (boxes, i, modified) => {
        const pending = {...row.pending};
        if (modified) pending[boxes[i].field] ??= 'replace';
        change({boxes,pending});
        select(i,boxes);
    };
    const chooseField = n => {
        setSelectedField(n);
        select(row.boxes.findIndex(b => b.field === n));
    };
    const removeBox = () => {
        const boxes = row.boxes.filter((_,i) => i !== active);
        const pending = {...row.pending};
        if (!boxes.some(b => b.field === field)) delete pending[field];
        change({boxes,pending});
        select(boxes.findIndex(b => b.field === field), boxes);
    };
    const mark = mode => {
        const pending = {...row.pending};
        if (mode) pending[field] = mode;
        else delete pending[field];
        change({pending});
    };
    const applyRegion = (mode, value, append) => {
        const pending = {...row.pending};
        delete pending[field];
        if (mode === 'questions') {
            const empty = !q.content && !q.options.some(Boolean);
            const pos = index + (empty ? 0 : 1);
            const next = entries.slice();
            if (!empty) next[index] = {...row,pending};
            next.splice(pos, empty ? 1 : 0, ...value.map(item => ({
                ...blank(item.num), original:item, q:item, page,
            })));
            if (next.length > 500) throw new Error('Tối đa 500 câu.');
            setEntries(next);
            go(pos,next);
        } else if (mode === 'options') {
            const first = value[0];
            const key = first.correctAnswer;
            const multiple = q.type === 'multiple';
            const correctAnswer = multiple ? (Array.isArray(key) ? key : key >= 0 ? [key] : []) :
                (Number.isInteger(key) && key >= 0 ? key : -1);
            const boxes = row.boxes.filter(b => !b.field && b !== row.boxes[active]);
            change({q:{...q,options:first.options,correctAnswer},boxes,pending:pending[0] ? {0:pending[0]} : {}});
            setSelectedField(0);
            setActive(-1);
        } else {
            const old = fieldValue(q,field);
            change({q:setField(q,field, (append && old ? old + ' ' : '') + value),pending});
        }
    };
    const markAll = all => setEntries(entries.map((e,i) => {
        if (!all && index !== i) return e;
        const pending = {};
        for (const b of e.boxes) pending[b.field] = 'replace';
        return {...e, pending};
    }));
    const recognize = async () => {
        const last=Math.max(page,Math.min(through || page,page+5,documentSource.numPages));
        const overlaps=e=> (e.page>=page && e.page<=last) || e.boxes.some(b=>b.page>=page && b.page<=last);
        const affected=entries.filter(overlaps);
        const all=page===1 && last===documentSource.numPages;
        if(!all && affected.some(e=>e.boxes.some(b=>b.page<page || b.page>last)))
            return setError('Có câu nối trang. Hãy chọn cả các trang chứa câu đó.');
        if(!window.confirm('Gửi ảnh toàn trang '+page+' đến '+last+' tới Gemini? Kết quả sẽ thay các câu trên trang đã chọn trong cửa sổ này. Bấm Hủy cửa sổ để giữ bản cũ.')) return;
        const controller=new AbortController();
        job.current=controller;
        setError('');
        try {
            const result=await readLayout(documentSource,page,last,setBusy,controller.signal);
            controller.signal.throwIfAborted();
            const next=all?[]:entries.filter(e=>!overlaps(e) && (e.q.content || e.q.options.some(Boolean)));
            const after=next.findIndex(e=>e.page>last);
            const pos=after===-1?next.length:after;
            for(const item of result.entries){
                const local=affected.filter(e=>e.q.num===item.q.num && e.q.section===item.q.section);
                if(local.length!==1)continue;
                const old=local[0].q, before=answerText(old),after=answerText(item.q);
                const differences=[];
                if(plain(old.content)!==plain(item.q.content))differences.push('Nội dung khác bản đọc trên máy');
                if(old.options.length!==item.q.options.length)differences.push('Số phương án khác bản gốc');
                if(before&&after!==before){
                    differences.push('Đáp án trên máy '+before+' · AI '+(after||'chưa đọc được'));
                    item.q={...item.q,keyConflict:true};
                }
                item.warnings=[...(item.warnings||[]),...differences];
            }
            next.splice(pos,0,...result.entries);
            if(next.length>500) throw new Error('Tối đa 500 câu.');
            setEntries(next);
            setLayoutLines([...layoutLines.filter(l=>l.page<page),...result.lines,...layoutLines.filter(l=>l.page>last)]);
            go(pos,next);
        }catch(e){if(!controller.signal.aborted) setError(e.message);}
        finally{setBusy('');}
    };
    const save = async () => {
        const controller = new AbortController();
        job.current = controller;
        setError('');
        try {
            const results = await materialize(entries, documentSource, setBusy, controller.signal);
            if (controller.signal.aborted) return;
            for (const [i,result] of results.entries()) {
                const entry = entries[i];
                const warnings = {...result.q.cropWarnings};
                for (const field of Object.keys(entry.pending)) {
                    const issue = entry.boxes.filter(b => b.field === +field)
                        .map(b => hits.has(b)?'Khung ảnh chồng lên trường khác':frameWarning(b,layoutLines)).find(Boolean);
                    if (issue) warnings[field] = issue;
                    else delete warnings[field];
                }
                if (Object.keys(warnings).length || result.q.cropWarnings) result.q = {...result.q,cropWarnings:warnings};
            }
            onSave(results,layoutLines);
        } catch (e) {
            if (!controller.signal.aborted) setError(e.message || 'Không cắt được ảnh.');
        } finally { setBusy(''); }
    };
    const edit = next => {
        // A removed or reordered option must not inherit another option's crop.
        if (next.options.length < q.options.length || next.type !== q.type) {
            const boxes = row.boxes.filter(b => !b.field);
            change({q:next, boxes, pending:{}});
            setSelectedField(0);
            select(boxes.length ? 0 : -1, boxes);
        } else {
            const pending = {...row.pending};
            for (const f of Object.keys(pending)) {
                if (fieldValue(next, +f) !== fieldValue(q, +f)) delete pending[f];
            }
            change({q:next, pending});
        }
    };

    return createPortal(<dialog className="dr-dialog" ref={dialog} aria-label="Đối chiếu đề" onCancel={e => {
        e.preventDefault();
        if (busy) job.current?.abort();
        else onClose();
    }}>
        <div className="dr-shell">
            <header className="dr-bar">
                <strong>Đối chiếu đề</strong><span className="text-xs" role="status">{draftState}</span>
                <span className="dr-filename">{source.file.name}</span>
                <label><input type="checkbox" checked={sync} onChange={e=>setSync(e.target.checked)}/> Cuộn đồng bộ</label>
                <button type="button" className="dr-btn" onClick={onClose} disabled={!!busy}> Hủy</button>
                <button type="button" className="dr-btn dr-primary" onClick={save} disabled={!!busy || (!!totalPending && !documentSource)}>Áp dụng</button>
            </header>
            {error && <div role="alert" className="dr-note">{error}</div>}
            <div className="dr-columns" inert={!!busy}>
                <section className="dr-left">
                    <div className="dr-bar">
                        <button type="button" className="dr-btn" onClick={()=>{
                            const needs=b=>hits.has(b)||b.confidence<75||frameWarning(b,layoutLines);
                            const following=row.boxes.findIndex((b,j)=>j>active&&needs(b));
                            if(following>=0){select(following);return;}
                            for(let step=1;step<=entries.length;step++){
                                const i=(index+step)%entries.length,e=entries[i];
                                const j=e.boxes.findIndex(needs);
                                if(j>=0){go(i);select(j,e.boxes);return;}
                            }
                            setError('Chưa tìm thấy khung nhận diện yếu hoặc bị cắt.');
                        }}>Vùng cần kiểm tra tiếp theo</button>
                        <strong>{word ? 'Nội dung Word' : 'Đề gốc'}</strong>
                        {!word && <>
                            <button type="button" className="dr-btn text-action" disabled={page === 1} aria-label="Trang trước" onClick={() => {setPage(page - 1);setThrough(0);}}>Trang trước</button>
                            <span>Trang {page} / {documentSource?.numPages || '…'}</span>
                            <button type="button" className="dr-btn text-action" disabled={!documentSource || page >= documentSource.numPages} aria-label="Trang sau" onClick={() => {setPage(page + 1);setThrough(0);}}>Trang sau</button>
                        </>}
                        <div className="dr-spacer"/>
                        <button type="button" className="dr-btn text-action" aria-label="Thu nhỏ" disabled={zoom <= 60} onClick={() => setZoom(zoom - 20)}>Thu nhỏ</button>
                        <span>{zoom}%</span>
                        <button type="button" className="dr-btn text-action" aria-label="Phóng to" disabled={zoom >= 240} onClick={() => setZoom(zoom + 20)}>Phóng to</button>
                    </div>
                    {!word && documentSource && <div className="dr-bar">
                        <label>Từ trang {page} đến <select className="dr-select" aria-label="Trang cuối gửi AI"
                            value={Math.max(page,Math.min(through || page,page+5))} onChange={e=>setThrough(+e.target.value)}>
                            {Array.from({length:Math.min(6,documentSource.numPages-page+1)},(_,i)=><option key={i}>{page+i}</option>)}
                        </select></label>
                        <button type="button" disabled={!canvas} className="dr-btn" onClick={recognize}>Nhận diện trang bằng AI</button>
                        <span>Gửi ảnh cả trang đến Gemini</span>
                    </div>}
                    {selection&&<div className="dr-bar">
                        <button type="button" className="dr-btn" onClick={()=>insertSelection('new')} disabled={entries.length>=500}>Tạo câu từ vùng chọn</button>
                        <button type="button" className="dr-btn" onClick={()=>insertSelection('replace')}>Thay nội dung câu</button>
                        {['single','multiple'].includes(q.type)&&<button type="button" className="dr-btn" onClick={()=>insertSelection('option')}>Thêm phương án</button>}
                    </div>}
                    <div className="dr-scroll" ref={left} onMouseUp={capture} onKeyUp={capture} onTouchEnd={capture}
                        onWheel={()=>scrollSide.current=left} onPointerDown={()=>scrollSide.current=left} onScroll={()=>synchronize(left,right)}>
                        {word ? <WordView lines={source.lines} anchor={row.anchor} zoom={zoom}/> : canvas ?
                            <PageView canvas={canvas} boxes={row.boxes} page={page} active={active} zoom={zoom} field={field}
                                focusToken={index} onSelect={select} onBoxes={adjustBoxes}/> :
                            <p className="p-5">Đang mở trang…</p>}
                        {!word&&layoutLines?.some(line=>line.page===page&&line.text)&&<details key={page}>
                            <summary>Chọn chữ đã đọc trên trang {page}</summary>
                            {layoutLines.filter(line=>line.page===page).map((line,i)=><p key={i}>{line.text}</p>)}
                        </details>}
                    </div>
                    <p className="dr-help">{word ? 'Bản đọc theo đoạn từ Word, có thể khác bố cục trang in.' :
                        'Kéo trên trang để thêm vùng. Kéo trong khung để di chuyển hoặc kéo góc để đổi kích thước.'}</p>
                </section>
                <section className="dr-right">
                    <div className="dr-bar">
                        <button type="button" className="dr-btn text-action" aria-label="Câu trước" disabled={!index} onClick={() => go(index-1)}>Câu trước</button>
                        <select className="dr-select" aria-label="Chọn câu đối chiếu" value={index} onChange={e => go(+e.target.value)}>
                            {entries.map((e,i) => <option key={i} value={i}>Câu {i+1} / {entries.length}{e.page ? ' · tr. ' + e.page : ''}{getQuestionIssues(e.q).length || e.warnings.length ? ' · Cần kiểm tra' : ''}</option>)}
                        </select>
                        <button type="button" className="dr-btn text-action" aria-label="Câu sau" disabled={index === entries.length-1} onClick={() => go(index+1)}>Câu sau</button>
                        <div className="dr-spacer"/>
                        <button type="button" className="dr-btn" disabled={entries.length >= 500} onClick={() => {
                            const next = [...entries];
                            next.splice(index+1,0,{...blank(entries.length+1),page});
                            setEntries(next);
                            go(index+1,next);
                        }}>+ Thêm câu</button>
                    </div>
                    <div className="dr-content" key={index} ref={right}
                        onWheel={()=>scrollSide.current=right} onPointerDown={()=>scrollSide.current=right} onScroll={()=>synchronize(right,left)}>
                        {(issues.length > 0 || row.warnings.length > 0) && <p className="dr-note">{[...issues,...row.warnings].join(' · ')}</p>}
                        {!word && <div className="dr-tools">
                            <strong>Vùng trên đề gốc</strong>
                            {Number.isFinite(row.boxes[active]?.confidence) && <span className="text-xs"> Độ tin cậy ước tính của vùng {Math.round(row.boxes[active].confidence)}/100</span>}
                            <div className="dr-flex">
                                {[0,...q.options.map((_,i) => i+1)].map(n => <button key={n} type="button"
                                    className="dr-btn" aria-pressed={field === n} title={fieldName(n)}
                                    onClick={() => chooseField(n)}>{n ? String.fromCharCode(64+n) : 'Nội dung câu'}{row.pending[n] ? ' ✓' : ''}</button>)}
                            </div>
                            {active >= 0 && row.boxes[active] && <>
                                <div className="dr-flex">
                                    <select className="dr-select" aria-label="Chọn vùng cắt" value={active} onChange={e => select(+e.target.value)}>
                                        {row.boxes.map((b,i) => <option key={i} value={i}>{fieldName(b.field)} · tr. {b.page} · vùng {i+1}</option>)}
                                    </select>
                                    <button type="button" className="dr-btn" onClick={removeBox}>Bỏ vùng</button>
                                </div>
                                {canvas && row.boxes[active].page === page && <>
                                    <p>{row.boxes[active].region||row.boxes[active].kind||fieldName(field)} {row.boxes[active].confidence<75?'· Cần đọc lại':''}</p>
                                    <button className="dr-btn" type="button" onClick={grow}>Nới khung theo nét hình</button>
                                    {row.boxes[active].alternative&&<p>Lượt OCR đối chiếu đọc dòng này là “{row.boxes[active].alternative}”. Hãy so với ảnh bên dưới.</p>}
                                    <CropPreview page={canvas} box={row.boxes[active]}/>
                                    <RegionAI key={JSON.stringify([index,active,row.boxes[active],q.type])}
                                        canvas={canvas} box={row.boxes[active]} onApply={applyRegion}
                                        canReadOptions={['single','multiple'].includes(q.type || 'single')}/>
                                </>}
                            </>}
                            {active < 0 && <p>Vẽ khung trên đề gốc cho {fieldName(field).toLowerCase()}.</p>}
                            <div className="dr-flex">
                                <button type="button" className="dr-btn" disabled={active < 0} aria-pressed={row.pending[field] === 'replace'} onClick={() => mark('replace')}>Thay bằng ảnh</button>
                                <button type="button" className="dr-btn" disabled={active < 0} aria-pressed={row.pending[field] === 'append'} onClick={() => mark('append')}>Chèn thêm ảnh</button>
                                <button type="button" className="dr-btn" disabled={!row.pending[field] && fieldValue(row.original,field) === fieldValue(q,field)}
                                    onClick={() => {
                                        const pending = {...row.pending};
                                        delete pending[field];
                                        change({pending, q:setField(q,field,fieldValue(row.original,field) ?? '')});
                                    }}>Khôi phục</button>
                            </div>
                            <div className="dr-flex">
                                <button type="button" className="dr-btn" onClick={()=>{
                                    const selected=hybridSelection(entries,hits,b=>frameWarning(b,layoutLines));
                                    const expanded=selected.map((e,i)=>({...e,boxes:e.boxes.map(b=>{
                                        if(!canvas||b.page!==page||entries[i].pending[b.field]||!e.pending[b.field]||!['Hình','Công thức'].includes(b.region))return b;
                                        try{
                                            const candidate=expandInk(canvas,b,layoutLines);
                                            return frameWarning(candidate,layoutLines)?b:candidate;
                                        }catch{return b;}
                                    })}));
                                    setEntries(conflicts(expanded).size>hits.size?selected:expanded);
                                }}>Kết hợp · chọn ảnh cho hình, công thức và vùng khó đọc</button>
                                {!!hits.size && <span>{hits.size} khung chồng nhau, bỏ qua khi chọn kết hợp.</span>}
                                <button type="button" className="dr-btn" disabled={!row.boxes.length} onClick={() => markAll(false)}>Giữ ảnh cả câu</button>
                                <button type="button" className="dr-btn" disabled={!entries.some(e => e.boxes.length)} onClick={() => markAll(true)}>Giữ ảnh toàn đề</button>
                                {!!totalPending && <button type="button" className="dr-btn" onClick={() => setEntries(entries.map(e => ({...e,pending:{}})))}>Bỏ chọn ảnh</button>}
                            </div>
                            <p>{totalPending ? totalPending + ' mục sẽ dùng ảnh khi áp dụng. Kiểm tra khung để tránh lộ lời giải hoặc dấu đáp án.' :
                                'Chỉnh khung sẽ chọn thay bằng ảnh. Mục không có khung giữ nguyên nội dung.'}</p>
                        </div>}
                        <QuestionEditorCard question={q} onChange={edit} onDelete={entries.length === 1 ? undefined : () => {
                            const next = entries.filter((_,i) => i !== index);
                            setEntries(next);
                            go(Math.min(index,next.length-1),next);
                        }}/>
                    </div>
                </section>
            </div>
            {!!busy && <div className="dr-bar" role="status">{busy}<button className="dr-btn" type="button" onClick={() => job.current?.abort()}>Dừng</button></div>}
        </div>
    </dialog>, document.body);
}
