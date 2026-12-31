import { useEffect, useState } from 'react';
import { VIOLATION_LABELS } from '../utils/examSecurity';
import { KIND_LABELS, isIncident } from '../utils/integrityReport';

const WINDOW_MS = 15 * 60 * 1000;
const millisOf = value => (typeof value?.toMillis === 'function' ? value.toMillis() : 0);

// Only the most recent signal per attempt is shown here. The complete log is in the
// monitoring panel and the report kept with the submission. Alerts come from useExamAlerts.
export default function LiveExamAlerts({ alerts = [], error = false }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(tick);
  }, []);
  const recent = alerts.filter(item => isIncident(item) && millisOf(item.receivedAt) >= now - WINDOW_MS).slice(0, 30);

  if (error) return <p role="status">Chưa nhận được cảnh báo trực tiếp. Hãy tải lại trang để thử lại.</p>;
  if (!recent.length) return null;
  return (
    <section aria-label="Giám sát trực tiếp" className="text-sm">
      <p className="font-semibold">Cảnh báo gần đây · 15 phút qua</p>
      <ul aria-live="polite" className="max-h-32 overflow-auto">
        {recent.map(item => (
          <li key={item.id}>
            {item.receivedAt.toDate().toLocaleTimeString('vi-VN')} · {item.studentName} (#{item.shortId})
            {' · '}{VIOLATION_LABELS[item.code] || KIND_LABELS[item.code] || 'Sự kiện giám sát'} · {item.count} sự kiện
          </li>
        ))}
      </ul>
    </section>
  );
}
