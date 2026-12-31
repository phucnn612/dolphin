import { useEffect, useId, useRef, useState } from 'react';

export default function ExamSecurityHelp({ htmlFor, label, level, existingExam = false }) {
    const [open, setOpen] = useState(false);
    const [pinned, setPinned] = useState(false);
    const container = useRef(null);
    const helpId = useId();

    const close = () => { setOpen(false); setPinned(false); };

    useEffect(() => {
        if (!open) return;
        const dismissOutside = (event) => {
            if (!container.current?.contains(event.target)) { setOpen(false); setPinned(false); }
        };
        const dismissEscape = (event) => {
            if (event.key === 'Escape') { setOpen(false); setPinned(false); event.stopPropagation(); }
        };
        document.addEventListener('pointerdown', dismissOutside);
        document.addEventListener('keydown', dismissEscape);
        return () => {
            document.removeEventListener('pointerdown', dismissOutside);
            document.removeEventListener('keydown', dismissEscape);
        };
    }, [open]);

    return (
        <div className="exam-security-help" ref={container}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => { if (!pinned) setOpen(false); }}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
            <div className="exam-security-help-label">
                <label htmlFor={htmlFor}>{label}</label>
                <button type="button" aria-label={`Chú giải ${label}`} aria-expanded={open}
                    aria-controls={helpId} aria-describedby={open ? helpId : undefined}
                    onFocus={() => setOpen(true)}
                    onClick={() => { setPinned(!pinned); setOpen(!pinned); }}>
                    Chú giải
                </button>
            </div>
            {open && <div id={helpId} role="tooltip" className="exam-security-help-content">
                <strong>{label}</strong>
                {level === 'strict' && <p>Học sinh làm bài toàn màn hình, trên một màn hình và một cửa sổ. Đề hiện từng câu và có dấu nhận diện. Sao chép, dán và in bị chặn. Rời trang thi sẽ tạm khóa bài và báo cho giáo viên tại Bài nộp. Cần Chrome hoặc Edge trên máy tính, trừ khi bật "Cho phép điện thoại".</p>}
                {existingExam && <p>Thay đổi áp dụng khi học sinh tải lại hoặc mở bài thi.</p>}
            </div>}
        </div>
    );
}
