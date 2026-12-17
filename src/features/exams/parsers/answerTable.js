import { findAnswerKeyEntries, isSectionHeading, IS_ONLY_KEYS_REGEX } from './structureDetector';

const header = /^(?:(?:bảng\s*)?(?:đáp|dap)\s*(?:án|an)(?:\s*(?:chi tiết|trắc nghiệm|tham khảo|chuẩn))?|answer\s*key)\s*[:.]?$/i;
const end = /^(?:[-–—*.]+\s*)?hết(?:\s*[-–—*.]+)?$/i;
const numberCell = /^(?:câu\s*)?(\d+)$/i;
const cells = s => s.replace(/^\||\|$/g, '').trim().split(/\s*\|\s*|\t+|\s{2,}/);
// PDF text extraction can reduce all the column spacing to one space.
function tableCells(line) {
    const parts = cells(line);
    if (parts.length > 1) return parts;
    const match = line.match(/^(câu|stt|question|chọn|đáp án|đ[aá]|key|answer)\s+(.+)$/i);
    return match ? [match[1], ...match[2].split(/\s+/)] : line.split(/\s+/);
}
const isNumber = v => numberCell.test(v);
const isKey = v => /^(?:[A-H](?:\s*[,/]\s*[A-H])*|[ĐDS]{2,}|[TF]{2,})$/i.test(v);

export function sectionId(line) {
    return line.match(/^(?:(?:phần|phan|part|section|chương|chuong|nhóm|nhom)\s+)?([IVXLC]+|\d+|[A-Z])\b/i)?.[1].toUpperCase() || '';
}

