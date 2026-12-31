import { memo } from 'react';
import RichTextRenderer from '@/shared/components/RichTextRenderer';
import { TYPE_LABELS, TYPE_OPTIONS, hasOptionList, describeShortAnswer, dropdownKey } from '../utils/questionEditing';
import { stemHasCode, stemToCode, stemToText } from '../utils/codeReview';
import { MoveButtons } from './QuestionEditorCard';
import QuestionExplanation from './QuestionExplanation';
import RecognitionInfo from './RecognitionInfo';

// The questions listed on the "Tạo đề thi" page. A paper has a hundred of them or more, so each is
// drawn again only when it changed itself: `actions` and `mathDict` must stay the same object.

/** Each dropdown row with its right choice, for the teacher's preview and question list. */
function DropdownKeyList({ question, mathDict }) {
    const key = dropdownKey(question);
    return (
        <div className="mt-2 flex flex-wrap gap-1.5">
            {(question.options || []).map((row, i) => (
                <span key={i} className="text-[11px] px-2 py-0.5 rounded border bg-gray-50 border-gray-200 text-gray-600 flex items-baseline gap-1">
                    {row ? <RichTextRenderer content={row} mathDict={mathDict} /> : <i className="text-gray-300">Trống</i>}
                    <span aria-hidden="true">→</span>
                    <b className={key[i] ? 'text-emerald-700' : 'text-red-500'}>{key[i] || 'chưa chọn'}</b>
                </span>
            ))}
        </div>
    );
}

const isShortOptions = (options) => {
    if (!options || options.length === 0) return false;
    return options.every(opt => {
        if (!opt) return true;
        if (opt.includes('[IMG:') || opt.includes('<img')) return false;
        const cleanText = opt.replace(/<[^>]+>/g, '').replace(/\$/g, '');
        return cleanText.trim().length < 35;
    });
};

