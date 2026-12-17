/**
 * Parse rich HTML from Word, PDF and the plain-text adapters.
 *
 * Question Types:
 *   "single"     – Standard MCQ, single correct answer
 *   "multiple"   – Multi-select (Đáp án: A, B, C  or  [Loại: Chọn nhiều])
 *   "true_false" – Only Đúng/Sai options  or  [Loại: Đúng/Sai]
 *   "essay"      – No options found, or [Loại: Tự luận]
 *   "short_answer" – [Loại: Điền] / [Loại: Trả lời ngắn], key in "Đáp án: 4096 KB" (see shortAnswerFields)
 *   "dropdown"   – [Loại: Chọn], rows "A. DL=10 → 38h", optional "Lựa chọn: 38h | 41h" (see dropdownFields)
 *
 * Detects correct answers via 3 methods:
 *   Format A: Bold/Underline formatting on options (<strong>, <u>, <b>)
 *   Format B: Inline answer lines (Đáp án:, Đáp án đúng:, Key:, Chọn:, Answer:)
 *   Format C: Answer key table at end of document (1-A, 2-C, 3-B ...)
 *
 */

import { inferNumbers, paperParts } from './intake.js';
import { normalizeUnicodeToLatex } from '@/shared/math/mathUtils';
import { convertAsciiMathToLatex } from '@/shared/math/asciiMathParser';
import { extractMathMLFromText } from '@/shared/math/mathmlParser';
import { escapeHtml, sanitizeRichHtml, normalizeExplanation, decodeTextEntities } from '@/shared/utils/richText';
import { detectCodeLines, looksLikeCode } from './textKind';
import { IS_ONLY_KEYS_REGEX, parseQuestionStart, isSectionHeading, splitSameLineOptions } from './structureDetector';
import { readAnswerTable, readVariants, sectionId } from './answerTable';
import { normalizeQuestion } from '../utils/questionEditing';
import { parseNumber } from '../../../../functions/questionTypes.js';

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

/** Map a letter (case-insensitive) to 0-based index (a=0 … z=25), or -1 */
function letterToIndex(letter) {
    if (!letter) return -1;
    const ch = letter.trim().toLowerCase().charCodeAt(0);
    return ch >= 97 && ch <= 122 ? ch - 97 : -1;
}

// ─────────────────────────────────────────────
// Type-tag inline detection
// ─────────────────────────────────────────────

const TYPE_TAG_REGEX = /\[Loại\s*:?\s*(Chọn\s*nhiều|Đúng\s*\/\s*Sai|Tự\s*luận|Điền(?:\s*(?:đáp|dap)\s*(?:án|an))?|Trả\s*lời\s*ngắn|Chọn(?:\s*từ\s*danh\s*sách)?)\]/i;

/**
 * Extract explicit [Loại: ...] tag → type string, or null.
 * v3: Uses targeted regex per variant instead of broken string-collapse comparison.
 *     v2 had `v.includes('tuan')` which never matched "tựluận".
 */
function extractTypeTag(text) {
    const m = text.match(TYPE_TAG_REGEX);
    if (!m) return null;
    const v = m[1].trim();
    if (/ch[oọ]n\s*nhi[eêềế]u/i.test(v)) return 'multiple';
    if (/[dđ][uú]ng\s*\/\s*sai/i.test(v)) return 'multi_true_false';
    if (/t[ựừu]\s*lu[aậ]n/i.test(v)) return 'essay';
    if (/^(?:đi[eề]n|tr[aả]\s*l[oờ]i)/i.test(v)) return 'short_answer';
    if (/^ch[oọ]n/i.test(v)) return 'dropdown';
    return null;
}

/** Remove [Loại: ...] tag from a content string */
function removeTypeTag(text) {
    return text.replace(TYPE_TAG_REGEX, '').trim();
}

// ─────────────────────────────────────────────
// Math notation normalization pipeline
// ─────────────────────────────────────────────

function normalizeMathNotations(text) {
    if (!text) return text;

    let result = text;

    // 1. Convert MathML to LaTeX
    result = extractMathMLFromText(result);

    // Only a whole reaction, not arbitrary prose, gets chemistry layout.
    const reaction=result.trim().replace(/⇌/g,'<=>').replace(/→/g,'->').replace(/←/g,'<-');
    if (reaction.length<500 && /(?:->|<=>|<-)/.test(reaction) &&
        /^[A-Za-z0-9 \t+()[\]<>.=^-]+$/.test(reaction) &&
        /(?:[A-Z][a-z]?\d|[A-Z][a-z]?[A-Z])/.test(reaction) && !/[a-z]{2}/.test(reaction))
        return '$\\ce{'+reaction+'}$';

    // 2. Convert AsciiMath to LaTeX
    result = convertAsciiMathToLatex(result);

    // 3. Normalize LaTeX delimiters: \(...\) → $...$, \[...\] → $$...$$
    result = result.replace(/\\\(([\s\S]*?)\\\)/g, (match, p1) => `$${p1}$`);
    result = result.replace(/\\\[([\s\S]*?)\\\]/g, (match, p1) => `$$$${p1}$$$$`);

    return result;
}

// ─────────────────────────────────────────────
// Option line parsing
// ─────────────────────────────────────────────

/**
 * Strict option regex: letter MUST be followed by `.` or `)` then whitespace.
 * v3 fix: v2 used `[.):\s]` which matched any single space, causing normal
 * sentences that start with a letter (e.g. "Học sinh…") to be parsed as options.
 *
 * Primary:  "A. text"  "A) text"
 * Fallback: "A: text"  (less common but seen in some Vietnamese exams)
 */
const OPTION_REGEX = /^(?:\*\s*)?([A-Za-z])[.)](?:\s+|(?=\[IMG:|\$|\d|[√∫∑]))(.+)/;
const OPTION_COLON_REGEX = /^([A-Za-z]):\s+(.+)/;

function parseOptionLine(line) {
    const clean = line.trim();
    const m = clean.match(OPTION_REGEX) ?? clean.match(OPTION_COLON_REGEX);
    if (!m) return null;
    const letter = m[1].toUpperCase();
    const index = letterToIndex(letter);
    if (index < 0) return null;
    return { letter, text: m[2].trim(), index, starred: clean.startsWith('*') };
}

// ─────────────────────────────────────────────
// Inline answer line detection (Format B)
// ─────────────────────────────────────────────

/**
 * Parse a multi-statement True/False answer.
 * Examples: "a-Đúng, b-Đúng, c-Đúng, d-Sai" or "A: Đúng, B: Sai, C: Đúng, D: Sai"
 * Abbrev: "a-Đ, b-S, c-Đ, d-S" or "A-T, B-F"
 */
function parseMultiTrueFalseAnswer(text) {
    const clean = text.trim();
    const compact = clean.replace(/[\s,;|/.-]/g, '');
    if (/^[ĐDS]{2,}$/i.test(compact) || /^[TF]{2,}$/i.test(compact)) {
        return [...compact].map(c => /[ĐDT]/i.test(c));
    }
    const values = clean.split(/[\s,;|/]+/).filter(Boolean);
    const word = /^(?:đúng|dung|true|sai|false)$/i;
    const truth = /^(?:đúng|dung|true|đ|d|t)$/i;
    if (values.length >= 2 && values.every(v => word.test(v))) return values.map(v => truth.test(v));
    const pairs = [...clean.matchAll(/(?:^|[\s,;|])([a-h])\s*[-.:)]\s*(đúng|dung|true|sai|false|[đdstf?])(?=$|[\s,;|.])/gi)];
    if (pairs.length < 2) return null;
    const result = [];
    for (const [, letter, value] of pairs) result[letterToIndex(letter)] = value === '?' ? null : truth.test(value);
    return Array.from(result, v => v ?? null);
}