// Only peel off a contiguous key at the end. A number in the middle of a
// question, formula, or solution must never supply an answer to another item.
// Variant tables are never implicitly combined. Only preselect a code printed
// near the beginning of this exam or explicitly chosen by the teacher.
export function readVariants(lines, report) {
    const code = /^(?:bảng\s+)?(?:đáp án\s*)?(?:mã\s*đề(?:\s*thi)?|ma de|exam code)\s*[:#-]?\s*([\w-]+)$/i;
    const choices = new Map();
    let active, start = lines.length;
    const add = (n,k,v) => {
        if (!choices.has(k)) choices.set(k,new Map());
        const keys=choices.get(k);
        keys.set(n,keys.has(n) && keys.get(n)!==v ? null : v);
    };
    for(let i=0;i<lines.length;i++){
        const head=tableCells(lines[i]);
        if (/^(?:mã đề|ma de|code)(?:\s*[/\\]\s*câu)?$/i.test(head[0]) && head.length>=2 && head.slice(1).every(isNumber)){
            for(let j=i+1;j<lines.length;j++){
                const row=lines[j].split(/\s*\|\s*|\s+/);
                if(row.length!==head.length || !/^[\w-]{2,12}$/.test(row[0]) || !row.slice(1).every(isKey)) break;
                head.slice(1).forEach((num,t)=>add(Number(num.match(numberCell)[1]),row[0],row[t+1]));
                start=Math.min(start,i);
            }
            if(choices.size) break;
        }
        if (/^(?:câu|stt|question)(?:\s*[/\\]\s*mã đề)?$/i.test(head[0]) && head.length>=3 &&
            head.slice(1).every(k=>/^(?:mã đề\s*)?\d{2,6}$/i.test(k))){
            const codes=head.slice(1).map(k=>k.replace(/^mã đề\s*/i,''));
            let j=i+1;
            for(;j<lines.length;j++){
                const row=lines[j].split(/\s*\|\s*|\s+/);
                if(row.length!==head.length || !isNumber(row[0]) || !row.slice(1).every(isKey)) break;
                codes.forEach((k,t)=>add(Number(row[0].match(numberCell)[1]),k,row[t+1]));
            }
            if (j>i+1) {start=i;break;}
        }
        const match=lines[i].match(code);
        if (!match) continue;
        const next=lines[i+1] || '';
        if (!IS_ONLY_KEYS_REGEX.test(next)) { if(i<10) active=match[1]; continue; }
        start=Math.min(start,i);
        for(let j=i+1;j<lines.length && IS_ONLY_KEYS_REGEX.test(lines[j]);j++){
            for(const e of findAnswerKeyEntries(lines[j])) add(e.num,match[1],e.letters.join(','));
        }
    }
    if (!choices.size) return null;
    if(header.test(lines[start-1]||'')) start--;
    const selected=report?.variant || active || (choices.size===1 ? [...choices.keys()][0] : '');
    if(report){
        report.variants=Object.fromEntries([...choices].map(([k,v])=>[k,Object.fromEntries(v)]));
        report.variant=choices.has(selected)?selected:'';
    }
    return {start,keys:choices.get(selected)||new Map()};
}

export function readAnswerTable(lines) {
    const keys = new Map();
    let start = lines.length;
    let section = '';
    const rows = [];
    const add = (num, value) => {
        const id = section ? section + ':' + num : num;
        keys.set(id, keys.has(id) && keys.get(id) !== value ? null : value);
    };
    let labelled = false;
    // Free text is only a key inside an explicitly labelled two-column table.
    const verticalHeader = lines.findLastIndex(line => /^(?:câu|stt)\s*\|\s*(?:đáp án|chọn|đ[aá]|answer)$/i.test(line));
    for (let i = lines.length - 1; i >= 0; i--) {
        let line = lines[i];
        const inline = line.match(/^(?:bảng\s+)?(?:đáp án|dap an|answer key)\s*[:：]\s*(.+)$/i);
        if (inline && IS_ONLY_KEYS_REGEX.test(inline[1])) {
            labelled = true;
            line = inline[1];
        }
        if (header.test(line) || end.test(line)) {
            start = i;
            labelled = true;
            continue;
        }
        if (isSectionHeading(line) && rows.length) {
            rows.push({ section: sectionId(line) });
            start = i;
            continue;
        }
        const row = tableCells(line);
        if (i > 0 && row.length >= 2) {
            const prev = tableCells(lines[i - 1]);
            const named = /^(câu|question|stt)$/i.test(prev[0]) && /^(?:đáp án|chọn|đ[aá]|answer|key)$/i.test(row[0]);
            const nums = named ? prev.slice(1) : prev;
            const values = named ? row.slice(1) : row;
            if (nums.length === values.length && nums.every(isNumber) && (named || values.every(isKey))) {
                rows.push(nums.map((v, j) => [Number(v.match(numberCell)[1]), values[j]]));
                labelled ||= named;
                start = --i;
                continue;
            }
        }
        if (verticalHeader >= 0 && i > verticalHeader && line.includes('|') && isNumber(row[0])) {
            rows.push([[Number(row[0].match(numberCell)[1]), row.slice(1).join(' | ')]]);
        } else if (IS_ONLY_KEYS_REGEX.test(line)) {
            rows.push(findAnswerKeyEntries(line).map(e => [e.num, e.letters.join(',')]));
        } else if (row.length >= 2 && isNumber(row[0]) && row.slice(1).every(v => /^(?:đúng|sai|[ĐDSTF])$/i.test(v))) {
            rows.push([[Number(row[0].match(numberCell)[1]), row.slice(1).join(' ')]]);
        } else if (i === verticalHeader || /^(?:câu|stt)\s*\|\s*(?:đáp án|đ[aá]|a\s*\|\s*b\s*\|\s*c\s*\|\s*d)$/i.test(line)) {
            labelled = true;
        } else {
            const pair = line.match(/^(?:câu\s*)?(\d+)\s*[-–:|]\s*([ĐDS]{2,}|[TF]{2,})$/i);
            if (!pair) break;
            rows.push([[Number(pair[1]), pair[2]]]);
        }
        start = i;
    }
    for (const row of rows.reverse()) {
        if ('section' in row) section = row.section;
        else for (const [num, value] of row) add(num, value);
    }
    if (!labelled && keys.size < 3) return { keys: new Map(), start: lines.length };
    return { keys, start };
}

// Explicit preview numbers, not source numbers (which may restart per section).
// Validate the entire paste before returning a new list. Never replace a known key.
export function fillMissingKeys(questions, input) {
    const compact = input.toUpperCase().replace(/[\s,;]+/g, '');
    const updates = new Map();
    if (/^[A-H]+$/.test(compact)) {
        if (compact.length !== questions.length) throw new Error('Cần một chữ cái cho mỗi câu trong bản xem trước.');
        [...compact].forEach((v, i) => updates.set(i + 1, v));
    } else {
        const pairs = input.trim().toUpperCase().replace(/\s*[-–:.)]\s*/g, '-').split(/[\s,;]+/);
        for (const pair of pairs) {
            const match = pair.match(/^(\d+)-([A-H])$/);
            if (!match) throw new Error('Dùng dạng 1-A 2-B hoặc dán một chuỗi đáp án như ABCD.');
            const num = Number(match[1]);
            if (updates.has(num)) throw new Error('Trùng số câu ' + num + '.');
            updates.set(num, match[2]);
        }
    }
    const next = questions.slice();
    for (const [num, letter] of updates) {
        const q = questions[num - 1];
        const index = letter.charCodeAt(0) - 65;
        if (!q || !['single', 'true_false'].includes(q.type) || !q.options[index]) {
            throw new Error('Câu ' + num + ' không có phương án ' + letter + ' hoặc không phải câu chọn một đáp án.');
        }
        if (q.correctAnswer >= 0 && q.correctAnswer !== index) throw new Error('Câu ' + num + ' đã có đáp án khác. Hãy kiểm tra và sửa riêng câu này.');
        next[num - 1] = { ...q, correctAnswer: index };
    }
    return next;
}
