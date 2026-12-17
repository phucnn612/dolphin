import {zoneOf} from './zones.js';
import { parseQuestionStart, isSectionHeading, splitSameLineOptions } from './structureDetector';
import { htmlToPlain } from '@/shared/utils/richText';

// Coordinates are fractions of the rotated, displayed page. Never put file
// handles, teacher keys, source text or boxes into the student question.
const clamp = (n, max = 1) => Math.min(max, Math.max(0, n));
export function rectangle(x1, y1, x2, y2) {
    const x = clamp(Math.min(x1, x2)), y = clamp(Math.min(y1, y2));
    return { x, y, w: clamp(Math.max(x1, x2)) - x, h: clamp(Math.max(y1, y2)) - y };
}

export function dragBox(box, mode, dx, dy) {
    const { x, y, w, h } = box;
    if (mode === 'move') return { ...box, x: clamp(x + dx, 1 - w), y: clamp(y + dy, 1 - h) };
    const rect = mode === 'draw' ? rectangle(x, y, x + dx, y + dy)
        : rectangle(x + (mode.includes('w') ? dx : 0), y + (mode.includes('n') ? dy : 0),
            x + w + (mode.includes('e') ? dx : 0), y + h + (mode.includes('s') ? dy : 0));
    return { ...box, ...rect };
}

// Keep line geometry in reading order before the text parser discards labels.
// For a single PDF text run, estimate character boundaries by measuring glyphs.
export function pdfSourceLine(line, page, viewport, column) {
    const { width, height } = viewport;
    const parts = [];
    let text = '', top = height, bottom = 0;
    for (const it of line.items) {
        const str = it.visual ? '▧' : it.str.trim();
        if (!str) continue;
        const prev = parts.at(-1);
        if (prev && (it.x - prev.right * width > it.size * .14 || /^\s/.test(it.str) || prev.space)) text += ' ';
        const x = it.x / width, right = x + it.w / width;
        const offset = text.length;
        text += str;
        parts.push({ x, right, offset, end:text.length, space:/\s$/.test(it.str) });
        const box = it.bounds;
        top = Math.min(top, height - (box?.top ?? it.y + it.size));
        bottom = Math.max(bottom, height - (box?.bottom ?? it.y - it.size * .27));
    }
    if (!parts.length) return null;
    return { page, column, text, parts, top:top / height, bottom:bottom / height };
}

export function ocrSourceLine(row, page, canvas, text) {
    const parts = [];
    let pos = 0;
    for (const word of row.words || []) {
        const s = word.text.trim();
        const start = text.indexOf(s, pos);
        if (start === -1 || !s) continue;
        pos = start + s.length;
        parts.push({offset:start, end:pos, x:word.bbox.x0 / canvas.width, right:word.bbox.x1 / canvas.width});
    }
    if (!parts.length) parts.push({offset:0, end:text.length, x:row.bbox.x0 / canvas.width, right:row.bbox.x1 / canvas.width});
    return {page, text, parts, top:row.bbox.y0 / canvas.height, bottom:row.bbox.y1 / canvas.height};
}

export function wordSource(html) {
    return html.split(/\n/).map(s => ({
        html:s, text:htmlToPlain(s.replace(/\[IMG:[^\]]+\]/g, '▧')).trim(),
    }));
}

let measure;
function fraction(s, count) {
    if (typeof document === 'undefined' || !document.createElement || s.length > 1500) return count / s.length;
    measure ??= document.createElement('canvas').getContext?.('2d');
    if (!measure) return count / s.length;
    measure.font = '24px Arial';
    return measure.measureText(s.slice(0, count)).width / (measure.measureText(s).width || 1);
}

function span(line, start, end) {
    const parts = line.parts.filter(p => p.end > start && p.offset < end);
    if (!parts.length) return null;
    const edge = (p, i) => {
        if (i <= p.offset) return p.x;
        if (i >= p.end) return p.right;
        const s = line.text.slice(p.offset, p.end);
        return p.x + (p.right - p.x) * fraction(s, i - p.offset);
    };
    const x = edge(parts[0], start), right = edge(parts.at(-1), end);
    const rect = rectangle(x - .001, line.top - .0015, right + .001, line.bottom + .0015);
    return rect.w && rect.h ? { ...rect, page:line.page, column:line.column, confidence:line.confidence, alternative:line.alternative, kind:line.kind,region:zoneOf(line.text.slice(start,end)) } : null;
}

