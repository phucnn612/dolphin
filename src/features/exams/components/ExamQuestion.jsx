import { memo } from 'react';
import QuestionView from './QuestionView';

// Memoised: TakeExam re-renders every second for its timer. Every prop is stable until this
// question itself changes, so a long exam costs next to nothing per tick.
function ExamQuestion({ flagged, onToggleFlag, ...view }) {
  const { qi, paper } = view;
  return (
    <div
      id={`q-${qi + 1}`}
      className={paper ? 'border-b p-3' : 'offscreen-skip rounded-none border-b border-gray-100 scroll-mt-20 px-10 py-10 last:border-0'}
    >
      <QuestionView {...view} />
      {/* Flag button */}
      <div className="mt-3 flex items-center gap-2">
        <button
          onClick={() => onToggleFlag(qi)}
          className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded  ${
            flagged
              ? "bg-orange-100 text-orange-600"
              : "text-gray-400 hover:text-orange-500 hover:bg-orange-50"
          }`}
        >

          {flagged ? "Bỏ cờ" : "Đặt cờ"}
        </button>
      </div>
    </div>
  );
}

export default memo(ExamQuestion);
