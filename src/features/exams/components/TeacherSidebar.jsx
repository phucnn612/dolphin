import AssistantButton from "@/features/assistant/components/AssistantButton";
import { NavLink, Link } from 'react-router-dom';

export default function TeacherSidebar() {
  return (
    <aside className="teacher-sidebar">
      <Link to="/" className="brand" aria-label="Dolphin — Trang chủ">Dolphin</Link>
      <AssistantButton />
      <nav aria-label="Điều hướng giáo viên" className="teacher-links">
        <NavLink to="/teacher" end>Tạo đề thi</NavLink>
        <NavLink to="/teacher/exams">Đề thi của tôi</NavLink>
        <NavLink to="/friends">Bạn bè</NavLink>
        <NavLink to="/student">Học sinh</NavLink>
      </nav>
    </aside>
  );
}
