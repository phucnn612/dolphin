import { useMemo, useState } from 'react';
import { paramsProblem, variantsProblem, generate, instantiate, defaultValues } from '../../../../functions/variants.js';

const SUPPORTED = ['single', 'multiple', 'multi_true_false', 'short_answer', 'essay'];
const SAMPLE = { vars: [{ name: 'a', min: 1, max: 9, step: 1, value: 2 }], conditions: [] };
const plain = html => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const numberOrNull = text => (text.trim() === '' || !Number.isFinite(Number(text.replace(',', '.'))) ? null : Number(text.replace(',', '.')));

/**
 * Teacher-only: variables, conditions and (for numeric short answers) the answer expression of a
 * parameterised question. The same engine as the API checks the declaration and previews drafts.
 * The question text uses [[a]], [[2*a+b]], [[b:+]] (always signed) or [[x:2]] (2 decimals).
 */
export default function VariantEditor({ question, onChange }) {
  const type = question.type || 'single';
  const params = question.params;
  const [samples, setSamples] = useState(0);
  const text = useMemo(() => (params ? JSON.stringify(params) : ''), [params]);
  const problem = useMemo(() => {
    if (!text) return '';
    try { return paramsProblem(question) || variantsProblem(question, 'editor'); } catch { return 'Cấu hình tham số không hợp lệ.'; }
  }, [text, question]);
  const preview = useMemo(() => (problem || !text ? [] : Array.from({ length: samples }, (_, i) => generate(question, 'preview-' + i))), [problem, text, samples, question]);
  if (!SUPPORTED.includes(type) || (type === 'short_answer' && question.answerKind !== 'number')) return null;

  // A numeric key follows the answer expression for the default values, so the base question stays valid.
  const update = patch => {
    const next = { ...question, params: { ...params, ...patch } };
    if (type === 'short_answer' && next.params.answer && !paramsProblem(next)) {
      const base = instantiate(next, defaultValues(next.params));
      if (base) next.acceptedAnswers = base.acceptedAnswers;
    }
    onChange(next);
  };
  const setVar = (i, patch) => update({ vars: params.vars.map((v, k) => (k === i ? { ...v, ...patch } : v)) });
  const lines = value => value.split('\n').map(s => s.trim()).filter(Boolean);

  return (
    <details className="text-xs" open={!!params}>
      <summary className="cursor-pointer text-gray-500 font-bold select-none">Tham số hóa · sinh dữ kiện riêng (không bắt buộc)</summary>
      <div className="mt-2 space-y-2">
        {!params ? (
          <button type="button" className="underline text-blue-700" onClick={() => onChange({ ...question, params: SAMPLE })}>Thêm tham số cho câu này</button>
        ) : <>
          <p className="text-gray-500">Viết <code>[[a]]</code> hoặc <code>[[2*a+b]]</code> trong nội dung và phương án; <code>[[b:+]]</code> luôn hiện dấu, <code>[[x:2]]</code> giữ 2 chữ số thập phân. Học sinh chỉ nhận dữ kiện riêng khi bật “Sinh biến thể đề riêng”; nếu tắt, mọi học sinh nhận giá trị mặc định.</p>
          <table className="w-full">
            <thead><tr className="text-gray-500 text-left"><th>Biến</th><th>Từ</th><th>Đến</th><th>Bước</th><th>hoặc danh sách</th><th>Mặc định</th><th/></tr></thead>
            <tbody>{params.vars.map((v, i) => <tr key={i + ':' + v.name}>
              <td><input aria-label={'Tên biến ' + (i + 1)} className="w-14 border rounded px-1" value={v.name} onChange={e => setVar(i, { name: e.target.value.trim() })}/></td>
              {['min', 'max', 'step'].map(key => <td key={key}><input aria-label={key + ' ' + v.name} className="w-14 border rounded px-1" disabled={Array.isArray(v.values)}
                defaultValue={v[key] ?? ''} onBlur={e => setVar(i, { [key]: numberOrNull(e.target.value) })}/></td>)}
              <td><input aria-label={'Danh sách giá trị ' + v.name} className="w-28 border rounded px-1" placeholder="2; 3; 5"
                defaultValue={Array.isArray(v.values) ? v.values.join('; ') : ''} onBlur={e => {
                  const values = e.target.value.split(/[;\s]+/).filter(Boolean).map(numberOrNull);
                  if (!values.length) { const rest = { ...v }; delete rest.values; setVar(i, { ...rest, min: v.min ?? 1, max: v.max ?? 9, step: v.step ?? 1 }); }
                  else update({ vars: params.vars.map((x, k) => (k === i ? { name: x.name, values, value: x.value } : x)) });
                }}/></td>
              <td><input aria-label={'Giá trị mặc định ' + v.name} className="w-14 border rounded px-1" defaultValue={v.value ?? ''} onBlur={e => setVar(i, { value: numberOrNull(e.target.value) })}/></td>
              <td>{params.vars.length > 1 && <button type="button" className="text-red-600" onClick={() => update({ vars: params.vars.filter((_, k) => k !== i) })}>Xóa</button>}</td>
            </tr>)}</tbody>
          </table>
          <button type="button" className="underline text-blue-700" onClick={() => update({ vars: [...params.vars, { name: 'v' + (params.vars.length + 1), min: 1, max: 9, step: 1, value: 1 }] })}>Thêm biến</button>
          <label className="block">Đại lượng tính từ biến (mỗi dòng <code>d = b^2 - 4*a*c</code>)
            <textarea className="w-full border rounded px-1 font-mono" rows={2} defaultValue={(params.derived || []).map(d => d.name + ' = ' + d.expr).join('\n')}
              onBlur={e => update({ derived: lines(e.target.value).map(line => { const [name, ...rest] = line.split('='); return { name: name.trim(), expr: rest.join('=').trim() }; }) })}/></label>
          <label className="block">Điều kiện hợp lệ (mỗi dòng một điều kiện, ví dụ <code>a != b</code>, <code>d &gt; 0</code>)
            <textarea className="w-full border rounded px-1 font-mono" rows={2} defaultValue={(params.conditions || []).join('\n')} onBlur={e => update({ conditions: lines(e.target.value) })}/></label>
          {type === 'multi_true_false' && <label className="block">Điều kiện đúng của từng ý (mỗi dòng một ý, ví dụ <code>a % 2 == 0</code>; bỏ trống để dùng đáp án cố định)
            <textarea className="w-full border rounded px-1 font-mono" rows={Math.max(2, (question.options || []).length)} defaultValue={(params.truth || []).join('\n')}
              onBlur={e => { const truth = lines(e.target.value); const rest = { ...params }; delete rest.truth; onChange({ ...question, params: truth.length ? { ...rest, truth } : rest }); }}/></label>}
          {type === 'short_answer' && <label className="block">Biểu thức đáp án (máy chủ tính cho từng học sinh)
            <input className="w-full border rounded px-1 font-mono" defaultValue={params.answer || ''} placeholder="2*a*x0 + b" onBlur={e => update({ answer: e.target.value.trim() })}/></label>}
          <label className="inline-flex items-center gap-1">Số chữ số thập phân hiển thị
            <input type="number" min="0" max="6" className="w-14 border rounded px-1" value={params.decimals ?? 4} onChange={e => update({ decimals: Number(e.target.value) })}/></label>
          {problem ? <p role="alert" className="text-red-700">{problem}</p> : <p className="text-emerald-700" role="status">Cấu hình hợp lệ; máy chủ kiểm tra lại khi xuất bản.</p>}
          <div className="flex gap-3">
            {!problem && <button type="button" className="underline text-blue-700" onClick={() => setSamples(3)}>Xem 3 biến thể mẫu</button>}
            <button type="button" className="underline text-red-700" onClick={() => { const rest = { ...question }; delete rest.params; onChange(rest); }}>Bỏ tham số</button>
          </div>
          {preview.length > 0 && <ol className="list-decimal pl-5 space-y-1">{preview.map((q, i) => <li key={i}>
            {plain(q.content)}{q.options ? ' · ' + q.options.map((o, k) => String.fromCharCode(65 + k) + '. ' + plain(o)).join('  ') : ''}
            <b>{' → Đáp án: '}{q.acceptedAnswers ? q.acceptedAnswers[0] : Array.isArray(q.correctAnswer) ? q.correctAnswer.map(k => String.fromCharCode(65 + k)).join(', ') : q.correctAnswer != null ? String.fromCharCode(65 + q.correctAnswer) : 'giáo viên chấm'}</b>
          </li>)}</ol>}
        </>}
      </div>
    </details>
  );
}
