import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useDocumentTitle from '@/shared/hooks/useDocumentTitle';
import { listSharedExams, shareExam } from '../services/examApi';
import SharePicker from '../components/SharePicker';

const date = time => new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const moment = time => new Date(time).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Exams that teachers gave to everyone. */
export default function PublicExams() {
  useDocumentTitle('Dolphin | Đề thi');
  const [list, setList] = useState({ exams: [], more: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const latest = useRef(0);

  const load = useCallback(async before => {
    const turn = ++latest.current; // an answer to an older search must not replace a newer one
    setLoading(true); setError('');
    try {
      const next = await listSharedExams({ ...(before && { before }), ...(search && { search }) });
      if (turn !== latest.current) return;
      setList(current => ({ ...next, exams: before ? [...current.exams, ...next.exams] : next.exams }));
    } catch (e) { if (turn === latest.current) setError(e.message); }
    if (turn === latest.current) setLoading(false);
  }, [search]);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);
  // Search once the typing pauses, not at every letter.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 400);
    return () => clearTimeout(timer);
  }, [typed]);

  const remove = async exam => {
    if (!window.confirm(`Gỡ "${exam.title}" khỏi trang Đề thi? Đề vẫn còn trong Đề thi của giáo viên.`)) return;
    try {
      await shareExam({ examId: exam.id, shared: false });
      setList(current => ({ ...current, exams: current.exams.filter(e => e.id !== exam.id) }));
    } catch (e) { window.alert(e.message); }
  };

  return (
    <div className="documents page-width">
      <div className="documents-heading">
        <div>
          <h1>Đề thi</h1>
          <p>Đề do giáo viên đăng công khai, ai cũng làm được.</p>
        </div>
        <button type="button" className="button-primary" onClick={() => setPicking(true)}>Đăng đề của tôi</button>
      </div>
      <input type="search" className="documents-search" value={typed} maxLength={100} onChange={e => setTyped(e.target.value)}
        placeholder="Tìm theo tên đề hoặc giáo viên" aria-label="Tìm đề thi" />
      {error && <p role="alert" className="doc-error">{error} <button type="button" className="button-secondary" onClick={() => load()}>Thử lại</button></p>}
      {!loading && !error && !list.exams.length && <p className="doc-note">{search ? `Không tìm thấy đề nào cho "${search}".` : 'Chưa có đề thi nào được đăng.'}</p>}
      <ul className="shared-exams">
        {list.exams.map(exam => (
          <li key={exam.id}>
            <h2>{exam.title}</h2>
            <p>{exam.questionCount} câu · {exam.duration} phút</p>
            <p className="doc-meta">{exam.teacherName} · {date(exam.publicAt)}</p>
            <div className="action-row">
              {exam.opensAt ? <span className="doc-badge">Mở lúc {moment(exam.opensAt)}</span>
                : <Link className="button-primary" to={`/student/exam/${exam.id}`} aria-label={`Làm bài ${exam.title}`}>Làm bài</Link>}
              {exam.canRemove && <button type="button" className="button-secondary" onClick={() => remove(exam)} aria-label={`Gỡ ${exam.title}`}>Gỡ</button>}
            </div>
          </li>
        ))}
      </ul>
      {loading && <p role="status" className="doc-note">Đang tải danh sách…</p>}
      {!loading && list.more && <button type="button" className="button-secondary" onClick={() => load(list.next)}>Xem thêm</button>}
      {picking && <SharePicker onClose={() => setPicking(false)} onChanged={() => load()} />}
    </div>
  );
}
