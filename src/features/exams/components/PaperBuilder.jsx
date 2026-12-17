import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { openSource } from '../parsers/sourceImages';
import { suggestedMasks } from '../utils/examAudit';
import PageView from './PageView';
import './DocumentReview.css';

// Only keep opaque rendered pixels. No PDF metadata, selectable text or reversible overlays.
function cleanedPage(canvas, masks) {
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext('2d',{alpha:false});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,copy.width,copy.height);
    ctx.drawImage(canvas,0,0);
    for (const b of masks) {
        ctx.fillRect(Math.floor(b.x*copy.width),Math.floor(b.y*copy.height),
            Math.ceil(b.w*copy.width)+1, Math.ceil(b.h*copy.height)+1);
    }
    return copy.toDataURL('image/jpeg',.9);
}

export default function PaperBuilder({source,loadPdfjs,onClose,onApply,resume,onProgress,draftState}) {
    const ref = useRef(null);
    const [doc,setDoc] = useState(null);
    const [page,setPage] = useState(resume?.page || 1);
    const [image,setImage] = useState(null);
    const [error,setError] = useState('');
    const [active,setActive] = useState(-1);
    const [showSource,setShowSource] = useState(false);
    const [zoom,setZoom] = useState(100);
    const [confirmed,setConfirmed] = useState(resume?.confirmed || {});
    const [boxes,setBoxes] = useState(() => resume?.boxes || suggestedMasks(source.lines));
    const [starts,setStarts] = useState(() => resume?.starts || source.entries.map(e => e?.page || e?.boxes[0]?.page || 1));
    useEffect(()=>{onProgress?.({page,confirmed,boxes,starts});},[page,confirmed,boxes,starts,onProgress]);
    const count = doc?.numPages || 0;
    const canvas = image?.page === page ? image.canvas : null;
    const masks = boxes.filter(b => b.page === page);
    const approved = Object.keys(confirmed).length;
    const kept = Object.keys(confirmed).filter(i => confirmed[i]).map(Number);
    const missing = starts.findIndex(n => !kept.includes(n));
    useEffect(() => {
        const modal = ref.current;
        modal.showModal();
        let live = true, opened;
        openSource(source.file,loadPdfjs,source.rotations).then(result => {
            opened = result;
            if (!live) result.destroy();
            else if (result.numPages > 200) setError('Tối đa 200 trang. Hãy tách tệp trước khi nhập.');
            else setDoc(result);
        }).catch(() => {if (live) setError('Không đọc được bản gốc.');});
        return () => {live = false; opened?.destroy(); modal.close();};
    },[source.file,source.rotations,loadPdfjs]);
    useEffect(() => {
        if (!doc) return;
        let live = true;
        const canvas = document.createElement('canvas');
        doc.paint(page,canvas).then(() => {
            if (live) setImage({page,canvas});
        }).catch(() => {if (live) setError('Không dựng được trang ' + page);});
        return () => { live = false; };
    },[doc,page]);
    const go = n => {
        setShowSource(false);
        setActive(-1);
        setPage(n);
        setError('');
    };
    const adjust = (next,i,modified=true) => {
        setActive(i);
        setBoxes(next);
        if (modified) {
            const copy = {...confirmed};
            delete copy[page];
            setConfirmed(copy);
        }
    };
    const approve = keep => {
        let data = null;
        if (keep) {
            try {
                data = cleanedPage(canvas,masks);
                if (!data.startsWith('data:image/jpeg;base64,')) throw new Error();
            } catch {
                setError('Không tạo được ảnh trang này. Hãy tách đề thành tệp nhỏ hơn.');
                return;
            }
        }
        const copy = {...confirmed, [page]:data};
        setConfirmed(copy);
        const next = Array.from({length:count},(_,i) => i+1).find(n => !(n in copy));
        if (next) go(next);
    };
    return createPortal(<dialog className="dr-dialog" ref={ref} aria-label="Duyệt đề nguyên bản" onCancel={onClose}>
        <div className="dr-shell">
            <div className="dr-bar">
                <strong>Đề nguyên bản · Đã duyệt {approved}/{count}</strong>
                <span className="text-xs" role="status">{draftState}</span><div className="dr-spacer"/>
                <button type="button" className="dr-btn" onClick={onClose}>Hủy</button>
                <button type="button" className="dr-btn dr-primary"
                    disabled={showSource || !count || approved !== count || missing !== -1 || !kept.length}
                    onClick={() => onApply({pages:kept.map(n => confirmed[n]),starts:starts.map(n => kept.indexOf(n)+1)})}>Dùng đề nguyên bản</button>
            </div>
            {error && <p className="dr-note" role="alert">{error}</p>}
            <div className="dr-columns">
                <section className="dr-left">
                    <div className="dr-bar">
                        <select className="dr-select" aria-label="Trang duyệt" value={page} onChange={e => go(+e.target.value)}>
                            {Array.from({length:count},(_,i) => <option key={i} value={i+1}>Trang {i+1} {confirmed[i+1] === null ? '· Bỏ' : confirmed[i+1] ? '✓' : ''}</option>)}
                        </select>
                        <button type="button" className="dr-btn" disabled={zoom<=60} onClick={() => setZoom(zoom-20)}>−</button>
                        {zoom}%
                        <button type="button" className="dr-btn" disabled={zoom>=240} onClick={() => setZoom(zoom+20)}>+</button>
                        <button type="button" className="dr-btn" disabled={active<0 || showSource} onClick={() => adjust(boxes.filter((_,i) => i!==active),-1)}>Xóa vùng che</button>
                        <button type="button" className="dr-btn" aria-pressed={showSource} onClick={() => setShowSource(!showSource)}>{showSource ? 'Xem bản đã che' : 'Xem trước khi che'}</button>
                    </div>
                    <div key={page} className="dr-scroll dr-masks">
                        {canvas ? <div inert={showSource}><PageView {...{canvas,page,active,zoom}} boxes={showSource ? [] : boxes} field={0} onBoxes={adjust} onSelect={setActive}/></div> : 'Đang mở trang…'}
                    </div>
                </section>
                <section className="dr-content space-y-3 text-sm">
                    <p className="dr-note">Kiểm tra đáp án, lời giải, chữ tô màu, gạch chân và thông tin riêng tư. Máy có thể bỏ sót, nhất là ảnh scan.</p>
                    <p>{masks.length} vùng che trên trang này. Kéo để che thêm, chọn khung để sửa. Vùng trắng sẽ được xóa hẳn trên ảnh học sinh xem.</p>
                    <div className="dr-flex">
                        <button type="button" className="dr-btn dr-primary" disabled={!canvas || showSource} onClick={() => approve(true)}>Đã kiểm tra trang</button>
                        <button type="button" className="dr-btn" disabled={!canvas} onClick={() => approve(false)}>Bỏ trang này</button>
                    </div>
                    <p className="text-xs">Khi xuất bản, Dolphin lưu ảnh trang đã duyệt trong kho riêng của đề. Bản nháp nằm trên thiết bị này.</p>
                    <strong className="block">Trang bắt đầu của từng câu</strong>
                    <p>Kiểm tra số câu, thứ tự và phương án. Mở trang rồi gán cho các câu tương ứng.</p>
                    <form className="dr-flex" onSubmit={e => {
                        e.preventDefault();
                        const {first,last} = e.currentTarget.elements;
                        if (+first.value > +last.value) return setError('Câu cuối phải từ câu đầu trở đi.');
                        setError('');
                        setStarts(starts.map((v,i) => i+1 >= +first.value && i+1 <= +last.value ? page : v));
                    }}>
                        {['first','last'].map((key,i) => <label key={key}>{i ? 'đến' : 'Từ câu'} <input
                            className="border rounded p-1 w-16" type="number" name={key} min="1" max={starts.length} required/></label>)}
                        <button type="submit" disabled={!canvas} className="dr-btn">Gán trang {page}</button>
                    </form>
                    {approved === count && missing >= 0 && <p className="dr-note">Câu {missing+1} đang trỏ đến trang đã bỏ.</p>}
                    {starts.map((n,i) => <div className="dr-flex" key={i}>
                        <button type="button" className="dr-btn" aria-pressed={n===page} onClick={() => go(n)}>Câu {i+1} · tr. {n}{confirmed[n] === null ? ' ⚠' : ''}</button>
                        {n !== page && <button type="button" className="dr-btn" onClick={() => setStarts(starts.map((v,j) => j===i ? page : v))}>Gán trang này</button>}
                    </div>)}
                </section>
            </div>
        </div>
    </dialog>,document.body);
}