/**
 * v3: Added "đáp án đúng" variant and end-anchor `$` so a partial match
 *     inside a longer sentence does not produce a spurious answer.
 */
const ANSWER_LINE_REGEX =
    /^(?:(?:đáp|dap)\s*(?:án|an)(?:\s*đúng)?|key|chọn|answer)\s*[:.]?\s*([A-Za-z](?:\s*[,/]\s*[A-Za-z])*)\s*[.]?(?:\s*(?:đúng|sai))?\s*$/i;

/** Returns a single index, an array of indices, an array of T/F booleans, or -1 if line is not an answer line. */
function parseAnswerLine(line) {
    const clean = line.trim();
    
    // 1. Try to parse as Multi-statement True/False answer by stripping prefix
    const prefixRegex = /^(?:(?:đáp|dap)\s*(?:án|an)(?:\s*đúng)?|key|chọn|answer)\s*[:.]?\s*(.*)$/i;
    const prefixMatch = clean.match(prefixRegex);
    if (prefixMatch) {
        const potentialTF = parseMultiTrueFalseAnswer(prefixMatch[1]);
        if (potentialTF) {
            return potentialTF;
        }
    }
    
    // 2. Fallback to standard parser
    const m = clean.match(ANSWER_LINE_REGEX);
    if (!m) return -1;
    const letters = m[1].split(/[\s,/]+/).map(l => l.trim()).filter(Boolean);
    const indices = letters.map(letterToIndex).filter(i => i >= 0);
    if (indices.length === 0) return -1;
    return indices.length === 1 ? indices[0] : indices;
}

// ─────────────────────────────────────────────
// True/False option detector
// ─────────────────────────────────────────────

const TRUE_FALSE_TEXTS = new Set([
    'đúng', 'sai', 'true', 'false', 'đ', 's', 'correct', 'incorrect',
]);

function isTrueFalseOptions(options) {
    const nonEmpty = options.filter(o => o && o.trim() !== '');
    if (nonEmpty.length < 2) return false;
    return nonEmpty.every(o => TRUE_FALSE_TEXTS.has(o.trim().toLowerCase()));
}

// ─────────────────────────────────────────────
// Determine question type for a parsed block
// ─────────────────────────────────────────────

function determineType(block) {
    const combined = block.content + ' ' + block.options.filter(Boolean).join(' ');
    const tag = block.structuredType || extractTypeTag(combined);
    if (tag) return tag;

    if (block.inferredType) return block.inferredType;
    const hasOptions = block.options.some(o => o && o.trim() !== '');
    if (!hasOptions) return 'essay';

    // If correctAnswer is an array of booleans, it's multi_true_false!
    if (Array.isArray(block.correctAnswer) && block.correctAnswer.length > 0 && block.correctAnswer.every(val => val === null || typeof val === 'boolean')) {
        return 'multi_true_false';
    }

    if (isTrueFalseOptions(block.options)) return 'true_false';

    if (Array.isArray(block.correctAnswer) && block.correctAnswer.length > 1)
        return 'multiple';

    return 'single';
}

// ─────────────────────────────────────────────
// Finalize a raw block into the output shape
// ─────────────────────────────────────────────

function finalizeBlock(block) {
    // Trim sparse array: drop trailing empty/undefined slots
    let lastValid = -1;
    for (let i = 0; i < block.options.length; i++) {
        if (block.options[i] !== undefined && block.options[i] !== '') lastValid = i;
    }
    block.options = Array.from({ length: lastValid + 1 }, (_, i) => block.options[i] ?? '');

    const type = determineType(block);
    const content = removeTypeTag(block.content.trim());
    let { correctAnswer } = block;

    if (type === 'essay') {
        correctAnswer = '';
    } else if (type === 'multi_true_false') {
        const key = correctAnswer;
        correctAnswer = block.options.map((_, idx) => typeof key?.[idx] === 'boolean' ? key[idx] : null);
    } else if (type === 'multiple') {
        if (!Array.isArray(correctAnswer)) correctAnswer = correctAnswer >= 0 ? [correctAnswer] : [];
        if (correctAnswer.some(i => !Number.isInteger(i) || i < 0 || i >= block.options.length)) correctAnswer = [];
    } else if (!Number.isInteger(correctAnswer) || correctAnswer < 0 || correctAnswer >= block.options.length) {
        correctAnswer = -1;
    }

    return {
        num: block.num,
        content: normalizeUnicodeToLatex(content),
        type,
        options: block.options.map(o => normalizeUnicodeToLatex(o)),
        correctAnswer,
    };
}

// ─────────────────────────────────────────────
// Short-answer and dropdown fields
// ─────────────────────────────────────────────
//
// Inside a [Loại: Điền] or [Loại: Chọn] question these labelled lines carry the key:
//   Đáp án: 4096 KB          (short answer; several accepted answers separated by | or ;)
//   Đơn vị: KB, MB, GB       (short answer: the units students pick from)
//   Sai số: 0,5   /  1%      (short answer: allowed difference)
//   Lựa chọn: 38h | 41h      (dropdown: the shared list, extra wrong choices included)
//   Đáp án: 38h | 41h        (dropdown: one key per row, in order, or "A: 38h, B: 41h")

const FIELD_LINE = /^((?:đáp|dap)\s*(?:án|an)(?:\s*đúng)?|answer|key|(?:các\s*|danh\s*sách\s*)?lựa\s*chọn|đơn\s*vị|sai\s*số|dung\s*sai)\s*[:：]\s*(.*)$/i;
const CHOICES_LABEL = /^\s*(?:các\s*|danh\s*sách\s*)?lựa\s*chọn\s*[:：]/i;
/** "DL=10 → 38h": an arrow separates a dropdown row from its key. */
const ROW_ARROW = /\s*(?:→|->|=>)\s*/g;
const LETTERED_KEY = /^[A-Za-z]\s*[-:.)→]\s*/;

/**
 * Where a row ends and its key starts. A key may itself hold arrows ("CBW → AL → AX" with the choice
 * "AL → AX"), so the first arrow followed by a known choice or answer wins; otherwise the last arrow.
 */
function splitRowArrow(plain, known) {
    const arrows = [...plain.matchAll(ROW_ARROW)];
    if (!arrows.length) return null;
    const at = arrows.find((m) => known.has(plain.slice(m.index + m[0].length).trim().toLowerCase())) || arrows[arrows.length - 1];
    return { rowEnd: at.index, key: plain.slice(at.index + at[0].length).trim() };
}

