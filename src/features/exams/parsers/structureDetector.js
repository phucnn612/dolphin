/**
 * Dolphin – exam structure on plain lines: where a question starts, section headings,
 * several options written on one line, and answer-key tables.
 *
 * Teachers number questions in many ways – "Câu 1.", "Bài 1:", "Câu I.", "1.", "1)", "1/",
 * "(1)", "Question 1" – and Word/markdown add headings, bullets and table pipes around them.
 * Everything here works on the plain text of one line; questionParser keeps the HTML.
 */

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };
function romanToInt(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const v = ROMAN[s[i]], next = ROMAN[s[i + 1]] || 0;
        n += v < next ? -v : v;
    }
    return n;
}

/** "Câu 1.", "Câu 1:", "Bài 2)", "Câu 12 Cho…", "Question 2", "Q3.", "Cau 1." */
const NAMED_PREFIX = '(?:câu|cau|bài|bai|question|q\\.?)';
const NAMED_DIGITS = new RegExp(`^${NAMED_PREFIX}\\s*(\\d+)\\s*(?:[.:)]|\\s-\\s|(?=\\s)|$)\\s*(.*)`, 'i');
/** "Câu I.", "Bài II:" – a roman numeral needs its delimiter. */
const NAMED_ROMAN = /^(?:[cC](?:âu|au|ÂU|AU)|[bB](?:ài|ai|ÀI|AI))\s+([IVXLC]+)\s*[.:)]\s*(.*)/;

export const IS_ONLY_KEYS_REGEX = /^(?:\s*(?:câu\s*)?\d+\s*[-–.:|]\s*[A-Za-z](?:\s*[,/]\s*[A-Za-z])*\s*[,;|]*\s*)+$/i;

/** Bare numbers: "1. text", "2) text", "3/ text", "(4) text". `:` is left out: "1: A" is an answer key. */
const BARE_NUMBER = [/^(\d+)[.)]\s+(.*)/, /^(\d+)\/\s+(\S.*)/, /^\((\d+)\)\s*(\S.*)/];

/**
 * Question start → { num, content, named } or null. `named` = written with a word ("Câu", "Bài"),
 * which outranks bare numbers ("1) …" under a named question is a list inside it).
 */
export function parseQuestionStart(line) {
    if (IS_ONLY_KEYS_REGEX.test(line)) return null;
    const clean = line.trim().replace(/^\uFEFF/, '');
    let m = clean.match(NAMED_DIGITS);
    if (m) return { num: parseInt(m[1], 10), content: m[2].trim(), named: true };
    m = clean.match(NAMED_ROMAN);
    if (m) return { num: romanToInt(m[1]), content: m[2].trim(), named: true };
    for (const re of BARE_NUMBER) {
        m = clean.match(re);
        if (m) return { num: parseInt(m[1], 10), content: m[2].trim(), named: false };
    }
    return null;
}

/**
 * "PHẦN I. TRẮC NGHIỆM", "Phần 2", "Part A", "I. TỰ LUẬN": headings between questions, which
 * belong to no question (they used to be glued onto the previous question's last option).
 */
export function isSectionHeading(line) {
    const t = line.trim();
    if (t.length > 80) return false;
    if (/^(?:phần|phan|part|section|chương|chuong|nhóm|nhom)\s+(?:[IVXLC]+|\d+|[A-Z])\b/i.test(t)) return true;
    // I. TRẮC NGHIỆM – a roman numeral and a title without lowercase letters
    return /^[IVX]+\s*[.)]\s+\S/.test(t) && (!/[a-zà-ỹ]/.test(t.replace(/^[IVX]+/, ''))
        || /^[IVX]+[.)]\s+(?:câu|trắc nghiệm|tự luận|đúng|trả lời|điền|đọc hiểu)/i.test(t));
}

