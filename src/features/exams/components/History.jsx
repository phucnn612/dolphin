import {useEffect,useRef,useState} from 'react';

export default function History({snapshot,restore,blocked}){
    const state=useRef({past:[],present:snapshot,future:[],restoring:false});
    const [,refresh]=useState(0);
    function go(back){
        const h=state.current;
        const from=back?h.past:h.future, to=back?h.future:h.past;
        if(!from.length||blocked)return;
        to.push(h.present);h.present=from.pop();h.restoring=true;
        restore(h.present);
        refresh(n=>n+1);
    }
    useEffect(()=>{
        const h=state.current;
        if(!h.restoring&&(h.present.questions!==snapshot.questions||h.present.previewQuestions!==snapshot.previewQuestions)){
            h.past.push(h.present);
            if(h.past.length>25)h.past.shift();
            h.future=[];
        }
        h.present=snapshot;h.restoring=false;
        function press(e){
            if(blocked||!(e.ctrlKey||e.metaKey)||e.target.closest('input,textarea,[contenteditable],dialog'))return;
            if(!['z','y'].includes(e.key.toLowerCase()))return;
            e.preventDefault();
            go(e.key.toLowerCase()==='z'&&!e.shiftKey);
        }
        document.addEventListener('keydown',press);
        return ()=>document.removeEventListener('keydown',press);
    });
    return <div className="action-row text-sm">
        <button type="button" disabled={blocked} title="Ctrl+Z" onClick={()=>go(true)}>Hoàn tác</button>
        <button type="button" disabled={blocked} title="Ctrl+Y" onClick={()=>go(false)}>Làm lại</button>
    </div>;
}
