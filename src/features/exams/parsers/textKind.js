/**
 * Dolphin – decides what a piece of exam text is: source code, maths or prose.
 *
 * The importer and the renderer share this one decision, so a line is never code in
 * one place and maths in the other (the old split let `my_list` become `$my_list$` on
 * import while the detector still called the same line prose).
 *
 * Evidence, never a guess:
 *   • maths is strong with a caret, √, $…$, a LaTeX command, a unicode maths symbol,
 *     a function notation or a unit – and maths outranks weak code signals;
 *   • code is strong with a statement terminator, a keyword, a code-only operator, an
 *     indexing/call statement, or a name only a program writes (snake_case, obj.method);
 *   • a bare assignment (`x = 10`) counts only inside a listing: under a stem that
 *     announces one, or next to a line that already is code;
 *   • what stays unclear is `ambiguous`, so the preview can ask the teacher.
 */

import { looksLikeCodeFragment } from '../../../shared/utils/richText.js';
import { isPythonLike } from '../../../shared/utils/highlightCode.js';

const VIETNAMESE = /[À-ÃÈ-ÊÌÍÒ-ÕÙÚÝà-ãè-êìíò-õùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;

/** Standard maths functions: `sin(x)` is maths, while `f()` / `f(x)` may be a call. */
const MATH_FUNCS = /^(sin|cos|tan|cot|sec|csc|log|ln|lg|exp|sqrt|lim|max|min|abs|arcsin|arccos|arctan|det|mod)$/i;

/** A stem that announces a program listing: the assignments below it are code. */
const CODE_CONTEXT_HINT = /(?:đoạn\s*(?:mã|code|lệnh|chương\s*trình)|chương\s*trình\s*(?:sau|dưới|này)|hàm\s+(?:sau|trên)|thủ\s+tục\s+sau|sau\s+khi\s+(?:thực\s+hiện|chạy)|khi\s+chạy|chạy\s+(?:đoạn|chương\s+trình|hàm)|in\s+ra|ngôn\s*ngữ\s*lập\s*trình|lập\s*trình|thuật\s*toán|mã\s*giả)/i;

const CODE_START = new RegExp([
    '#\\s*(include|define|import|pragma)\\b', 'import\\s+[\\w.{*]', 'from\\s+[\\w.]+\\s+import\\b', 'using\\s+(namespace|System)\\b', 'package\\s+\\w',
    'def\\s+\\w+\\s*\\(', 'class\\s+\\w+', '(public|private|protected|static|final|abstract)\\s', 'void\\s+\\w', '(unsigned\\s+)?(int|long|short|float|double|char|bool|boolean|byte)\\s+\\*?\\w',
    '(string|String)\\s+\\w', '(var|let|const|auto)\\s+\\w', 'function\\s*\\w*\\s*\\(', 'return\\b', 'for\\s*\\(', 'for\\s+\\w+\\s+in\\s', 'for\\s+\\w+\\s*:=',
    'while\\s*\\(', 'while\\s+.+(:|\\bdo)$', 'if\\s*\\(', 'if\\s+.+(:|\\bthen)$', 'elif\\s', 'else\\b', 'switch\\s*\\(', 'case\\s+.+:', 'try\\s*[:{]?$', 'catch\\s*\\(', 'except\\b',
    'print\\s*\\(', 'printf\\s*\\(', 'scanf\\s*\\(', 'puts\\s*\\(', 'cout\\s*<<', 'cin\\s*>>', 'System\\.', 'console\\.', 'Console\\.',
    'begin\\b', 'end\\s*[;.]?$', 'program\\s+\\w', 'uses\\s+\\w', '(procedure|function)\\s+\\w+', 'writeln', 'readln', 'write\\s*\\(', 'read\\s*\\(',
    '(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\\s', '<\\?php', '^\\?>$', '<\\/?[a-z][\\w-]*(\\s[^>]*)?>', '\\$\\w+\\s*=',
    // x86 assembly: mov ax, bx / int 21h / push bp
    '(mov|lea|push|pop|jmp|je|jne|jz|jnz|cmp|inc|dec|xor|shl|shr)\\s+(\\[|[re]?[abcd][xlh]\\b|[re]?[sd]i\\b|[re]?[sb]p\\b|\\w+\\s*,)', 'int\\s+[0-9a-f]+h\\b',
].map((p) => `(?:${p})`).join('|'));

/** Maths a program never writes outside a string: x², √, ∑, ≤, π, \frac, …  */
const MATH_SYMBOL = /[√∛∜∑∏∫∞±∓≤≥≠≈≡∈∉⊂⊃⊆⊇∪∩∀∃∂∇⇒⇔⇐→←↔×÷·°′″αβγδεζηθλμνξπρστφχψωΔΣΩΦΨΓΛΘΠ⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉½⅓⅔¼¾]/;
const LATEX_COMMAND = /\\(?:frac|sqrt|int|sum|lim|vec|overline|left|right|alpha|beta|pi|theta|infty|cdot|times|leq|geq|neq|in|log|sin|cos)\b/;
/** km/h, m/s², 5 cm, 3 kg: a physical unit after a number. */
const UNIT = /\d\s*(?:km\/h|m\/s|cm|mm|km|kg|mol|kWh|Hz|ml|lít|°C)\b/i;

/** Strip string literals and comments so their content (often Vietnamese) does not veto a code line. */
function stripLiteralsAndComments(line) {
    let code = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
    // HTML element: its text content (<a href="…">Trang chủ</a>) is not code to judge.
    if (/^<[A-Za-z!/?]/.test(code) && />$/.test(code)) code = code.replace(/>[^<>]*</g, '><');
    // Pascal comments { … } and (* … *)
    if (/:=|\b(?:begin|end|then|do|writeln|readln)\b/i.test(code)) code = code.replace(/\{[^{}]*\}|\(\*.*?\*\)/g, ' ');
    // In Python `//` is floor division (x //= 2), only `#` starts a comment.
    if (isPythonLike(code)) return code.replace(/#.*$/, ' ');
    return code
        .replace(/\/\*.*?\*\//g, ' ')
        .replace(/(\/\/|--\s|#(?!\s*(include|define|import|pragma)\b)).*$/, ' ');
}

const isCommentOnly = (line) => /^\s*(\/\/|#(?!\s*(include|define|import|pragma)\b)|\/\*|\*\s|--\s|\(\*)/.test(line)
    || /^\{[^{}]*\}$/.test(line.trim()); // Pascal { comment }

/** A name only a program writes: my_list, total_sum (maths writes x_1, a_n, log_2). */
const SNAKE_NAME = /\b[A-Za-z]{2,}\w*_[A-Za-z]\w+\b|\b[A-Za-z]\w*_[A-Za-z]{2,}\w*\b/;

/**
 * Evidence for one plain-text line.
 * @returns {{ code: number, math: number, strong: boolean, contextual: boolean, neutral: boolean, lock: null|'prose'|'math', evidence: string[] }}
 *   strong     – a signal only code has (keyword, `;`, `++`, `a[i] =`, `f()`, snake_case …)
 *   contextual – a statement maths can also write (`x = 10`, `x = x + 1`): code only inside a listing
 *   neutral    – braces or a comment: code only next to code
 *   lock       – Vietnamese or $…$ outside strings: never code
 */
function scoreLine(raw) {
    const line = String(raw ?? '').replace(/\u00A0/g, ' ');
    const trimmed = line.trim();
    const out = { code: 0, math: 0, strong: false, contextual: false, neutral: false, lock: null, evidence: [] };
    const add = (kind, n, why) => { out[kind] += n; out.evidence.push(why); };
    if (!trimmed) return out;
    if (/^[{}()[\];,]+$/.test(trimmed) || /^end[;.]?$/i.test(trimmed) || trimmed === '?>') {
        out.code = 1; out.neutral = true; out.evidence.push('braces');
        return out;
    }
    if (isCommentOnly(trimmed)) { out.neutral = true; out.evidence.push('comment'); return out; }
    // An embedded picture: base64 is full of + / = and would otherwise read as operators.
    if (/\[IMG:/.test(trimmed)) { out.lock = 'prose'; return out; }

    const code = stripLiteralsAndComments(trimmed);
    if (/\$[^$]+\$/.test(code)) { out.lock = 'math'; out.math = 3; out.evidence.push('$…$'); return out; }
    if (VIETNAMESE.test(code)) { out.lock = 'prose'; out.evidence.push('vietnamese'); return out; }

    // ── maths ──
    if (/[A-Za-z0-9)\]}]\s*\^\s*[-A-Za-z0-9({]/.test(code) && !/\^=/.test(code)) add('math', 2, 'caret');
    if (MATH_SYMBOL.test(code)) add('math', 2, 'math symbol');
    if (LATEX_COMMAND.test(code)) add('math', 2, 'latex');
    if (/\b(?:lim|log|ln|sin|cos|tan|cot)\s*_?\s*[\w({]/.test(code) && !/\.\s*(?:log|sin|cos|tan)\b/.test(code)) add('math', 1, 'math function');
    if (/\b[a-zA-Z]_\d\b|\b[a-zA-Z]_[a-z]\b/.test(code) && !SNAKE_NAME.test(code)) add('math', 1, 'subscript');
    if (/^[a-zA-Z]\s*\(\s*[a-zA-Z]\s*\)\s*=/.test(code)) add('math', 1, 'f(x) =');
    if (UNIT.test(code)) add('math', 1, 'unit');
    // A = {1, 2, 3}: a capital letter names a set in maths
    if (/^[A-Z]\s*=\s*\{[^{}]*\}$/.test(code) && !/["']/.test(code)) add('math', 2, 'set');
    // D = [0, 5], (a; b): an interval; A(1; 2): a point (Vietnamese maths separates with ;)
    const interval = /^[A-Z]\s*=\s*[[(]\s*[^,;[\]()]+[,;][^,;[\]()]+[\])]$/.test(code);
    if (interval) add('math', 2, 'interval');
    if (/^[A-Z]\s*\(\s*-?[\w.,]+\s*;\s*-?[\w.,]+(?:\s*;\s*-?[\w.,]+)?\s*\)/.test(code)) add('math', 2, 'point');

    // ── code ──
    const strong = (n, why) => { add('code', n, why); out.strong = true; };
    if (CODE_START.test(code)) strong(2, 'keyword');
    if (/[;{]\s*$|^\s*}|\)\s*:\s*$/.test(code)) strong(1, 'statement end');
    // x += 1, i++, a == b, p && q exist only in code; ->, =>, << also appear in prose arrows.
    if (/\+\+|[-+*/%]=|==|&&|\|\|/.test(code)) strong(2, 'code operator');
    else if (/:=/.test(code)) strong(2, ':=');
    else if (/(!=|--(?!\s)|->|=>|::|<<|>>)/.test(code)) add('code', 1, 'operator');
    // my_list[0] = 5, x[i] = a[i] + 1, s = s[-1]: indexing exists only in code
    if (/[A-Za-z_]\w*\s*\[[^\]]*\]/.test(code) && /[=(]/.test(code)) strong(1, 'indexing');
    if (SNAKE_NAME.test(code) && /[=(]/.test(code)) strong(1, 'snake_case');
    // Literal/string/container assignments are stronger evidence than a bare equality such as x = 2.
    if (/^[A-Za-z_]\w*\s*=\s*(?:["'`]|\[)/.test(trimmed) && !interval) strong(1, 'literal assignment');
    else if (/^[a-z_]\w*\s*=\s*\{/.test(trimmed) && !out.math) strong(1, 'container assignment');
    const assign = code.match(/^([A-Za-z_]\w*)(\[[^\]]*\])?\s*=(?!=)\s*(\S.*)$/);
    if (assign) {
        add('code', 1, 'assignment');
        out.contextual = true;
        // x = x * 2 - 3: a variable updated from itself is a statement, not an equation
        if (new RegExp(`\\b${assign[1]}\\b`).test(assign[3])) add('code', 1, 'self update');
        // p = q = 3, a = b; c = d
        if (/^[A-Za-z_]\w*\s*=(?!=)/.test(assign[3]) || /;\s*[A-Za-z_]\w*\s*=/.test(code)) add('code', 1, 'chained');
        // S = pi * r^2: an explicit * between names is how a program multiplies
        if (/[A-Za-z_]\w*\s*\*\s*[A-Za-z_]/.test(assign[3]) && !/\*\*/.test(assign[3])) add('code', 1, 'explicit *');
    }
    // Python-only operators: x //= 2, a // b, 3**2
    if (/\/\/|\*\*/.test(code) && isPythonLike(code)) strong(1, 'python operator');
    const calls = [...code.matchAll(/\b([A-Za-z_]\w+)\s*\(/g)].map((m) => m[1]).filter((n) => !MATH_FUNCS.test(n) && !/^[a-z]+_\d+$/i.test(n));
    if (calls.length > 0) add('code', 1, 'call');
    // A line that is only a call statement: f(), obj.run(x), stack.pop();
    // (maths writes f(x), never f() or a.b(x)). Single-letter names count here too.
    const stmt = code.match(/^([A-Za-z_][\w.]*)\s*\((.*)\)\s*;?$/);
    if (stmt) {
        if (!calls.length && !MATH_FUNCS.test(stmt[1])) add('code', 1, 'call statement');
        if (!stmt[2].trim() || stmt[1].includes('.') || /;$/.test(code)) strong(1, 'call statement');
    } else if (/\b[A-Za-z_]\w*\.[A-Za-z_]\w*\s*\(/.test(code)) strong(1, 'method call'); // math.sqrt(4)
    if (out.code > 0 && /^(\t| {2,})/.test(line)) add('code', 1, 'indent');
    return out;
}

/**
 * The kind of one line on its own (`inListing`: under a stem announcing code or next to code).
 * @returns {'code'|'math'|'prose'|'ambiguous'}
 */
function kindOf(s, inListing) {
    if (s.lock === 'math') return 'math';
    if (s.lock === 'prose') return 'prose';
    if (s.neutral) return inListing ? 'code' : 'prose';
    // Hard rule: maths without a code-only signal is maths, whatever else the line has.
    if (s.math > 0 && !s.strong) {
        if (s.code >= 2 && s.contextual) return inListing ? 'code' : 'ambiguous';
        return 'math';
    }
    if (s.strong && s.code >= 2 && s.code > s.math) return 'code';
    if (s.contextual) {
        if (inListing) return 'code';
        // x = x + 1, total = total + 1, p = q = 3: a statement or a recurrence – ask
        if (s.code >= 2) return 'ambiguous';
        return 'math'; // x = 2, v = s/t
    }
    if (s.code >= 2) return 'code';
    if (s.math > 0) return 'math';
    return s.code > 0 ? 'ambiguous' : 'prose';
}

/**
 * Classify one snippet. Multi-line text is code when its lines are (as a listing).
 * @param {string} text
 * @param {{ inListing?: boolean }} [ctx]
 */
export function classifyText(text, ctx = {}) {
    const lines = String(text ?? '').split('\n').filter((l) => l.trim());
    if (lines.length > 1) {
        const kinds = classifyLines(lines, { context: ctx.inListing });
        const count = (k) => kinds.filter((x) => x === k).length;
        const kind = count('code') > lines.length / 2 ? 'code' : count('math') ? 'math' : count('ambiguous') ? 'ambiguous' : 'prose';
        return { kind, kinds };
    }
    const s = scoreLine(lines[0] ?? '');
    return { kind: kindOf(s, !!ctx.inListing), code: s.code, math: s.math, evidence: s.evidence };
}

/** True when the line is code by itself – used by the renderer to keep maths conversion away from it. */
export function isCodeLine(text) {
    return kindOf(scoreLine(text), false) === 'code';
}

/**
 * Classify lines of one document.
 * @param {string[]} plains
 * @param {object} [opts]
 * @param {(i:number)=>boolean} [opts.skip]     never code (question/option/answer lines); still read for context
 * @param {(i:number)=>boolean} [opts.known]    already code from the file itself (monospace font, fences)
 * @param {(i:number)=>boolean} [opts.boundary] a new question starts here: the listing context resets
 * @param {boolean} [opts.context]              the text sits under a stem that announces code
 * @returns {Array<'code'|'math'|'prose'|'ambiguous'>}
 */
function classifyLines(plains, { skip = () => false, known = () => false, boundary = () => false, context = false } = {}) {
    const scores = plains.map((p) => scoreLine(p));
    const skipped = plains.map((_, i) => skip(i));
    // A stem announcing a listing ("Đoạn code sau in ra gì?") puts the lines below it in code context.
    let ctx = !!context;
    const inContext = plains.map((p, i) => {
        if (boundary(i)) ctx = !!context;
        if (CODE_CONTEXT_HINT.test(p)) ctx = true;
        return ctx;
    });
    const kinds = scores.map((s, i) => (skipped[i] ? 'prose' : known(i) ? 'code' : kindOf(s, false)));
    const isCode = kinds.map((k, i) => !skipped[i] && (k === 'code' || known(i)));
    // In a listing context, bare statements are code once some line of it is code – or when
    // the stem announced code and the line is a statement (x = 10 under "Sau khi thực hiện").
    for (let i = 0; i < plains.length; i++) {
        if (isCode[i] || skipped[i] || !inContext[i]) continue;
        const s = scores[i];
        if (s.lock) continue;
        if (kindOf(s, true) === 'code' && (s.contextual || s.strong || s.code >= 2)) isCode[i] = true;
    }
    // Grow blocks: weak lines (1 signal), statements, braces and comments join an adjacent code line.
    // A line with real maths evidence (caret, √, a unit) stays maths unless it also has a code-only signal.
    let changed = true;
    while (changed) {
        changed = false;
        for (let i = 0; i < scores.length; i++) {
            if (isCode[i] || skipped[i]) continue;
            const s = scores[i];
            if (s.lock || (s.math > 0 && !s.strong)) continue;
            const weak = s.code >= 1 || s.neutral || /^(\t| {2,})\S/.test(plains[i]);
            if (!weak) continue;
            if (isCode[i - 1] || isCode[i + 1]) { isCode[i] = true; changed = true; }
        }
    }
    // Bridge: up to 3 short statement lines sandwiched between code belong to the listing.
    for (let i = 0; i < plains.length; i++) {
        if (isCode[i] || !isCode[i - 1]) continue;
        let j = i;
        while (j < plains.length && j - i < 3 && !isCode[j] && !skipped[j] && looksLikeCodeFragment(plains[j])) j++;
        if (j > i && isCode[j]) for (let k = i; k < j; k++) isCode[k] = true;
    }
    return kinds.map((k, i) => (isCode[i] ? 'code' : skipped[i] ? 'prose' : k));
}

/**
 * Decide which lines (array of plain strings) are code.
 * @param {string[]} plains
 * @param {(i:number)=>boolean} [skip] lines that must never be code (question/option/answer lines)
 * @param {(i:number)=>boolean} [known] lines already marked as code by the source file
 * @param {(i:number)=>boolean} [boundary] a new question starts here (resets the "listing below" context)
 * @returns {boolean[]}
 */
export function detectCodeLines(plains, skip = () => false, known = () => false, boundary = () => false) {
    return classifyLines(plains, { skip, known, boundary }).map((k) => k === 'code');
}

/** Single snippet (e.g. one option) – code only with strong evidence. */
export function looksLikeCode(text) {
    return classifyText(text).kind === 'code';
}
