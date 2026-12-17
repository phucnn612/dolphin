// Lazy-loaded only after the teacher selects local OCR. All four assets are
// served by Dolphin. No document, canvas or language request goes to a CDN.
import {compareOcr} from './ocrCheck.js';
import {twoColumns} from './zones.js';
import { enhanceScan, orientCanvas, scanAngle, threeColumns } from './pageLayout';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { ocrSourceLine } from './documentLayout';
import { escapeHtml } from '@/shared/utils/richText';

const langPath = new URL(import.meta.env.BASE_URL + 'ocr', window.location.origin).href;

// A coloured answer letter or ring is evidence for review, not a solved answer.
function markerInk(canvas,word) {
    const {x0,y0,x1,y1}=word.bbox;
    const pad=Math.max(2,Math.round((y1-y0)*.3));
    const w=x1-x0+2*pad,h=y1-y0+2*pad;
    if(w<5||h<5||w>300||h>250) return false;
    const pixels=canvas.getContext('2d').getImageData(x0-pad,y0-pad,w,h).data;
    let ink=0;
    for(let i=0;i<pixels.length;i+=4){
        const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
        if(Math.max(r,g,b)-Math.min(r,g,b)>90 && pixels[i+3]>200) ink++;
    }
    return ink>w*h*.065;
}

// Keep the original pixels for maths OCR is likely to flatten. Crop only the
// body of that line, excluding numbering, answer labels and adjacent lines.
function scanLines(canvas, data, report, page = 1) {
    const lines = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
    const items=lines.filter(l=>l.bbox).map(l=>({str:l.text,x:l.bbox.x0,w:l.bbox.x1-l.bbox.x0,line:l}));
    const columns=items.length===lines.length&&(threeColumns(items,canvas.width)||twoColumns(items,canvas.width));
    if(columns)(report.columns??={})[page]=columns.length;
    const rows = columns ? columns.flat().map(i=>i.line) : lines.length ? lines : data.text.split(/\r?\n/).map(text => ({text}));
    const out = [];
    for (const row of rows) {
        const raw=row.text.trim().normalize('NFC');
        const labelNumber=raw.match(/^(?:câu|cầu|cau|question)\s*(\d+)\s*[.:]/i);
        if(labelNumber)report.lastOcrNumber=+labelNumber[1];
        if(row.check){
            if(row.recovered)(report.ocrKeyNumbers??=[]).push(report.lastOcrNumber);
            (report.ocrChecks??=[]).push({page,num:report.lastOcrNumber,recovered:!!row.recovered});
        }
        const repaired=/^(?:Pap|Ðap|Đap|Dáp)\s+[aá]n\s*[:.]\s*(?:[A-H]|[ĐS]{2,})[.]?$/i.test(raw);
        if(repaired){
            (report.repairedLabels??=[]).push(page);
            (report.ocrKeyNumbers??=[]).push(report.lastOcrNumber);
        }
        const text = raw.replace(/^(?:Pap|Ðap|Đap|Dáp)\s+[aá]n\s*[:.]\s*(?=(?:[A-H]|[ĐS]{2,})[.]?$)/i,'Đáp án: ')
            .replace(/^(?:Cau|Câu|Cầu)\s*(\d+)\s*[.:]\s*/i, 'Câu $1. ')
            .replace(/^(?:Đáp án|Dap an|Đáp an|Đáp ản)\s*[:.]\s*/i, 'Đáp án: ');
        if (!text) continue;
        if (report.lines && row.bbox) report.lines.push({...ocrSourceLine(row,page,canvas,text),alternative:row.alternative,confidence:row.check?Math.min(65,row.confidence??65):row.confidence ?? data.confidence});
        const coloured=/^[A-H][.)]\s/.test(text) && row.words?.[0] && markerInk(canvas,row.words[0]);
        if(coloured) (report.markedPages ??= new Set()).add(page);
        const mark=coloured?'*':'';
        let html = mark+escapeHtml(text);
        const label = text.match(/^(?:(?:Câu|Question)\s*\d+[.:]|[A-H][.)])\s+/i)?.[0];
        const body = text.slice(label?.length || 0);
        const math = /[∫∬∭∮∯∰∑√∞±≥≤²³∏∂∇]|[=^]|(?:\d|[xyz])\s*[+\-*/×]\s*(?:\d|[xyz])/i.test(body);
        const extra = /(?:đáp án|dap an|answer|lời giải|giải thích|solution|(?:^|\s)[A-H][.)]\s)/i.test(body);
        if (math && !extra && row.words?.length && (report.imageBytes || 0) < 20_000_000) {
            const words = row.words.slice(label ? label.trim().split(/\s+/).length : 0);
            if (words.length) {
                const left = Math.max(0, words[0].bbox.x0 - 2);
                const right = Math.min(canvas.width, row.bbox.x1 + 3);
                const top = Math.max(0, row.bbox.y0 - 3);
                const bottom = Math.min(canvas.height, row.bbox.y1 + 3);
                if (right > left && bottom > top && bottom - top < canvas.height / 4) {
                    const crop = document.createElement('canvas');
                    crop.width = right - left;
                    crop.height = bottom - top;
                    crop.getContext('2d').drawImage(canvas, -left, -top);
                    const src = crop.toDataURL('image/png');
                    crop.width = crop.height = 0;
                    html = mark+escapeHtml(label || '') + '[IMG: ' + src + ']';
                    report.mathImages = (report.mathImages || 0) + 1;
                    report.imageBytes = (report.imageBytes || 0) + src.length;
                }
            }
        }
        out.push('<p>' + html + '</p>');
    }
    return out.join('\n');
}

