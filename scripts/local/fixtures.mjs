// Test data for the local Firebase Emulator only. Never used with a real project.
import { deflateSync } from 'node:zlib';
import { VARIANT_SAMPLES } from '../../functions/samples/variantSamples.js';

/** Emulator-only accounts. The password exists only in this file and in the emulator. */
export const LOCAL_PASSWORD = 'Dolphin-Local-Only-2026';
export const ACCOUNTS = [
  { key: 'teacher', uid: 'local-teacher', email: 'teacher@dolphin.test', displayName: 'Giáo viên Thử nghiệm', shortId: '9000', role: 'teacher' },
  { key: 'student1', uid: 'local-student-1', email: 'student1@dolphin.test', displayName: 'Nguyễn Văn An', shortId: '9001', role: 'student' },
  { key: 'student2', uid: 'local-student-2', email: 'student2@dolphin.test', displayName: 'Trần Thị Bình', shortId: '9002', role: 'student' },
];

const single = (content, options, correctAnswer) => ({ type: 'single', content, options, correctAnswer });
const numeric = (content, value, tolerance = 0) => ({ type: 'short_answer', answerKind: 'number', content, acceptedAnswers: [String(value)], tolerance });

/** Giải tích 2: 20 questions mixing choices, numeric answers, multiple choice and one essay. */
export const CALCULUS_2 = [
  single('Tính tích phân kép $\\int_0^1\\int_0^2(x+y)\\,dy\\,dx$.', ['1', '2', '3', '4'], 2),
  numeric('Cho $f(x,y)=x^2y+3y$. Tính $f_x(2,1)$.', 4),
  single('Tổng của chuỗi $\\sum_{n=1}^{\\infty} 2^{-n}$ bằng', ['$1/2$', '1', '2', 'Chuỗi phân kỳ'], 1),
  single('Gradient của $f(x,y)=x^2+y^2$ tại $(1,-2)$ là', ['$(2,-4)$', '$(1,-2)$', '$(2,4)$', '$(-2,4)$'], 0),
  single('Với $D: x^2+y^2\\le 4$, tính $\\iint_D 1\\,dx\\,dy$.', ['$\\pi$', '$2\\pi$', '$8\\pi$', '$4\\pi$'], 3),
  { type: 'multiple', content: 'Chọn các chuỗi hội tụ tuyệt đối (tổng từ $n=1$).', options: ['$\\sum 1/n$', '$\\sum 1/n^2$', '$\\sum (-1)^n/n$', '$\\sum 3^{-n}$'], correctAnswer: [1, 3] },
  numeric('Thể tích khối lập phương $[0,2]^3$ tính bằng tích phân ba lớp là bao nhiêu?', 8),
  single('Với $C$ là đường tròn đơn vị ngược chiều kim đồng hồ, $\\oint_C(-y\\,dx+x\\,dy)$ bằng', ['0', '$\\pi$', '$2\\pi$', '$-2\\pi$'], 2),
  single('Giới hạn của $\\dfrac{x^2-y^2}{x^2+y^2}$ khi $(x,y)\\to(0,0)$', ['Bằng 0', 'Bằng 1', 'Bằng -1', 'Không tồn tại'], 3),
  single('Tích phân suy rộng $\\int_0^{\\infty} x e^{-x}\\,dx$ bằng', ['1', '0', '2', 'Phân kỳ'], 0),
  single('Bán kính hội tụ của $\\sum_{n\\ge0} \\dfrac{x^n}{3^n}$ là', ['1', '3', '$1/3$', '$\\infty$'], 1),
  single('Điểm dừng của $f(x,y)=x^2+y^2-2x$ là', ['$(1,0)$', '$(0,1)$', '$(0,0)$', '$(-1,0)$'], 0),
  numeric('Cho $z=e^{xy}$. Tính $z_y(0,5)$.', 0),
  single('Jacobian của phép đổi biến sang tọa độ cực bằng', ['1', '$r$', '$r^2$', '$\\sin\\theta$'], 1),
  single('Chuỗi $\\sum \\dfrac{1}{n^p}$ hội tụ khi', ['$p\\ge 1$', '$p>1$', '$p<1$', 'Mọi $p$'], 1),
  single('Đạo hàm theo hướng của $f=xy$ tại $(1,1)$ theo $\\vec u=(1,0)$ là', ['0', '1', '2', '$\\sqrt2$'], 1),
  single('Phương trình $y\'\'+y=0$ có nghiệm tổng quát', ['$C_1e^x+C_2e^{-x}$', '$C_1\\cos x+C_2\\sin x$', '$C_1+C_2x$', '$Ce^{x}$'], 1),
  single('Trong định lý Green, $\\oint_C P\\,dx+Q\\,dy$ bằng', ['$\\iint_D (Q_x-P_y)\\,dA$', '$\\iint_D (P_x-Q_y)\\,dA$', '$\\iint_D (P_y+Q_x)\\,dA$', '0'], 0),
  single('Khai triển Maclaurin của $e^x$ có hệ số của $x^3$ là', ['$1/3$', '$1/6$', '$1/2$', '$3$'], 1),
  { type: 'essay', content: 'Trình bày ngắn gọn cách đổi thứ tự lấy tích phân trong $\\int_0^1\\int_x^1 f(x,y)\\,dy\\,dx$.' },
];