const stop = /^(?:đáp\s*án|dap\s*an|answer(?:\s+key)?|key|lời giải|giải thích|hướng dẫn giải|solution|hết\b|bảng đáp án|câu hỏi chùm|chọn\s*[:.])/i;
const embeddedKey = /(?:^|\s)(?:đáp\s*án|dap\s*an|answer|key|lời giải|giải thích|solution)\s*[:.]/i;
const option = /^(?:\*\s*)?([A-H][.)]|[a-h]\))\s*/;
function appendBox(boxes, field, box) {
    if (!box) return;
    const last = boxes.at(-1);
    if (last && !box.kind && !last.kind && last.field === field && last.page === box.page && last.column === box.column &&
        box.y >= last.y && box.y - last.y - last.h < .075) {
        if(box.alternative)last.alternative=box.alternative;
        if(box.region==='Công thức'||box.region==='Hình')last.region=box.region;
        if (Number.isFinite(box.confidence)) last.confidence=Math.min(last.confidence ?? 100,box.confidence);
        Object.assign(last, rectangle(Math.min(last.x, box.x), last.y, Math.max(last.x + last.w, box.x + box.w),
            Math.max(last.y + last.h, box.y + box.h)));
    } else boxes.push({...box, field});
}

export function mapSource(lines, questions) {
    const result = questions.map(original => ({original, boxes:[], anchor:-1, warnings:[]}));
    const bare=new Set();
    for(let i=1;i+3<lines.length;i++){
        if(lines.slice(i,i+4).every((line,j)=>new RegExp('^'+'ABCD'[j]+'(?:[.)])?\\s+\\S').test(line.text.trim())))
            for(let j=i;j<i+4;j++)bare.add(j);
    }
    let current, index = 0, field = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i], text = line.text.trim();
        if (!text) continue;
        if (stop.test(text) || isSectionHeading(text)) { current = null; continue; }
        const start = parseQuestionStart(text);
        if (start && index < questions.length && start.num === questions[index].num) {
            current = result[index++];
            current.anchor = i;
            current.page = line.page;
            field = 0;
        } else if (start?.named) { current = null; continue; }
        if (!current || !line.parts) continue;
        const keyAt = text.search(embeddedKey);
        const safe = keyAt < 0 ? text : text.slice(0, keyAt).trimEnd();
        const cuts = [0, ...(splitSameLineOptions(safe) || []), safe.length];
        for (let j = 1; j < cuts.length; j++) {
            const chunk = safe.slice(cuts[j-1], cuts[j]).trimEnd();
            let from = cuts[j-1];
            const match = chunk.match(option) || (bare.has(i) && chunk.match(/^([A-D])\s+/));
            if (match) {
                field = match[1].toUpperCase().charCodeAt(0) - 64;
                from += match[0].length;
            } else if (current.anchor === i && j === 1) {
                from += text.length - start.content.length;
            }
            const end = cuts[j-1] + chunk.length;
            if (field <= current.original.options.length && from < end) {
                appendBox(current.boxes, field, span(line, from, end));
            }
        }
        if (keyAt >= 0) current = null;
    }
    for (const item of result) {
        if (item.anchor < 0) item.warnings.push('Chưa xác định được vị trí gốc.');
        if (item.original.content.includes('[Cần bổ sung') || /image\/(?:x-wmf|x-emf|tiff)/.test([item.original.content,...item.original.options].join(' ')))
            item.warnings.push('Có hình hoặc công thức cần kiểm tra.');
    }
    return result;
}

export const fieldName = field => field ? 'Phương án ' + String.fromCharCode(64 + field) : 'Nội dung câu';
export const fieldValue = (q, field) => field ? q.options[field - 1] : q.content;
export const setField = (q, field, value) => field ? {
    ...q, options:q.options.map((v, i) => i === field - 1 ? value : v),
} : {...q, content:value};
