import { createHash } from 'node:crypto';
import { fail } from './policy.js';

// AI extraction for documents the deterministic importer cannot read (scanned PDFs, photos).
// The model only proposes text in Dolphin's exam format: the browser parses it with the normal
// importer and the teacher confirms every question in the preview. Nothing is stored here.

export const ACCEPTED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
/** Base64 length of a ~3 MB file: Vercel caps a request body at 4.5 MB. */
export const MAX_BASE64 = 4_000_000;
const PER_MINUTE = 6;

export const EXTRACT_PROMPT = [
  'Bạn chuyển một đề thi (ảnh scan hoặc PDF) thành văn bản thuần theo đúng định dạng sau, không thêm lời mở đầu hay giải thích:',
  '- Mỗi câu bắt đầu bằng "Câu N." (N là số thứ tự trong đề). Mỗi phương án một dòng: "A. …", "B. …".',
  '- Nếu đề có đáp án (bảng đáp án, chữ được khoanh/tô đậm/gạch chân, dòng "Đáp án"), ghi "Đáp án: B" ngay sau câu đó. Nếu không thấy đáp án thì KHÔNG ghi dòng đáp án, tuyệt đối không tự đoán.',
  '- Chọn nhiều đáp án: thêm "[Loại: Chọn nhiều]" cuối câu hỏi và "Đáp án: A, C". Đúng/Sai 4 ý: "[Loại: Đúng/Sai]" và "Đáp án: a-Đúng, b-Sai, c-Đúng, d-Sai". Tự luận: "[Loại: Tự luận]". Trả lời ngắn: "[Loại: Điền]" và "Đáp án: …".',
  '- Công thức toán viết bằng LaTeX trong $…$ (ví dụ $x^2 + \\sqrt{3}$). Mã nguồn đặt trong khối ``` … ```, giữ nguyên thụt lề, không đổi ký tự.',
  '- Giữ nguyên nội dung, không sửa lỗi kiến thức, không thêm câu. Phần đọc không rõ ghi [không đọc được].',
  'Trả về JSON: {"text": "<toàn bộ đề>", "warnings": ["<điều giáo viên cần kiểm tra, ví dụ trang mờ>"]}',
].join('\n');

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ generate: (input: { mimeType: string, data: string, prompt: string }) => Promise<string> }} model
 */
export function createImportService(db, model, now = Date.now) {
  return {
    async rateLimit(uid) {
      const key = createHash('sha256').update(`import:${uid}`).digest('hex');
      await db.runTransaction(async tx => {
        const r = db.collection('apiLimits').doc(key), snapshot = await tx.get(r), old = snapshot.data();
        const time = now(), sameWindow = old && time - old.windowStart < 60000;
        if (sameWindow && old.count >= PER_MINUTE) fail('resource-exhausted', 'Bạn đã trích xuất nhiều lần liên tiếp. Vui lòng thử lại sau một phút.');
        tx.set(r, { windowStart: sameWindow ? old.windowStart : time, count: sameWindow ? old.count + 1 : 1 });
      });
    },
    async extractDocument(uid, input) {
      const profile = (await db.collection('users').doc(uid).get()).data();
      if (!['teacher', 'admin'].includes(profile?.role)) fail('permission-denied', 'Chỉ giáo viên mới dùng được trích xuất bằng AI.');
      const { mimeType, data } = input;
      if (!ACCEPTED_TYPES.includes(mimeType)) fail('invalid-argument', 'Chỉ trích xuất được file PDF hoặc ảnh (PNG, JPG, WEBP).');
      if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail('invalid-argument', 'Nội dung file không hợp lệ.');
      if (data.length > MAX_BASE64) fail('invalid-argument', 'File quá lớn để trích xuất bằng AI (tối đa khoảng 3 MB). Hãy tách bớt trang.');
      let raw;
      try {
        raw = await model.generate({ mimeType, data, prompt: EXTRACT_PROMPT });
      } catch {
        fail('unavailable', 'Chưa trích xuất được bằng AI. Vui lòng thử lại sau.');
      }
      let out;
      try { out = JSON.parse(raw); } catch { out = null; }
      if (typeof out?.text !== 'string' || !out.text.trim()) fail('unavailable', 'AI không đọc được nội dung đề trong file này.');
      return {
        text: out.text.slice(0, 200_000),
        warnings: (Array.isArray(out.warnings) ? out.warnings : []).filter(w => typeof w === 'string' && w.trim()).slice(0, 20).map(w => w.slice(0, 300)),
      };
    },
  };
}
