import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { listExams } from '../services/examApi';
import { toggleShared } from '../services/shareExam';
import { isShared } from '../utils/sharedExam';

/** The caller's own exams, each with a button that puts it on the "Đề thi" page or takes it away. */
export default function SharePicker({ onClose, onChanged }) {
  const modal = useRef(null);
  const [exams, setExams] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { modal.current.showModal(); }, []);
  useEffect(() => {
    let live = true;
    listExams().then(({ exams: own }) => live && setExams(own), e => live && setError(e.message));
    return () => { live = false; };
  }, []);

  const toggle = async exam => {
    setBusy(exam.id);
    const settings = await toggleShared(exam);
    setBusy('');
    if (!settings) return;
    setExams(own => own.map(e => (e.id === exam.id ? { ...e, ...settings } : e)));
    onChanged();
  };

  return (
    <dialog ref={modal} className="doc-upload" onClose={onClose} aria-label="Đăng đề của tôi">
      <h2>Đăng đề của tôi</h2>
      <p className="doc-note">Đề được đăng sẽ không dùng bảo mật và ai cũng làm được.</p>
      {error && <p role="alert" className="doc-error">{error}</p>}
      {!exams && !error && <p role="status" className="doc-note">Đang tải…</p>}
      {exams?.length === 0 && <p className="doc-note">Bạn chưa có đề thi nào. <Link to="/teacher">Tạo đề mới</Link></p>}
      <ul className="share-list">
        {exams?.map(exam => (
          <li key={exam.id}>
            <span>{exam.title}<small>{exam.questionCount} câu · {exam.duration} phút</small></span>
            <button type="button" className={isShared(exam) ? 'button-secondary' : 'button-primary'} disabled={Boolean(busy)} onClick={() => toggle(exam)}
              aria-label={`${isShared(exam) ? 'Gỡ' : 'Đăng'} ${exam.title}`}>{busy === exam.id ? 'Đang lưu…' : isShared(exam) ? 'Gỡ' : 'Đăng'}</button>
          </li>
        ))}
      </ul>
      <button type="button" className="button-secondary" onClick={() => modal.current.close()}>Đóng</button>
    </dialog>
  );
}
