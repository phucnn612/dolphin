import 'katex/contrib/mhchem';
import katex from 'katex';
import { decodeTextEntities } from '../../../shared/utils/richText.js';

const imageToken = /\[IMG:\s*(?:https?:\/\/[^\]\s]+|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z\d+/]+=*)\s*\]/gi;
const plain = html => decodeTextEntities(String(html || '').replace(imageToken,'▧').replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,'')).trim();
const signature = html => /(?:<(?:img|pre|code)\b|\[IMG:)/i.test(html) ? String(html) : plain(html).replace(/\s+/g,' ');
const exposure = /(?:^|\s)(?:đáp\s*án(?:\s*đúng)?|dap an|answer(?: key)?|key|lời giải|hướng dẫn giải|giải thích|solution)\s*(?:[:.：]|$)/i;
const table = /^(?:bảng\s+đáp án|đáp án(?:\s+và\s+.*)?$|(?:\d{1,3}\s*[-.:)]?\s*[A-H]\s*[,;| ]+\s*){2,})/i;

// Checking a formula means laying it out, by far the slowest part of an audit. An audit runs at every
// letter typed and only one text changed, so the results of the others are kept (bounded).
const checked = new Map();
function mathError(text) {
    if (!text.includes('$')) return undefined;
    if (!checked.has(text)) {
        if (checked.size >= 3000) checked.delete(checked.keys().next().value);
        checked.set(text, findMathError(text));
    }
    return checked.get(text);
}
function findMathError(text) {
    const tokens = text.replace(/\\\$/g,'').split(/(\$\$?)/);
    for (let i=1;i<tokens.length;i+=4) {
        if (tokens[i+2] !== tokens[i]) return 'Kiểm tra dấu $ mở và đóng';
        const formula = tokens[i+1];
        if (/\\(?:d?frac|tfrac)\s*(?:\{\s*\}|\{[^{}]+\}\s*\{\s*\})/.test(formula))
            return 'Phân số thiếu tử hoặc mẫu';
        if (/(?:[_^]|\\sqrt)\s*\{\s*\}/.test(formula))
            return 'Có chỉ số, cận hoặc biểu thức dưới căn bị trống';
        if (!formula.trim() || formula.length > 5000) return 'Công thức trống hoặc quá dài';
        try {
            katex.renderToString(formula, {throwOnError:true,trust:false,strict:'ignore',maxExpand:500,maxSize:30});
        } catch { return 'Công thức LaTeX có thể hiển thị sai'; }
    }
}

/**
 * Heuristic for teachers: an understanding check that quotes the main question's correct option
 * or accepted answer may reveal it. The teacher decides; publishing is not blocked by this.
 */
export function checkReveals(questions, index) {
    let k = index - 1;
    while (k >= 0 && questions[k]?.check) k--;
    const main = questions[k];
    if (!main) return false;
    const keys = main.type === 'short_answer' ? main.acceptedAnswers || []
        : (Array.isArray(main.correctAnswer) ? main.correctAnswer : [main.correctAnswer])
            .filter(i => Number.isInteger(i)).map(i => main.options?.[i]);
    const check = questions[index];
    const haystack = [check.content, ...(check.options || [])].map(html => plain(html).replace(/\s+/g, ' ').toLowerCase()).join(' \n ');
    return keys.map(key => plain(key).replace(/\s+/g, ' ').trim().toLowerCase()).some(key => key.length >= 3 && haystack.includes(key));
}

