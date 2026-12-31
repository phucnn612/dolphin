import { memo } from 'react';
import {sharedParts} from '../parsers/intake';
import RichTextRenderer from "@/shared/components/RichTextRenderer";
import { PaperChoices } from './OriginalPaper';
import { TYPE_LABELS, hasOptionList } from '../utils/questionEditing';

// Cấp 2: answer fields ask the browser and writing extensions not to suggest, correct or send
// what is typed elsewhere. Typing and IME composition are unchanged.
const GUARDED_FIELD = {
  autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false, translate: 'no',
  writingsuggestions: 'false', 'data-gramm': 'false', 'data-gramm_editor': 'false', 'data-enable-grammarly': 'false',
};

function ShortAnswerInput({ id, question, answer, fontSize, onChange, guarded }) {
  const value = typeof answer?.value === 'string' ? answer.value : '';
  const unit = Number.isInteger(answer?.unit) ? answer.unit : null;
  const numeric = question.answerKind === 'number';
  const units = question.units || [];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-bold text-gray-700">Đáp án:</label>
        <input
          id={id}
          value={value}
          onChange={(e) => onChange({ value: e.target.value })}
          inputMode={numeric && !question.allowExpression ? 'decimal' : undefined}
          autoComplete="off"
          {...(guarded && GUARDED_FIELD)}
          maxLength={500}
          placeholder={question.allowExpression ? 'VD 3/4, sqrt(9), pi/2' : numeric ? 'VD: 12,5 hoặc 1/2' : 'Nhập đáp án…'}
          className="flex-1 min-w-[10rem] max-w-md px-4 py-2.5 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-cyan-400 focus:border-transparent exam-text bg-gray-50"
          style={{ fontSize: `${fontSize}px` }}
        />
        {units.length > 0 && (
          <select
            value={unit ?? ''}
            onChange={(e) => onChange({ unit: e.target.value === '' ? null : Number(e.target.value) })}
            aria-label="Đơn vị"
            className="w-32 px-3 py-2.5 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-cyan-400 bg-white text-sm"
          >
            <option value="">Đơn vị…</option>
            {units.map((u, ui) => <option key={ui} value={ui}>{u}</option>)}
          </select>
        )}
      </div>
      {units.length > 0 && value.trim() && unit === null && (
        <p className="mt-2 text-xs font-semibold text-amber-600" role="status">Bạn chưa chọn đơn vị – câu trả lời sẽ bị tính sai nếu thiếu đơn vị.</p>
      )}
    </div>
  );
}

/** Dropdown question: each row's label with a select over the shared choices. */
function DropdownRows({ qi, question, answer, fontSize, mathDict, onChange }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 items-center max-w-2xl">
      {question.options.map((row, ri) => {
        const picked = Array.isArray(answer) && Number.isInteger(answer[ri]) ? answer[ri] : null;
        return (
          <div key={ri} className="contents">
            <label htmlFor={`q${qi}-row${ri}`} className="exam-text text-gray-800 min-w-0" style={{ fontSize: `${fontSize}px` }}>
              <RichTextRenderer content={row} mathDict={mathDict} />
            </label>
            <select
              id={`q${qi}-row${ri}`}
              value={picked ?? ''}
              onChange={(e) => onChange(ri, e.target.value === '' ? null : Number(e.target.value))}
              className={`w-36 sm:w-44 px-3 py-2.5 border rounded outline-none focus:ring-2 focus:ring-indigo-400 bg-white text-sm  ${picked === null ? 'border-gray-200 text-gray-400' : 'border-indigo-300 text-gray-900 font-semibold'}`}
            >
              <option value="">Chọn…</option>
              {question.choices.map((c, ci) => <option key={ci} value={ci}>{c}</option>)}
            </select>
          </div>
        );
      })}
    </div>
  );
}

/** Helper to determine if all options are short for grid rendering */
function isShortOptions(options) {
  if (!options || options.length === 0) return false;
  return options.every(opt => {
    if (!opt) return true;
    if (opt.includes('[IMG:') || opt.includes('<img')) return false;
    const cleanText = opt.replace(/<[^>]+>/g, '').replace(/\$/g, '');
    return cleanText.trim().length < 35;
  });
}

// Memoised: TakeExam re-renders every second for its timer, and a question only needs to
// re-render when its own answer (`answer`) or the font size changes.
export default memo(QuestionView);

