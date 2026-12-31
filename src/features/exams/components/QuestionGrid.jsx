import { memo } from 'react';
import { pageOf } from '../utils/examFlow';
import { isAnswered } from '../utils/isAnswered';

/** Numbered jump buttons. Memoised so the exam timer does not rebuild one button per question. */
function QuestionGrid({ questions, userAnswers, flagged, flow, page, onPick }) {
  const paged = flow.mode !== 'all';
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {questions.map((q, idx) => {
        const answered = isAnswered(userAnswers[idx], q.type || 'single');
        const marked = flagged.has(idx);
        const current = paged && pageOf(idx, flow) === page;
        const closed = paged && !flow.allowBack && !current;
        return (
          <button
            key={idx}
            onClick={() => onPick(idx)}
            disabled={closed}
            aria-current={current ? 'true' : undefined}
            title={closed ? 'Không thể mở câu này (đã khóa quay lại hoặc chưa tới)' : undefined}
            className={`relative w-full aspect-square flex items-center justify-center text-xs font-semibold rounded border  enabled:hover:scale-105 disabled:opacity-40 disabled:cursor-not-allowed ${current ? 'outline outline-2 outline-offset-1 outline-blue-500 ' : ''}${
              answered
                ? "bg-blue-600 text-white border-blue-700"
                : "bg-white text-gray-600 border-gray-300 hover:bg-gray-100"
            } ${marked ? "ring-2 ring-orange-400 ring-offset-1" : ""}`}
          >
            {String(idx + 1).padStart(2, "0")}
            {marked && (
              <sup aria-label="Đã đặt cờ">*</sup>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default memo(QuestionGrid);
