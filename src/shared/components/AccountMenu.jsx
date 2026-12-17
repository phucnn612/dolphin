import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { signOut } from 'firebase/auth';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { auth } from '@/shared/config/firebase';

const ITEMS = [
  { to: '/', label: 'Trang chủ', match: (p) => p === '/' },
  { to: '/teacher', label: 'Không gian giáo viên', match: (p) => p.startsWith('/teacher') },
  { to: '/student', label: 'Không gian học sinh', match: (p) => p.startsWith('/student') },
  { to: '/friends', label: 'Bạn bè', match: (p) => p.startsWith('/friends') },
];

/** Single account menu shared by the public header and the teacher workspace. */
export default function AccountMenu({ className = '' }) {
  const { currentUser } = useAuth();
  const { pathname } = useLocation();
  const [error, setError] = useState('');
  if (!currentUser) return null;

  const close = (el) => el.closest('details')?.removeAttribute('open');
  const logout = async () => {
    try { await signOut(auth); } catch { setError('Chưa thể đăng xuất. Vui lòng thử lại.'); }
  };
  const name = currentUser.displayName || 'Tài khoản';

  return (
    <details
      className={`account-menu ${className}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.currentTarget.removeAttribute('open');
          e.currentTarget.querySelector('summary')?.focus();
        }
      }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.removeAttribute('open'); }}
    >
      <summary aria-label={`Menu tài khoản của ${name}`}>
        <span className="account-name">{name}</span>
      </summary>
      <div className="account-dropdown">
        <span className="account-id">Mã cá nhân #{currentUser.shortId}</span>
        {ITEMS.map(({ to, label, match }) => (
          <Link key={to} to={to} aria-current={match(pathname) ? 'page' : undefined} onClick={(e) => close(e.currentTarget)}>
{label}
          </Link>
        ))}
        <button type="button" onClick={logout}>Đăng xuất</button>
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
