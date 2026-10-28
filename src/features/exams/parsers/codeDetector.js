/**
 * Dolphin – source-code detector for exam text (compatibility layer).
 *
 * The decision itself lives in textKind.js, shared with the renderer; these are the
 * functions the parser and tests have always called.
 */

import { classifyLines, classifyText, scoreLine } from './textKind.js';

/** Score one plain-text line → { score, neutral }: neutral means braces/comment, code only next to code. */
export function scoreCodeLine(raw) {
    const s = scoreLine(raw);
    return { score: s.lock ? 0 : s.code, neutral: s.neutral };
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
