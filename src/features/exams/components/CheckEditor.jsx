import { CHECKS } from '../../../../functions/monitorConfig.js';

const CHECK_KIND_LABELS = {
  next_step: 'Chọn bước biến đổi tiếp theo', formula: 'Chọn công thức đã sử dụng', intermediate: 'Nhập kết quả trung gian',
  explain: 'Giải thích ngắn phương pháp giải', why_wrong: 'Chọn lý do một phương án khác sai',
  equivalent: 'Câu tương đương với dữ kiện khác (cần tham số)',
};

/**
 * Marks a question as an understanding check for the main question just before it. Checks are
 * delivered only when the exam option is on and the teacher approved this content; they never
 * count toward the score.
 */
export default function CheckEditor({ question, onChange, mainNumber }) {
  const type = question.type || 'single';
  if (!mainNumber || !CHECKS.types.includes(type)) return null;
  const set = patch => {
    const next = { ...question, ...patch };
    for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key];
    onChange(next);
  };
  return (
    <details className="text-xs" open={!!question.check}>
      <summary className="cursor-pointer text-gray-500 font-bold select-none">Câu xác minh hiểu bài (không bắt buộc)</summary>
      <div className="mt-2 space-y-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!question.check}
            onChange={e => set(e.target.checked ? { check: 'next_step', checkApproved: false, points: undefined } : { check: undefined, checkApproved: undefined })}/>
          Đây là câu xác minh cho câu {mainNumber} (câu chính đứng ngay trước). Không tính điểm.
        </label>
        {question.check && <>
          <label className="block">Loại câu xác minh
            <select className="ml-2 border rounded px-1" value={question.check} onChange={e => {
              const check = e.target.value;
              set({ check, ...(check === 'equivalent' && question.params?.inherit && { params: { ...question.params, inherit: false } }) });
            }}>
              {CHECKS.kinds.map(kind => <option key={kind} value={kind}>{CHECK_KIND_LABELS[kind]}</option>)}
            </select></label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={question.checkApproved === true} onChange={e => set({ checkApproved: e.target.checked })}/>
            Tôi đã duyệt nội dung: câu này không để lộ đáp án câu {mainNumber}.
          </label>
          {question.params && <label className="flex items-center gap-2">
            <input type="checkbox" checked={question.params.inherit === true} disabled={question.check === 'equivalent' && !question.params.inherit}
              onChange={e => onChange({ ...question, params: { ...question.params, inherit: e.target.checked } })}/>
            Dùng cùng dữ kiện với câu {mainNumber} (các biến trùng tên nhận giá trị của câu chính).
          </label>}
          {question.check === 'equivalent' && !question.params && <p role="alert" className="text-red-700">Hãy thêm tham số để mỗi học sinh nhận dữ kiện khác câu chính.</p>}
          <p className="text-gray-500">Học sinh chỉ thấy câu này sau khi đã trả lời câu {mainNumber}; khi trả lời câu này, đáp án câu {mainNumber} được chốt. Mỗi câu xác minh được cộng thêm 1 phút làm bài.</p>
        </>}
      </div>
    </details>
  );
}
