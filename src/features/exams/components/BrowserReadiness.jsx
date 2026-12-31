import { readinessChecks } from '../utils/browserEnvironment';

/** Lobby: whether this browser can take a monitored exam, and only what must be put right first. */
export default function BrowserReadiness({ env, profile }) {
  const checks = readinessChecks(env, { profile, framed: window.self !== window.top, secure: window.isSecureContext });
  if (!checks.length) return null;
  const blocking = checks.filter(c => c.required && !c.ok);
  if (!blocking.length) return <p className="text-xs text-emerald-800">Kiểm tra trình duyệt: đạt</p>;
  return (
    <div className="text-xs text-red-700">
      <p className="font-semibold">Kiểm tra trình duyệt: cần xử lý trước khi thi</p>
      <ul className="list-disc pl-4" aria-label="Kết quả kiểm tra trình duyệt">{blocking.map(c => <li key={c.id}>{c.label}</li>)}</ul>
    </div>
  );
}
