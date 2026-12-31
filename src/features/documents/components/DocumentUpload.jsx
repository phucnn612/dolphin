import { useEffect, useRef, useState } from 'react';
import { publishPdf } from '../services/documentStore';
import { coverImage, openPdf } from '../services/pdf';
import { toPdf } from '../services/toPdf';
import PrivacyFields from './PrivacyFields';

/** Converts the chosen file, lets the user name it, then publishes it. */
export default function DocumentUpload({ file, onClose, onPublished }) {
  const modal = useRef(null);
  const [title, setTitle] = useState(() => file.name.replace(/\.[^.]+$/, '').slice(0, 150));
  const [ready, setReady] = useState(null); // { bytes, pages, thumb }
  const [message, setMessage] = useState('Đang chuyển sang PDF…');
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [access, setAccess] = useState({ audience: 'all', allowDownload: true, viewers: [] });

  useEffect(() => { modal.current.showModal(); }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const bytes = await toPdf(file, page => live && setMessage(`Đang chuyển sang PDF… trang ${page}`));
      const pdf = await openPdf(bytes);
      const thumb = await coverImage(pdf);
      if (live) { setReady({ bytes, pages: pdf.numPages, thumb }); setMessage(''); }
    })().catch(error => { if (live) { setFailed(true); setMessage(error.message || 'Không chuyển được file này.'); } });
    return () => { live = false; };
  }, [file]);

  const publish = async event => {
    event.preventDefault();
    setSending(true); setFailed(false); setMessage('Đang đăng…');
    try {
      await publishPdf({ ...ready, title: title.trim(), access }, done => setMessage(`Đang đăng… ${Math.round(done * 100)}%`));
      onPublished();
    } catch (error) { setFailed(true); setMessage(error.message); setSending(false); }
  };

  return (
    // Escape must not abandon an upload half way.
    <dialog ref={modal} className="doc-upload" onClose={onClose} onCancel={e => sending && e.preventDefault()} aria-label="Đăng tài liệu">
      <form onSubmit={publish}>
        <h2>Đăng tài liệu</h2>
        {ready && <div className="doc-upload-preview">
          <img src={ready.thumb} alt="Trang đầu của tài liệu" />
          <p>{ready.pages} trang · {(ready.bytes.length / 1048576).toFixed(1)} MB · PDF</p>
        </div>}
        <label htmlFor="doc-title">Tên tài liệu</label>
        <input id="doc-title" value={title} maxLength={150} required disabled={sending} onChange={e => setTitle(e.target.value)} />
        <PrivacyFields value={access} onChange={setAccess} disabled={sending} />
        {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'doc-error' : 'doc-note'}>{message}</p>}
        <div className="action-row">
          <button type="submit" className="button-primary" disabled={!ready || sending || !title.trim()}>Đăng</button>
          <button type="button" className="button-secondary" disabled={sending} onClick={() => modal.current.close()}>Hủy</button>
        </div>
      </form>
    </dialog>
  );
}
