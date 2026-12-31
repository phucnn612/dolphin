import LiveExamAlerts from '../components/LiveExamAlerts';
import IntegrityLog, { LevelBadge } from '../components/IntegrityLog';
import CheckSummary from '../components/CheckSummary';
import useExamAlerts from '../hooks/useExamAlerts';
import { reviewState } from '../utils/integrityReport';
import KeyReview from '../components/KeyReview';
import { withTimeout, timestampDate, timestampMillis } from '@/shared/utils/runtimeSafety';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { ownsExam, accessErrorMessage } from '../utils/examAccess';
import { finishExpiredAttempts } from '../services/examApi';
import { VIOLATION_LABELS, formatAway, normalizeViolations, securityLevel } from '../utils/examSecurity';

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import { db } from "@/shared/config/firestore";
import { collection, query, where, getDocsFromServer, deleteDoc, doc, getDocFromServer } from "firebase/firestore";

import TeacherSidebar from '../components/TeacherSidebar';
import AccountMenu from '@/shared/components/AccountMenu';
import { formatCount } from '../utils/formatCount';

const getAttemptNumber = (sub, allSubs) => {
    if (sub.attemptNumber !== undefined) return sub.attemptNumber;
    const studentSubs = allSubs
        .filter(s => sub.studentId ? s.studentId === sub.studentId : !s.studentId && s.studentName === sub.studentName)
        .sort((a, b) => timestampMillis(a.submittedAt) - timestampMillis(b.submittedAt));
    const index = studentSubs.findIndex(s => s.id === sub.id);
    return index !== -1 ? index + 1 : 1;
};

function violationLines(sub) {
    return normalizeViolations(sub.violations).map(v => {
        const at = new Date(v.at).toLocaleTimeString('vi-VN', { hour12: false });
        const duration = v.awayMs == null ? '' : ' · ' + formatAway(v.awayMs);
        return at + ' · ' + VIOLATION_LABELS[v.code] + duration;
    });
}

