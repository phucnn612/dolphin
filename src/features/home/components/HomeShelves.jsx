import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listDocuments, listSharedExams } from '@/features/exams/services/examApi';
import DocumentCard from '@/features/documents/components/DocumentCard';
import SharedExamCard from '@/features/exams/components/SharedExamCard';
import { removeDocument } from '@/features/documents/services/removeDocument';

const DocumentViewer = lazy(() => import('@/features/documents/components/DocumentViewer'));
const SHOWN = 6;

function Shelf({ title, to, items, empty, children }) {
  return (
    <div className="home-shelf">
      <div className="home-shelf-heading"><h2>{title}</h2><Link to={to}>Xem tất cả</Link></div>
      {!items ? <p role="status" className="doc-note">Đang tải…</p>
        : items.failed ? <p role="alert" className="doc-note">Chưa tải được danh sách. Hãy tải lại trang.</p>
          : items.length ? children : <p className="doc-note">{empty}</p>}
    </div>
  );
}

/** The newest shared exams and documents, at the foot of the home page. */
export default function HomeShelves() {
  const [exams, setExams] = useState(null);
  const [documents, setDocuments] = useState(null);
  const [opened, setOpened] = useState(null);
  useEffect(() => {
    let live = true;
    const show = (request, name, set) => request.then(found => live && set(found[name]), () => live && set({ failed: true }));
    show(listSharedExams({ limit: SHOWN }), 'exams', setExams);
    show(listDocuments({ limit: SHOWN }), 'documents', setDocuments);
    return () => { live = false; };
  }, []);

  const change = next => { setDocuments(list => list.map(d => (d.id === next.id ? next : d))); setOpened(next); };
  const remove = async () => {
    if (!await removeDocument(opened)) return;
    setDocuments(list => list.filter(d => d.id !== opened.id));
    setOpened(null);
  };

  return <>
    <Shelf title="Đề thi mới" to="/exams" items={exams} empty="Chưa có đề thi nào được đăng.">
      <ul className="shared-exams">{exams?.length > 0 && exams.map(exam => <SharedExamCard key={exam.id} exam={exam} heading="h3" />)}</ul>
    </Shelf>
    <Shelf title="Tài liệu mới" to="/documents" items={documents} empty="Chưa có tài liệu nào.">
      <ul className="documents-grid">{documents?.length > 0 && documents.map(info => <DocumentCard key={info.id} document={info} onOpen={() => setOpened(info)} />)}</ul>
    </Shelf>
    {opened && <Suspense fallback={null}><DocumentViewer document={opened} onClose={() => setOpened(null)} onDelete={remove} onChange={change} /></Suspense>}
  </>;
}