/** Understanding checks: approved, placed right after their main questions. */
export const CHECKED_EXAM = [
  single('Đạo hàm của $f(x)=x^3\\ln x$ là', ['$3x^2\\ln x + x^2$', '$3x^2\\ln x$', '$x^2$', '$3x\\ln x$'], 0),
  { type: 'single', content: 'Quy tắc nào được dùng ở câu trước?', options: ['Quy tắc đạo hàm của tích', 'Quy tắc dây chuyền', 'Quy tắc L\'Hôpital'], correctAnswer: 0, check: 'formula', checkApproved: true },
  numeric('Tính $\\int_0^2 3x^2\\,dx$.', 8),
  { type: 'short_answer', answerKind: 'number', content: 'Nguyên hàm $F(x)$ của $3x^2$ (không kể hằng số) tại $x=2$ bằng bao nhiêu?', acceptedAnswers: ['8'], check: 'intermediate', checkApproved: true },
  { type: 'essay', content: 'Giải thích ngắn: vì sao có thể bỏ qua hằng số $C$ khi tính tích phân xác định?', check: 'explain', checkApproved: true },
  single('Giới hạn $\\lim_{x\\to0}\\dfrac{\\sin 3x}{x}$ bằng', ['0', '1', '3', '$\\infty$'], 2),
  { type: 'single', content: 'Vì sao phương án "1" không đúng?', options: ['Vì quên hệ số 3 của $\\sin 3x \\sim 3x$', 'Vì giới hạn không tồn tại', 'Vì mẫu bằng 0'], correctAnswer: 0, check: 'why_wrong', checkApproved: true },
  single('Bước tiếp theo khi giải $y\'=2y$ bằng tách biến là', ['$\\dfrac{dy}{y}=2\\,dx$', '$dy=2\\,dx$', '$y=2x$'], 0),
];

export const VARIANT_EXAM = VARIANT_SAMPLES;
export const LEVEL1_EXAM = [single('Cấp 1 · Câu hồi quy: $1+1=$', ['1', '2', '3'], 1), numeric('Cấp 1 · Nhập $2\\cdot 3$.', 6)];

// --- Original paper pages: small PNGs drawn in code (5×7 font), so no image files are needed. ---
const FONT = {
  A: '01110100011000111111100011000110001', B: '11110100011111010001100011000111110', C: '01110100011000010000100001000101110',
  D: '11100100101000110001100011001011100', E: '11111100001111010000100001000011111', G: '01110100011000010111100011000101111',
  H: '10001100011111110001100011000110001', I: '01110001000010000100001000010001110', N: '10001110011010110011100011000110001',
  O: '01110100011000110001100011000101110', R: '11110100011111010100100101000110001', S: '01111100000111000001000011000111110',
  T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110', ' ': '00000000000000000000000000000000000',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100110010001000011111',
  3: '11110000010111000001000011000111110', 4: '00010001100101011111000100001000010', 5: '11111100001111000001000011000111110',
  6: '01110100001111010001100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
  9: '01110100011000101111000010000101110', '.': '00000000000000000000000000000001100', ':': '00000011000110000000011000110000000',
};
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
};

