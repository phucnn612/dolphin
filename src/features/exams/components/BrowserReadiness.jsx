import { readinessChecks } from '../utils/browserEnvironment';

/** Lobby summary of what this browser supports for a monitored attempt. */
export default function BrowserReadiness({ env, profile }) {
  const checks = readinessChecks(env, { profile, framed: window.self !== window.top, secure: window.isSecureContext });
  if (!checks.length) return null;
  const blocking = checks.filter(c => c.required && !c.ok);
  const passed = checks.filter(c => c.ok).length;
  return (
    <details className="text-xs" open={blocking.length > 0}>
      <summary className="cursor-pointer font-semibold">Kiểm tra trình duyệt: {passed}/{checks.length} đạt{blocking.length ? ' · cần xử lý trước khi thi' : ''}</summary>
      <ul className="mt-1 space-y-0.5" aria-label="Kết quả kiểm tra trình duyệt">
        {checks.map(c => <li key={c.id} className={c.ok ? 'text-emerald-800' : c.required ? 'text-red-700' : 'text-amber-800'}>
          {c.ok ? 'Đạt' : c.required ? 'Chưa đạt' : ['keyboard', 'tabs', 'observer', 'pip'].includes(c.id) ? 'Trình duyệt không hỗ trợ' : 'Lưu ý'} · {c.label}
        </li>)}
      </ul>
      <p className="mt-1 text-gray-600">Trang web không kiểm soát được tiện ích mở rộng, trợ lý AI tích hợp hay phần mềm bên ngoài trình duyệt; nhà trường quản lý các mục này bằng chính sách thiết bị.</p>
    </details>
  );
}
