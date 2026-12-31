import { useEffect, useRef, useState } from 'react';
import { fetchPdf } from '../services/documentStore';
import { drawPage, openPdf } from '../services/pdf';
import { updateDocument } from '@/features/exams/services/examApi';
import PrivacyFields from './PrivacyFields';

/** One page, drawn when it is about to be seen. */
function Page({ pdf, number }) {
  const canvas = useRef(null);
  useEffect(() => {
    const element = canvas.current;
    // The pages scroll inside their own box, so that box is the root the margin applies to.
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      drawPage(pdf, number, Math.min(1600, element.parentElement.clientWidth * (window.devicePixelRatio || 1)), element).catch(() => {});
    }, { root: element.parentElement, rootMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pdf, number]);
  return <canvas ref={canvas} width="595" height="842" role="img" aria-label={`Trang ${number}`} />;
}

export default function DocumentViewer({ document: info, onClose, onDelete, onChange }) {
  const modal = useRef(null);
  const [file, setFile] = useState(null); // { bytes, pdf }
  const [message, setMessage] = useState('Đang tải tài liệu…');
  const [access, setAccess] = useState(null); // being edited by the author
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { modal.current.showModal(); }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const bytes = await fetchPdf(info.id, done => live && setMessage(`Đang tải tài liệu… ${Math.round(done * 100)}%`));
      const pdf = await openPdf(bytes);
      if (live) { setFile({ bytes, pdf }); setMessage(''); }
    })().catch(error => { if (live) setMessage(error.message || 'Không mở được tài liệu.'); });
    return () => { live = false; };
  }, [info.id]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([file.bytes], { type: 'application/pdf' }));
    const link = window.document.createElement('a');
    link.href = url;
    link.download = info.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const editAccess = () => {
    setProblem('');
    setAccess(access ? null : { audience: info.audience, allowDownload: info.allowDownload, viewers: info.viewers });
  };
  const saveAccess = async () => {
    setSaving(true); setProblem('');
    try {
      onChange({ ...info, ...await updateDocument({ documentId: info.id, ...access }) });
      setAccess(null);
    } catch (error) { setProblem(error.message); }
    setSaving(false);
  };

  return (
    <dialog ref={modal} className="doc-viewer" onClose={onClose} aria-label={info.title} data-view-only={info.canDownload ? undefined : ''}>
      <div className="doc-viewer-bar">
        <h2>{info.title}</h2>
        {info.canDownload ? <button type="button" className="button-primary" disabled={!file} onClick={download}>Tải về</button>
          : <span className="doc-note">Chỉ xem</span>}
        {info.mine && <button type="button" className="button-secondary" aria-expanded={Boolean(access)} onClick={editAccess}>Quyền riêng tư</button>}
        {info.canDelete && <button type="button" className="button-secondary" onClick={onDelete}>Xóa</button>}
        <button type="button" className="button-secondary" onClick={() => modal.current.close()}>Đóng</button>
      </div>
      {access && <div className="doc-access">
        <PrivacyFields value={access} onChange={setAccess} disabled={saving} />
        {problem && <p role="alert" className="doc-error">{problem}</p>}
        <button type="button" className="button-primary" disabled={saving} onClick={saveAccess}>{saving ? 'Đang lưu…' : 'Lưu'}</button>
      </div>}
      <div className="doc-pages" onContextMenu={info.canDownload ? undefined : e => e.preventDefault()}>
        {message && <p role="status">{message}</p>}
        {file && Array.from({ length: file.pdf.numPages }, (_, i) => <Page key={i} pdf={file.pdf} number={i + 1} />)}
      </div>
    </dialog>
  );
}
