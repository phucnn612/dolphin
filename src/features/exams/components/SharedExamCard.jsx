import { Link } from 'react-router-dom';

const date = time => new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const moment = time => new Date(time).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

/** An exam open to everyone. `onRemove` is given where its teacher may take it away. */
export default function SharedExamCard({ exam, onRemove, heading: Heading = 'h2' }) {
  return (
    <li>
      <Heading>{exam.title}</Heading>
      <p>{exam.questionCount} câu · {exam.duration} phút</p>
      <p className="doc-meta">{exam.teacherName} · {date(exam.publicAt)}</p>
      <div className="action-row">
        {exam.opensAt ? <span className="doc-badge">Mở lúc {moment(exam.opensAt)}</span>
          : <Link className="button-primary" to={`/student/exam/${exam.id}`} aria-label={`Làm bài ${exam.title}`}>Làm bài</Link>}
        {onRemove && exam.canRemove && <button type="button" className="button-secondary" onClick={() => onRemove(exam)} aria-label={`Gỡ ${exam.title}`}>Gỡ</button>}
      </div>
    </li>
  );
}
