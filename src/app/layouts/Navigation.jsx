import AssistantButton from "@/features/assistant/components/AssistantButton";
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/auth/hooks/useAuth';
import AccountMenu from '@/shared/components/AccountMenu';

export default function Navigation() {
  const { currentUser } = useAuth();
  const { pathname } = useLocation();
  return (
    <header className="site-header">
      <a href="#main-content" className="skip-link">Chuyển đến nội dung</a>
      <div className="header-inner page-width">
        <Link to="/" className="brand" aria-label="Dolphin — Trang chủ">Dolphin</Link>
        <nav className="site-nav" aria-label="Điều hướng chính">
          <NavLink to="/" end>Trang chủ</NavLink>
          {currentUser && <>
            <NavLink to="/teacher">Giáo viên</NavLink>
            <NavLink to="/student">Học sinh</NavLink>
            <NavLink to="/documents">Tài liệu</NavLink>
            <NavLink to="/friends">Bạn bè</NavLink>
          </>}
        </nav>
        <AssistantButton />
        {currentUser ? <AccountMenu /> : pathname !== '/login' && (
          <Link to="/login" className="button-secondary">Đăng nhập</Link>
        )}
      </div>
      {currentUser && pathname.startsWith('/teacher') && (
        <nav className="teacher-tabs page-width" aria-label="Điều hướng giáo viên">
          <NavLink to="/teacher" end>Tạo đề thi</NavLink>
          {/* Also lit on an exam's submissions page, which lives under /teacher/exam/. */}
          <Link to="/teacher/exams" {...(pathname.startsWith('/teacher/exam') && { className: 'active', 'aria-current': 'page' })}>Đề thi của tôi</Link>
        </nav>
      )}
    </header>
  );
}
