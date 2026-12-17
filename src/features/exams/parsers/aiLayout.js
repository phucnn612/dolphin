import { escapeHtml } from '@/shared/utils/richText';
import { drawCrop } from './sourceImages';
import { mapSource } from './documentLayout';
import { parseQuestionsFromHtml } from './questionParser';
import { extractDocument } from '../services/importApi';

export async function readLayout(doc,first,last,progress,signal) {
    const lines=[], html=[];
    const canvas=document.createElement('canvas'), crop=document.createElement('canvas');
    let bytes=0;
    for(let page=first;page<=last;page++){
        signal.throwIfAborted();
        progress('Đang nhận diện vùng trang '+page+'/'+last+'…');
        await doc.paint(page,canvas);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
        if (!blob) throw new Error('Không tạo được ảnh trang.');
        const {regions}=await extractDocument(blob,{mode:'layout',signal});
        signal.throwIfAborted();
        if(!regions?.length) throw new Error('Chưa nhận diện được trang '+page);
        for(const {kind,rect,text:raw,confidence} of regions){
            const [top,x,bottom,right]=rect.map(v=>v/1000);
            let text=raw.replace(/\s*\n\s*/g,' ').trim(), body;
            if(kind==='figure'){
                drawCrop(canvas,{x,y:top,w:right-x,h:bottom-top},crop);
                text='▧';
                body='[IMG: '+crop.toDataURL('image/jpeg',.95)+']';
            }else{
                if(kind==='math' && !text.includes('$')) text='$'+text+'$';
                if(kind==='key' && !/^đáp án/i.test(text)) text='Đáp án: '+text;
                if(kind==='solution' && !/^lời giải/i.test(text)) text='Lời giải: '+text;
                body=escapeHtml(text);
            }
            bytes+=body.length;
            if(bytes>32000000) throw new Error('Nhiều hình ảnh. Hãy chia nhỏ nhóm trang.');
            html.push('<p>'+body+'</p>');
            lines.push({kind,text,page,top,bottom,confidence,parts:[{x,right,offset:0,end:text.length}]});
        }
    }
    const report={};
    const questions=parseQuestionsFromHtml(html.join('\n'),report);
    if(!questions.length) throw new Error('Chưa tách được câu. Thử chọn cả trang liền trước hoặc đọc từng vùng.');
    const entries=mapSource(lines,questions).map((e,i)=>({
        ...e,q:{...questions[i],regionScore:Math.min(...e.boxes.map(b=>b.confidence??0),e.boxes.length?100:0)},
        pending:{},warnings:[...e.warnings,'AI nhận diện. Kiểm tra lại nội dung và đáp án.'],
    }));
    return {entries,lines};
}