const LABEL = /(^|\s)(?:\*\s*)?([A-H][.)]|[a-h]\))(?=\s+\S|\[IMG:|\$|\d|[√∫∑])/g;

/**
 * Options written on one line: "A. 1 B. 2 C. 3 D. 4", "A. 4<tab>B. 6", or a stem followed by
 * them ("5 - 3 = ? A. 1 B. 2"). Returns the plain-text offsets to cut at, or null.
 *
 * Only a run of consecutive letters counts (A then B then C…), so a lone "A." inside a sentence
 * ("Vitamin A. Đây là…") never splits; a stem needs the run to start at A with at least A and B.
 */
export function splitSameLineOptions(plain) {
    const labels = [...plain.matchAll(LABEL)].map((m) => ({ at: m.index + m[1].length, code: m[2].charCodeAt(0) }));
    if (labels.length < 2) return null;
    const lead = plain.length - plain.trimStart().length;
    // An option line runs from its own label ("C. 7  D. 9"); any other line from an "A."
    const starts = labels[0].at === lead ? [0] : labels.map((l, i) => (l.code === 65 || l.code === 97 ? i : -1)).filter((i) => i >= 0);
    for (const s of starts) {
        const run = [labels[s]];
        for (let k = s + 1; k < labels.length; k++) if (labels[k].code === run[run.length - 1].code + 1) run.push(labels[k]);
        if (run.length < 2) continue;
        const cuts = run.map((l) => l.at).filter((at) => at > lead);
        return cuts.length ? cuts : null;
    }
    return null;
}

/**
 * Answer-key entries in text → [{ num, letters, index }]:
 *   "1-B 2-C", "1. A", "Câu 3: B", "1 | B" (a table row), and horizontal tables
 *   "1 | 2 | 3" over "B | C | A".
 */
export function findAnswerKeyEntries(text) {
    const out = [];
    const regex = /(?:câu\s*)?(\d+)\s*[-–.:|]\s*([A-Za-z](?:\s*[,/]\s*[A-Za-z])*)\b/gi;
    let m;
    while ((m = regex.exec(text)) !== null) out.push({ num: parseInt(m[1], 10), letters: m[2].split(/[\s,/]+/).filter(Boolean), index: m.index });
    // Horizontal table: a row of numbers, then a row with as many letters.
    const rows = [];
    let offset = 0;
    for (const line of text.split('\n')) { rows.push({ line, offset }); offset += line.length + 1; }
    const cells = (line) => line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/\s*\|\s*|\t+|\s{2,}/).map((c) => c.trim()).filter(Boolean);
    for (let i = 0; i + 1 < rows.length; i++) {
        const nums = cells(rows[i].line);
        if (nums.length < 2 || !nums.every((c) => /^(?:câu\s*)?\d+$/i.test(c))) continue;
        const keys = cells(rows[i + 1].line);
        if (keys.length !== nums.length || !keys.every((c) => /^[A-Za-z](?:\s*[,/]\s*[A-Za-z])*$/.test(c))) continue;
        nums.forEach((n, k) => out.push({ num: parseInt(n.replace(/\D/g, ''), 10), letters: keys[k].split(/[\s,/]+/).filter(Boolean), index: rows[i].offset }));
        i++;
    }
    return out;
}

/** Markdown line → plain exam line: headings, quotes and bullets dropped, table rows become "a | b". */
export function stripMarkdownLine(line) {
    let t = line;
    if (/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(t) && t.includes('-')) return null; // |---|---|
    t = t.replace(/^\s*(?:>\s?)+/, '');
    t = t.replace(/^\s*#{1,6}\s+/, '');
    t = t.replace(/^\s*[-*+]\s+(?=\S)/, '');
    if (/^\s*\|.*\|\s*$/.test(t)) t = t.trim().slice(1, -1).split('|').map((c) => c.trim()).join(' | ');
    return t;
}

/** Text that is written in markdown (pasted from a chat assistant, a .md file). */
export function looksLikeMarkdown(lines) {
    let bullets = 0;
    for (const l of lines) {
        if (/^\s*#{1,6}\s+\S/.test(l) || /\*\*[^*\n]+\*\*/.test(l) || /^\s*\|.*\|\s*$/.test(l)) return true;
        if (/^\s*[-*+]\s+(?:[A-H][.)]|câu|bài|đáp)/i.test(l)) bullets++;
    }
    return bullets >= 2;
}
