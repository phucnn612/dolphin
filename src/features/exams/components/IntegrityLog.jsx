import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import { db } from '@/shared/config/firestore';
import { reviewIntegrity } from '../services/examApi';
import { formatAway } from '../utils/examSecurity';
import {
  LEVEL_LABELS, LEVEL_TONES, REASON_HELP, reasonLabel, eventType, eventLabel, subjectLabel, durationLabel,
  mergedLog, filterLog, byAttention, reviewState, logCsvRows, toCsv, timeBreakdown, presence, matchesTrace, normalizeTrace,
} from '../utils/integrityReport';

const TONE_CLASS = {
  normal: 'bg-gray-100 text-gray-700', notice: 'bg-amber-100 text-amber-800',
  review: 'bg-orange-100 text-orange-800', direct: 'bg-red-100 text-red-700',
};
const time = ms => new Date(ms).toLocaleTimeString('vi-VN', { hour12: false });

export function LevelBadge({ level = 0 }) {
  return <span className={'px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap ' + TONE_CLASS[LEVEL_TONES[level] || 'normal']}>{LEVEL_LABELS[level] || LEVEL_LABELS[0]}</span>;
}

/** Per-question totals and checks, read from the teacher-only report kept with the submission. */
function ReportDetails({ attemptId }) {
  const [report, setReport] = useState(null);
  const [state, setState] = useState('idle');
  const load = async () => {
    setState('loading');
    try {
      const snap = await getDocFromServer(doc(db, 'integrityReports', attemptId));
      setReport(snap.exists() ? snap.data() : null); setState('done');
    } catch { setState('error'); }
  };
  if (state === 'idle') return <button type="button" className="underline text-blue-700" onClick={load}>Xem chi tiết theo câu</button>;
  if (state === 'loading') return <span role="status">Đang tải…</span>;
  if (state === 'error') return <button type="button" className="underline text-red-700" onClick={load}>Không tải được báo cáo. Thử lại</button>;
  if (!report) return <span>Báo cáo chi tiết có sau khi học sinh nộp bài.</span>;
  const rows = report.behavior?.questions || [];
  return (
    <div className="mt-2 space-y-2 text-xs">
      {report.checks && <p>Câu xác minh hiểu bài: {report.checks.correct}/{report.checks.asked} đúng
        {report.checks.pending ? ', ' + report.checks.pending + ' câu tự luận chờ giáo viên chấm' : ''}
        {report.checks.unanswered ? ', ' + report.checks.unanswered + ' câu chưa trả lời' : ''}. Không tính vào điểm.</p>}
      {report.env && <p>Trình duyệt: {report.env.brand}{report.env.major ? ' ' + report.env.major : ''}
        {report.env.automation ? ' · báo đang bị điều khiển tự động' : ''}{report.env.managed ? ' · thiết bị được quản lý' : ''}</p>}
      {rows.length > 0 ? <div className="overflow-auto"><table className="min-w-full text-left">
        <thead><tr className="text-gray-500">
          <th className="pr-3">Câu</th><th className="pr-3">Hiển thị</th><th className="pr-3">Đến lần trả lời đầu</th><th className="pr-3">Tương tác</th>
          <th className="pr-3">Đọc / thao tác</th><th className="pr-3">Suy nghĩ (không thao tác)</th><th className="pr-3">Nhập văn bản</th>
          <th className="pr-3">Đổi đáp án</th><th className="pr-3">Rời vùng thi</th><th className="pr-3">Thời gian rời</th><th className="pr-3">Mất tiêu điểm</th>
          <th className="pr-3">Giữ chuột phải</th><th className="pr-3">Gián đoạn</th><th className="pr-3">Mất mạng</th><th>Thao tác bị chặn</th>
        </tr></thead>
        <tbody>{rows.map((row, i) => { const time = timeBreakdown(row); return <tr key={i}>
          <td className="pr-3">{subjectLabel(row)}</td><td className="pr-3">{formatAway(row.shownMs)}</td>
          <td className="pr-3">{row.firstMs >= 0 ? formatAway(row.firstMs) : 'chưa trả lời'}</td><td className="pr-3">{formatAway(row.activeMs)}</td>
          <td className="pr-3">{formatAway(time.reading)}</td><td className="pr-3">{formatAway(time.thinking)}</td><td className="pr-3">{formatAway(time.typing)}</td>
          <td className="pr-3">{row.changes}</td><td className="pr-3">{row.leaves}</td><td className="pr-3">{formatAway(row.awayMs)}</td><td className="pr-3">{formatAway(time.away)}</td>
          <td className="pr-3">{row.holds ?? 0}</td><td className="pr-3">{row.interrupts}</td><td className="pr-3">{formatAway(time.network)}</td><td>{row.blockedMouse + row.blockedKeys}</td>
        </tr>; })}</tbody>
      </table></div> : <p>Chưa có số liệu theo câu.</p>}
      {report.behavior?.device === 'touch' && <p>Thiết bị cảm ứng: không có số liệu chuột rời vùng thi hay giữ chuột phải.</p>}
      <p className="text-gray-500">Thời gian trả lời ngắn, ngồi yên hay không di chuột không phải bằng chứng gian lận. Số liệu chỉ hỗ trợ giáo viên xem xét bối cảnh.</p>
    </div>
  );
}

