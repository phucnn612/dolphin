import {useState} from 'react';
import {pointKey,pointsFor,creditFor} from '../utils/examStudio';
import {scorePlanError} from '../../../../functions/questionTypes';

export default function ScorePlan({rows,apply}){
    const [mode,setMode]=useState('section');
    const [input,setInput]=useState(new Map());
    const [steps,setSteps]=useState('10 25 50 100');
    const [note,setNote]=useState('');
    const groups=new Map();
    rows.forEach((q,i)=>{
        if(q.type==='essay')return;
        const id=pointKey(q,i,mode);
        if(!groups.has(id))groups.set(id,{q,count:0,sum:0});
        const g=groups.get(id);
        g.count++;g.sum+=q.points||0;
    });
    const numbers=new Map([...groups].map(([id,g])=>[id,input.get(id)??Number(g.sum.toFixed(8))]));
    const attempt=pointsFor(rows,mode,numbers);
    const error=scorePlanError(attempt);
    const update=next=>{setInput(new Map());setNote('Đã cập nhật thang điểm.');apply(next);};
    function configure(){
        const values=steps.trim().split(/[ ;]+/).map(v=>Number(v.replace(',','.'))/100);
        if(!rows.some(q=>q.type==='multi_true_false'&&q.options.length===values.length))return setNote('Số mức phải khớp số ý của câu đúng sai.');
        const next=creditFor(rows,values);
        const issue=scorePlanError(next);
        if(issue)return setNote(issue);
        update(next);
    }
    return <details className="studio">
        <summary>Chia điểm · {rows.some(q=>q.points!==undefined)?'Theo trọng số':'Chia đều'} </summary>
        <p>Thang 10 cho câu tự chấm. Tự luận chấm riêng.</p>
        <div className="action-row">
            <select aria-label="Cách chia điểm" value={mode} onChange={e=>{setMode(e.target.value);setInput(new Map());}}>
                <option value="section">Từng phần</option><option value="group">Từng nhóm</option><option value="question">Từng câu</option>
            </select>
            <button type="button" onClick={()=>update(pointsFor(rows,'equal'))}>Chia đều toàn đề</button>
        </div>
        <div className="max-h-64 overflow-auto">
            {[...groups].map(([id,{q,count}])=><label key={id} className="block">
                {mode==='question'?'Câu '+(id+1):'Phần '+(q.section||'chung')+(mode==='group'?' · Nhóm '+(q.group||'chung'):'')+' · '+count+' câu'}{' '}
                <input type="number" min="0" max="10" step="any" value={numbers.get(id)} onChange={e=>setInput(new Map(input).set(id,e.target.value))}/> điểm
            </label>)}
        </div>
        <p>{error||'Tổng điểm 10/10'}</p>
        <button type="button" disabled={!!error} onClick={()=>update(attempt)}>Áp dụng điểm</button>
        {rows.some(q=>q.type==='multi_true_false')&&<div className="action-row">
            <label>Đúng sai · % điểm khi đúng 1, 2, … ý <input value={steps} onChange={e=>setSteps(e.target.value)}/></label>
            <button type="button" onClick={configure}>Đặt tỉ lệ</button>
            <button type="button" onClick={()=>update(creditFor(rows,null))}>Theo cài đặt từng câu</button>
        </div>}
        {note&&<p role="status">{note}</p>}
    </details>;
}