function QuestionView({question,qi,exam,answer,userAnswers,paper,setPaperPage,fontSize,handleEssayChange,handleShortAnswerChange,handleSelectAnswer,locked=false,checkOf=null,guarded=false}){
  const [context,stem]=sharedParts(question);
  const qType = question.type || 'single';
  const typeInfo = TYPE_LABELS[qType] || TYPE_LABELS.single;
  const currentAnswer = userAnswers ? userAnswers[qi] : answer;

  // A check the server has not sent yet: its main question needs an answer first.
  if (question.pending) return <div className="mb-3">
    <div className="flex items-center gap-2 mb-1">
      <p className="text-[13px] font-bold text-gray-900">Câu&nbsp;{qi + 1}</p>
      <span className="text-[10px] font-black px-2 py-0.5 rounded bg-teal-50 text-teal-800">Xác minh hiểu bài · không tính điểm</span>
    </div>
    <p className="text-[11px] text-teal-800" role="status">Hãy trả lời câu {checkOf} trước để mở câu xác minh này.</p>
  </div>;

  return <>
    {/* Question label + type badge */}
    <div className="mb-3">
      <div className="flex items-center gap-2 mb-1">
        <p className="text-[13px] font-bold text-gray-900">Câu&nbsp;{qi + 1}</p>
        <span className={`text-[10px] font-black px-2 py-0.5 rounded ${typeInfo.color}`}>
          {typeInfo.label}
          {question.points!=null && ' · '+Number(question.points.toFixed(4))+' điểm'}
        </span>
        {question.check && <span className="text-[10px] font-black px-2 py-0.5 rounded bg-teal-50 text-teal-800">Xác minh hiểu bài · không tính điểm</span>}
      </div>
      {checkOf ? <p className="text-[11px] text-teal-800 mb-1">Câu hỏi bổ sung cho câu {checkOf}. Khi bạn trả lời câu này, đáp án câu {checkOf} được chốt. Thời gian làm câu này đã được cộng thêm.</p> : null}
      {locked && <p className="text-[11px] text-gray-500 mb-1" role="status">Đáp án câu này đã chốt vì bạn đã trả lời câu xác minh liên quan.</p>}
      {paper ? <button type="button" className="text-xs text-blue-700 underline" onClick={() => setPaperPage(paper.starts[qi])}>
        {question.content?.startsWith('Câu gốc ') ? question.content : 'Xem trang ' + paper.starts[qi]}
      </button> : <div className="exam-text text-[13px] font-medium mb-3" style={{ fontSize: `${fontSize}px` }}>
        {context&&<details open className="sticky top-0 z-10 max-h-[35vh] overflow-auto bg-white border-b mb-2 print:static print:max-h-none print:overflow-visible">
          <summary>Ngữ liệu chung</summary>
          <RichTextRenderer content={context} mathDict={exam?.mathDictionary}/>
        </details>}
        <RichTextRenderer content={stem} mathDict={exam?.mathDictionary} />
      </div>}
      {qType === 'essay' ? (
        <p className="text-[11px] text-gray-400 mb-2 flex items-center gap-1">
           Viết câu trả lời của bạn vào ô bên dưới
        </p>
      ) : qType === 'short_answer' ? (
        <p className="text-[11px] text-gray-400 mb-2 flex items-center gap-1">
           {question.answerKind === 'number' ? 'Nhập đáp án là một số (dùng dấu phẩy hoặc dấu chấm cho phần thập phân)' : 'Nhập đáp án ngắn gọn'}{question.units?.length ? ' và chọn đơn vị' : ''}
        </p>
      ) : qType === 'dropdown' ? (
        <p className="text-[11px] text-gray-400 mb-3">Chọn đáp án cho từng dòng trong danh sách bên cạnh</p>
      ) : qType === 'multiple' ? (
        <p className="text-[11px] text-gray-400 text-center mb-3">Chọn tất cả đáp án đúng (có thể chọn nhiều)</p>
      ) : (
        <p className="text-[11px] text-gray-400 text-center mb-3">Chọn một đáp án đúng</p>
      )}
    </div>

    {/* ── ESSAY ── */}
    {qType === 'essay' && (
      <textarea
        {...(guarded && GUARDED_FIELD)}
        value={typeof currentAnswer === 'string' ? currentAnswer : ''}
        onChange={(e) => handleEssayChange(qi, e.target.value)}
        rows={5}
        placeholder="Nhập câu trả lời của bạn..."
        className="w-full px-4 py-3 border border-gray-200 rounded outline-none resize-y focus:ring-2 focus:ring-emerald-400 focus:border-transparent exam-text bg-gray-50"
        style={{ fontSize: `${fontSize}px` }}
      />
    )}

    {/* ── SHORT ANSWER: value + optional unit ── */}
    {qType === 'short_answer' && (
      <ShortAnswerInput id={`answer-${qi}`} question={question} answer={currentAnswer} fontSize={fontSize} guarded={guarded} onChange={(patch) => handleShortAnswerChange(qi, patch)} />
    )}

    {qType === 'dropdown' && (
      <DropdownRows qi={qi} question={question} answer={currentAnswer} fontSize={fontSize} mathDict={exam?.mathDictionary} onChange={(ri, ci) => handleSelectAnswer(qi, ri, 'dropdown', ci)} />
    )}

    {/* ── SINGLE / TRUE-FALSE / MULTIPLE / MULTI-TRUE-FALSE ── */}
    {paper && hasOptionList(qType) && <PaperChoices question={question} index={qi} answer={currentAnswer} onAnswer={handleSelectAnswer}/>}
    {!paper && hasOptionList(qType) && (
      <div className={`grid gap-3 ${isShortOptions(question.options) ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
        {question.options.map((opt, oi) => {
          if (opt === undefined) return null;
          const isMulti = qType === 'multiple';
          const isMultiTF = qType === 'multi_true_false';

          let selected;
          if (isMulti) selected = Array.isArray(currentAnswer) && currentAnswer.map(Number).includes(oi);
          else if (isMultiTF) selected = Array.isArray(currentAnswer) && currentAnswer[oi] !== null && currentAnswer[oi] !== undefined;
          else selected = currentAnswer === oi;

          return (
            <div
              key={oi}
              onClick={() => !isMultiTF && handleSelectAnswer(qi, oi, qType)}
              className={`flex items-center gap-3 px-3 py-2 rounded border  ${!isMultiTF ? 'cursor-pointer' : ''} ${
                selected
                  ? isMulti
                    ? "border-purple-500 bg-purple-50/60"
                    : isMultiTF
                      ? "border-orange-200 bg-orange-50/30"
                      : "border-blue-500 bg-blue-50/60"
                  : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
              }`}
            >
              {/* Indicator: square for multiple, circle for single/tf, True/False toggle for multi_true_false */}
              {isMultiTF ? (
                  <div className="shrink-0 flex items-center gap-2 bg-white px-2 py-1 rounded border border-orange-200">
                      <label className="flex items-center gap-1 cursor-pointer">
                          <input type="radio" checked={Array.isArray(currentAnswer) && currentAnswer[oi] === true} onChange={() => handleSelectAnswer(qi, oi, qType, true)} className="w-3.5 h-3.5 accent-orange-600" />
                          <span className="text-[10px] font-bold text-gray-700">Đ</span>
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                          <input type="radio" checked={Array.isArray(currentAnswer) && currentAnswer[oi] === false} onChange={() => handleSelectAnswer(qi, oi, qType, false)} className="w-3.5 h-3.5 accent-orange-600" />
                          <span className="text-[10px] font-bold text-gray-700">S</span>
                      </label>
                  </div>
              ) : isMulti ? (
                <span className={`option-badge shrink-0 w-7 h-7 rounded-xs flex items-center justify-center text-xs font-bold border-2  ${
                  selected ? "border-purple-600 bg-purple-600 text-white" : "border-gray-300 text-gray-500 bg-white"
                }`}>
                  {selected ? <span className="tick-mark" aria-hidden="true" /> : String.fromCharCode(65 + oi)}
                </span>
              ) : (
                <span className={`option-badge shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2  ${
                  selected ? "border-blue-500 bg-blue-600 text-white" : "border-gray-300 text-gray-500 bg-white"
                }`}>
                  {String.fromCharCode(65 + oi)}
                </span>
              )}
              <div className="exam-text text-[13px] font-medium flex-1" style={{ fontSize: `${fontSize}px` }}>
                  {isMultiTF && <span className="font-bold mr-1">Ý {oi + 1}.</span>}
                  <RichTextRenderer content={opt} mathDict={exam?.mathDictionary} />
              </div>
            </div>
          );
        })}
      </div>
    )}

  </>;
}
