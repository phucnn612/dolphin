/**
 * Dolphin – PDF → rich HTML extractor (pdf.js text layer)
 * Groups text items into lines by baseline, keeps word spacing, and recovers
 * bold / italic / monospace from the embedded font names.
 *
 * Two-column pages are read column by column (left, then right), and a PDF with no
 * text layer at all (a scan) is reported as such instead of yielding zero questions.
 */
import { cleanMargins, threeColumns } from './pageLayout';
import { pdfSourceLine } from './documentLayout';
import { addPdfVisuals } from './pdfVisuals';
import { escapeHtml } from '@/shared/utils/richText';
import { importProblem, profilePdfPages } from './inputProfile';

const BOLD = /bold|black|heavy|semibold|demi/i;
const ITALIC = /italic|oblique/i;
const MONO = /(consolas|courier|mono|menlo|monaco|lucida console|code)/i;

async function loadFontNames(page) {
    // Fonts are only registered in commonObjs after the operator list is processed.
    try { return await page.getOperatorList(); } catch { /* best effort */ }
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
function findColumnGutter(items, pageWidth) {
    const text = items.filter((it) => !it.visual && it.str.trim());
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

// Full-width headings interrupt the reading order of independent columns.
// Two aligned columns of choices belonging to one stem are read by row.
function layoutBands(items,width){
    const headings=new Set(items.filter(it=>it.w>width*.48 && it.x<width*.45 && it.x+it.w>width*.55 &&
        /^(?:phần|part|section|hướng dẫn|đọc đoạn|bảng đáp án|lời giải|câu\s+\d+[.):])/i.test(it.str.trim())));
    if(!headings.size||headings.size>80)return [items];
    const bands=[];
    let current=[];
    for(const item of [...items].sort((a,b)=>b.y-a.y||a.x-b.x)){
        if(headings.has(item)&&current.length){bands.push(current);current=[];}
        current.push(item);
    }
    if(current.length)bands.push(current);
    return bands;
}
function arrangeBand(items,width,report,p){
    const gutter=findColumnGutter(items,width);
    let columns=threeColumns(items,width);
    let aligned=false;
    if(!columns&&gutter!==null){
        const left=items.filter(it=>it.x<gutter),right=items.filter(it=>it.x>=gutter);
        const anchor=/^(?:câu|bài|question)\s*\d+|^\d+[.)]\s/i;
        const labels=side=>side.filter(it=>/^[A-H][.)]\s/.test(it.str.trim()));
        const leftChoices=labels(left),rightChoices=labels(right);
        aligned=!right.some(it=>anchor.test(it.str.trim()))&&rightChoices.length>=2&&
            rightChoices.every(r=>leftChoices.some(l=>Math.abs(l.y-r.y)<l.size*.45));
        columns=aligned?[items]:[left,right];
    }
    columns??=[items];
    if(columns.length>1)(report.columns??={})[p]=Math.max(report.columns?.[p]||0,columns.length);
    const position=aligned||columns.length>1||items.some(it=>it.visual||it.fraction);
    return columns.flatMap((column,index)=>{
        joinScripts(column);
        if(position){
            column.sort((a,b)=>b.y-a.y||a.x-b.x);
            for(const it of column)it.eol=false;
        }
        return groupLines(column).map(line=>({...line,column:index}));
    });
}

// PDF stores superscripts and subscripts as smaller text on another baseline.
// Only attach a short adjacent glyph. A separate numbered line stays separate.
function joinScripts(items) {
    let base;
    for (const item of items) {
        if (!item.str.trim() || item.visual) continue;
        if (base && !base.visual && item.size < base.size * .9 && item.size >= base.size * .4 &&
            /^[\d+\-−a-z]{1,5}$/i.test(item.str) && /[\p{L}\d)]$/u.test(base.str)) {
            const gap = item.x - (base.x + base.w);
            const shift = (item.y - base.y) / base.size;
            if (Math.abs(gap) <= base.size * .28 && Math.abs(shift) >= .14 && Math.abs(shift) < .86) {
                item.script = shift > 0 ? 'sup' : 'sub';
                item.y = base.y;
                base.eol = false;
                continue;
            }
        }
        base = item;
    }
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
        if (it.underline) {
            const label = it.str.slice(0, it.underline);
            html += (text.length > it.str.length ? ' ' : '') + '<u>' + escapeHtml(label) + '</u>' +
                wrapItem(it.str.slice(it.underline), it.st, !allMono);
        } else if (it.markerColor) {
            html+=(text.length>it.str.length?' ':'')+'<span data-option-color="'+it.markerColor+'">'+escapeHtml(it.str.slice(0,2))+'</span>'+escapeHtml(it.str.slice(2));
        } else if (it.script) {
            html += '<' + it.script + '>' + escapeHtml(it.str) + '</' + it.script + '>';
        } else html += wrapItem(text, it.st, !allMono);
        prevEnd = it.x + it.w;
    }
    if (!html.replace(/<[^>]+>/g, '').trim()) return null;
    return allMono ? `<p><code class="rt-block">${html}</code></p>` : `<p>${html}</p>`;
}