/**
 * The responsible teacher's monitoring panel: attempts ordered by review level, the merged
 * chronological log with filters, review marks and a safe CSV export. Nothing here changes a
 * score, an attempt or an account.
 */
export default function IntegrityLog({ examId, examTitle = '', alerts = [], error = false }) {
  const [student, setStudent] = useState('');
  const [type, setType] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [trace, setTrace] = useState('');
  const [lookup, setLookup] = useState(null);
  const code = normalizeTrace(trace);
  const overflow = alerts.length >= 200;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  // Older submissions may no longer be in the recent feed. Only a full code
  // issues a scoped read. Never choose the first result when codes coincide.
  useEffect(() => {
    if (!overflow || !/^[A-F0-9]{12}$/.test(code)) return;
    let cancelled = false;
    const source = collection(db, 'exams', examId, 'alerts');
    getDocsFromServer(query(source, where('traceCode', '==', code))).then(snapshot => {
      if (!cancelled) setLookup({ code, rows: snapshot.docs.map(s => ({ ...s.data(), id: s.id })) });
    }).catch(() => { if (!cancelled) setLookup({ code, error: true }); });
    return () => { cancelled = true; };
  }, [code, examId, overflow]);
  const ordered = useMemo(() => {
    const older = lookup?.code === code ? lookup.rows || [] : [];
    const candidates = new Map([...older, ...alerts].map(a => [a.id, a]));
    return byAttention([...candidates.values()].filter(a => matchesTrace(a, code)));
  }, [alerts, code, lookup]);
  const log = useMemo(() => mergedLog(ordered), [ordered]);
  const types = useMemo(() => [...new Map(log.map(row => [eventType(row), eventLabel({ ...row, cause: undefined, auto: false })])).entries()], [log]);
  const shown = filterLog(log, { student, type });
  const attention = alerts.filter(a => (a.level || 0) >= 2 && reviewState(a) !== 'reviewed').length;

  if (error) return <p role="status">Chưa tải được nhật ký giám sát. Hãy tải lại trang.</p>;
  if (!alerts.length) return null;

  const markReviewed = async alert => {
    setBusy(alert.id); setMessage('');
    try { await reviewIntegrity({ examId, attemptId: alert.id }); setMessage('Đã đánh dấu đã xem xét: ' + alert.studentName + '.'); }
    catch (e) { setMessage(e.message || 'Chưa đánh dấu được. Vui lòng thử lại.'); }
    finally { setBusy(''); }
  };
  const exportCsv = () => {
    const blob = new Blob([toCsv(logCsvRows(shown, new Map(ordered.map(a => [a.id, a]))))], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'Nhat_ky_giam_sat_' + (examTitle || examId).replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60) + '.csv';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <details className="text-sm border border-gray-200 rounded bg-white" open={attention > 0}>
      <summary className="cursor-pointer px-3 py-2 font-semibold">
        Nhật ký giám sát · {alerts.length} lượt thi{attention > 0 && <span className="text-red-700"> · {attention} lượt cần xem xét</span>}
      </summary>
      <div className="px-3 pb-3 space-y-3">
        <p className="text-xs text-gray-500">Mức xem xét chỉ giúp sắp xếp thứ tự kiểm tra, không phải kết luận gian lận. Hệ thống không tự hủy bài, khóa tài khoản hay đổi điểm.</p>
        {message && <p role="status" className="text-xs text-blue-800">{message}</p>}
        <label className="text-xs">Tra mã watermark{' '}
          <input type="search" maxLength={24} value={trace} placeholder="Mã trên đề thi"
            onChange={event => { setTrace(event.target.value); setStudent(''); setType(''); }}
            className="border border-gray-200 rounded px-2 py-1"/>
        </label>
        {code && <span role="status" className="text-xs">
          {overflow && code.length === 12 && lookup?.code !== code && /^[A-F0-9]+$/.test(code) ? 'Đang tra mã…' :
            lookup?.code === code && lookup.error ? 'Chưa tải được các lượt cũ' :
              ordered.length ? 'Khớp ' + ordered.length + ' lượt' : 'Không tìm thấy mã trong các lượt đã tải'}
        </span>}
        {overflow && <p className="text-xs">Hiển thị các lượt đang thi và 200 lượt gần đây. Nhập đủ 12 ký tự để tra cả lượt cũ.</p>}
        <ul aria-label="Lượt thi theo mức xem xét" aria-live="polite" className="space-y-2">
          {ordered.map(alert => {
            const review = reviewState(alert);
            const live = presence(alert, now);
            const unsupported = Object.entries(alert.capabilities || {}).filter(([, v]) => v === false)
              .map(([k]) => ({ keyboardLock: 'Keyboard Lock', mutationObserver: 'MutationObserver', broadcastChannel: 'BroadcastChannel', documentPip: 'Document PiP' })[k]);
            return <li key={alert.id} className="border-b border-gray-100 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <LevelBadge level={alert.level || 0}/>
                <strong>{alert.studentName}</strong><span className="text-gray-500">#{alert.shortId} · Lần {alert.attemptNumber || 1} · Mã lượt {alert.id.slice(-8)}</span>
                <span className="text-gray-500">{live.state}</span>
                {review === 'reviewed' ? <span className="text-emerald-700 text-xs">Đã xem xét</span>
                  : <button type="button" disabled={busy === alert.id} onClick={() => markReviewed(alert)} className="text-xs underline text-blue-700">
                    {busy === alert.id ? 'Đang lưu…' : review === 'changed' ? 'Có sự kiện mới · Đánh dấu đã xem xét' : 'Đánh dấu đã xem xét'}</button>}
              </div>
              <p className="text-xs">
                {alert.traceCode && <strong>Mã watermark {alert.traceCode} · </strong>}
                {live.position && 'Vị trí gần nhất ' + live.position + ' · '}
                {live.seen ? 'Tín hiệu lúc ' + time(live.seen) : 'Chưa có thời điểm nhận tín hiệu'}
                {' · '}{live.observation}
              </p>
              {alert.focusCount != null && <p className="text-xs">Mất tiêu điểm {alert.focusCount} · Giữ chuột phải {alert.holdCount} · Phím chụp {alert.captureCount} · Gián đoạn {alert.gaps}</p>}
              {!!unsupported.length && <p className="text-xs">Trình duyệt không hỗ trợ {unsupported.join(', ')}</p>}
              {alert.reasons?.length > 0 && <p className="text-xs text-gray-600 mt-1">Lý do: {alert.reasons.slice(0, 6).map((reason, i) =>
                <span key={reason.c + '-' + i} title={REASON_HELP[reason.c] || undefined}>{i ? '; ' : ''}{reasonLabel(reason)}</span>)}</p>}
              {alert.status === 'submitted' && <ReportDetails attemptId={alert.id}/>}
            </li>;
          })}
        </ul>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">Học sinh<br/>
            <select value={student} onChange={e => setStudent(e.target.value)} className="border border-gray-200 rounded px-2 py-1">
              <option value="">Tất cả</option>
              {ordered.map(a => <option key={a.id} value={a.id}>{a.studentName} #{a.shortId} · Lần {a.attemptNumber || 1}</option>)}
            </select></label>
          <label className="text-xs">Loại sự kiện<br/>
            <select value={type} onChange={e => setType(e.target.value)} className="border border-gray-200 rounded px-2 py-1">
              <option value="">Tất cả</option>
              {types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          <button type="button" onClick={exportCsv} disabled={!shown.length} className="teacher-secondary-action">Xuất nhật ký (CSV)</button>
        </div>
        <div className="overflow-auto max-h-80">
          <table className="min-w-full text-left text-xs" aria-label="Nhật ký theo thời gian">
            <thead><tr className="text-gray-500"><th className="pr-3">Máy chủ nhận lúc</th><th className="pr-3">Học sinh</th><th className="pr-3">Câu / trang</th><th className="pr-3">Sự kiện</th><th>Thời lượng</th></tr></thead>
            <tbody>{shown.map((row, i) => <tr key={row.attemptId + i}>
              <td className="pr-3 whitespace-nowrap">{time(row.rx)}</td><td className="pr-3">{row.studentName} #{row.shortId}</td>
              <td className="pr-3">{subjectLabel(row)}</td><td className="pr-3">{eventLabel(row)}</td><td>{durationLabel(row)}</td>
            </tr>)}</tbody>
          </table>
          {!shown.length && <p className="text-xs text-gray-500">Không có sự kiện phù hợp bộ lọc.</p>}
        </div>
        <p className="text-xs text-gray-500">Vị trí theo thứ tự câu học sinh thấy. Nhật ký dùng số câu gốc. Mỗi lượt hiển thị tối đa 60 sự kiện gần nhất. Tín hiệu được cập nhật khoảng một phút một lần khi không có sự kiện.</p>
      </div>
    </details>
  );
}