/** Field line of a short-answer/dropdown question → { field, value }, or null. */
function parseFieldLine(plain, kind) {
    const m = plain.trim().match(FIELD_LINE);
    if (!m) return null;
    const label = m[1].toLowerCase();
    const field = /lựa\s*chọn/.test(label) ? 'choices' : /đơn\s*vị/.test(label) ? 'units' : /sai/.test(label) ? 'tolerance' : 'answer';
    if (kind === 'dropdown' ? !['choices', 'answer'].includes(field) : field === 'choices') return null;
    return { field, value: m[2].trim() };
}

/**
 * "a | b | c", "a; b" or (when `commas`) "a, b" → trimmed items. Commas are opt-in because
 * "3,14" is a Vietnamese decimal. One trailing full stop is dropped ("Hà Nội." → "Hà Nội").
 */
function splitList(text, commas) {
    const t = String(text).trim().replace(/(?<!\.)\.$/, '');
    const sep = t.includes('|') ? '|' : t.includes(';') ? ';' : commas ? ',' : null;
    return (sep ? t.split(sep) : [t]).map((s) => s.trim()).filter(Boolean);
}

/** "4096 KB" → { value: '4096', unit: 'KB' }; "3,14" → { value: '3,14' }; text that is not a number → null. */
function splitNumberUnit(text) {
    const m = text.match(/^(.*?\d)\s*([^\d\s.,+-]\S*)?$/);
    return m && Number.isFinite(parseNumber(m[1])) ? { value: m[1].trim(), unit: m[2] } : null;
}

/**
 * Short-answer key from the field lines. Answers that are all numbers become a numeric key; a unit written
 * after the first answer is the right unit, chosen from "Đơn vị:" or, without that line, the only unit offered.
 */
function shortAnswerFields({ answers = [], units = [], tolerance }) {
    const numbers = answers.map(splitNumberUnit);
    if (!answers.length || numbers.some((n) => !n)) return { answerKind: 'text', acceptedAnswers: answers.length ? answers : [''] };
    const unit = numbers.find((n) => n.unit)?.unit;
    const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
    const list = [...units];
    if (unit && !list.some((u) => same(u, unit))) list.push(unit);
    const out = {
        answerKind: 'number',
        // An answer in another unit ("4 MB" next to "4096 KB") needs a conversion the teacher sets up in the editor.
        acceptedAnswers: numbers.filter((n) => !n.unit || same(n.unit, unit)).map((n) => n.value),
    };
    if (list.length) {
        out.units = list;
        const correct = list.findIndex((u) => same(u, unit));
        if (correct >= 0) out.correctUnit = correct;
    }
    const tol = String(tolerance ?? '').match(/^±?\s*(.*?\d)\s*(%)?$/);
    if (tol && Number.isFinite(parseNumber(tol[1]))) {
        out.tolerance = Math.abs(parseNumber(tol[1]));
        if (tol[2]) out.toleranceMode = 'percent';
    }
    return out;
}

/**
 * Dropdown rows, choices and key. Each row's key is the text after its arrow, else the matching item of the
 * "Đáp án:" line. Keys missing from "Lựa chọn:" are added to the list; rows without a key stay unset.
 */
function dropdownFields(rowsHtml, { choices = [], answer }) {
    const rows = [];
    const keys = [];
    const items = answer ? splitList(answer, true) : [];
    const lettered = items.length > 0 && items.every((it) => /^[A-Za-z]\s*[-:.)→]\s*\S/.test(it));
    const known = new Set([...choices, ...items.map((it) => (lettered ? it.replace(LETTERED_KEY, '') : it))].map((k) => k.trim().toLowerCase()));
    for (const html of rowsHtml) {
        const plain = linePlain(html ?? '');
        const m = splitRowArrow(plain, known);
        rows.push(m ? splitHtmlAt(html, m.rowEnd)[0] : html ?? '');
        keys.push(m && m.key ? m.key : null);
    }
    if (items.length) {
        items.forEach((it, i) => {
            const [row, text] = lettered ? [letterToIndex(it[0]), it.replace(LETTERED_KEY, '')] : [i, it];
            if (row >= 0 && row < keys.length && !keys[row]) keys[row] = text.trim();
        });
    }
    const list = [...choices];
    const indexOf = (key) => {
        let i = list.indexOf(key);
        if (i < 0) i = list.findIndex((c) => c.toLowerCase() === key.toLowerCase());
        if (i < 0) { list.push(key); i = list.length - 1; }
        return i;
    };
    const correctAnswer = keys.map((k) => (k ? indexOf(k) : null));
    return { rows, choices: list.length ? list : ['', ''], correctAnswer, scoringMethod: 'partial' };
}

// ─────────────────────────────────────────────
// HTML parser (rich HTML from docxExtractor / PDF)
// ─────────────────────────────────────────────
//
// The HTML pipeline keeps the formatting of every line: structure detection
// runs on the plain text of a line, while the stored content/options are the
// line's HTML with the "Câu 1." / "A." marker cut off.

const decodeEntities = decodeTextEntities;

const tokenizeHtml = (html) => html.match(/<[^>]*>|[^<]+/g) || [];

const tagInfo = (tok) => {
    const m = tok.match(/^<\s*(\/)?\s*([a-zA-Z0-9]+)/);
    if (!m) return null;
    return { name: m[2].toLowerCase(), closing: !!m[1], selfClosing: /\/\s*>$/.test(tok) };
};

const closersOf = (stack) => stack.slice().reverse().map((t) => `</${t.name}>`).join('');
const openersOf = (stack) => stack.map((t) => t.open).join('');

/** Plain text of one (already line-split) HTML fragment. */
function linePlain(html) {
    let out = '';
    for (const tok of tokenizeHtml(html)) if (tok[0] !== '<') out += decodeEntities(tok);
    return out;
}

/** Split rich HTML into lines at </p> and <br>, re-balancing inline tags across the cut. */
function splitIntoLines(html) {
    const lines = [];
    const stack = [];
    let cur = '';
    const flush = (reopen) => {
        const text = cur + closersOf(stack);
        if (/\[IMG:/.test(text) || linePlain(text).trim() !== '' || stack.some((t) => t.name === 'code' || t.name === 'pre')) lines.push(text);
        cur = reopen ? openersOf(stack) : '';
        if (!reopen) stack.length = 0;
    };
    for (const tok of tokenizeHtml(html)) {
        const info = tok[0] === '<' ? tagInfo(tok) : null;
        if (!info) {
            // Newlines inside explicit code are meaningful; surrounding HTML
            // source whitespace is not a line in the imported document.
            cur += tok;
            continue;
        }
        if (info.name === 'p' || info.name === 'div') { flush(false); continue; }
        if (info.name === 'br') { flush(true); continue; }
        if (info.closing) {
            let idx = -1;
            for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name === info.name) { idx = i; break; }
            if (idx >= 0) stack.splice(idx);
            cur += tok;
            continue;
        }
        if (!info.selfClosing) stack.push({ name: info.name, open: tok });
        cur += tok;
    }
    flush(false);
    return lines;
}

