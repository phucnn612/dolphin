import RichTextRenderer from '@/shared/components/RichTextRenderer';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import ReviewTools from './ReviewTools';
import {useState,useMemo} from 'react';
import {attach} from '../parsers/appendices';
import {readSupplement} from '../parsers/batchFiles';
import {learnedCorrections,duplicates,moveImage,profile,replaceText} from '../utils/examStudio';
import {extractDocument} from '../services/importApi';
import {plainToRichHtml} from '@/shared/utils/richText';

function Supplement({rows,apply,loadPdfjs}){
    const [attachment,setAttachment]=useState(null),[code,setCode]=useState('');
    const [note,setNote]=useState(''),[overwrite,setOverwrite]=useState(false);
    const output=useMemo(()=>attachment&&(!attachment.variants||code)?attach(rows,attachment,code,overwrite):null,[rows,attachment,code,overwrite]);
    async function load(file){
        if(!file)return;
        setNote('Đang đọc…');setAttachment(null);setCode('');
        try{
            const data=await readSupplement(file,loadPdfjs);
            if(data.variants&&rows.some(q=>q.examCode))setCode('@auto');
            setAttachment(data);setNote('');
        }catch(e){setNote(e.message);}
    }
    return <details className="studio">
        <summary>Ghép tệp đáp án hoặc lời giải</summary>
        <p>Dùng số câu gốc, ghi rõ phần nếu đánh số lại. Chọn một tệp mỗi lần.</p>
        <input type="file" aria-label="Tệp đáp án hoặc lời giải" accept=".docx,.pdf,.txt,.md,.xlsx" onChange={e=>load(e.target.files[0])}/>
        {attachment?.variants&&<select value={code} aria-label="Mã đề cần ghép" onChange={e=>setCode(e.target.value)}>
            <option value="">Chọn mã đề</option>{rows.some(q=>q.examCode)&&<option value="@auto">Tự ghép theo mã gốc</option>}{Object.keys(attachment.variants).map(k=><option key={k}>{k}</option>)}
        </select>}
        {output&&<>
            <label><input type="checkbox" checked={overwrite} onChange={e=>setOverwrite(e.target.checked)}/> Thay cả dữ liệu đang có</label>
            <p>{output.answers} đáp án · {output.solutions} lời giải · {output.warnings.join(' · ')}</p>
            <button type="button" disabled={!output.answers&&!output.solutions} onClick={()=>{
                if(overwrite&&!confirm('Thay các đáp án và lời giải trùng số câu?'))return;
                apply(output.next);setAttachment(null);setNote('Đã ghép tệp.');
            }}>Xác nhận ghép</button>
        </>}
        {note&&<p role="status">{note}</p>}
    </details>;
}
function Media({rows,apply}){
    const [chosen,setChosen]=useState(0),[latex,setLatex]=useState(''),[note,setNote]=useState('');
    const [busy,setBusy]=useState(false);
    const media=useMemo(()=>rows.flatMap((q,i)=>[q.content,...q.options||[]].flatMap((v,j)=>
        Array.from(v.matchAll(/\[IMG:\s*(data:image\/[\w+.-]+;base64,[\w+/=]+)\]/gi),m=>({i,j,token:m[0],url:m[1],at:m.index})))),[rows]);
    const [selected,select]=useState([]),[drafts,save]=useState(new Map());
    const item=media[chosen];
    const batch=async()=>{
        const list=selected.map(i=>media[i]).filter(Boolean);
        if(!list.length||list.length>10)return setNote('Chọn từ 1 đến 10 hình.');
        if(!confirm('Gửi '+list.length+' hình đã chọn tới Gemini? Kết quả được giữ để đối chiếu từng hình.'))return;
        setBusy(true);
        const next=new Map(drafts);
        let failures=0;
        try{
            for(const [i,m] of list.entries()){
                setNote('Đọc hình '+(i+1)+'/'+list.length);
                try{
                    const response=await extractDocument(await (await fetch(m.url)).blob(),{mode:'math'});
                    const value=response.text.trim().replace(/^\$+|\$+$/g,'');
                    if(!value)throw Error();
                    katex.renderToString(value,{throwOnError:true,maxExpand:500,trust:false});
                    next.set(m.url,value);
                }catch{failures++;}
            }
            save(next);setChosen(selected[0]);setLatex(next.get(list[0].url)||'');
            setNote('Đã đọc '+(list.length-failures)+'/'+list.length+' hình. Chọn từng hình để duyệt trước khi thay.');
        }finally{setBusy(false);}
    };
    if(!media.length)return null;
    async function recognize(){
        if(!confirm('Gửi riêng hình đang chọn đến Gemini để đọc công thức?'))return;
        setBusy(true);setNote('');
        try{
            const result=await extractDocument(await (await fetch(item.url)).blob(),{mode:'math'});
            setLatex(result.text.trim().replace(/^\$+|\$+$/g,''));
            setNote(result.warnings?.join(' · '));
        }catch(e){setNote(e.message);}finally{setBusy(false);}
    }
    function replace(){
        try{katex.renderToString(latex.trim(),{throwOnError:true,maxExpand:500,trust:false});}
        catch{return setNote('LaTeX chưa hợp lệ. Đã giữ nguyên ảnh.');}
        const {i,j,at,token}=item;
        const next=rows.slice(),q={...next[i]},value=j?q.options[j-1]:q.content;
        const result=value.slice(0,at)+plainToRichHtml('$'+latex.trim()+'$')+value.slice(at+token.length);
        if(j){q.options=q.options.slice();q.options[j-1]=result;}else q.content=result;
        next[i]=q; apply(next);select([]);setChosen(0);setLatex('');setNote('');
    }
    return <details>
        <summary>Hình và công thức · {media.length}</summary>
        <fieldset disabled={busy} className="space-y-2">
            <select aria-label="Hình cần xử lý" value={chosen} onChange={e=>{setChosen(+e.target.value);setNote('');setLatex(drafts.get(media[+e.target.value]?.url)||'');}}>
                {media.map((m,k)=><option key={k} value={k}>Hình {k+1} · câu {m.i+1}{m.j?' · phương án '+m.j:''}</option>)}
            </select>
            <details><summary>Đọc nhiều công thức</summary>
                <div className="max-h-40 overflow-auto">{media.map((m,i)=><label key={i} className="block">
                    <input type="checkbox" checked={selected.includes(i)} onChange={e=>select(e.target.checked?[...selected,i]:selected.filter(n=>n!==i))}/>
                    Hình {i+1} · câu {m.i+1} {drafts.has(m.url)?' · đã đọc':''}
                </label>)}</div>
                <button type="button" onClick={batch}>Đọc các hình đã chọn bằng AI</button>
            </details>
            {item&&<>
                <img src={item.url} draggable alt="Hình gốc" className="max-h-40 max-w-full"
                    onDragStart={e=>e.dataTransfer.setData('application/x-dolphin-image',String(chosen))}/>
                <div className="action-row">
                    <button type="button" onClick={recognize}>Đọc lại công thức bằng AI</button>
                    <input aria-label="LaTeX thay hình" value={latex} onChange={e=>setLatex(e.target.value)}/>
                    <button type="button" onClick={replace} disabled={!latex.trim()}>Thay bằng LaTeX</button>
                    <button type="button" onClick={()=>{setNote('Giữ ảnh gốc.');setLatex('');}}>Giữ ảnh gốc</button>
                </div>
                {latex&&<RichTextRenderer content={plainToRichHtml('$'+latex+'$')}/>}
                <p>{note}</p>
                <p>Kéo hình hoặc chọn câu nhận hình bên dưới.</p>
                <div className="action-row max-h-36 overflow-auto">
                    {rows.map((q,i)=>{
                        const move=()=>{apply(moveImage(rows,item.i,item.j?item.j-1:'content',item.token,i));setChosen(0);setLatex('');};
                        return <button key={i} type="button" disabled={i===item.i} onClick={move} onDragOver={e=>e.preventDefault()}
                            onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData('application/x-dolphin-image')===String(chosen))move();}}>Câu {i+1}</button>;
                    })}
                </div>
            </>}
        </fieldset>
    </details>;
}
export default function StudioEdits({rows,apply,loadPdfjs,locked,uid,selectPaper,mathPairs,sourceEntries}){
    const key='dolphin-replacements-v1-'+uid;
    function readRules(){
        try{
            const data=JSON.parse(localStorage.getItem(key));
            if(Array.isArray(data))return data.filter(r=>typeof r?.find==='string'&&typeof r.value==='string').slice(0,30);
        }catch{ /* Storage may be unavailable. */ }
        return [];
    }
    const [rules,setRules]=useState(readRules);
    function saveRules(next){
        try{
            localStorage.setItem(key,JSON.stringify(next));
            setRules(next);setNote('Đã cập nhật quy tắc trên máy.');
        }catch{setNote('Không lưu được quy tắc.');}
    }
    const [find,setFind]=useState(''),[value,setValue]=useState(''),[note,setNote]=useState('');
    const info=useMemo(()=>profile(rows),[rows]);
    const pairs=useMemo(()=>duplicates(rows),[rows]);
    const learned=useMemo(()=>learnedCorrections(rows,sourceEntries)
        .filter(c=>!rules.some(r=>r.find===c.find)),[rows,sourceEntries,rules]);
    const recommendations=useMemo(()=>{
        if(!rules.length)return [];
        const corpus=rows.map(q=>[q.content,...q.options||[],q.explanation].filter(Boolean)
            .map(v=>v.replace(/\[IMG:[^\]]*\]|<[^>]*>/g,' ')).join('\n')).join('\n');
        return rules.filter(r=>r.find.trim()&&r.find!==r.value&&corpus.includes(r.find));
    },[rows,rules]);
    function replace(){
        try{
            const {next,hits}=replaceText(rows,find,value);
            if(!hits)return setNote('Không tìm thấy cụm từ.');
            if(confirm('Thay '+hits+' vị trí trong đề?')){apply(next);setNote('Đã thay '+hits+' vị trí.');}
        }catch(e){setNote(e.message);}
    }
    return <>
        <p className="text-sm">{info.subject&&'Môn dự kiến · '+info.subject+' · '}
            {rows.length} câu
            {info.gaps.length>0&&' · Kiểm tra khoảng thiếu '+info.gaps.join(', ')}
            {info.repeated.length>0&&' · Trùng số '+info.repeated.join(', ')}
            {pairs.length>0&&' · Có thể trùng nội dung '+pairs.map(([a,b])=>(b+1)+' và '+(a+1)).join(', ')}
        </p>
        {uid&&!locked&&learned.length>0&&<details className="studio">
            <summary>Ghi nhớ từ vừa sửa · {learned.length}</summary>
            {learned.map(r=><button type="button" key={r.find} disabled={rules.length>=30}
                onClick={()=>saveRules([r,...rules])}>Nhớ {r.find} → {r.value}</button>)}
        </details>}
        {!locked&&recommendations.length>0&&<details className="studio">
            <summary>Gợi ý từ cách sửa đã lưu · {recommendations.length}</summary>
            {recommendations.map(r=><button key={r.find} type="button" onClick={()=>{
                try{
                    const {next,hits}=replaceText(rows,r.find,r.value,r.word);
                    if(hits&&confirm('Thay '+hits+' vị trí theo quy tắc đã lưu?'))apply(next);
                }catch(e){setNote(e.message);}
            }}>{r.find} → {r.value||'(xóa)'}</button>)}
        </details>}
        {!locked&&<ReviewTools rows={rows} apply={apply} selectPaper={selectPaper}/>}
        {!!mathPairs?.length&&<details className="studio">
            <summary>Đối chiếu công thức MathType với ảnh Word · {mathPairs.length}</summary>
            {mathPairs.map(({equation,preview},i)=><div className="action-row" key={i}>
                <img src={preview} loading="lazy" alt={'Gốc '+(i+1)} className="max-h-32"/>
                <RichTextRenderer content={equation}/>
            </div>)}
        </details>}
        <Supplement rows={rows} apply={apply} loadPdfjs={loadPdfjs}/>
        {!locked&&<details className="studio">
            <summary>Tìm và thay thế, chỉnh hình và công thức</summary>
            <div className="action-row">
                <input placeholder="Cụm từ cần tìm" aria-label="Cụm từ cần tìm" value={find} onChange={e=>setFind(e.target.value)}/>
                <input placeholder="Thay bằng" aria-label="Thay bằng" value={value} onChange={e=>setValue(e.target.value)}/>
                <button type="button" onClick={replace}>Thay toàn đề</button>{note}
            </div>
            {uid&&<div className="action-row">
                <button type="button" disabled={!find.trim()||/[<>]/.test(find+value)||find.length>120||value.length>120}
                    onClick={()=>saveRules([{find,value},...readRules().filter(r=>r.find!==find)].slice(0,30))}>Nhớ cách sửa</button>
                {rules.length>0&&<>
                    <select aria-label="Cách sửa đã lưu" value="" onFocus={()=>setRules(readRules())} onChange={e=>{
                        if(!e.target.value)return;
                        const rule=rules[Number(e.target.value)];
                        setFind(rule.find);setValue(rule.value);setNote('Kiểm tra rồi bấm Thay toàn đề.');
                    }}>
                        <option value="">Chọn cách sửa đã lưu</option>
                        {rules.map((r,i)=><option key={i} value={i}>{r.find} → {r.value||'(xóa)'}</option>)}
                    </select>
                    {rules.map(r=><button type="button" key={r.find} onClick={()=>saveRules(rules.filter(item=>item!==r))}>Quên {r.find}</button>)}
                    <button type="button" onClick={()=>{if(confirm('Xóa các cách sửa đã lưu trên máy?'))saveRules([]);}}>Quên các cách sửa</button>
                </>}
            </div>}
            <Media rows={rows} apply={apply}/>
        </details>}
    </>;
}
