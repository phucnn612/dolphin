import JSZip from 'jszip';
import { importProblem } from './inputProfile';
import { parseStructuredQuestion } from './questionParser';

const nodes = (element, name) => Array.from(element.getElementsByTagNameNS('*', name));
const text = element => nodes(element, 't').map(t => t.textContent).join('');
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();

function column(label) {
    const name = fold(label);
    if (/^(?:cau hoi|noi dung(?: cau hoi)?|question|question text)$/.test(name)) return 'content';
    if (/^(?:dap an(?: dung)?|cau tra loi dung|answer|correct answer|key)$/.test(name)) return 'key';
    if (/^(?:giai thich|loi giai|explanation|solution)$/.test(name)) return 'explanation';
    if (/^(?:loai(?: cau hoi)?|dang cau hoi|type)$/.test(name)) return 'type';
    const option = name.match(/^(?:(?:phuong an|lua chon|dap an|option|answer)\s*)?([a-h]|[1-8])[.)]?$/);
    if (option) return Number(option[1]) ? Number(option[1]) - 1 : option[1].charCodeAt(0) - 97;
}

function questionType(label) {
    const name = fold(label);
    if (!name) return null;
    if (/^(?:dung\s*[/–-]?\s*sai|true.false|multi_true_false)$/.test(name)) return 'multi_true_false';
    if (/^(?:dien|dien tu|dien dap an|tra loi ngan|short.answer)$/.test(name)) return 'short_answer';
    if (/^(?:tu luan|essay)$/.test(name)) return 'essay';
    if (/^(?:chon nhieu|nhieu dap an|multiple)$/.test(name)) return 'multiple';
    if (/^(?:trac nghiem|chon mot|mot dap an|single)$/.test(name)) return 'single';
    throw new Error('Loại câu hỏi chưa được hỗ trợ.');
}

// Limit the total XML actually decompressed, including files with inaccurate ZIP sizes.
function xmlReader(zip) {
    let remaining = 24 * 1024 * 1024;
    return async path => {
        const entry = zip.file(path);
        if (!entry) throw importProblem('xlsx-invalid');
        const xml = await new Promise((resolve, reject) => {
            const chunks = [];
            const stream = entry.internalStream('uint8array');
            stream.on('data', chunk => {
                remaining -= chunk.length;
                if (remaining < 0) {
                    stream.pause();
                    reject(new Error('Bảng tính quá lớn. Hãy chia nhỏ file Excel rồi nhập lại.'));
                } else chunks.push(chunk);
            }).on('error', reject).on('end', () => resolve(new Blob(chunks).text())).resume();
        });
        if (/<!DOCTYPE/i.test(xml)) throw importProblem('xlsx-invalid');
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (!doc?.documentElement || nodes(doc, 'parsererror').length) throw importProblem('xlsx-invalid');
        return doc;
    };
}

function cellValue(cell, strings) {
    const type = cell.getAttribute('t');
    const v = nodes(cell, 'v')[0]?.textContent ?? '';
    if (type === 'e' || (!v && nodes(cell, 'f').length)) throw new Error('Hãy thay ô lỗi hoặc công thức chưa tính bằng giá trị.');
    if (type === 'inlineStr') return text(cell);
    if (type !== 's') return v;
    if (!/^\d+$/.test(v) || strings[v] === undefined) throw importProblem('xlsx-invalid');
    return strings[v];
}

export async function extractXlsxQuestions(data, report = {}) {
    const zip = await JSZip.loadAsync(data).catch(() => { throw importProblem('xlsx-invalid'); });
    const read = xmlReader(zip);
    const book = await read('xl/workbook.xml');
    const rels = nodes(await read('xl/_rels/workbook.xml.rels'), 'Relationship');
    const strings = zip.file('xl/sharedStrings.xml') ? nodes(await read('xl/sharedStrings.xml'), 'si').map(text) : [];
    const questions = [];
    const skipped = [];
    for (const sheet of nodes(book, 'sheet')) {
        if (/hidden/i.test(sheet.getAttribute('state'))) continue;
        const name = sheet.getAttribute('name');
        const rel = rels.find(r => r.getAttribute('Id') === sheet.getAttribute('r:id'));
        const path = rel?.getAttribute('Target')?.replace(/^\/?xl\//, '');
        if (!/^worksheets\/[^/]+\.xml$/i.test(path)) { skipped.push(name); continue; }
        const doc = await read('xl/' + path);
        let columns;
        for (const row of nodes(doc, 'row')) {
            const values = new Map();
            try {
                for (const c of nodes(row, 'c')) {
                    const col = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
                    if (!col || (columns && !columns.has(col))) continue;
                    const v = cellValue(c, strings).trim();
                    if (v) values.set(col, v);
                }
                if (!values.size) continue;
                if (report.answerRows) {
                    if (report.answerRows.length>=3000) throw Error('Bảng đáp án vượt 3000 dòng.');
                    report.answerRows.push([...values.values()].join(' | '));
                    continue;
                }
                if (!columns) {
                    const found = new Map([...values].map(([k, v]) => [k, column(v)]).filter(([, field]) => field !== undefined));
                    const fields = new Set(found.values());
                    if (!fields.has('content') || (!fields.has('key') && !fields.has(0) && !fields.has('type'))) continue;
                    if (fields.size !== found.size) throw new Error('Có cột bị trùng tên.');
                    columns = found;
                    continue;
                }
                const item = { options: [], type: '', key: '', explanation: '' };
                for (const [col, v] of values) {
                    const field = columns.get(col);
                    if (typeof field === 'number') item.options[field] = v;
                    else item[field] = v;
                }
                if (!item.content) throw new Error('Thiếu nội dung câu hỏi.');
                item.type = questionType(item.type);
                if (questions.length >= 500) throw new Error('Mỗi đề chỉ được có tối đa 500 câu.');
                questions.push(parseStructuredQuestion(item, questions.length + 1));
            } catch (error) {
                throw new Error('Trang “' + name + '”, dòng ' + row.getAttribute('r') + '. ' + error.message, { cause: error });
            }
        }
        if (!columns) skipped.push(name);
    }
    if (report.answerRows) return report.answerRows;
    if (!questions.length) throw importProblem('xlsx-columns');
    if (skipped.length) report.warning = 'Đã bỏ qua trang không có bảng câu hỏi phù hợp. ' + skipped.join(', ');
    return questions;
}
