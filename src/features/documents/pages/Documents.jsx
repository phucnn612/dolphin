import { useCallback, useEffect, useRef, useState } from 'react';
import { listDocuments } from '@/features/exams/services/examApi';
import DocumentCard from '../components/DocumentCard';
import DocumentUpload from '../components/DocumentUpload';
import DocumentViewer from '../components/DocumentViewer';
import { removeDocument } from '../services/removeDocument';
import { ACCEPT } from '../services/toPdf';

export default function Documents() {
  const [list, setList] = useState({ documents: [], more: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(null);
  const [opened, setOpened] = useState(null);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const input = useRef(null);
  const latest = useRef(0);

  const load = useCallback(async before => {
    const turn = ++latest.current; // an answer to an older search must not replace a newer one
    setLoading(true); setError('');
    try {
      const next = await listDocuments({ ...(before && { before }), ...(search && { search }) });
      if (turn !== latest.current) return;
      setList(current => ({ ...next, documents: before ? [...current.documents, ...next.documents] : next.documents }));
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

  const remove = async () => {
    if (!await removeDocument(opened)) return;
    setList(current => ({ ...current, documents: current.documents.filter(d => d.id !== opened.id) }));
    setOpened(null);
  };

  const change = next => {
    setList(current => ({ ...current, documents: current.documents.map(d => (d.id === next.id ? next : d)) }));
    setOpened(next);
  };

  return (
    <div className="documents page-width">
      <div className="documents-heading">
        <div>
          <h1>Tài liệu</h1>
          <p>Nhận PDF, Word (.docx), ảnh và văn bản. File được tự chuyển thành PDF.</p>
        </div>
        <button type="button" className="button-primary" onClick={() => input.current.click()}>Đăng tài liệu</button>
        <input ref={input} type="file" accept={ACCEPT} hidden aria-label="Chọn file để đăng"
          onChange={e => { setPicked(e.target.files[0] || null); e.target.value = ''; }} />
      </div>
      <input type="search" className="documents-search" value={typed} maxLength={100} onChange={e => setTyped(e.target.value)}
        placeholder="Tìm theo tên tài liệu hoặc người đăng" aria-label="Tìm tài liệu" />
      {error && <p role="alert" className="doc-error">{error} <button type="button" className="button-secondary" onClick={() => load()}>Thử lại</button></p>}
      {!loading && !error && !list.documents.length && <p className="doc-note">{search ? `Không tìm thấy tài liệu nào cho "${search}".` : 'Chưa có tài liệu nào.'}</p>}
      <ul className="documents-grid">
        {list.documents.map(info => <DocumentCard key={info.id} document={info} onOpen={() => setOpened(info)} />)}
      </ul>
      {loading && <p role="status" className="doc-note">Đang tải danh sách…</p>}
      {!loading && list.more && <button type="button" className="button-secondary" onClick={() => load(list.next)}>Xem thêm</button>}

      {picked && <DocumentUpload file={picked} onClose={() => setPicked(null)} onPublished={() => { setPicked(null); load(); }} />}
      {opened && <DocumentViewer document={opened} onClose={() => setOpened(null)} onDelete={remove} onChange={change} />}
    </div>
  );
}
