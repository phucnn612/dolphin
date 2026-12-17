import { useEffect, useRef, useState } from 'react';
import { plainToRichHtml } from '@/shared/utils/richText';
import RichTextRenderer from '@/shared/components/RichTextRenderer';
import { drawCrop } from '../parsers/sourceImages';
import { parseQuestionsFromHtml } from '../parsers/questionParser';
import { plainTextToHtml } from '../parsers/txtExtractor';
import { extractDocument } from '../services/importApi';

export default function RegionAI({ canvas, box, onApply, canReadOptions }) {
    const [mode,setMode] = useState(box.region==='Công thức'?'math':'text');
    const [result,setResult] = useState(null);
    const [error,setError] = useState('');
    const [running,setRunning] = useState(false);
    const job = useRef();
    useEffect(() => () => job.current?.abort(), []);
    async function read() {
        const controller = new AbortController();
        job.current = controller;
        setRunning(true);
        setResult(null);
        setError('');
        try {
            const crop = document.createElement('canvas');
            drawCrop(canvas, box, crop);
            const blob = await new Promise(resolve => crop.toBlob(resolve, 'image/jpeg', .96));
            if (!blob) throw new Error('Không tạo được ảnh vùng.');
            if (controller.signal.aborted) return;
            const data = await extractDocument(blob,{mode,signal:controller.signal});
            if (!controller.signal.aborted) setResult(data);
        } catch (e) {
            if (!controller.signal.aborted) setError(e.message);
        } finally {
            if (job.current === controller) setRunning(false);
        }
    }
    const apply = append => {
        try {
            let text = result.text.trim();
            if (!text || /\[IMG\s*:/i.test(text)) throw new Error('Hãy nhập văn bản thuần hoặc giữ vùng dưới dạng ảnh.');
            if (mode === 'options' || mode === 'questions') {
                if (mode === 'options') text = 'Câu 1. Chọn phương án.\n' + text;
                const list = parseQuestionsFromHtml(plainTextToHtml(text));
                if (!list.length) throw new Error('Cần dòng bắt đầu bằng Câu 1. để tách câu.');
                if (mode === 'options' && (list.length !== 1 || list[0].options.length < 2))
                    throw new Error('Cần ít nhất hai dòng A. và B. cho một câu.');
                onApply(mode, list);
            } else {
                if (mode === 'math' && !text.includes('$')) {
                    text = text.replace(/^\\\[([\s\S]+)\\\]$/, '$1').replace(/^\\\(([\s\S]+)\\\)$/, '$1');
                    text = '$' + text + '$';
                }
                onApply(mode, plainToRichHtml(text), append);
            }
            setResult(null);
            setError('');
        } catch (e) { setError(e.message); }
    };
    return <div className="space-y-2">
        <div className="dr-flex">
            <select className="dr-select" aria-label="Cách đọc vùng" disabled={running} value={mode}
                onChange={e => {setMode(e.target.value); setResult(null); setError('');}}>
                <option value="text">Văn bản</option>
                <option value="math">Công thức LaTeX</option>
                {canReadOptions && <option value="options">Đọc lại phương án</option>}
                <option value="questions">Tách thành câu hỏi</option>
            </select>
            {running ? <button type="button" className="dr-btn" onClick={() => job.current.abort()}>Hủy đọc</button> :
                <button type="button" className="dr-btn" onClick={read}>Đọc vùng bằng AI</button>}
        </div>
        <p className="text-xs">Khi bấm đọc, chỉ ảnh trong khung được gửi đến Gemini. Hãy kiểm tra kết quả trước khi dùng.</p>
        {result && <>
            <textarea aria-label="Kết quả đọc vùng" className="border rounded p-2 w-full" rows={4} value={result.text}
                onChange={e => setResult({...result,text:e.target.value})}/>
            <RichTextRenderer content={plainToRichHtml(result.text)} />
            {!!result.warnings?.length && <p className="dr-note">{result.warnings.join(' · ')}</p>}
            <div className="dr-flex">
                <button className="dr-btn dr-primary" type="button" onClick={() => apply(false)}>
                    {mode === 'questions' ? 'Thêm câu nhận diện' : mode === 'options' ? 'Thay phương án và đáp án' : 'Thay nội dung vùng'}
                </button>
                {['text','math'].includes(mode) && <button className="dr-btn" type="button" onClick={() => apply(true)}>Chèn cuối trường</button>}
            </div>
        </>}
        {error && <p className="dr-note" role="alert">{error}</p>}
    </div>;
}