/**
 * @param {object} pdf  a pdf.js document
 * @param {{ profile?: object }} [report]  receives the text profile (text pages, scanned pages)
 */
export async function extractPdfToHtml(pdf, report = {}, ops, readScanPage) {
    const paragraphs = [];
    const charsPerPage = [];

    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const operators = await loadFontNames(page);
        const content = await page.getTextContent();
        const viewport = page.getViewport?.({ scale: 1 });
        const width = viewport?.width;

        const items = [];
        for (const item of content.items) {
            if (typeof item.str !== 'string') continue;
            const px = item.transform?.[4] ?? 0, py = item.transform?.[5] ?? 0;
            const point = viewport?.convertToViewportPoint?.(px, py);
            items.push({
                str: item.str,
                x: point ? point[0] : px,
                y: point ? viewport.height - point[1] : py,
                w: item.width || 0,
                size: item.height || Math.abs(item.transform?.[3] || 10) || 10,
                st: fontStyle(page, item.fontName),
                eol: !!item.hasEOL,
            });
        }
        charsPerPage.push(items.reduce((n, it) => n + it.str.trim().length, 0));

        const textLayer=items.map(item=>item.str).join('');
        const noise=(textLayer.match(/[\uFFFD\uE000-\uF8FF]/g)||[]).length;
        const unreadable=noise>10 && noise>textLayer.length*.18;
        if(unreadable)charsPerPage[charsPerPage.length-1]=0;
        const scan=charsPerPage.at(-1)<20;
        (report.pageMethods??={})[p]=scan?(readScanPage?'OCR':'Cần OCR'):'Văn bản';
        if (scan && readScanPage) {
            try {
                const html = await readScanPage(page, p, pdf.numPages);
                if (html) {
                    const scanned=report.lines?.filter(row=>row.page===p) || [];
                    const lines=html.split('\n');
                    lines.forEach((value,i)=>paragraphs.push({html:value,source:scanned.length===lines.length?scanned[i]:null}));
                }
            } finally { page.cleanup?.(); }
            continue;
        }
        if (charsPerPage.at(-1) >= 20) await addPdfVisuals(page, viewport, items, operators, ops, report);
        const lines=layoutBands(items,width).flatMap(band=>arrangeBand(band,width,report,p));
        for (const ln of lines) {
            const html = lineHtml(ln);
            if (html) {
                const source=viewport?.height ? pdfSourceLine(ln,p,viewport,ln.column) : null;
                paragraphs.push({html,source});
            }
        }
        page.cleanup?.();
    }

    const profile = profilePdfPages(charsPerPage);
    report.profile = profile;
    if (profile.kind === 'pdf-scan' && !readScanPage) throw importProblem('pdf-scan', { profile });
    const cleaned=cleanMargins(paragraphs,pdf.numPages,report);
    let lastNumber;
    const kept=cleaned.filter(({source})=>{
        const text=source?.text.trim() || '';
        const match=text.match(/^(?:câu|question|bài)\s*(\d+)\b/i);
        if(!match)return true;
        const continuation=/^\s*(?:[.):]\s*)?\(?\s*(?:tiếp theo|tiếp|continued)\s*\)?[.:]?\s*$/i.test(text.slice(match[0].length));
        if(continuation && lastNumber===match[1] && source.top<.22 && source.page>1)return false;
        lastNumber=match[1];
        return true;
    });
    if (report.lines) report.lines=kept.map(row=>row.source).filter(Boolean);
    return kept.map(row=>row.html).join('\n');
}
