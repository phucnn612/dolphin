import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { isShared } from '../utils/sharedExam';

/** The "Tùy chọn" button of one exam and its list. An action without a handler is left out. */
export default function ExamMenu({ exam, onAccess, onReview, onSecurity, onDuration, onShare, onDelete }) {
  const root = useRef(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const copyLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/student/exam/${exam.id}`);
    alert('Sao chép link bài thi thành công!');
  };
  const actions = [
    [isShared(exam) ? 'Gỡ khỏi trang Đề thi' : 'Đăng lên trang Đề thi', onShare],
    ['Quyền truy cập', onAccess],
    ['Chế độ xem lại bài thi', onReview],
    ['Toàn màn hình & bảo mật', onSecurity],
    ['Điều chỉnh thời gian', onDuration],
  ].filter(([, run]) => run);

  return (
    <div className="exam-menu" ref={root}>
      <button type="button" className="button-secondary" aria-label={`Tùy chọn ${exam.title}`} aria-expanded={open} onClick={() => setOpen(!open)}>Tùy chọn</button>
      {open && <div className="exam-menu-list" onClick={() => setOpen(false)}>
        <button type="button" onClick={copyLink}>Sao chép liên kết</button>
        <Link to={`/teacher/exam/${exam.id}/submissions`}>Thống kê điểm</Link>
        {actions.map(([label, run]) => <button key={label} type="button" onClick={() => run(exam)}>{label}</button>)}
        <button type="button" className="exam-menu-danger" onClick={() => onDelete(exam.id)}>Xóa đề thi</button>
      </div>}
    </div>
  );
}