/** A greyscale PNG page with the given lines of text (uppercase ASCII, digits). */
export function pagePng(lines, width = 600, height = 800) {
  const pixels = Buffer.alloc((width + 1) * height, 255);
  const plot = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) pixels[y * (width + 1) + 1 + x] = 30; };
  lines.forEach((line, row) => {
    const scale = row === 0 ? 5 : 3, top = 40 + row * 70;
    [...line.toUpperCase()].forEach((ch, i) => {
      const glyph = FONT[ch] || FONT[' '];
      for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy * 5 + gx] === '1') for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) plot(40 + i * 6 * scale + gx * scale + sx, top + gy * scale + sy);
      }
    });
  });
  for (let y = 0; y < height; y++) pixels[y * (width + 1)] = 0; // filter type: none
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 0;
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

export const PAPER_PAGES = [1, 2, 3].map(page => pagePng([
  'DE THI GOC TRANG ' + page, 'CAU ' + (page * 2 - 1) + ': ...', 'A. 1   B. 2   C. 3   D. 4', '', 'CAU ' + (page * 2) + ': ...', 'A. 5   B. 6   C. 7   D. 8',
]));
/** Answer sheet for the original paper: two questions per page. */
export const PAPER_SHEET = Array.from({ length: 6 }, (_, i) => ({ type: 'single', num: i + 1, content: 'Câu ' + (i + 1), options: ['A', 'B', 'C', 'D'], correctAnswer: i % 4, sheetOnly: true }));
export const PAPER_STARTS = [1, 1, 2, 2, 3, 3];

