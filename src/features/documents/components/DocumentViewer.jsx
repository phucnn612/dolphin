import { useEffect, useRef, useState } from 'react';
import { openDocument } from '../services/documentStore';
import { drawPage, openParts } from '../services/pdf';
import { updateDocument } from '@/features/exams/services/examApi';
import PrivacyFields from './PrivacyFields';

/** One page: drawn when it is about to be seen, given back when it is far away. */
function Page({ pdf, number, width, shape, cover }) {
  const canvas = useRef(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(shape);

  useEffect(() => {
    const element = canvas.current;
    // The pages scroll inside their own box, so that box is the root the margin applies to.
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1).isIntersecting),
      { root: element.parentElement, rootMargin: '800px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!near) { element.width = element.height = 1; return; }
    let live = true;
    // A short wait: pages that only fly past are neither fetched nor drawn.
    const timer = setTimeout(async () => {
      try {
        const drawn = await drawPage(pdf, number, Math.min(2000, element.clientWidth * (window.devicePixelRatio || 1)));
        if (!live) return;
        element.width = drawn.width;
        element.height = drawn.height;
        element.getContext('2d').drawImage(drawn, 0, 0);
        setRatio(drawn.width / drawn.height);
      } catch { /* the page stays blank; a failed download is reported by the viewer */ }
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [pdf, number, near, width]);

  return <canvas ref={canvas} width="1" height="1" role="img" aria-label={`Trang ${number}`}
    style={{ aspectRatio: ratio, backgroundImage: cover && `url(${cover})` }} />;
}

export default function DocumentViewer({ document: info, onClose, onDelete, onChange }) {
  const { id, chunks, size, inFiles } = info;
  const modal = useRef(null);
  const frame = useRef(null);
  const pages = useRef(null);
  const position = useRef(0); // how far down the document, 0 to 1
  const reader = useRef(null); // { parts, retry }
  const [file, setFile] = useState(null); // { pdf, shape }
  const [width, setWidth] = useState(0);
  const [wide, setWide] = useState(false);
  const [failure, setFailure] = useState(null); // { message, retry }
  const [saved, setSaved] = useState(null); // progress of "Tải về", 0 to 1
  const [access, setAccess] = useState(null); // being edited by the author
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { modal.current.showModal(); }, []);
  useEffect(() => {
    let live = true;
    const parts = openDocument({ id, chunks, size, inFiles });
    const source = openParts(parts, error => setFailure({ message: error.message, retry: true }));
    reader.current = { parts, retry: source.retry };
    source.opened.then(async pdf => {
      const { width: w, height: h } = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (live) setFile({ pdf, shape: w / h });
    }).catch(() => { if (live) setFailure({ message: 'Không mở được tài liệu.' }); });
    return () => { live = false; source.close(); };
  }, [id, chunks, size, inFiles]);

  // Wider pages are taller: keep the reader at the same place, and draw sharp again.
  useEffect(() => {
    const box = pages.current;
    const observer = new ResizeObserver(() => {
      box.scrollTop = position.current * box.scrollHeight;
      setWidth(box.clientWidth);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Escape and the browser's own controls leave full screen too.
    const changed = () => { if (!document.fullscreenElement) setWide(false); };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  const toggleWide = () => {
    setWide(!wide);
    // Phones without full screen for pages (iPhone) still get the whole window.
    if (!wide) frame.current.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };

  const retry = () => { setFailure(null); reader.current.retry(); };

  const download = async () => {
    setSaved(0);
    try {
      const url = URL.createObjectURL(new Blob([await reader.current.parts.all(setSaved)], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = info.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setFailure({ message: error.message, retry: true }); }
    setSaved(null);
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
    <dialog ref={modal} className="doc-viewer" onClose={onClose} aria-label={info.title} data-wide={wide || undefined} data-view-only={info.canDownload ? undefined : ''}>
      {/* A <dialog> itself may not go full screen, so its content does. */}
      <div ref={frame} className="doc-viewer-frame">
        <div className="doc-viewer-bar">
          <h2>{info.title}</h2>
          {info.canDownload ? <button type="button" className="button-primary" disabled={saved !== null} onClick={download}>{saved === null ? 'Tải về' : `Đang tải ${Math.round(saved * 100)}%`}</button>
            : <span className="doc-note">Chỉ xem</span>}
          <button type="button" className="button-secondary" onClick={toggleWide}>{wide ? 'Thu nhỏ' : 'Toàn màn hình'}</button>
          {info.mine && <button type="button" className="button-secondary" aria-expanded={Boolean(access)} onClick={editAccess}>Quyền riêng tư</button>}
          {info.canDelete && <button type="button" className="button-secondary" onClick={onDelete}>Xóa</button>}
          <button type="button" className="button-secondary" onClick={() => modal.current.close()}>Đóng</button>
        </div>
        {access && <div className="doc-access">
          <PrivacyFields value={access} onChange={setAccess} disabled={saving} />
          {problem && <p role="alert" className="doc-error">{problem}</p>}
          <button type="button" className="button-primary" disabled={saving} onClick={saveAccess}>{saving ? 'Đang lưu…' : 'Lưu'}</button>
        </div>}
        {failure && <p role="alert" className="doc-failure doc-error">{failure.message} {failure.retry && <button type="button" className="button-secondary" onClick={retry}>Thử lại</button>}</p>}
        <div ref={pages} className="doc-pages" onContextMenu={info.canDownload ? undefined : e => e.preventDefault()}
          onScroll={e => { position.current = e.currentTarget.scrollTop / e.currentTarget.scrollHeight; }}>
          {file ? Array.from({ length: file.pdf.numPages }, (_, i) => <Page key={i} pdf={file.pdf} number={i + 1} width={width} shape={file.shape} cover={i ? undefined : info.thumb} />)
            : <>
              {!failure && <p role="status" className="doc-note">Đang mở tài liệu…</p>}
              <img src={info.thumb} alt="Trang đầu của tài liệu" />
            </>}
        </div>
      </div>
    </dialog>
  );
}
