import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RichTextRenderer from '@/shared/components/RichTextRenderer';
import { examImages } from '@/shared/utils/examImages';
import { wrongAnswerItems, wrongAnswersFileName } from '../utils/wrongAnswers';

const PROTECTED = /https:\/\/dolphin\.invalid\/media\/([A-Za-z0-9]{20})/g;

/** Exam pictures are only served to signed-in calls: put their data into the text before exporting. */
async function embedImages(items) {
  const json = JSON.stringify(items);
  const found = new Map(Array.from(json.matchAll(PROTECTED), m => [m[0], m[1]]));
  const data = new Map();
  await Promise.all(Array.from(found, async ([url, imageId]) => data.set(url, await examImages.load(imageId))));
  return found.size ? JSON.parse(json.replace(PROTECTED, url => data.get(url))) : items;
}

/** "Xuất câu làm sai": a preview of the sheet, saved as Word or printed to PDF. */
export default function WrongAnswersExport({ submission, questions }) {
  const modal = useRef(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [message, setMessage] = useState('');
  useEffect(() => { if (open) modal.current.showModal(); }, [open]);
  if (!questions.length) return null;

  const skipped = items?.filter(item => item.status === 'Chưa chọn').length;
  const note = submission.originalPaper ? 'Đề giữ bố cục gốc: nội dung đầy đủ của từng câu nằm trong tệp đề.' : '';
  const start = async () => {
    setOpen(true); setItems(null); setMessage('Đang chuẩn bị…');
    try {
      setItems(await embedImages(wrongAnswerItems(questions, submission.answers, submission.mathDictionary)));
      setMessage('');
    } catch { setMessage('Không tải được hình trong đề. Kiểm tra mạng rồi mở lại.'); }
  };
  const saveWord = async () => {
    setMessage('Đang tạo file Word…');
    try {
      const [{ wrongAnswersDocx }, { download }] = await Promise.all([import('../services/wrongAnswersDocx'), import('../services/examExports')]);
      const bytes = await wrongAnswersDocx({ title: submission.examTitle, student: submission.studentName, score: submission.score, note }, items);
      download(bytes, wrongAnswersFileName(submission) + '.docx');
      setMessage('');
    } catch (error) { console.error(error); setMessage('Chưa tạo được file Word. Hãy thử "In / Lưu PDF".'); }
  };
  const print = async () => {
    // Lazy pictures further down must be loaded before the page is captured.
    await Promise.all(Array.from(modal.current.querySelectorAll('img'), img => { img.loading = 'eager'; return img.decode().catch(() => {}); }));
    // "Lưu thành PDF" suggests the page title as the file name.
    const title = document.title;
    document.title = wrongAnswersFileName(submission);
    window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
    window.print();
  };

  return <>
    <button type="button" className="button-secondary" onClick={start}>Xuất câu làm sai</button>
    {open && createPortal(<dialog ref={modal} className="trial-paper export-paper" onClose={() => setOpen(false)} aria-label="Các câu làm sai">
      <div className="action-row sticky top-0 bg-white p-2 border-b border-gray-200 z-10 print:hidden">
        <button type="button" className="button-primary" disabled={!items} onClick={saveWord}>Tải file Word</button>
        <button type="button" className="button-secondary" disabled={!items} onClick={print}>In / Lưu PDF</button>
        <button type="button" className="button-secondary ml-auto" onClick={() => modal.current.close()}>Đóng</button>
        {message && <p role="status" className="w-full text-sm text-gray-600">{message}</p>}
      </div>
      {items && <div className="export-sheet">
        <h2>CÁC CÂU LÀM SAI</h2>
        <p className="export-title">{submission.examTitle}</p>
        <p><b>Họ và tên:</b> {submission.studentName}</p>
        <p><b>Điểm:</b> {submission.score} / 10</p>
        <p><b>Số câu chưa đúng:</b> {items.length}{skipped ? ` (${skipped} câu chưa chọn)` : ''}</p>
        {note && <p><i>{note}</i></p>}
        {items.map(item => <section key={item.number}>
          <p className="export-heading">Câu {item.number} ({item.status}).</p>
          <RichTextRenderer content={item.content} />
          {item.choices && <div className="export-line">
            <p className="export-bank"><i>Các đáp án:</i></p>
            {item.choices.map(choice => <div key={choice.label} className="export-choice export-bank-choice"><span>{choice.label}</span><RichTextRenderer content={choice.text} /></div>)}
          </div>}
          {item.lines.map(line => <div key={line.label} className="export-line">
            <div className="export-choice"><span>{line.label}</span><RichTextRenderer content={line.text} /></div>
            {line.key !== undefined && <div className="export-pair">
              <span>Bạn chọn:</span><RichTextRenderer content={line.picked} />
              <span>Đáp án:</span><b><RichTextRenderer content={line.key} /></b>
            </div>}
          </div>)}
          {item.key !== undefined && <>
            <div className="export-pair"><span>Bạn chọn:</span><RichTextRenderer content={item.picked} /></div>
            <div className="export-pair"><span>Đáp án đúng:</span><b><RichTextRenderer content={item.key} /></b></div>
          </>}
          {item.explanation.trim() && <div className="export-explanation"><b><i>Giải thích:</i></b><RichTextRenderer content={item.explanation} /></div>}
        </section>)}
      </div>}
    </dialog>, document.body)}
  </>;
}