/** Split HTML after the first `n` plain-text characters; both halves stay well-formed. */
function splitHtmlAt(html, n) {
    const toks = tokenizeHtml(html);
    const stack = [];
    let head = '';
    let count = 0;
    let carry = '';
    let i = 0;
    while (i < toks.length) {
        const tok = toks[i];
        const info = tok[0] === '<' ? tagInfo(tok) : null;
        if (tok[0] === '<') {
            if (info?.closing) {
                for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name === info.name) { stack.splice(k); break; }
                head += tok; i++; continue;
            }
            if (count >= n) break;
            if (info && !info.selfClosing) stack.push({ name: info.name, open: tok });
            head += tok; i++; continue;
        }
        if (count >= n) break;
        const text = decodeEntities(tok);
        const room = n - count;
        if (text.length <= room) { head += tok; count += text.length; i++; continue; }
        head += escapeHtml(text.slice(0, room));
        carry = escapeHtml(text.slice(room));
        i++;
        break;
    }
    return [head + closersOf(stack), openersOf(stack) + carry + toks.slice(i).join('')];
}

/** Apply fn to every text node of the HTML that is not inside <code>/<pre>. fn returns text, or HTML when `fnReturnsHtml`. */
function mapTextOutsideCode(html, fn, fnReturnsHtml = false) {
    let codeDepth = 0;
    return tokenizeHtml(html).map((tok) => {
        if (tok[0] === '<') {
            const info = tagInfo(tok);
            if (info && (info.name === 'code' || info.name === 'pre')) codeDepth += info.closing ? -1 : 1;
            return tok;
        }
        if (codeDepth > 0) return tok;
        const out = fn(decodeEntities(tok));
        return fnReturnsHtml ? out : escapeHtml(out);
    }).join('');
}

/**
 * Does this option line carry an "answer mark"?
 *   • the option letter ("A") itself is bold/underlined/highlighted, or
 *   • the whole option text is bold/underlined/highlighted.
 * A single bold word inside an option no longer counts.
 */
function isMarkedOption(html, offset, markerLen, formats = ['b', 'strong', 'u', 'mark']) {
    const chars = [];
    let fmt = 0;
    for (const tok of tokenizeHtml(html)) {
        if (tok[0] === '<') {
            const info = tagInfo(tok);
            if (info && formats.includes(info.name) && !info.selfClosing) fmt += info.closing ? -1 : 1;
            continue;
        }
        for (const c of decodeEntities(tok)) chars.push({ c, f: fmt > 0 });
    }
    const letter = chars.slice(offset).find((x) => /\S/.test(x.c));
    if (letter?.f) return true;
    const rest = chars.slice(offset + markerLen).filter((x) => /\S/.test(x.c));
    return rest.length > 0 && rest.every((x) => x.f);
}

/**
 * Explanation / solution label at the start of a line:
 * "Giải thích:", "Lời giải:", "Lời giải chi tiết:", "Hướng dẫn giải:", "HDG:", "Giải:",
 * "Phân tích:", "Explanation:", "Solution:" (optionally in parentheses/brackets).
 */
const EXPLANATION_LABEL = /^[([]?\s*((?:lời\s*)?giải\s*thích(?:\s*chi\s*tiết)?|lời\s*giải(?:\s*chi\s*tiết)?|hướng\s*dẫn(?:\s*giải)?(?:\s*chi\s*tiết)?|hd\s*giải|hdg|giải|phân\s*tích|explanation|solution)\s*[)\]]?\s*[:：]\s*/i;
/** Same label somewhere after an answer on one line: "Đáp án: A. Giải thích: …" */
const EXPLANATION_INLINE = /^(.*?)(?:^|\s|[.;,–-])\s*(\(?\s*(?:(?:lời\s*)?giải\s*thích(?:\s*chi\s*tiết)?|lời\s*giải(?:\s*chi\s*tiết)?|hướng\s*dẫn(?:\s*giải)?|hd\s*giải|hdg|giải|explanation|solution)\s*\)?\s*[:：].*)$/i;

const EMBEDDED_ANSWER_REGEX = /^(.*?)(?:^|\s)((?:đáp|dap)\s*(?:án|an)(?:\s*đúng)?|key|chọn|answer)\s*[:.]?\s*(.*)$/i;

/**
 * Parse rich HTML into question objects. Content/options keep their inline
 * formatting (b, i, u, s, sub, sup, mark, code) and are sanitized.
 *
 * @param {string} html
 * @returns {Array<{num, content, type, options, correctAnswer, explanation?}>}
 */
