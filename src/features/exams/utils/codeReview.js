/**
 * Dolphin – what the import preview tells the teacher about code and maths in a question,
 * and the one-click switch when the importer guessed wrong.
 *
 * Works on the stored HTML strings (no DOM), so the same helpers run in tests.
 */
import { classifyText } from '../parsers/textKind.js';
import { decodeTextEntities, escapeHtml } from '@/shared/utils/richText';

const CODE_BLOCK = /<code class="rt-block">([\s\S]*?)<\/code>|<pre>([\s\S]*?)<\/pre>/g;

/** Plain lines of the HTML outside code blocks and inline code. */
function proseLines(html) {
    return String(html ?? '')
        .replace(CODE_BLOCK, '<br>')
        .replace(/<code>[\s\S]*?<\/code>/g, ' ')
        .split(/<br\s*\/?>|<\/p>|\n/)
        .map((l) => decodeTextEntities(l.replace(/<[^>]+>/g, '')).trim())
        .filter((l) => l && !/^\[IMG:/.test(l));
}

/**
 * { code, math, ambiguous } for one question: whether it holds code / maths, and the lines
 * outside code that read as either ("x = x + 1") – shown as "cần xem lại" in the preview.
 */
export function reviewQuestionKinds(q) {
    const fields = [q?.content, q?.explanation, ...(Array.isArray(q?.options) ? q.options : [])].filter((f) => typeof f === 'string');
    const code = fields.some((f) => /<code\b|<pre\b/.test(f));
    const lines = fields.flatMap(proseLines);
    const kinds = lines.map((l) => classifyText(l).kind);
    return {
        code,
        math: fields.some((f) => /\$[^$]+\$/.test(f)) || kinds.includes('math'),
        ambiguous: lines.filter((_, i) => kinds[i] === 'ambiguous'),
    };
}

/** True when the stem holds a code block that `stemToText` can unwrap. */
export const stemHasCode = (html) => /<code class="rt-block">|<pre>/.test(String(html ?? ''));

/** Code blocks in the stem → ordinary lines (the importer took maths or prose for code). */
export function stemToText(html) {
    return String(html ?? '').replace(CODE_BLOCK, (m, a, b) => (a ?? b).split('\n').join('<br>'));
}

/**
 * ASCII lines of the stem after its first line → one code block (the importer missed a listing).
 * The first line is the question itself; Vietnamese lines, pictures and existing code stay as they are.
 */
export function stemToCode(html) {
    const parts = String(html ?? '').split(/<br\s*\/?>/);
    const isText = (part, i) => {
        if (i === 0 || /<code\b|<pre\b|\[IMG:/.test(part)) return true;
        const plain = decodeTextEntities(part.replace(/<[^>]+>/g, '')).trim();
        return !plain || !/^[\x20-\x7E\t]+$/.test(plain);
    };
    const out = [];
    let block = [];
    const flush = () => {
        if (block.length) out.push(`<code class="rt-block">${block.map((p) => escapeHtml(decodeTextEntities(p.replace(/<[^>]+>/g, '')))).join('\n')}</code>`);
        block = [];
    };
    parts.forEach((part, i) => {
        if (isText(part, i)) { flush(); out.push(part); } else block.push(part);
    });
    flush();
    return out.join('<br>');
}
