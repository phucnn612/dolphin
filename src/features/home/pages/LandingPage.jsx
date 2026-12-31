import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import useDocumentTitle from '@/shared/hooks/useDocumentTitle';
import DocumentModal from '@/shared/components/DocumentModal';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { footerDocuments } from '../content/footerContent';

// The lists need the exam API; a visitor who is not signed in does not load it.
const HomeShelves = lazy(() => import('../components/HomeShelves'));

const resources = [
  ['guide', 'Hướng dẫn'], ['support', 'Hỗ trợ'],
  ['terms', 'Điều khoản'], ['privacy', 'Bảo mật'],
];

export default function LandingPage() {
  useDocumentTitle('Dolphin | Đề thi');
  const { currentUser, loading } = useAuth();
  const [activeDoc, setActiveDoc] = useState(null);
  return (
    <div className="home page-width">
      <h1>Đề thi</h1>
      <section>
        <h2>Giáo viên</h2>
        <div className="action-row">
          <Link className="button-primary" to="/teacher?source=file">Nhập đề từ tệp</Link>
          <Link className="button-secondary" to="/teacher">Soạn câu hỏi</Link>
          <Link className="button-secondary" to="/teacher/exams">Đề thi của tôi</Link>
        </div>
      </section>
      <section>
        <h2>Học sinh</h2>
        <div className="action-row">
          <Link className="button-primary" to="/student">Vào thi bằng mã</Link>
          <Link className="button-secondary" to="/student?view=history">Lịch sử bài làm</Link>
        </div>
      </section>
      {currentUser ? <Suspense fallback={null}><HomeShelves key={currentUser.uid} uid={currentUser.uid} /></Suspense>
        : !loading && <div className="home-shelf"><p className="doc-note"><Link to="/login">Đăng nhập</Link> để xem đề thi và tài liệu mới đăng.</p></div>}
      <footer className="action-row">
        {resources.map(([key, label]) => (
          <button key={key} onClick={() => setActiveDoc(key)}>{label}</button>
        ))}
        <a href="https://zalo.me/0328635738" target="_blank" rel="noreferrer">Liên hệ Zalo</a>
      </footer>
      <DocumentModal isOpen={!!activeDoc} onClose={() => setActiveDoc(null)}
        title={footerDocuments[activeDoc]?.title} content={footerDocuments[activeDoc]?.content} />
    </div>
  );
}
