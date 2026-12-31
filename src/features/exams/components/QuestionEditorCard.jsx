import { useState } from 'react';

import RichTextEditor from '@/shared/components/RichTextEditor';
import { normalizeExplanation } from '@/shared/utils/richText';
import { TYPE_OPTIONS, convertQuestionType, hasOptionList } from '../utils/questionEditing';
import ShortAnswerEditor from './ShortAnswerEditor';
import DropdownEditor from './DropdownEditor';
import VariantEditor from './VariantEditor';
import CheckEditor from './CheckEditor';

/**
 * Edits one question in place: content, type, options (rich text), correct answer, explanation.
 * Fully controlled – parent passes `question` and receives the updated object via `onChange`.
 */
export default function QuestionEditorCard({ question, onChange, onDone, onDelete, mainNumber = null }) {
    const q = question;
    const type = q.type || 'single';
    const options = q.options || [];
    const set = (patch) => onChange({ ...q, ...patch });
    // Open the explanation when the question already has one (details has no defaultOpen in React)
    const [explanationOpen, setExplanationOpen] = useState(() => !!normalizeExplanation(q.explanation));

    const setOption = (i, v) => set({ options: options.map((o, k) => (k === i ? v : o)) });

    const addOption = () => {
        const next = { options: [...options, ''] };
        if (type === 'multi_true_false' && Array.isArray(q.correctAnswer)) next.correctAnswer = [...q.correctAnswer, true];
        set(next);
    };

    const removeOption = (i) => {
        if (options.length <= 1) return;
        const next = { options: options.filter((_, k) => k !== i) };
        if (type === 'multiple') {
            next.correctAnswer = (Array.isArray(q.correctAnswer) ? q.correctAnswer : [])
                .filter((v) => v !== i).map((v) => (v > i ? v - 1 : v));
        } else if (type === 'multi_true_false') {
            next.correctAnswer = (Array.isArray(q.correctAnswer) ? q.correctAnswer : []).filter((_, k) => k !== i);
        } else if (q.correctAnswer === i) next.correctAnswer = 0;
        else if (q.correctAnswer > i) next.correctAnswer = q.correctAnswer - 1;
        set(next);
    };

    const toggleMultiple = (i) => {
        const arr = Array.isArray(q.correctAnswer) ? [...q.correctAnswer] : [];
        const pos = arr.indexOf(i);
        if (pos >= 0) arr.splice(pos, 1); else arr.push(i);
        set({ correctAnswer: arr.sort((a, b) => a - b) });
    };

    const setTF = (i, val) => {
        const arr = Array.isArray(q.correctAnswer) ? [...q.correctAnswer] : options.map(() => true);
        arr[i] = val;
        set({ correctAnswer: arr });
    };

    return (
        <div className="p-4 bg-white border-2 border-blue-200 rounded space-y-3">
            <div className="flex items-center justify-between gap-2">
                <select
                    value={type}
                    onChange={(e) => onChange(convertQuestionType(q, e.target.value))}
                    className="text-xs border border-gray-200 rounded px-2 py-1.5 bg-white text-gray-700 outline-none focus:ring-1 focus:ring-blue-400"
                >
                    {TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <div className="flex items-center gap-1">
                    {onDelete && (
                        <button type="button" onClick={onDelete} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa câu hỏi">
                            Xóa
                        </button>
                    )}
                    {onDone && (
                        <button type="button" onClick={onDone} className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-blue-600 text-white rounded hover:bg-blue-700">
                             Xong
                        </button>
                    )}
                </div>
            </div>

            {q.ocrUncertain&&<button type="button" onClick={()=>set({ocrUncertain:false})}>Đã đối chiếu số và nhãn OCR với đề gốc</button>}
            {(q.keyConflict||q.ocrKeyReview)&&<button type="button" onClick={()=>set({keyConflict:false,ocrKeyReview:false})}>Đã kiểm tra và xác nhận đáp án hiện tại</button>}
            <RichTextEditor value={q.content} onChange={(v) => set({ content: v })} placeholder="Nội dung câu hỏi…" minHeight={72} />

            {type === 'short_answer' && <ShortAnswerEditor question={q} onChange={set} />}
            {type === 'dropdown' && <DropdownEditor question={q} onChange={set} />}

            {hasOptionList(type) && (
                <div className="space-y-2">
                    {options.map((opt, i) => {
                        const isMulti = type === 'multiple';
                        const isTF = type === 'multi_true_false';
                        const correct = isMulti
                            ? Array.isArray(q.correctAnswer) && q.correctAnswer.includes(i)
                            : q.correctAnswer === i;
                        return (
                            <div key={i} className="flex items-start gap-2">
                                <div className="pt-2 w-16 shrink-0 flex items-center gap-1.5">
                                    {isTF ? (
                                        <div className="flex items-center gap-1 text-[10px] font-bold">
                                            <label className="flex items-center gap-0.5 cursor-pointer">
                                                <input type="radio" checked={q.correctAnswer?.[i] === true} onChange={() => setTF(i, true)} className="accent-emerald-600" /> Đ
                                            </label>
                                            <label className="flex items-center gap-0.5 cursor-pointer">
                                                <input type="radio" checked={q.correctAnswer?.[i] === false} onChange={() => setTF(i, false)} className="accent-rose-600" /> S
                                            </label>
                                        </div>
                                    ) : isMulti ? (
                                        <input type="checkbox" checked={correct} onChange={() => toggleMultiple(i)} className="w-4 h-4 accent-purple-600" />
                                    ) : (
                                        <input type="radio" checked={correct} onChange={() => set({ correctAnswer: i })} className="w-4 h-4 accent-blue-600" />
                                    )}
                                    <span className="option-letter text-sm">{isTF ? '' : `${String.fromCharCode(65 + i)}.`}</span>
                                </div>
                                <div className="flex-1 min-w-0">
                                    <RichTextEditor
                                        value={opt}
                                        onChange={(v) => setOption(i, v)}
                                        compact
                                        disabled={type === 'true_false'}
                                        placeholder={isTF ? `Ý ${i + 1}` : `Đáp án ${String.fromCharCode(65 + i)}`}
                                    />
                                </div>
                                {type !== 'true_false' && options.length > 1 && (
                                    <button type="button" onClick={() => removeOption(i)} className="mt-1.5 p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa đáp án">
                                        Xóa
                                    </button>
                                )}
                            </div>
                        );
                    })}
                    {type !== 'true_false' && (
                        <button type="button" onClick={addOption} className="w-full py-2 border-2 border-dashed border-blue-200 hover:border-blue-500 text-blue-600 rounded text-xs font-bold flex items-center justify-center gap-1">
                             Thêm đáp án
                        </button>
                    )}
                </div>
            )}

            <VariantEditor question={q} onChange={onChange} />
            <CheckEditor question={q} onChange={onChange} mainNumber={mainNumber} />

            <details open={explanationOpen} onToggle={(e) => setExplanationOpen(e.currentTarget.open)} className="text-xs">
                <summary className="cursor-pointer text-gray-500 font-bold select-none">Giải thích (không bắt buộc)</summary>
                <div className="mt-2">
                    <p className="text-gray-500 mb-2">Chỉ hiển thị khi có nội dung và học sinh được phép xem lại bài.</p>
                    <RichTextEditor value={q.explanation || ''} onChange={(v) => set({ explanation: v })} placeholder="Nhập giải thích, công thức hoặc hình minh họa…" minHeight={56} />
                </div>
            </details>
        </div>
    );
}

export function MoveButtons({ index, total, onMove }) {
    return (
        <div className="flex flex-col">
            <button type="button" disabled={index === 0} onClick={() => onMove(index, index - 1)} className="p-0.5 text-gray-400 hover:text-blue-600 disabled:opacity-30 text-action" title="Lên">
                Lên
            </button>
            <button type="button" disabled={index === total - 1} onClick={() => onMove(index, index + 1)} className="p-0.5 text-gray-400 hover:text-blue-600 disabled:opacity-30 text-action" title="Xuống">
                Xuống
            </button>
        </div>
    );
}