export function parseQuestionsFromHtml(html, report) {
    if (!html?.trim()) return [];

    if(report?.bankRows && html.includes('<section data-bank-row=')){
        const questions=[];
        const parts=html.split(/(<section data-bank-row="\d+:[A-H-]">[\s\S]*?<\/section>)/g);
        for(const part of parts){
            const row=part.match(/^<section data-bank-row="(\d+):([A-H-])">([\s\S]*?)<!--end-stem-->([\s\S]*)<\/section>$/);
            if(!row){
                if(part.trim())questions.push(...parseQuestionsFromHtml(part,{}));
                continue;
            }
            const [,num,letter,stem,note]=row;
            const key=letter==='-'?-1:letter.charCodeAt(0)-65;
            const lines=stem.replace(/<\/?p>/gi,'').split(/<br\s*\/?>/gi);
            // Bank cells often come from two-column papers (A C B D). Only
            // accept bare letters if the last four lines form a complete set.
            const compact=lines.filter(s=>s.replace(/<[^>]+>/g,'').trim());
            const lastLine=compact.at(-1)||'';
            if(/^\s*C[.)]/.test(lastLine)&&!compact.some(line=>/^\s*D[.)]/.test(line))){
                const split=lastLine.split(/(?<=\.)\s*(?=D[.)]\s)|\s{2,}(?=D[.)]\s)/);
                if(split.length===2)compact.splice(-1,1,...split);
            }
            const tail=compact.slice(-4);
            const choices=tail.map(s=>s.match(/^\s*(?:<(?:b|u|strong|mark|i)>\s*)*([A-D])(?:\s*([.)：:])\s*|\s+)(?:<\/(?:b|u|strong|mark|i)>\s*)*(.+)$/));
            if(tail.length===4&&!choices[0]&&choices.slice(1).map(m=>m?.[1]).sort().join('')==='BCD'){
                const match=tail[0].match(/^(.+?(?:\s|[.?!:$]|\p{Ll}))A[.)：:]\s*(.+)$/u);
                if(match){
                    compact.splice(-4,1,match[1],'A. '+match[2]);
                    choices[0]=[null,'A','.',match[2]];
                }
            }
            const complete=choices.length===4&&choices.every(Boolean)&&choices.filter(m=>m[2]).length>=2&&
                new Set(choices.map(m=>m[1])).size===4;
            const groups=complete?[compact.slice(0,-4),...choices.sort((a,b)=>a[1].localeCompare(b[1])).map(m=>[m[3]])]:[[]];
            for(const line of complete?[]:lines){
                const label=String.fromCharCode(64+groups.length);
                const marker=new RegExp('^\\s*(?:<(?:b|u|strong|mark|i)>\\s*)*'+label+'\\s*[.)：:]\\s*(?:<\\/(?:b|u|strong|mark|i)>\\s*)*');
                if(groups.length<=8&&marker.test(line))groups.push([line.replace(marker,'')]);
                else groups.at(-1).push(line);
            }
            let q;
            if(groups.length>=3){
                const values=groups.map(g=>sanitizeRichHtml(normalizeKeepingImages(g.join('<br>').trim())));
                const content=values.shift().replace(/^Câu\s*\d+\.\s*/i,'');
                q={num:+num,content,type:'single',options:values,correctAnswer:key};
                if(!linePlain(content).trim()&&!content.includes('[IMG:')){
                    q.content='[Cần bổ sung hướng dẫn chung]';
                }
            }else{
                const parsed=parseQuestionsFromHtml(stem+(key<0?'':'\n<p>Đáp án: '+letter+'</p>'),{});
                q=parsed.length===1?parsed[0]:{type:'single',content:sanitizeRichHtml(stem),options:[],correctAnswer:-1};
                q.num=+num;
                if(q.type==='single'&&q.options?.length>key)q.correctAnswer=key;
                else q.keyConflict=true;
            }
            if(key<0||key>=q.options?.length)q.correctAnswer=-1;
            if(q.options?.some(s=>!linePlain(s).trim()&&!s.includes('[IMG:')))q.correctAnswer=-1;
            const explanation=normalizeExplanation(note);
            if(explanation)q.explanation=explanation;
            questions.push(q);
        }
        return questions;
    }
    // Keep binary payloads out of text, maths and option detection. Restore after
    // sanitizing only the original, tightly validated image tokens.
    const media = [];
    if (html.includes('[IMG: data:')) {
        let prefix = 'localImage';
        while (html.includes('[IMG: ' + prefix)) prefix += '_';
        html = html.replace(/\[IMG: data:image\/[\w+.-]+;base64,[a-zA-Z0-9+/=]+\]/g, image => {
            media.push(image);
            return '[IMG: ' + prefix + media.length + ']';
        });
        if (media.length) {
            const token = new RegExp('\\[IMG: ' + prefix + '(\\d+)\\]', 'g');
            const restore = s => s.replace(token, (m, n) => media[Number(n) - 1] || m);
            const questions = parseQuestionsFromHtml(html, report);
            for (const q of questions) {
                q.content = restore(q.content);
                q.options = q.options.map(restore);
                if (q.explanation) q.explanation = restore(q.explanation);
            }
            return questions;
        }
    }

    const papers=paperParts(html);
    if(papers.length){
        const parsed=papers.map(({code,html})=>parseQuestionsFromHtml(html,{variant:code}).map(q=>({...q,examCode:code})));
        if(parsed.every(rows=>rows.length))return parsed.flat();
    }

    // 1. Lines of {html, plain}; split embedded "… Đáp án: A" into two lines and
    //    "Đáp án: A. Giải thích: …" into answer line + explanation line.
    const lines = [];
    const pushLine = (lineHtml, plain) => {
        // "Lựa chọn: A, B, C" is a dropdown's choice list, not an answer introduced by "chọn".
        const m = !CHOICES_LABEL.test(plain) && plain.match(EMBEDDED_ANSWER_REGEX);
        if (m) {
            const cleanAfter = m[3].trim().replace(/[.\s]+$/, '');
            const isStandardAns = /^[A-Za-z](?:\s*[,/]\s*[A-Za-z])*(?:\s*(?:đúng|sai))?\s*$/i.test(cleanAfter);
            if (isStandardAns || parseMultiTrueFalseAnswer(cleanAfter) !== null) {
                if (m[1].trim()) {
                    const head = splitHtmlAt(lineHtml, m[1].length)[0];
                    lines.push({ html: head, plain: linePlain(head) });
                }
                const ansText = `${m[2]}: ${cleanAfter}`;
                lines.push({ html: escapeHtml(ansText), plain: ansText });
                return;
            }
        }
        lines.push({ html: lineHtml, plain });
    };
    const addLine = (rawHtml) => {
        if(!/<(?:pre|code)\b/i.test(rawHtml)){
            rawHtml=rawHtml
                .replace(/^(\s*(?:<[^>]+>\s*)*)(?:✓|✔|☑|✅|●|\[x\])\s*([A-H][.)])/iu,'$1*$2')
                .replace(/^(\s*[A-H][.)]\s+.+?)\s*(?:✓|✔|☑|✅)\s*$/u,'*$1');
        }
        let lineHtml = rawHtml;
        let plain = linePlain(rawHtml);
        let tail = null;
        const ex = !EXPLANATION_LABEL.test(plain.trim()) && plain.match(EXPLANATION_INLINE);
        if (ex && ex[1].trim()) {
            const headPlain = ex[1].replace(/[\s.;,–-]+$/, '');
            if (parseAnswerLine(headPlain) !== -1 || EMBEDDED_ANSWER_REGEX.test(headPlain)) {
                const [head, rest] = splitHtmlAt(lineHtml, plain.length - ex[2].length);
                tail = { html: rest, plain: linePlain(rest) };
                lineHtml = head;
                plain = linePlain(head);
            }
        }
        pushLine(lineHtml, plain);
        if (tail) lines.push(tail);
    };
    for (let rawHtml of splitIntoLines(html)) {
        if (!/<(?:pre|code)\b/i.test(rawHtml)) rawHtml=rawHtml.replace(/(^|\s)([Ⓐ-Ⓗⓐ-ⓗ])(?:[.)])?\s*/gu,
            (_,space,s)=>space+'*'+String.fromCharCode(65+s.codePointAt(0)-(s>='ⓐ'?0x24d0:0x24b6))+'. ');
        if (/<pre\b/.test(rawHtml)) {
            lines.push({ html: rawHtml, plain: linePlain(rawHtml) });
            continue;
        }
        if (!/[<$]/.test(rawHtml)
            && /^(?:\s*[A-D]\s+[-+−]?\d+(?:[.,]\d+)?){4}\s*$/.test(rawHtml))
            rawHtml=rawHtml.replace(/\b([A-D])\s+/g,'$1. ');
        // "A. 1 B. 2 C. 3 D. 4" (or a stem followed by its options) → one line per option
        const cuts = !/<code class="rt-block"/.test(rawHtml) && splitSameLineOptions(linePlain(rawHtml));
        if (!cuts) { addLine(rawHtml); continue; }
        const pieces = [];
        let rest = rawHtml;
        for (const at of cuts.slice().reverse()) {
            const [head, tailHtml] = splitHtmlAt(rest, at);
            pieces.unshift(tailHtml);
            rest = head;
        }
        [rest, ...pieces].filter((p) => linePlain(p).trim() || /\[IMG:/.test(p)).forEach(addLine);
    }

    // Only recover undelimited labels as a complete, ordered quartet.
    // Preserve inline HTML and never rewrite a stand-alone variable A or B.
    for (let i=1;i+3<lines.length;i++) {
        const group=lines.slice(i,i+4);
        if(!group.every(({plain,html},j)=>plain.trim()[0]==='ABCD'[j] &&
            /^[A-D](?:[.)])?(?:\s+\S|$)/.test(plain.trim()) && !/<(?:pre|code)\b/i.test(html)))continue;
        if(!group.some(l=>/^[A-D]\s+\S/.test(l.plain.trim())))continue;
        if(!lines.slice(Math.max(0,i-12),i).some(l=>parseQuestionStart(l.plain)||/[?？]$/.test(l.plain.trim())))continue;
        for(const line of group){
            if(!/^[A-D]\s/.test(line.plain.trim()))continue;
            const [label,body]=splitHtmlAt(line.html,line.plain.indexOf(line.plain.trim()[0])+1);
            line.html=label+'.'+body;
            line.plain=linePlain(line.html);
        }
        i+=3;
    }

    // Word and PDF can put an option marker in a separate run or line before
    // an image, equation or wrapped text. Do not consume the next question.
    for (let i = 0; i + 1 < lines.length; i++) {
        const label = lines[i], next = lines[i + 1];
        if (!/^[A-Ha-h][.)]$/.test(label.plain.trim()) || /<pre\b/.test(label.html)) continue;
        if (parseQuestionStart(next.plain) || parseOptionLine(next.plain) || parseAnswerLine(next.plain) !== -1 ||
            /^[A-Ha-h][.)]$/.test(next.plain.trim()) || isSectionHeading(next.plain) || EXPLANATION_LABEL.test(next.plain.trim())) continue;
        label.html += ' ' + next.html;
        label.plain = linePlain(label.html);
        lines.splice(i + 1, 1);
    }

    inferNumbers(lines,report||{});
    // Work on line numbers, before maths transformations can move table boundaries.
    const plainLines = lines.map(l => /<pre\b/.test(l.html) ? '' : l.plain.trim());
    let table = readVariants(plainLines,report) || readAnswerTable(plainLines);
    let solutionLines = [];
    // A numbered solution appendix repeats the original question numbers.
    // Only treat it as an appendix after a key table or an explicit end marker.
    const appendix = plainLines.findLastIndex(l => /^(?:lời giải|hướng dẫn giải|giải thích)(?: chi tiết)?\s*[:：]?$/i.test(l));
    if (appendix > 0 && plainLines.slice(appendix + 1).some(l => parseQuestionStart(l))) {
        const before = readVariants(plainLines.slice(0,appendix),report) || readAnswerTable(plainLines.slice(0, appendix));
        if (before.start < appendix) {
            table = before;
            solutionLines = lines.slice(appendix + 1);
        }
    }
    lines.splice(table.start);

    // 2b. Auto-detect source code in lines the file gave no hint for (TXT, pasted text,
    //     Word in a normal font). Question / option / answer lines are never code.
    const hasBlockCode = (h) => /<code class="rt-block"|<pre\b/.test(h);
    const codeFlags = detectCodeLines(
        lines.map((l) => l.plain),
        (i) => {
            const p = lines[i].plain;
            return /\[IMG:/.test(lines[i].html) || !!parseQuestionStart(p) || !!parseOptionLine(p) || parseAnswerLine(p) !== -1 || IS_ONLY_KEYS_REGEX.test(p) || FIELD_LINE.test(p.trim());
        },
        (i) => hasBlockCode(lines[i].html),
        (i) => !!parseQuestionStart(lines[i].plain), // "Đoạn code sau…" announces code for its own question only
    );
    lines.forEach((l, i) => {
        if (codeFlags[i] && !hasBlockCode(l.html)) l.html = `<code class="rt-block">${l.html}</code>`;
    });

    // 3. Build blocks
    const blocks = [];
    let cur = null;
    let lastOptionIndex = -1;
    let section = '';
    let sectionType = null;
    let passage = null;
    let groupIndex=0;
    let afterAnswer = false;
    let inExplanation = false; // after "Giải thích:" every following line belongs to the explanation

    const cutMarker = (line, consumedChars) => {
        const lead = line.plain.length - line.plain.replace(/^[\s\uFEFF]+/, '').length;
        return splitHtmlAt(line.html, lead + consumedChars)[1];
    };

    for (const line of lines) {
        const plain = line.plain;
        const trimmed = plain.replace(/^[\s\uFEFF]+/, '');
        const lead = plain.length - trimmed.length;

        // Keep explicitly shared reading material with each question, including
        // images, so shuffling cannot separate a question from its passage.
        const group = !hasBlockCode(line.html) && trimmed.match(/^câu hỏi chùm(?:\s+\d+)?\s*[.:]\s*/i);
        const sharedRange = !hasBlockCode(line.html) && /^(?:đọc|dựa|sử dụng|cho |xét |ngữ liệu|quan sát|căn cứ|theo |thông tin|bảng |hình |biểu đồ|read |questions? |refer to|use the|based on)/i.test(trimmed) &&
            trimmed.match(/(?:câu(?: hỏi)?|questions?)\s*(\d+)\s*(?:đến|tới|đến hết|to|through|[-–—])\s*(?:(?:câu(?: hỏi)?|question)\s*)?(\d+)/i);
        if (group || sharedRange) {
            if (cur) blocks.push(cur);
            cur = null;
            inExplanation = false;
            const first = group ? cutMarker(line, group[0].length) : line.html;
            passage = { html: linePlain(first).trim() ? [first] : [], end: sharedRange ? Number(sharedRange[2]) : null, group:++groupIndex };
            continue;
        }
        // "PHẦN II. TỰ LUẬN" between questions belongs to none of them
        if (isSectionHeading(plain) && !hasBlockCode(line.html)) {
            if (cur) blocks.push(cur);
            cur = null;
            section = sectionId(trimmed);
            passage = null;
            sectionType = /đúng\s*[-–/]*\s*sai/i.test(trimmed) ? 'multi_true_false'
                : /trả lời ngắn|điền (?:từ|đáp án)/i.test(trimmed) ? 'short_answer'
                : /tự luận/i.test(trimmed) ? 'essay' : null;
            inExplanation = false;
            continue;
        }
        let qStart = /<pre\b/.test(line.html) ? null : parseQuestionStart(plain);
        if (passage && !cur && !qStart) {
            passage.html.push(line.html);
            continue;
        }
        const named = !!qStart?.named;
        if (qStart && inExplanation && cur && !named && qStart.num !== cur.num + 1) qStart = null;
        // "1) s1 in s.  2) s2 in s." under a stem that has no options/answer yet is a list
        // of statements inside the question, not a new question: in a "Câu N." document,
        // or when the number does not continue the numbering.
        if (qStart && cur && !named && cur.options.length === 0 && cur.correctAnswer === -1
            && (cur.named || qStart.num !== cur.num + 1)) qStart = null;
        // Explicit code can contain "A. ...", "Answer: ..." or numbered lines.
        // These are source text, never exam structure.
        const explicitCode = /<pre\b/.test(line.html) || (hasBlockCode(line.html)
            && !qStart && !parseOptionLine(plain) && parseAnswerLine(plain) === -1);
        if (explicitCode) qStart = null;
        if (qStart) {
            if (cur) blocks.push(cur);
            if (passage && !cur) {
                const range = linePlain(passage.html.join(' ')).match(/(?:từ\s+)?câu\s*(\d+)\s*(?:đến|tới|[-–])\s*(?:câu\s*)?(\d+)/i);
                if (range) passage.end = Number(range[2]);
            }
            if (passage?.end && qStart.num > passage.end) passage = null;
            // content text is a suffix of the trimmed line
            const clean = trimmed.trimEnd();
            const rawTail = clean.slice(clean.length - qStart.content.length);
            const consumed = rawTail === qStart.content ? clean.length - qStart.content.length : 0;
            cur = {
                num: qStart.num,
                named,
                inferredNumber:line.inferredNumber,
                section,
                inferredType: sectionType,
                lowerLabels: 0,
                content: cutMarker(line, consumed),
                passage: passage?.html.join('<br>'),
                group:passage?.group,
                options: [],
                correctAnswer: -1,
                _marked: [],
                _emphasized: [],
                _colors: [],
                explanation: '',
                fields: { answers: [], units: [], tolerance: null, choices: [], answer: null },
            };
            lastOptionIndex = -1;
            afterAnswer = false;
            inExplanation = false;
            continue;
        }
        if (!cur) continue;

        if (explicitCode) {
            if (inExplanation || afterAnswer) cur.explanation += (cur.explanation ? '<br>' : '') + line.html;
            else if (lastOptionIndex >= 0) cur.options[lastOptionIndex] += '<br>' + line.html;
            else cur.content += '<br>' + line.html;
            continue;
        }

        const label = trimmed.match(EXPLANATION_LABEL) || trimmed.match(/^(?:lời giải|giải thích|hướng dẫn giải|giải thích chi tiết|solution)\s*$/i);
        if (label) {
            const body = cutMarker(line, label[0].length);
            if (linePlain(body).trim() || /\[IMG:/.test(body)) cur.explanation += (cur.explanation ? '<br>' : '') + body;
            inExplanation = true;
            lastOptionIndex = -1;
            continue;
        }

        // Key lines of a short-answer / dropdown question (the type comes from its [Loại: …] tag).
        let kind = extractTypeTag(linePlain(cur.content)) || cur.inferredType;
        if (!kind && !inExplanation && !cur.options.length && /^(?:(?:đáp|dap)\s*(?:án|an)|answer)\s*[:：]\s*\S/i.test(trimmed)) {
            kind = cur.inferredType = 'short_answer';
        }
        const fieldLine = (!inExplanation || !cur.fields.answers.length) && (kind === 'short_answer' || kind === 'dropdown') && parseFieldLine(plain, kind);
        if (fieldLine) {
            const f = cur.fields;
            if (fieldLine.field === 'answer') {
                if (kind === 'dropdown') f.answer = fieldLine.value;
                else f.answers.push(...splitList(fieldLine.value, false));
                afterAnswer = true;
            } else if (fieldLine.field === 'choices') f.choices.push(...splitList(fieldLine.value, true));
            else if (fieldLine.field === 'units') f.units.push(...splitList(fieldLine.value, true));
            else f.tolerance = fieldLine.value;
            lastOptionIndex = -1;
            continue;
        }

        const optLine = parseOptionLine(plain);
        if (optLine && inExplanation && cur.options[optLine.index] !== undefined) {
            // "A. sai vì …" inside a solution → explanation text, not a new option
            cur.explanation += (cur.explanation ? '<br>' : '') + line.html;
            continue;
        }
        if (optLine) {
            const clean = trimmed.trimEnd();
            const consumed = clean.length - optLine.text.length;
            let optHtml = cutMarker(line, consumed);
            // a one-line option that is clearly code (e.g. "A. x += 1;") → inline code
            // Dropdown rows such as "DL=10 → 38h" are prose, not code.
            if (kind !== 'dropdown' && !/<code\b/.test(optHtml) && looksLikeCode(optLine.text)) optHtml = `<code>${optHtml}</code>`;
            if (/^[a-h]\)/.test(trimmed)) cur.lowerLabels++;
            cur.options[optLine.index] = optHtml;
            const markerHtml = splitHtmlAt(line.html, lead + consumed)[0];
            cur._colors[optLine.index] = markerHtml.match(/data-option-color="([A-F0-9]{6})"/)?.[1] || '000000';
            if (optLine.starred) {
                cur._marked.push(optLine.index);
                cur._emphasized.push(optLine.index);
            } else if (isMarkedOption(line.html, lead, consumed)) {
                cur._marked.push(optLine.index);
                if (isMarkedOption(line.html, lead, consumed, ['u', 'mark'])) cur._emphasized.push(optLine.index);
            }
            lastOptionIndex = optLine.index;
            afterAnswer = false;
            continue;
        }

        const inlineAns = parseAnswerLine(plain);
        if (inlineAns !== -1) {
            cur.correctAnswer = inlineAns;
            lastOptionIndex = -1;
            afterAnswer = true;
            continue;
        }

        if (IS_ONLY_KEYS_REGEX.test(plain)) continue;

        if (inExplanation) {
            cur.explanation += (cur.explanation ? '<br>' : '') + line.html;
        } else if (lastOptionIndex >= 0 && cur.options[lastOptionIndex] !== undefined) {
            cur.options[lastOptionIndex] += '<br>' + line.html;
        } else if (cur.options.length === 0 && !(kind && afterAnswer)) {
            cur.content += '<br>' + line.html;
        } else if (afterAnswer) {
            cur.explanation += (cur.explanation ? '<br>' : '') + line.html;
        }
    }
    if (cur) blocks.push(cur);

    // Repeated numbers can only use a key whose section identifies one question.
    const counts = new Map();
    for (const b of blocks) {
        for (const id of [b.num, b.section + ':' + b.num]) counts.set(id, (counts.get(id) || 0) + 1);
    }
    if(report && table.keys.size){
        const unresolved=[...table.keys].filter(([id,value])=>value===null||counts.get(id)!==1).map(([id])=>id);
        if(unresolved.length){
            report.unmatchedKeys=unresolved;
            const message='Bảng đáp án có '+unresolved.length+' mục trùng, mâu thuẫn hoặc chưa khớp câu: '+unresolved.slice(0,20).join(', ')+'.';
            report.warning=[report.warning,message].filter(Boolean).join(' ');
        }
    }
    if (solutionLines.length) attachSolutions(solutionLines, blocks, counts);
    for (const b of blocks) {
        const id = b.section + ':' + b.num;
        const key = (counts.get(id) === 1 && table.keys.get(id)) || (counts.get(b.num) === 1 && table.keys.get(b.num));
        const count = b.options.length;
        const tag = extractTypeTag(linePlain(b.content));
        if (!tag && !b.inferredType && !key && b.correctAnswer === -1 && count === 4 && b.lowerLabels === count) b.inferredType = 'multi_true_false';
        const kind = tag || b.inferredType;
        if (key && kind === 'short_answer' && !b.fields.answers.length) b.fields.answers = splitList(key, false);
        if (key && count && b.correctAnswer === -1) b.correctAnswer = parseAnswerLine('Đáp án: ' + key);
        // Many Word templates bold every letter. Prefer a specific underline or highlight.
        const colors = new Set(b._colors.filter(c => c && c !== '000000'));
        const colored = colors.size === 1 ? b._colors.flatMap((c, i) => colors.has(c) ? [i] : []) : [];
        const marks = b._emphasized.length ? b._emphasized
            : colored.length && colored.length < count ? colored : b._marked;
        // A printed key can disagree with a marked letter. Report both sources
        // without silently changing the teacher's explicit answer.
        if (report && count && (kind === 'single' || !kind || kind === 'multiple')) {
            const selected = value => Array.isArray(value) ? [...value].sort().join(',') : String(value);
            const tableAnswer = key ? parseAnswerLine('Đáp án: ' + key) : -1;
            const fromMark = (b._emphasized.length || colored.length) && marks.length < count ? marks : [];
            if (b.correctAnswer !== -1 && ((tableAnswer !== -1 && selected(tableAnswer) !== selected(b.correctAnswer)) ||
                (fromMark.length && selected(fromMark) !== selected(b.correctAnswer)))) {
                (report.conflicts ??= []).push(b.num);
                b.keyConflict=true;
            }
        }
        if (b.correctAnswer !== -1 || !marks.length || marks.length >= count) continue;
        b.correctAnswer = kind === 'multi_true_false' ? b.options.map((_, i) => marks.includes(i))
            : marks.length === 1 ? marks[0] : marks;
    }

    return blocks
        .filter((b) => linePlain(b.content).trim() !== '' || /\[IMG:/.test(b.content))
        .map((b) => {
            const q=finalizeRichBlock(b);
            if (b.section) q.section=b.section;
            if (b.group) q.group='Đoạn '+b.group;
            if(report?.ocrKeyNumbers?.includes(q.num)&&q.correctAnswer!==-1)q.ocrKeyReview=true;
            if(report?.ocrChecks?.some(item=>item.num===q.num))q.ocrUncertain=true;
            if(b.inferredNumber)q.inferredNumber=true;
            if (b.keyConflict) q.keyConflict=true;
            return q;
        });
}

function attachSolutions(lines, blocks, counts) {
    const byId = new Map();
    for (const b of blocks) {
        for (const id of [b.num, b.section + ':' + b.num]) {
            if (counts.get(id) === 1) byId.set(id, b);
        }
    }
    let section = '';
    let current;
    for (const line of lines) {
        let body = line.html;
        const plain = line.plain.trim();
        if (isSectionHeading(plain)) {
            section = sectionId(plain);
            current = null;
            continue;
        }
        const q = parseQuestionStart(plain);
        if (q) {
            current = byId.get(section ? section + ':' + q.num : q.num);
            body = splitHtmlAt(line.html, line.plain.trimEnd().length - q.content.length)[1];
        }
        if (!current) continue;
        const text = linePlain(body).trim();
        if (!text) continue;
        const answer = parseAnswerLine(text);
        if (answer !== -1) {
            if (current.correctAnswer === -1) current.correctAnswer = answer;
            continue;
        }
        current.explanation += (current.explanation ? '<br>' : '') + body;
    }
}

/** normalizeMathNotations, but never touch embedded [IMG: data:…] payloads. */
function normalizeKeepingImages(text) {
    return text.split(/(\[IMG:[^\]]*\])/g).map((p, i) => (i % 2 ? p : normalizeMathNotations(p))).join('');
}