export function auditQuestions(questions, {shuffleOptions,shuffleQuestions} = {}) {
    const seen = new Map(), numbers = new Set();
    return questions.map((q,i) => {
        const warnings = new Set();
        if(q.ocrUncertain)warnings.add('OCR nghi nhầm chữ số hoặc nhãn phương án. Đối chiếu đề gốc');
        if(q.ocrKeyReview)warnings.add('Đáp án nhận từ nhãn OCR bị lỗi, cần xác nhận');
        if(q.inferredNumber) warnings.add('Số câu được suy ra từ phương án');
        if(/(?:^|\s)(?:câu|question)\s*\d+[.:]\s+\S/i.test(plain(q.content))&&!q.sharedLines)
            warnings.add('Có thể dính hai câu. Dùng thao tác tách câu để kiểm tra');
        if(q.keyConflict) warnings.add('Đáp án trong bảng và trên câu không khớp');
        if(q.regionScore != null && q.regionScore < 75) warnings.add('Vùng nhận diện chưa rõ');
        if(i && questions[i-1].section!==q.section) numbers.clear();
        const n = Number(q.num), before = questions[i-1]?.section===q.section ? Number(questions[i-1]?.num) : 0;
        if (Number.isInteger(n) && n > 0) {
            if (numbers.has(n)) warnings.add('Trùng số câu gốc ' + n);
            else if (before > 0 && n > before+1) warnings.add('Nhảy số từ ' + before + ' đến ' + n);
            numbers.add(n);
        }
        const options = q.options || [];
        for (const [field,issue] of Object.entries(q.cropWarnings || {})) {
            const value = +field ? options[+field-1] : q.content;
            if (/\[IMG:|<img\b/i.test(value)) warnings.add(issue);
        }
        const key = [q.content,...options].map(signature);
        if (key[0]) {
            const id = JSON.stringify([key[0],...key.slice(1).sort()]);
            if (seen.has(id)) warnings.add('Trùng nội dung và phương án với câu ' + seen.get(id));
            else seen.set(id,i+1);
        }
        if(!q.sheetOnly&&options.some(v=>!signature(v)))warnings.add('Có phương án trống');
        if(!q.sheetOnly && /(?:hình (?:vẽ )?(?:sau|bên|dưới đây)|đồ thị (?:sau|bên|dưới đây))/i.test(plain(q.content))
            && !/\[IMG:|<img\b/i.test([q.content,...options].join(' ')) && !q.group)
            warnings.add('Câu dẫn nhắc đến hình nhưng chưa thấy ảnh');
        const choices = key.slice(1).filter(Boolean);
        if (new Set(choices).size < choices.length) warnings.add('Phương án trùng nhau');
        for (const html of [q.content,...options,...(q.choices || [])]) {
            const text = plain(html);
            if (exposure.test(text) || table.test(text)) warnings.add('Có thể lộ đáp án hoặc lời giải');
            if (/\[(?:cần bổ sung|không đọc được|img:|ảnh bị lỗi)/i.test(text)) warnings.add('OCR chưa rõ hoặc thiếu hình');
            if (/[\u200b\uFEFF\u00ad]/.test(text)) warnings.add('Có ký tự ẩn');
            if (/(?:^|\s)[A-H][.)]\s+.+\s[B-H][.)]\s+/.test(text)) warnings.add('Có thể dính nhiều phương án');
            if (shuffleOptions && !q.fixedOptions && /(?:cả|phương án|đáp án|chọn)\s+[A-H]\s*(?:và|,|hoặc)|tất cả.{0,30}(?:trên|dưới)|[A-H]\s+(?:và|hoặc)\s+[A-H]\b/i.test(text))
                warnings.add('Tham chiếu vị trí phương án khi đảo đáp án');
            if (!q.sheetOnly && !q.group && !q.fixedQuestion && shuffleQuestions && /(?:câu\s+(?:số\s+)?\d+|câu (?:trước|trên|sau)|đoạn (?:văn|trích) trên)/i.test(text))
                warnings.add('Có thể phụ thuộc thứ tự câu khi đảo đề');
            for (const [tag] of String(html).matchAll(/<img\b[^>]*>/gi)) {
                if (!/\ssrc=["'](?:https:\/\/[^"']+|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z\d+/]+=*)["']/i.test(tag))
                    warnings.add('Ảnh thiếu nguồn hoặc định dạng khó hiển thị');
            }
            const problem = mathError(text);
            if (problem) warnings.add(problem);
        }
        if (q.check) {
            if (q.checkApproved !== true) warnings.add('Câu xác minh chưa được giáo viên duyệt');
            if (checkReveals(questions, i)) warnings.add('Câu xác minh có thể làm lộ đáp án câu chính');
        }
        return [...warnings];
    });
}

// Conservative suggestions only. A teacher must inspect even pages without text.
export function suggestedMasks(lines = []) {
    const boxes = [];
    let solution = false;
    for (const line of lines) {
        const {text,parts,page,top,bottom} = line;
        if (/^\s*(?:câu|question|bài)\s*\d+/i.test(text)) solution = false;
        if (!parts?.length) continue;
        const start = text.search(exposure);
        const heading = table.test(text.trim());
        if (!solution && start < 0 && !heading) continue;
        const first = solution || heading ? 0 : start + text.slice(start).search(/\S/);
        const hits = parts.filter(p => p.end > first);
        if (!hits.length) continue;
        const left = Math.max(0,Math.min(...hits.map(p => p.x))-.003);
        const right = Math.min(1,Math.max(...hits.map(p => p.right))+.003);
        const y = Math.max(0,top-.003);
        if (right > left && bottom > y) boxes.push({page,x:left,y,w:right-left,h:Math.min(1,bottom+.003)-y,field:0});
        if (heading || /(?:lời giải|hướng dẫn giải|giải thích|solution)/i.test(text)) solution = true;
    }
    return boxes;
}

export function frameWarning(box, lines = []) {
    if (!box) return '';
    const close = (a,b) => a > b.top+.002 && a < b.bottom-.002;
    for (const line of lines) {
        if (line.page !== box.page || !line.parts || line.top >= box.y+box.h || line.bottom <= box.y) continue;
        const parts = line.parts.filter(p => p.right > box.x && p.x < box.x+box.w);
        if (!parts.length) continue;
        if (exposure.test(line.text.slice(parts[0].offset,parts.at(-1).end))) return 'Khung có thể chứa đáp án.';
        if (close(box.y,line) || close(box.y+box.h,line)) return 'Cạnh khung có thể cắt mất chữ hoặc hình.';
    }
    return '';
}