export async function withLocalOcr(run, report, onProgress, signal) {
    onProgress('Đang nạp bộ đọc tiếng Việt và tiếng Anh…');
    signal.throwIfAborted();
    const worker = await createWorker('vie+eng', OEM.LSTM_ONLY, {
        workerPath: langPath + '/worker.min.js',
        corePath: langPath + '/tesseract-core-lstm.wasm.js',
        langPath, workerBlobURL: false, cacheMethod: 'none',
        errorHandler: () => {}, // createWorker and recognize reject their promises
    });
    let processor;
    let failed=false;
    const processImage=image=>new Promise((resolve,reject)=>{
        if(failed)return reject(Error('Worker unavailable'));
        processor??=new Worker(new URL('./scan.worker.js',import.meta.url),{type:'module'});
        processor.onmessage=e=>resolve(e.data);
        processor.onerror=()=>{failed=true;reject(Error('Không thể xử lý ảnh nền.'));};
        processor.postMessage(image,[image.data.buffer]);
    });
    try {
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, user_defined_dpi: '180' });
        return await run(async (page, number, total) => {
            signal.throwIfAborted();
            onProgress('Đang đọc trang ' + number + '/' + total + ' trên máy…');
            const canvas = document.createElement('canvas');
            try {
                const view = page.getViewport ? page.getViewport({scale: 1}) : page;
                const scale = Math.min(1800 / view.width, 3000 / view.height, Math.sqrt(4800000 / (view.width * view.height)));
                canvas.width = Math.ceil(view.width * scale);
                canvas.height = Math.ceil(view.height * scale);
                if (page.render) {
                    await page.render({canvas, viewport:page.getViewport({scale})}).promise;
                } else {
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = 'white';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(page, 0, 0, canvas.width, canvas.height);
                }
                signal.throwIfAborted();
                const original=document.createElement('canvas');
                original.width=canvas.width;original.height=canvas.height;
                original.getContext('2d').drawImage(canvas,0,0);
                const skew=scanAngle(canvas);
                const score=d => (d.confidence||0)+Math.min(60,(d.text.match(/(?:câu|cau|question)\s*\d+|^[a-h][.)]\s/gim)||[]).length*10);
                let angle=skew, data;
                for(const turn of [0,90,-90,180]){
                    signal.throwIfAborted();
                    canvas.width=original.width;canvas.height=original.height;
                    canvas.getContext('2d').drawImage(original,0,0);
                    orientCanvas(canvas,skew+turn);
                    const clean=await enhanceScan(canvas,processImage).catch(()=>enhanceScan(canvas));
                    signal.throwIfAborted();
                    const result=await worker.recognize(clean, {}, {text:true,blocks:true});
                    clean.width=clean.height=0;
                    if(!data || score(result.data)>score(data)){ data=result.data;angle=turn+skew; }
                    if(score(data)>=93 || (data.confidence>=78 && data.text.length>24 && /(?:câu|cau|question)\s*\d+/i.test(data.text))) break;
                }
                canvas.width=original.width;canvas.height=original.height;
                canvas.getContext('2d').drawImage(original,0,0);
                original.width=original.height=0;
                orientCanvas(canvas,angle);
                if(compareOcr(data)){
                    signal.throwIfAborted();
                    onProgress('Đối chiếu số và nhãn ở trang '+number+'/'+total+'…');
                    const second=await worker.recognize(canvas,{tessedit_pageseg_mode:PSM.SPARSE_TEXT},{text:true,blocks:true});
                    compareOcr(data,second.data);
                }
                if(angle) (report.rotations ??= {})[number]=angle;
                signal.throwIfAborted();
                if (!data.text.trim() || data.confidence < 75) (report.uncertainPages ??= []).push(number);
                return scanLines(canvas, data, report, number);
            } finally {
                canvas.width = canvas.height = 0;
            }
        });
    } finally {
        processor?.terminate();
        await worker.terminate();
    }
}
