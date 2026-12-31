import { useState } from 'react';
import { doc, getDocFromServer } from 'firebase/firestore';
import { db } from '@/shared/config/firestore';

const RESULT = { correct: 'đúng', wrong: 'sai', pending: 'chờ chấm', unanswered: 'chưa trả lời' };

/** A submission's understanding-check results, loaded on request from the teacher-only report. */
export default function CheckSummary({ submissionId }) {
  const [state, setState] = useState({ status: 'idle' });
  const load = async () => {
    setState({ status: 'loading' });
    try {
      const snap = await getDocFromServer(doc(db, 'integrityReports', submissionId));
      setState({ status: 'done', checks: snap.exists() ? snap.data().checks || null : null });
    } catch { setState({ status: 'error' }); }
  };
  if (state.status === 'idle') return <button type="button" className="text-xs underline text-blue-700" onClick={load}>Xem kết quả xác minh</button>;
  if (state.status === 'loading') return <span className="text-xs" role="status">Đang tải…</span>;
  if (state.status === 'error') return <button type="button" className="text-xs underline text-red-700" onClick={load}>Không tải được. Thử lại</button>;
  const { checks } = state;
  if (!checks) return <span className="text-xs text-gray-500">Không có câu xác minh</span>;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">{checks.correct}/{checks.asked} đúng{checks.pending ? ' · ' + checks.pending + ' chờ chấm' : ''}</summary>
      <ul className="mt-1 space-y-0.5">{checks.items.map((item, i) => <li key={i}>Câu {item.q} (cho câu {item.main}): {RESULT[item.result]}</li>)}</ul>
      <p className="text-gray-500 mt-1">Không tính vào điểm.</p>
    </details>
  );
}