/** sqrt(4), math.sqrt(x) in prose → <code>…</code>, so neither import nor rendering turns them into √. */
function markCodeCalls(html) {
    return mapTextOutsideCode(html, (text) => text
        .split(/((?<![\w.])(?:[A-Za-z_]\w*\.)*sqrt\([^()\n]*\))/)
        .map((part, i) => (i % 2 ? `<code>${escapeHtml(part)}</code>` : escapeHtml(part)))
        .join(''), true);
}

// Keep spreadsheet cells and LaTeX arguments separate. Text like "B. ..." or "Câu 2." in a
// cell is content, never a reason to split or renumber another question.
export function parseStructuredQuestion({ content, options, key, explanation, type }, num) {
    const html = value => escapeHtml(value).replace(/\r?\n/g, '<br>');
    if (!type && !options.length) type = key ? 'short_answer' : 'essay';
    if (['essay', 'short_answer'].includes(type) && options.length) throw new Error('Câu điền hoặc tự luận không có cột phương án.');
    if (type === 'essay' && key) throw new Error('Hãy chuyển đáp án tự luận sang cột Lời giải.');
    const letters = /^[A-H]{2,}$/i.test(key) && type !== 'multi_true_false' ? [...key].join(',') : key;
    const answer = type === 'multi_true_false' ? parseMultiTrueFalseAnswer(key) : parseAnswerLine('Đáp án: ' + letters);
    return finalizeRichBlock({
        num, structuredType: type, content: html(content), options: options.map(html),
        correctAnswer: answer ?? -1, fields: { answers: splitList(key, false) }, explanation: html(explanation),
    });
}

