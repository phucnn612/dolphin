import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import QuestionView from './QuestionView';
import {sheetQuestions} from '../../../../functions/questionTypes';

export default function Preview({rows,title,paper,mathDictionary}){
    const modal=useRef(null);
    const [open,setOpen]=useState(false);
    const [page,setPage]=useState(1);
    const [userAnswers,set]=useState({});
    useEffect(()=>{if(open)modal.current.showModal();},[open]);
    const questions=paper?sheetQuestions(rows,paper):rows;
    const write=(index,fn)=>set(prev=>({...prev,[index]:fn(prev[index])}));
    const handleSelectAnswer=(i,index,type,value)=>write(i,answer=>{
        const list=Array.isArray(answer)?answer.slice():[];
        if(type==='multiple')return list.includes(index)?list.filter(n=>n!==index):list.concat(index);
        if(type==='multi_true_false'||type==='dropdown'){list[index]=value;return list;}
        return index;
    });
    return <>
        <button type="button" onClick={()=>{set({});setPage(1);setOpen(true);}}>Xem như học sinh / In PDF</button>
        {open&&createPortal(<dialog ref={modal} className="trial-paper" onClose={()=>setOpen(false)}>
            <div className="action-row sticky top-0 bg-white p-2 border-b z-10 print:hidden">
                <button type="button" onClick={()=>modal.current.close()}>Đóng bản thử</button>
                <button type="button" onClick={()=>{set({});requestAnimationFrame(()=>requestAnimationFrame(()=>window.print()));}}>In đề trống / Lưu PDF</button>
                <span>Chỉ làm thử, không ghi điểm</span>
            </div>
            <h1 className="p-4">{title||'Đề thi'}</h1>
            {paper&&<>
                <div className="print:hidden">
                    <div className="action-row">{paper.pages.map((_,i)=><button key={i} onClick={()=>setPage(i+1)}>Trang {i+1}</button>)}</div>
                    <img src={paper.pages[page-1]} alt={'Trang '+page} className="w-full"/>
                </div>
                <div className="hidden print:block">{paper.pages.map((src,i)=><img key={i} src={src} alt={'Trang '+(i+1)}/>)}</div>
            </>}
            {questions.map((question,qi)=><section key={qi} className="border-b p-4">
                <QuestionView {...{question,qi,userAnswers,paper,handleSelectAnswer}} fontSize={16}
                    exam={{mathDictionary}} setPaperPage={n=>{setPage(n);modal.current.scrollTop=0;}}
                    handleEssayChange={(i,v)=>write(i,()=>v)}
                    handleShortAnswerChange={(i,v)=>write(i,a=>({...a,...v}))}/>
            </section>)}
        </dialog>,document.body)}
    </>;
}