/** One recognised question, before it is added to the paper. */
export const PreviewRow = memo(function PreviewRow({ q, idx, entry, issues, kinds, canCompare, mathDict, actions }) {
    const qType = q.type || 'single';
    const typeInfo = TYPE_LABELS[qType] || TYPE_LABELS.single;
    const isEssay = qType === 'essay';
    return (
        <div className="offscreen-skip p-4 bg-gray-50 border border-gray-100 rounded">
            <RecognitionInfo q={q} index={idx} entry={entry} issues={issues}/>
            {/* Header row: number + type badge + type selector */}
            <div className="flex flex-col xl:flex-row items-start justify-between gap-2 mb-2">
                <div className="text-sm font-bold text-gray-800 flex flex-wrap items-baseline gap-1 flex-1 min-w-0 max-w-full">
                    <span className="shrink-0">Câu {idx + 1}:</span>
                    {issues.length > 0 && <span className="issue-badge shrink-0" title={issues.join('\n')}>Cần kiểm tra</span>}
                    <div className="min-w-0 font-semibold"><RichTextRenderer content={q.content} mathDict={mathDict} /></div>
                </div>
                {/* Type selector */}
                <div className="flex flex-wrap items-center gap-1.5">
                    {canCompare && <button type="button" onClick={() => actions.compare(idx)} title="Xem trong đề gốc" aria-label={'Đối chiếu câu ' + (idx + 1)} className="p-1.5 text-blue-700 hover:bg-blue-100 rounded text-action">Đối chiếu</button>}
                    {kinds.code && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-slate-100 text-slate-700 border-slate-300">Code</span>}
                    {kinds.math && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-indigo-50 text-indigo-700 border-indigo-200">Toán</span>}
                    {kinds.ambiguous.length > 0 && (
                        <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-300" title={`Có thể là code hoặc toán:\n${kinds.ambiguous.join('\n')}`}>Cần xem lại</span>
                    )}
                    {qType !== 'dropdown' && (
                        <button
                            type="button"
                            onClick={() => actions.update(idx, { ...q, content: stemHasCode(q.content) ? stemToText(q.content) : stemToCode(q.content) })}
                            className="text-[10px] font-bold px-2 py-1 rounded bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 flex items-center gap-1"
                            title={stemHasCode(q.content) ? 'Khối code trong câu hỏi là văn bản/công thức toán' : 'Các dòng sau câu hỏi là code'}
                        >
                            {stemHasCode(q.content) ? 'Thành văn bản' : 'Thành code'}
                        </button>
                    )}
                    <span className={`text-[9px] font-black px-2 py-0.5 rounded border ${typeInfo.color}`}>
                        {typeInfo.label}
                    </span>
                    <select
                        value={qType}
                        onChange={(e) => actions.changeType(idx, e.target.value)}
                        className="text-[10px] border border-gray-200 rounded px-1.5 py-1 bg-white text-gray-600 outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer"
                        title="Đổi loại câu hỏi"
                    >
                        {TYPE_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                    </select>
                    <button type="button" onClick={() => actions.edit(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100">Sửa</button>
                    <button type="button" onClick={() => actions.remove(idx)} className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa câu này">Xóa</button>
                </div>
            </div>
            {/* Essay: show placeholder */}
            {qType === 'short_answer' ? (
                <div className="text-xs px-3 py-2 bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold rounded">
                    Đáp án: {describeShortAnswer(q)}
                </div>
            ) : qType === 'dropdown' ? (
                <DropdownKeyList question={q} mathDict={mathDict} />
            ) : isEssay ? (
                <div className="text-xs italic text-gray-400 px-2 py-3 bg-white border border-dashed border-gray-200 rounded">
                    (Câu hỏi tự luận — học sinh sẽ điền câu trả lời khi làm bài)
                </div>
            ) : (
                <div className={`grid gap-2 ${isShortOptions(q.options) ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
                    {q.options.map((opt, oi) => {
                        let labelSuffix = '';
                        let itemBg = 'bg-white border-gray-100 text-gray-600';

                        if (qType === 'multi_true_false') {
                            const corAns = q.correctAnswer?.[oi];
                            labelSuffix = corAns == null ? 'Chưa chọn' : corAns ? 'Đúng' : 'Sai';
                            itemBg = corAns == null ? itemBg : corAns
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                                : 'bg-rose-50 border-rose-300 text-rose-800 font-bold';
                        } else {
                            const isCorrect = qType === 'multiple'
                                ? Array.isArray(q.correctAnswer) && q.correctAnswer.map(Number).includes(oi)
                                : oi === q.correctAnswer;
                            if (isCorrect) {
                                itemBg = 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold';
                            }
                        }
                        return (
                            <div key={oi} className={`text-xs px-3 py-2 rounded border font-medium ${itemBg} flex items-center justify-between gap-2`}>
                                <div className="flex items-center gap-1">
                                    <span className="option-letter mr-1">{String.fromCharCode(65 + oi)}.</span>
                                    {opt ? <RichTextRenderer content={opt} mathDict={mathDict} /> : <span className="italic text-gray-300">Trống</span>}
                                </div>
                                {labelSuffix && (
                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded shrink-0 border ${
                                        labelSuffix === 'Chưa chọn' ? 'bg-amber-50 text-amber-800' : labelSuffix === 'Đúng'
                                            ? 'bg-emerald-100 border-emerald-200 text-emerald-700'
                                            : 'bg-rose-100 border-rose-200 text-rose-700'
                                    }`}>
                                        {labelSuffix}
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
            <QuestionExplanation content={q.explanation} mathDict={mathDict} compact />
        </div>
    );
});

/** One question of the paper. `mainNumber`: the question this understanding check belongs to. */
export const QuestionRow = memo(function QuestionRow({ q, idx, total, issues, mainNumber, canVerify, locked, mathDict, actions }) {
    const qType = q.type || 'single';
    const typeInfo = TYPE_LABELS[qType] || TYPE_LABELS.single;
    return (
        <div draggable={!locked}
            onDragStart={e=>e.dataTransfer.setData('application/x-dolphin-question',String(idx))}
            onDragOver={e=>e.preventDefault()}
            onDrop={e=>{e.preventDefault();const n=e.dataTransfer.getData('application/x-dolphin-question');
                if(/^\d+$/.test(n)&&+n<total&&+n!==idx)actions.move(+n,idx);}}
            className="offscreen-skip p-3 bg-white border border-gray-200 rounded flex items-start gap-3">
            <MoveButtons index={idx} total={total} onMove={actions.move} />
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs font-black text-gray-500 shrink-0">Câu {idx + 1}</span>
                    <span className={`text-[9px] font-black px-2 py-0.5 rounded border ${typeInfo.color}`}>{typeInfo.label}</span>
                    {q.params && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-sky-50 text-sky-800 border-sky-200">Tham số</span>}
                    {q.check && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-teal-50 text-teal-800 border-teal-200">Xác minh câu {mainNumber}{q.checkApproved ? '' : ' · chưa duyệt'}</span>}
                    <RecognitionInfo q={q} index={idx}/>
                    {issues.length > 0 && (
                        <span className="issue-badge" title={issues.join('\n')}>{issues[0]}</span>
                    )}
                </div>
                <div className="text-sm font-semibold text-gray-800 max-h-28 overflow-hidden">
                    <RichTextRenderer content={q.content} mathDict={mathDict} />
                </div>
                {qType === 'short_answer' && (
                    <div className="mt-2 text-[11px] px-2 py-0.5 rounded border bg-emerald-50 border-emerald-300 text-emerald-800 font-bold inline-block">
                        Đáp án: {describeShortAnswer(q)}
                    </div>
                )}
                {qType === 'dropdown' && <DropdownKeyList question={q} mathDict={mathDict} />}
                {hasOptionList(qType) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {(q.options || []).map((opt, oi) => {
                            const ok = qType === 'multi_true_false'
                                ? q.correctAnswer?.[oi] === true
                                : qType === 'multiple'
                                    ? Array.isArray(q.correctAnswer) && q.correctAnswer.includes(oi)
                                    : q.correctAnswer === oi;
                            return (
                                <span key={oi} className={`text-[11px] px-2 py-0.5 rounded border flex items-baseline gap-1 ${ok ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold' : 'bg-gray-50 border-gray-200 text-gray-600'}`}>
                                    <span className="option-letter">{String.fromCharCode(65 + oi)}.</span>
                                    {opt ? <RichTextRenderer content={opt} mathDict={mathDict} /> : <i className="text-gray-300">Trống</i>}
                                </span>
                            );
                        })}
                    </div>
                )}
                <QuestionExplanation content={q.explanation} mathDict={mathDict} compact />
            </div>
            <div className="flex items-center gap-1 shrink-0">
                <button type="button" onClick={() => actions.edit(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100">Sửa</button>
                {canVerify && !q.check && <button type="button" onClick={() => actions.addCheck(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-teal-50 text-teal-800 border border-teal-200" title="Thêm câu xác minh hiểu bài ngay sau câu này">+ Xác minh</button>}
                <button type="button" onClick={() => actions.remove(idx)} className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa câu hỏi">Xóa</button>
            </div>
        </div>
    );
});