export default function ExamSubmissions() {
    const { examId } = useParams();
    const { currentUser } = useAuth();
    const accessKey = `${currentUser?.uid || ''}/${examId}`;
    const [loadedFor, setLoadedFor] = useState(null);
    const [submissions, setSubmissions] = useState([]);
    const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
    const [examTitle, setExamTitle] = useState("");
    const [exam, setExam] = useState(null);
    const fetchGeneration = useRef(0);
    // Shared feed for the live strip, the monitoring panel and the level shown per submission.
    const monitoring = useExamAlerts(examId, !loadError && loadedFor === accessKey && securityLevel(exam) === 'strict');
    const alertsById = new Map(monitoring.alerts.map(alert => [alert.id, alert]));

    const fetchSubmissions = useCallback(async () => {
        const request = ++fetchGeneration.current;
        setLoading(true); setLoadError(''); setExam(null); setExamTitle(''); setSubmissions([]);
        try {
            if (!currentUser?.uid) throw new Error('Vui lòng đăng nhập để xem bài nộp.');
            const examSnap = await withTimeout(getDocFromServer(doc(db, 'exams', examId)));
            if (!examSnap.exists()) throw new Error('Không tìm thấy đề thi.');
            const examData = examSnap.data();
            if (!ownsExam(currentUser.uid, examData)) throw new Error('Bạn không có quyền xem danh sách bài nộp của đề thi này.');
            if (request !== fetchGeneration.current) return;
            // Attempts whose time ran out without the student coming back are submitted now,
            // with the answers saved on the server, so they appear in the list below.
            try { await withTimeout(finishExpiredAttempts({ examId })); } catch (error) { console.warn('Chưa tự nộp được bài hết giờ:', error.message); }
            if (request !== fetchGeneration.current) return;

            const q = query(
                collection(db, "submissions"),
                where("examId", "==", examId),
          where("teacherId", "==", currentUser.uid),
          where("schemaVersion", "==", 2)
            );

            const querySnapshot = await withTimeout(getDocsFromServer(q));
            if (request !== fetchGeneration.current) return;
            const subs = [];
            for (const docSnap of querySnapshot.docs) {
                const data = docSnap.data();
                const subId = docSnap.id;
                subs.push({ id: subId, ...data });
            }

            setExam(examData);
            setExamTitle(examData.title);

            // Sắp xếp điểm từ cao xuống thấp
            subs.sort((a, b) => b.score - a.score);
            setSubmissions(subs);
        } catch (error) {
            console.error("Lỗi khi tải dữ liệu thống kê:", error);
            if (request === fetchGeneration.current) setLoadError(accessErrorMessage(error, 'Không tải được danh sách bài nộp. Vui lòng thử lại.'));
        } finally {
            if (request === fetchGeneration.current) { setLoadedFor(accessKey); setLoading(false); }
        }
    }, [examId, currentUser?.uid, accessKey]);

    useEffect(() => {
        let active = true;
        const generation = fetchGeneration;
        Promise.resolve().then(() => { if (active) fetchSubmissions(); });
        return () => { active = false; generation.current++; };
    }, [fetchSubmissions]);

    const handleDeleteSubmission = async (id) => {
        if (loadedFor !== accessKey || !ownsExam(currentUser?.uid, exam)) return;
        if (window.confirm("Bạn có chắc muốn xóa kết quả của học sinh này?")) {
            try {
                await deleteDoc(doc(db, "submissions", id));
                fetchSubmissions();
            } catch (e) {
                console.error(e);
                alert("Lỗi khi xóa kết quả.");
            }
        }
    };

    // --- THUẬT TOÁN XUẤT FILE EXCEL (CSV) CHUẨN TIẾNG VIỆT ---
    const handleExportCSV = () => {
        if (loadedFor !== accessKey || !ownsExam(currentUser?.uid, exam)) return;
        if (submissions.length === 0) return alert("Không có dữ liệu để xuất!");

        // 1. Định nghĩa tiêu đề các cột (Header)
        const headers = ["Hang", "ID Dinh Danh", "Ten Hoc Sinh", "Lan Thi", "Diem So", "So Cau Dung", "Tong So Cau"];
        if (securityLevel(exam) === 'strict') {
            headers.push("Giam Sat");
        }
        headers.push("Thoi Gian Nop");

        // 2. Chuyển đổi mảng dữ liệu thành các dòng văn bản CSV
        const rows = submissions.map((sub, index) => {
            const time = timestampDate(sub.submittedAt)?.toLocaleString("vi-VN") || "Khong xac dinh";
            const rowData = [
                index + 1,
                `"${String(sub.shortId || 'N/A').replace(/"/g, '""')}"`,
                `"${String(sub.studentName || '').replace(/"/g, '""')}"`,
                getAttemptNumber(sub, submissions),
                sub.score,
                formatCount(sub.correctCount),
                sub.totalQuestions
            ];

            if (securityLevel(exam) === 'strict') {
                const details = violationLines(sub);
                const status = [(sub.cheatCount || 0) + ' sự kiện', ...details];
                if (sub.recoveries) status.push('Khôi phục sau gián đoạn ' + sub.recoveries + ' lần');
                rowData.push('"' + status.join(' | ') + '"');
            }

            rowData.push(`"${time}"`);
            return rowData;
        });

        // 3. Gộp Header và Rows lại với nhau bằng dấu phẩy và dấu xuống dòng
        const csvContent = [headers.join(","), ...rows.map(e => e.join(","))].join("\n");

        // 4. BIẾN QUYẾT: Thêm ký tự BOM (\uFEFF) để Excel không bị lỗi font tiếng Việt
        const bom = "\uFEFF";
        const blob = new Blob([bom + csvContent], { type: "text/csv;charset=utf-8;" });

        // 5. Tạo đường link ngầm định để trình duyệt tự động tải file về máy
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `Thong_Ke_Diem_${examTitle.replace(/\s+/g, "_")}.csv`);
        document.body.appendChild(link);

        link.click(); // Kích hoạt lệnh tải xuống
        document.body.removeChild(link); // Dọn dẹp thẻ link sau khi dùng xong
        URL.revokeObjectURL(url);
    };

    if (loading || loadedFor !== accessKey) {
        return <div className="text-center mt-10 text-gray-500 font-medium">Đang tải dữ liệu thống kê...</div>;
    }

    return (
        <div className="teacher-layout min-h-screen flex w-full">
            <TeacherSidebar />
            <div className="flex-1 flex flex-col min-w-0">
                <header className="border-b border-gray-200 bg-white sticky top-0 z-40 px-8 py-4 flex justify-between items-center gap-4">
                    <nav aria-label="Vị trí" className="workspace-crumbs"><Link to="/teacher/exams" className="flex items-center gap-1 text-blue-600"> Đề thi của tôi</Link></nav>
                    <AccountMenu className="workspace-account" />
                </header>
                <section className="workspace-main teacher-workspace teacher-submissions w-full mx-auto">
          {loadError && <p role="alert">{loadError} <button className="underline" onClick={fetchSubmissions}>Thử lại</button></p>}
            <div className="teacher-page-heading">
                <div>
                    <p className="teacher-eyebrow">Kết quả học sinh</p><h2>Bài nộp</h2>
                    <p className="text-blue-600 font-medium mt-1">Đề thi: {examTitle || "Chưa có dữ liệu"}</p>
                </div>

                {/* Khu vực các nút chức năng phía trên bên phải */}
                <div className="teacher-report-actions flex gap-3">
                    {submissions.length > 0 && (
                        <button
                            onClick={handleExportCSV}
                            className="teacher-primary-action"
                        >
                             Xuất bảng điểm (CSV)
                        </button>
                    )}
                    <Link
                        to="/teacher/exams"
                        className="teacher-secondary-action"
                    >
                        Quản lý đề
                    </Link>
                </div>
            </div>

            {!loadError && loadedFor === accessKey && securityLevel(exam) === 'strict' && <>
                <LiveExamAlerts key={accessKey} alerts={monitoring.alerts} error={monitoring.error}/>
                <IntegrityLog key={'log-' + accessKey} examId={examId} examTitle={examTitle} alerts={monitoring.alerts} error={monitoring.error}/>
            </>}
            {!loadError && exam && <KeyReview key={accessKey} examId={examId} submissions={submissions} refresh={fetchSubmissions}/>}
            {submissions.length === 0 && !loadError ? (
                <div className="text-center py-10 bg-gray-50 rounded border border-dashed border-gray-300">
                    <p className="text-gray-500 text-lg">Chưa có học sinh nào nộp bài cho đề thi này.</p>
                </div>
            ) : (
                <div className="teacher-submission-list">
                    <table className="teacher-submission-table w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-blue-50 text-blue-800 border-b-2 border-blue-200">
                                <th className="p-4 font-bold">Hạng</th>
                                <th className="p-4 font-bold">Tên học sinh</th>
                                <th className="p-4 font-bold">Lần thi</th>
                                <th className="p-4 font-bold">Điểm số</th>
                                <th className="p-4 font-bold">Câu đúng</th>
                                {exam?.verifyUnderstanding && <th className="p-4 font-bold">Xác minh</th>}
                                {securityLevel(exam) === 'strict' && <th className="p-4 font-bold">Giám sát</th>}
                                <th className="p-4 font-bold">Thời gian nộp</th>
                                <th className="p-4 font-bold text-right">Thao tác</th>
                            </tr>
                        </thead>
                        <tbody>
                            {submissions.map((sub, index) => (
                                <tr key={sub.id} className="border-b border-gray-100 hover:bg-gray-50">
                                    <td data-label="Hạng" className="p-4 font-bold text-gray-500">#{index + 1}</td>
                                    <td data-label="Học sinh" className="p-4 font-semibold text-gray-800">
                                        {sub.studentName} {sub.shortId && <span className="text-gray-400 font-normal ml-1 text-sm">#{sub.shortId}</span>}
                                    </td>
                                    <td data-label="Lần thi" className="p-4 text-gray-600 font-medium">
                                        Lần {getAttemptNumber(sub, submissions)}
                                    </td>
                                    <td data-label="Điểm số" className="p-4">
                                        <span className="px-3 py-1 bg-green-100 text-green-700 font-bold rounded">
                                            {sub.score} / 10
                                        </span>
                                    </td>
                                    <td data-label="Câu đúng" className="p-4 text-gray-600 font-medium">
                                        {formatCount(sub.correctCount)} / {sub.totalQuestions}
                                    </td>
                                    {exam?.verifyUnderstanding && <td data-label="Xác minh" className="p-4"><CheckSummary key={sub.keyVersion ?? 0} submissionId={sub.id}/></td>}
                                    {securityLevel(exam) === 'strict' && (
                                        <td data-label="Giám sát" className="p-4">
                                            {sub.cheatCount > 0 ? (
                                                <div className="flex flex-col items-start gap-1">
                                                    <span className="px-2 py-1 bg-red-100 text-red-700 font-semibold rounded text-sm whitespace-nowrap">
                                                        {sub.cheatCount} sự kiện
                                                    </span>
                                                    {violationLines(sub).length > 0 && (
                                                        <details className="text-xs text-gray-600">
                                                            <summary className="cursor-pointer text-red-700">Xem thời điểm và lý do</summary>
                                                            <ol className="list-decimal pl-5 mt-1 space-y-0.5">
                                                                {violationLines(sub).map((line, i) => <li key={i}>{line}</li>)}
                                                            </ol>
                                                        </details>
                                                    )}
                                                </div>
                                            ) : (
                                                <span className="px-2 py-1 bg-green-100 text-green-700 font-semibold rounded text-sm">
                                                    Chưa ghi nhận sự kiện
                                                </span>
                                            )}
                                            {alertsById.get(sub.id) && (
                                                <p className="text-xs text-gray-600 mt-1 flex flex-wrap items-center gap-1">
                                                    Mức xem xét: <LevelBadge level={alertsById.get(sub.id).level || 0}/>
                                                    {reviewState(alertsById.get(sub.id)) === 'reviewed' && <span className="text-emerald-700">Đã xem xét</span>}
                                                </p>
                                            )}
                                            {sub.recoveries > 0 && (
                                                <p className="text-xs text-gray-600 mt-1">
                                                    Khôi phục sau gián đoạn {sub.recoveries} lần. Có thể do mất mạng hoặc đóng trang.
                                                </p>
                                            )}
                                        </td>
                                    )}
                                    <td data-label="Thời gian nộp" className="p-4 text-sm text-gray-500">
                                        {timestampDate(sub.submittedAt)?.toLocaleString("vi-VN") || "Không xác định"}
                                        {sub.autoSubmitted && <span className="block text-xs text-amber-700" title="Học sinh không nộp trước khi hết giờ; hệ thống nộp các câu trả lời đã lưu.">Tự động nộp (hết giờ)</span>}
                                    </td>
                                    <td data-label="Thao tác" className="p-4 text-right flex items-center justify-end gap-2">
                                        <Link
                                            to={`/student/review/${sub.id}?from=teacher`}
                                            className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded inline-block text-action"
                                            title="Xem chi tiết bài làm"
                                        >
                                            Xem bài
                                        </Link>
                                        <button
                                            onClick={() => handleDeleteSubmission(sub.id)}
                                            className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded text-action"
                                            title="Xóa kết quả"
                                        >
                                            Xóa
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
                </section>
            </div>
        </div>
    );
}