function finalizeRichBlock(block) {
    const plainOf = (h) => linePlain(String(h ?? '').replace(/<br\s*\/?>/gi, ' '));
    const shadow = {
        ...block,
        content: plainOf(block.content),
        options: block.options.map((o) => (o === undefined ? undefined : plainOf(o))),
    };
    const base = finalizeBlock(shadow); // type, correctAnswer, option trimming
    // A question with code is about programming: sqrt(4) in its prose is a call, kept as inline code.
    const codeContext = [block.content, block.explanation, ...block.options].some((h) => /<code\b|<pre\b/.test(h || ''));
    const prepare = (h) => mapTextOutsideCode(
        codeContext ? markCodeCalls(String(h ?? '')) : String(h ?? ''),
        text => normalizeKeepingImages(text.replace(/@blanks(?:\((\d+)\))?/gi, (_, size) => '…'.repeat(Math.min(40, Number(size) || 1)))),
    );
    const toMath = (h) => sanitizeRichHtml(prepare(h));
    // A whole-option answer marker should not reveal the key to students.
    // Retain emphasis on individual words and styles common to all choices.
    const options = block.options.map(o => o || '');
    for (const tag of ['u', 'b', 'strong', 'mark']) {
        const full = options.map(o => o.includes('<' + tag + '>') && !linePlain(
            o.replace(new RegExp('<' + tag + '>[\\s\\S]*?</' + tag + '>', 'gi'), '')
        ).trim());
        if (!full.some(Boolean) || full.every(Boolean)) continue;
        for (let i = 0; i < options.length; i++) {
            const key = base.correctAnswer;
            const correct = Array.isArray(key) ? key[i] === true || key.includes(i) : key === i;
            if (full[i] && correct) options[i] = options[i].replace(new RegExp('</?' + tag + '>', 'gi'), '');
        }
    }
    const stem = removeTypeTag(prepare(block.content));
    const context=block.passage ? sanitizeRichHtml(prepare(block.passage)) : '';
    const content = sanitizeRichHtml(context ? context + '<br>' + stem : stem);
    const out = {
        ...(context&&content.startsWith(context+'<br>')?{sharedLines:context.split('<br>').length}:{}),
        num: base.num,
        type: base.type,
        correctAnswer: base.correctAnswer,
        content,
        options: base.options.map((_, i) => toMath(options[i])),
    };
    if (base.type === 'short_answer') {
        Object.assign(out, { options: [], ...shortAnswerFields(block.fields || {}) });
        delete out.correctAnswer;
    } else if (base.type === 'dropdown') {
        const { rows, ...rest } = dropdownFields(block.options.slice(0, base.options.length), block.fields || {});
        Object.assign(out, rest, { options: rows.map(toMath) });
    }
    const explanation = normalizeExplanation(toMath(block.explanation));
    if (explanation) out.explanation = explanation;
    return normalizeQuestion(out);
}
