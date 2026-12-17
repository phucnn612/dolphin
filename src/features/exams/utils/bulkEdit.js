import { convertQuestionType } from './questionEditing.js';

export function batchEdit(list, {start,end,action,value=''}) {
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end>list.length)
        throw new Error('Kiểm tra phạm vi câu.');
    const rows=list.slice(start-1,end);
    let edited;
    if(action==='merge'){
        if(rows.length<2) throw new Error('Chọn ít nhất hai câu để gộp.');
        const options=rows.filter(q=>q.options?.length || q.type==='short_answer');
        if(options.length>1) throw new Error('Chỉ gộp khi tối đa một câu có bộ đáp án. Dùng nhóm để giữ nhiều bộ đáp án.');
        const main=options[0]||rows[0];
        edited=[{...main,num:rows[0].num||start,content:rows.map(q=>q.content).join('<br>'),
            explanation:rows.map(q=>q.explanation).filter(Boolean).join('<br>')}];
    }else if(action==='split'){
        if(list.length>=500) throw new Error('Đề đã đủ 500 câu.');
        if(rows.length!==1 || !value.trim() || /[<>[\]]/.test(value)) throw new Error('Chọn một câu và nhập cụm chữ mở đầu câu sau.');
        const q=rows[0], index=q.content.indexOf(value);
        const head=q.content.slice(0,index);
        if(index<=0 || (head.match(/</g)||[]).length!==(head.match(/>/g)||[]).length ||
           head.lastIndexOf('[IMG:')>head.lastIndexOf(']') || (head.match(/\$/g)||[]).length%2)
            throw new Error('Điểm tách phải ở trong văn bản, sau đầu câu.');
        edited=[{type:'essay',content:head,num:q.num||start,options:[],...(q.section && {section:q.section})},
            {...q,num:(q.num||start)+1,content:q.content.slice(index)}];
    }else{
        const keys=value.toUpperCase().replace(/[\s,;]/g,'');
        if(action==='keys' && keys.length!==rows.length) throw new Error('Nhập đúng một chữ cái đáp án cho mỗi câu.');
        edited=rows.map((q,i)=>{
            switch(action){
                case 'numbers': {
                    if(!Number.isInteger(+value)||+value<1||+value>9999) throw new Error('Số bắt đầu phải từ 1 đến 9999.');
                    return {...q,num:+value+i};
                }
                case 'type': return convertQuestionType(q,value);
                case 'keys': {
                    const k=keys.charCodeAt(i)-65;
                    if(!['single','true_false'].includes(q.type||'single') || k<0 || k>=q.options.length)
                        throw new Error('Đáp án không phù hợp câu '+(start+i));
                    return {...q,correctAnswer:k,keyConflict:false};
                }
                case 'group':return {...q,groupBatch:'manual',group:value.trim().slice(0,60)};
                case 'pin':case 'unpin':return {...q,fixedQuestion:action==='pin'};
                case 'lock':case 'unlock':return {...q,fixedOptions:action==='lock'};
                default:throw new Error('Thao tác không hợp lệ.');
            }
        });
    }
    return [...list.slice(0,start-1),...edited,...list.slice(end)];
}

export function remapSource(source,next,{start,end,action}) {
    if(!source || !['merge','split'].includes(action)) return source;
    const entries=source.entries.slice();
    const removed=entries.slice(start-1,end);
    const added=next.slice(start-1,start-1+(action==='merge'?1:2)).map((q,i)=>({
        original:q,boxes:action==='merge'?removed.flatMap(e=>e?.boxes||[]):[],
        page:removed[0]?.page||1,anchor:removed[0]?.anchor??-1,
        warnings:['Kiểm tra khung sau khi '+(i || action==='split'?'tách':'gộp')+' câu.'],
    }));
    entries.splice(start-1,removed.length,...added);
    return {...source,saved:null,entries};
}

export function applyVariant(list,table) {
    const seen=new Set();
    return list.map(q=>{
        if(seen.has(q.num)) throw new Error('Trùng số câu. Hãy tách bảng theo phần.');
        seen.add(q.num);
        if(!['single','true_false','multiple'].includes(q.type||'single')) return q;
        const raw=table[q.num];
        const marks=raw?.toUpperCase().split(/\s*[,/]\s*/).map(letter=>letter.charCodeAt(0)-65);
        const valid=marks?.length && marks.every(k=>k>=0 && k<q.options.length);
        const correctAnswer=q.type==='multiple' ? (valid ? marks:[]) : valid && marks.length===1 ? marks[0] : -1;
        return {...q,correctAnswer,keyConflict:false};
    });
}
