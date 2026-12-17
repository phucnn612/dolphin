import { plainTextToHtml, extractTxtToHtml } from './txtExtractor.js';
import { importProblem, profileFromFileName } from './inputProfile.js';
import { parseQuestionsFromHtml } from './questionParser.js';
import { ruleLines, partition } from '../utils/examStudio.js';
import { headerInfo } from './intake.js';
import { appendices } from './appendices.js';

const FILE_LIMIT = 20 * 1024 ** 2;
const BATCH_LIMIT = 60 * 1024 ** 2;
const BATCH_TYPES = /\.(docx|pdf|xlsx|tex|txt|md)$/i;

export async function expandFiles(files){
    if(files.length>30)throw Error('Chọn tối đa 30 tệp.');
    const result=[];
    let size=0;
    const add=file=>{
        if (!BATCH_TYPES.test(file.name))throw Error('Định dạng chưa hỗ trợ trong lô · '+file.name);
        size += file.size;
        if (result.length >= 30 || file.size > FILE_LIMIT || size > BATCH_LIMIT)throw Error('Giới hạn 30 tệp, 20 MB mỗi tệp và 60 MB cả lô.');
        result.push(file);
    };
    for(const file of files){
        if(!/\.zip$/i.test(file.name)){ add(file);continue; }
        if (file.size > FILE_LIMIT)throw Error('ZIP vượt 20 MB.');
        const {default:JSZip}=await import('jszip');
        const zip=await JSZip.loadAsync(file);
        for(const item of Object.values(zip.files)){
            if(item.dir||/(^|\/)(?:__MACOSX|[.~])/.test(item.name))continue;
            if (!BATCH_TYPES.test(item.name))throw Error('ZIP chứa tệp chưa hỗ trợ · '+item.name);
            const parts=[];
            let n=0;
            await new Promise((done,fail)=>{
                item.internalStream('uint8array').on('data',function(chunk){
                    n += chunk.length;
                    if (n > FILE_LIMIT || n + size > BATCH_LIMIT){this.pause();fail(Error('ZIP vượt giới hạn giải nén.'));return;}
                    parts.push(chunk);
                }).on('error',fail).on('end',done).resume();
            });
            add(new File(parts,item.name.split('/').pop()));
        }
    }
    if(!result.length)throw Error('Không có đề trong tệp nén.');
    return result;
}

export function validateFileSize(file) {
    if (!file.size) throw importProblem('empty');
    if (file.size > FILE_LIMIT) throw Error('File vượt 20 MB. Vui lòng chia nhỏ trước khi nhập.');
}

export async function readPdf(data, loadPdfjs, report, readPage) {
    const [lib, { extractPdfToHtml }] = await Promise.all([loadPdfjs(), import('./pdfExtractor.js')]);
    const pdf = await lib.getDocument({ data }).promise.catch(error => {
        throw error?.name === 'PasswordException' ? importProblem('pdf-encrypted') : error;
    });
    try {
        if (pdf.numPages > 200) throw Error('PDF vượt 200 trang. Vui lòng chia nhỏ trước khi nhập.');
        return await extractPdfToHtml(pdf, report, lib.OPS, readPage);
    } finally {
        await pdf.destroy();
    }
}

// Retain the source HTML and line positions for the single-file review panel.
async function extractSource(file, loadPdfjs, report, supplement = false) {
    validateFileSize(file);
    const ext = profileFromFileName(file.name);
    const data = await file.arrayBuffer();
    if (ext === 'docx') {
        const { extractDocxToHtml, UNDISPLAYABLE_IMAGE } = await import('./docxExtractor.js');
        return { ext, html: await extractDocxToHtml(data, report), undisplayable: UNDISPLAYABLE_IMAGE };
    }
    if (ext === 'pdf') return { ext, html: await readPdf(data, loadPdfjs, report) };
    if (ext === 'xlsx') {
        const { extractXlsxQuestions } = await import('./xlsxExtractor.js');
        if (supplement) report.answerRows = [];
        const rows = await extractXlsxQuestions(data, report);
        return supplement ? { ext, html: plainTextToHtml(rows.join('\n')) } : { ext, rows };
    }
    if (ext === 'tex') {
        if (supplement) throw importProblem('unsupported');
        const { extractTexQuestions } = await import('./texExtractor.js');
        return { ext, rows: extractTexQuestions(data, report) };
    }
    return { ext, html: extractTxtToHtml(data) };
}

function requireText(report) {
    if (report.profile?.scannedPages?.length) throw Error('Có trang cần OCR. Nhập riêng tệp này để đối chiếu.');
}

export async function readExam(file, loadPdfjs, { prefix, preferPreview, batch = false } = {}) {
    const report = { lines: [], preferPreview };
    const source = await extractSource(file, loadPdfjs, report);
    if (batch) requireText(report);
    const rows = source.rows ?? parseQuestionsFromHtml(ruleLines(partition(source.html, report), prefix), report);
    const meta=source.html&&!report.bankRows?headerInfo(source.html):{};
    const match=file.name.match(/(?:ma[_ -]?de|mã[_ -]?đề|code)[_ -]?(\d{2,6})\b/i);
    if(match&&!meta.examCode)meta.examCode=match[1];
    return { ...source, report, rows: Object.keys(meta).length?rows.map(q=>({...meta,...q})):rows };
}

export async function readSupplement(file, loadPdfjs) {
    const report = { lines: [] };
    const { html } = await extractSource(file, loadPdfjs, report, true);
    requireText(report);
    return appendices(html);
}

export async function readBatchFile(file, loadPdfjs, prefix) {
    const { rows, report } = await readExam(file, loadPdfjs, { prefix, batch: true });
    if (!rows.length || (report.variants && !report.variant)) throw Error('Cần nhập riêng để kiểm tra hoặc chọn mã đề.');
    const groupBatch = crypto.randomUUID();
    return rows.map(q => ({ ...q, groupBatch, sourceFile: file.name }));
}
