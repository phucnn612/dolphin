/**
 * Dolphin – PDF → rich HTML extractor (pdf.js text layer)
 * Groups text items into lines by baseline, keeps word spacing, and recovers
 * bold / italic / monospace from the embedded font names.
 *
 * Two-column pages are read column by column (left, then right), and a PDF with no
 * text layer at all (a scan) is reported as such instead of yielding zero questions.
 */
import { escapeHtml } from '@/shared/utils/richText';
import { importProblem, profilePdfPages } from './inputProfile';

const BOLD = /bold|black|heavy|semibold|demi/i;
const ITALIC = /italic|oblique/i;
const MONO = /(consolas|courier|mono|menlo|monaco|lucida console|code)/i;

async function loadFontNames(page) {
    // Fonts are only registered in commonObjs after the operator list is processed.
    try { await page.getOperatorList(); } catch { /* best effort */ }
}

const fontStyle = (page, fontName) => {
    let name = '';
    try {
        if (page.commonObjs.has(fontName)) name = page.commonObjs.get(fontName)?.name || '';
    } catch { /* not loaded */ }
    return { b: BOLD.test(name), i: ITALIC.test(name), mono: MONO.test(name) };
};

const wrapItem = (text, st, withCode) => {
    let out = escapeHtml(text);
    if (!out.trim()) return out;
    if (st.i) out = `<i>${out}</i>`;
    if (st.b) out = `<b>${out}</b>`;
    if (withCode && st.mono) out = `<code>${out}</code>`;
    return out;
};

/**
 * The x of an empty vertical gutter between two columns, or null for a one-column page.
 * The gutter lies in the middle 30–70 % of the page, almost no text crosses it (a full-width
 * title may), and each side holds at least a fifth of the text.
 */
export function findColumnGutter(items, pageWidth) {
    const text = items.filter((it) => it.str.trim());
    if (text.length < 8 || !(pageWidth > 0)) return null;
    const BINS = 60;
    const cover = new Array(BINS).fill(0);
    for (const it of text) {
        const a = Math.max(0, Math.floor((it.x / pageWidth) * BINS));
        const b = Math.min(BINS - 1, Math.floor(((it.x + Math.max(it.w, 1)) / pageWidth) * BINS));
        for (let k = a; k <= b; k++) cover[k]++;
    }
    const limit = Math.max(1, Math.floor(text.length * 0.02));
    const first = cover.findIndex((c) => c > limit);
    const last = BINS - 1 - [...cover].reverse().findIndex((c) => c > limit);
    let best = null;
    for (let k = Math.floor(BINS * 0.3); k <= Math.ceil(BINS * 0.7); k++) {
        if (cover[k] > limit) continue;
        let end = k;
        while (end + 1 < BINS && cover[end + 1] <= limit) end++;
        // a page margin is not a gutter: text must lie on both sides
        if (k > first && end < last && (!best || end - k > best.end - best.start)) best = { start: k, end };
        k = end;
    }
    if (!best) return null;
    const gutter = (((best.start + best.end + 1) / 2) / BINS) * pageWidth;
    const chars = (side) => text.filter((it) => (side ? it.x >= gutter : it.x + it.w <= gutter)).reduce((n, it) => n + it.str.length, 0);
    const total = text.reduce((n, it) => n + it.str.length, 0);
    return chars(false) >= total * 0.2 && chars(true) >= total * 0.2 ? gutter : null;
}

/** Visual lines from items in stream order: a new line when the baseline moves or the item ends one. */
function groupLines(items) {
    const lines = [];
    let line = null;
    for (const it of items) {
        if (!line || Math.abs(it.y - line.y) > it.size * 0.5) {
            line = { y: it.y, items: [] };
            lines.push(line);
        }
        line.items.push(it);
        if (it.eol) line = null;
    }
    return lines;
}

function lineHtml(ln) {
    const items = ln.items.filter((it) => it.str !== '');
    if (items.length === 0) return null;
    items.sort((a, b) => a.x - b.x);
    const allMono = items.every((it) => !it.str.trim() || it.st.mono);
    let html = '';
    let prevEnd = null;
    for (const it of items) {
        let text = it.str;
        if (prevEnd !== null && it.x - prevEnd > it.size * 0.15 && !/^\s/.test(text) && !/\s$/.test(html.replace(/<[^>]+>/g, ''))) {
            text = ' ' + text;
        }
        html += wrapItem(text, it.st, !allMono);
        prevEnd = it.x + it.w;
    }
    if (!html.replace(/<[^>]+>/g, '').trim()) return null;
    return allMono ? `<p><code class="rt-block">${html}</code></p>` : `<p>${html}</p>`;
}

/**
 * @param {object} pdf  a pdf.js document
 * @param {{ profile?: object }} [report]  receives the text profile (text pages, scanned pages)
 */
export async function extractPdfToHtml(pdf, report = {}) {
    const paragraphs = [];
    const charsPerPage = [];

    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        await loadFontNames(page);
        const content = await page.getTextContent();
        const width = page.getViewport?.({ scale: 1 })?.width;

        const items = [];
        for (const item of content.items) {
            if (typeof item.str !== 'string') continue;
            items.push({
                str: item.str,
                x: item.transform?.[4] ?? 0,
                y: item.transform?.[5] ?? 0,
                w: item.width || 0,
                size: item.height || Math.abs(item.transform?.[3] || 10) || 10,
                st: fontStyle(page, item.fontName),
                eol: !!item.hasEOL,
            });
        }
        charsPerPage.push(items.reduce((n, it) => n + it.str.trim().length, 0));

        // Two columns: the left column top to bottom, then the right one.
        const gutter = findColumnGutter(items, width);
        let lines;
        if (gutter === null) lines = groupLines(items);
        else {
            const byPosition = (list) => list.slice().sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.size, b.size) * 0.5 ? b.y - a.y : a.x - b.x));
            const left = items.filter((it) => it.x < gutter);
            const right = items.filter((it) => it.x >= gutter);
            lines = [...groupLines(byPosition(left).map((it) => ({ ...it, eol: false }))), ...groupLines(byPosition(right).map((it) => ({ ...it, eol: false })))];
        }
        for (const ln of lines) {
            const html = lineHtml(ln);
            if (html) paragraphs.push(html);
        }
    }

    const profile = profilePdfPages(charsPerPage);
    report.profile = profile;
    if (profile.kind === 'pdf-scan') throw importProblem('pdf-scan', { profile });
    return paragraphs.join('\n');
}
