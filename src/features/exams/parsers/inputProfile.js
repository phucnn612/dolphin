/**
 * Dolphin – what kind of document the teacher gave us, and what to tell them when it
 * cannot be read: a message they can act on instead of "no questions found".
 */

const MESSAGES = {
    'pdf-scan': 'PDF này là ảnh scan, chưa có lớp văn bản nên không đọc được chữ. Bấm "Đọc trên máy" để nhận chữ hoặc chọn "Trích xuất bằng AI".',
    'pdf-encrypted': 'PDF này được đặt mật khẩu. Hãy mở bằng trình đọc PDF, lưu bản không mật khẩu rồi nhập lại.',
    'doc-legacy': 'File .doc (Word 97–2003) không đọc trực tiếp được. Hãy mở trong Word và chọn File → Save As → Word Document (.docx), rồi nhập lại.',
    empty: 'File không có nội dung văn bản.',
    'xlsx-invalid': 'Không đọc được bảng tính. Hãy lưu lại dưới dạng .xlsx không đặt mật khẩu.',
    'xlsx-columns': 'Không thấy bảng câu hỏi. Hãy dùng file Excel mẫu với các cột Câu hỏi, A, B, C, D và Đáp án.',
    unsupported: 'Định dạng file không được hỗ trợ. Vui lòng sử dụng .docx, .xlsx, .pdf, .tex, .txt hoặc .md',
    'no-questions': 'Không tìm thấy câu hỏi nào. Mỗi câu cần bắt đầu bằng "Câu 1.", "Bài 1:", "1." … và phương án "A." "B." …',
};

/** An import error with a code the page can react to (e.g. offer AI extraction for 'pdf-scan'). */
export function importProblem(code, extra = {}) {
    return Object.assign(new Error(MESSAGES[code] || MESSAGES.unsupported), { code: `import/${code}`, ...extra });
}

export const isImportProblem = (error, code) => error?.code === `import/${code}`;

/** File extension → the extractor that reads it, or an import problem. */
export function profileFromFileName(name) {
    const ext = String(name ?? '').split('.').pop().toLowerCase();
    if (['docx', 'xlsx', 'pdf', 'tex', 'txt', 'md'].includes(ext)) return ext === 'md' ? 'txt' : ext;
    if (ext === 'doc') throw importProblem('doc-legacy');
    throw importProblem('unsupported');
}

/**
 * Text coverage of a PDF from the characters found on each page.
 * A page with fewer than 20 characters has no usable text layer (a scanned image).
 * @param {number[]} charsPerPage
 * @returns {{ kind: 'pdf-text'|'pdf-scan', textPages: number, totalPages: number, scannedPages: number[] }}
 */
export function profilePdfPages(charsPerPage) {
    const scannedPages = charsPerPage.map((n, i) => (n < 20 ? i + 1 : 0)).filter(Boolean);
    const textPages = charsPerPage.length - scannedPages.length;
    return { kind: textPages === 0 ? 'pdf-scan' : 'pdf-text', textPages, totalPages: charsPerPage.length, scannedPages };
}