const base = { attemptLimit: 0, accessType: 'public', reviewSettings: { mode: 'always' }, shuffleQuestions: false, shuffleOptions: false };
const strict = { securityLevel: 'strict', isAntiCheat: true, allowMobile: false };
// Three delivered checks, including one drawn from a pool. Eleven source rows, ten on screen.
const squareVars = [{ name: 'a', min: 2, max: 9, step: 1, value: 3 }];
const square = { ...numeric('Tính $[[a]]^2$.', 9), params: { vars: squareVars, answer: 'a^2' } };
const practice22 = [
  square,
  { ...numeric('Với cùng dữ kiện, tính $2\\cdot [[a]]$.', 6), check: 'intermediate', checkApproved: true,
    params: { vars: squareVars, inherit: true, answer: '2*a' } },
  VARIANT_EXAM[0],
  { ...VARIANT_EXAM[0], check: 'equivalent', checkApproved: true,
    params: { ...VARIANT_EXAM[0].params, vars: [{ name: 'a', min: 10, max: 15, step: 1, value: 10 }, ...VARIANT_EXAM[0].params.vars.slice(1)] },
    acceptedAnswers: ['42'] },
  CHECKED_EXAM[2], CHECKED_EXAM[3], CHECKED_EXAM[4],
  { type: 'multi_true_false', content: 'Cho $a=[[a]]$. Xét các mệnh đề sau.',
    options: ['$a$ là số chẵn', '$a>5$', '$a^2>0$', '$a<0$'], correctAnswer: [false, false, true, false],
    params: { vars: squareVars, truth: ['a % 2 == 0', 'a > 5', 'a^2 > 0', 'a < 0'] } },
  VARIANT_EXAM[1], CALCULUS_2[0], CALCULUS_2[19],
];
const advanced = [
  single('Tính $\\displaystyle\\iint_{x^2+y^2\\leq 1} (x^2+y^2)\\,\\mathrm{d}x\\,\\mathrm{d}y$.',
    ['$\\frac{\\pi}{2}$', '$\\pi$', '$2\\pi$', '$\\frac{\\pi}{4}$'], 0),
  single('Tìm $\\displaystyle\\lim_{n\\to\\infty}\\sum_{k=1}^{n}\\frac{n}{n^2+k^2}$.',
    ['$\\pi$', '$\\frac{\\pi}{4}$', '$\\frac{1}{2}$', '$\\sqrt{2}$'], 1),
  numeric('Tính $\\det\\begin{pmatrix}1&2&3\\\\0&4&5\\\\0&0&-2\\end{pmatrix}$.', -8),
  numeric('Với $f(x,y)=e^{xy}\\sin x$, tính $\\left.\\frac{\\partial^2 f}{\\partial x\\partial y}\\right|_{(0,0)}$.', 0),
  single('Tính $\\displaystyle\\int_0^{\\infty}\\frac{\\sqrt{x}}{1+x^2}\\,\\mathrm{d}x$.',
    ['$\\pi$', '$\\sqrt{2}\\pi$', '$\\frac{\\pi}{\\sqrt{2}}$', '$\\frac{\\pi}{4}$'], 2),
];
const longPaper = Array.from({ length: 160 }, (_, i) => {
  const n = i + 1;
  const correct = i % 4;
  return single('Bài ' + n + '. Tính $\\int_0^1 ' + (2 * n) + 'x\\,dx$.',
    Array.from({ length: 4 }, (_, k) => String(n + k - correct)), correct);
});
const singlePage = { mode: 'single', allowBack: true };
export const EXAMS = [
  { key: 'practice22', input: { ...base, ...strict, title: 'Giải tích 2 · Tổng hợp cấp 2.2 (10 câu)', duration: 20,
    personalVariants: true, verifyUnderstanding: true, checksPerMain: 1, examFlow: singlePage, questions: practice22 } },
  { key: 'advanced', input: { ...base, ...strict, title: 'Công thức phức tạp · Cấp 2.2', duration: 15, examFlow: singlePage, questions: advanced } },
  { key: 'long', input: { ...base, ...strict, title: 'Kiểm tra hiệu năng · 160 câu', duration: 90, examFlow: singlePage, questions: longPaper } },
  { key: 'off', input: { ...base, securityLevel: 'off', isAntiCheat: false, title: 'Hồi quy · Tắt bảo mật', duration: 15, examFlow: { mode: 'all' }, questions: LEVEL1_EXAM } },
  // Stable numbering for testing strict delivery, finalization, personal variants and review together.
  { key: 'practice21', input: { ...base, ...strict, title: 'Giải tích 2 · Thử bảo mật cấp 2.1 (8 câu)', duration: 15,
    personalVariants: true, verifyUnderstanding: true, examFlow: { mode: 'single', allowBack: true },
    questions: [
      CHECKED_EXAM[0], CHECKED_EXAM[1],
      CHECKED_EXAM[2], CHECKED_EXAM[4],
      VARIANT_EXAM[0], VARIANT_EXAM[1],
      CALCULUS_2[0], CALCULUS_2[19],
    ] } },
  { key: 'calculus', input: { ...base, ...strict, title: 'Giải tích 2 · 20 câu (Cấp 2)', duration: 45, examFlow: { mode: 'single', allowBack: true }, questions: CALCULUS_2 } },
  { key: 'variants', input: { ...base, ...strict, title: 'Giải tích & Vật lý · biến thể riêng (Cấp 2)', duration: 30, personalVariants: true, examFlow: { mode: 'single', allowBack: true }, questions: VARIANT_EXAM } },
  { key: 'paper', input: { ...base, ...strict, title: 'Đề nguyên bản 3 trang (Cấp 2)', duration: 20, examFlow: { mode: 'all' }, questions: PAPER_SHEET }, paper: { pages: PAPER_PAGES, starts: PAPER_STARTS } },
  { key: 'checks', input: { ...base, securityLevel: 'off', isAntiCheat: false, title: 'Xác minh hiểu bài (không bảo mật)', duration: 20, verifyUnderstanding: true, examFlow: { mode: 'all' }, questions: CHECKED_EXAM } },
  { key: 'level1', input: { ...base, securityLevel: 'normal', isAntiCheat: false, title: 'Cấp 1 · hồi quy', duration: 10, examFlow: { mode: 'all' }, questions: LEVEL1_EXAM } },
];
