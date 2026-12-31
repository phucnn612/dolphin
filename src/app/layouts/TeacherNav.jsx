import { Link, NavLink, useLocation } from 'react-router-dom';

/** The teacher's vertical bar. It lives in the layout, so it stays put while pages change. */
export default function TeacherNav() {
  const { pathname } = useLocation();
  return (
    <nav className="teacher-nav" aria-label="Điều hướng giáo viên">
      <NavLink to="/teacher" end>Tạo đề thi</NavLink>
      {/* Also lit on an exam's submissions page, which lives under /teacher/exam/. */}
      <Link to="/teacher/exams" {...(pathname.startsWith('/teacher/exam') && { className: 'active', 'aria-current': 'page' })}>Đề thi của tôi</Link>
    </nav>
  );
}
