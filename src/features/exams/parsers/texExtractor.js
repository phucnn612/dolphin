import { parseQuestionsFromHtml, parseStructuredQuestion } from './questionParser';
import { decodeText, plainTextToHtml } from './txtExtractor';

// Parse the exam markup as text. Never run TeX, load packages or follow file paths.
function stripComments(text) {
    return text.replace(/\\[\\%]|%[^\n]*/g, token => token[0] === '%' ? '' : token);
}

function skipSpace(source, start) {
    while (start < source.length && /\s/.test(source[start])) start++;
    return start;
}

// Read one argument including nested groups (fractions, roots, sets and matrices).
function group(source, start, open = '{', close = '}') {
    const at = skipSpace(source, start);
    if (source[at] !== open) return null;
    let depth = 1;
    for (let i = at + 1; i < source.length; i++) {
        if (source[i] === '\\') { i++; continue; }
        if (source[i] === open) depth++;
        if (source[i] === close && --depth === 0) return { value: source.slice(at + 1, i), end: i + 1 };
    }
    throw new Error('Thiếu dấu đóng ' + close + ' trong đề LaTeX.');
}

function argument(source, start) {
    const optional = group(source, start, '[', ']');
    const arg = group(source, optional?.end ?? start);
    if (!arg) throw new Error('Thiếu nội dung trong cặp ngoặc nhọn.');
    return arg;
}

function prose(value) {
    return value.trim().replace(/\s*\n\s*/g, ' ')
        .replace(/\\(?:textbf|textit|emph|underline)\{([^{}]*)\}/g, '$1')
        .replace(/\\(?:noindent|par|newline)\b/g, ' ')
        .replace(/\\includegraphics(?:\[[^\]]*\])?\{[^{}]*\}/g, '[Cần chèn hình]')
        .trim();
}

function parseBlock(source, num) {
    const meta = group(source, 0, '[', ']');
    if (meta) source = source.slice(meta.end);
    let explanation = '';
    const solution = /\\(?:loigiai|solution)\b/.exec(source);
    if (solution) {
        const arg = argument(source, solution.index + solution[0].length);
        explanation = prose(arg.value);
        source = source.slice(0, solution.index) + source.slice(arg.end);
    }
    const command = /\\(choiceTFt?|choice|shortans|ans)\b/.exec(source);
    const content = prose(source.slice(0, command?.index));
    if (!content) throw new Error('Thiếu nội dung câu hỏi.');
    const row = { content, options: [], key: '', explanation, type: 'essay' };
    if (command) {
        let pos = command.index + command[0].length;
        if (command[1] === 'shortans' || command[1] === 'ans') {
            const answer = argument(source, pos);
            row.key = answer.value.trim().replace(/^\$(.*)\$$/, '$1').replace(/\{,\}/g, ',');
            row.type = 'short_answer';
            pos = answer.end;
        } else {
            const optional = group(source, pos, '[', ']');
            pos = optional?.end ?? pos;
            const marks = [];
            for (let arg; (arg = group(source, pos)); pos = arg.end) {
                const value = arg.value.trim();
                marks.push(/^\\True\b/.test(value));
                row.options.push(prose(value.replace(/^\\True\b/, '')));
            }
            if (row.options.length < 2 || row.options.length > 8 || row.options.some(v => !v)) {
                throw new Error('Mỗi câu cần từ 2 đến 8 phương án có nội dung.');
            }
            if (command[1].startsWith('choiceTF')) {
                row.type = 'multi_true_false';
                if (marks.some(Boolean)) row.key = marks.map(mark => mark ? 'Đ' : 'S').join('');
            } else {
                const letters = marks.flatMap((mark, i) => mark ? [String.fromCharCode(65 + i)] : []);
                row.type = letters.length > 1 ? 'multiple' : 'single';
                row.key = letters.join(',');
            }
        }
        if (source.slice(pos).trim()) throw new Error('Có nội dung ngoài các phương án hoặc lời giải. Hãy kiểm tra cú pháp.');
    }
    return parseStructuredQuestion(row, num);
}

export function extractTexQuestions(buffer, report = {}) {
    const source = stripComments(decodeText(buffer).replace(/\r\n?/g, '\n'));
    const questions = [];
    let current;
    let graphics = false;
    for (const tag of source.matchAll(/\\(begin|end)\s*\{(ex|cau|bt)\}/g)) {
        const num = questions.length + 1;
        if (tag[1] === 'begin' && !current) {
            current = { name: tag[2], start: tag.index + tag[0].length };
            continue;
        }
        if (tag[1] !== 'end' || current?.name !== tag[2]) throw new Error('Câu ' + num + ' có cặp lệnh mở và đóng LaTeX không khớp.');
        if (num > 500) throw new Error('Mỗi đề chỉ được có tối đa 500 câu.');
        const body = source.slice(current.start, tag.index);
        if (/\\includegraphics\b|\\begin\{tikzpicture\}/.test(body)) graphics = true;
        try {
            questions.push(parseBlock(body, num));
        } catch (error) {
            throw new Error('Câu ' + num + '. ' + error.message, { cause: error });
        }
        current = null;
    }
    if (current) throw new Error('Câu ' + (questions.length + 1) + ' chưa đóng khối LaTeX.');
    if (graphics) report.warning = 'File LaTeX có hình ngoài hoặc TikZ. Hãy chèn lại hình trong bản xem trước.';
    return questions.length ? questions : parseQuestionsFromHtml(plainTextToHtml(source));
}
