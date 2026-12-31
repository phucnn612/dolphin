const date = time => new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const rights = info => [info.audience === 'chosen' && 'Riêng tư', (info.mine ? !info.allowDownload : !info.canDownload) && 'Chỉ xem'].filter(Boolean).join(' · ');

/** First page on top, the pages behind it showing as stacked sheets. */
export default function DocumentCard({ document: info, onOpen }) {
  const behind = Math.min(2, info.pages - 1);
  return (
    <li>
      <button type="button" className="doc-card" onClick={onOpen}>
        <span className="doc-stack">
          {Array.from({ length: behind }, (_, i) => <span key={i} className="doc-sheet" data-layer={behind - i} />)}
          <span className="doc-sheet doc-front"><img src={info.thumb} alt="" loading="lazy" /></span>
        </span>
        <span className="doc-title">{info.title}</span>
        <span className="doc-meta">{info.authorName} · {date(info.publishedAt)}</span>
        {rights(info) && <span className="doc-badge">{rights(info)}</span>}
      </button>
    </li>
  );
}
