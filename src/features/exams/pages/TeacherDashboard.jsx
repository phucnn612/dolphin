import History from '../components/History';
import ScorePlan from '../components/ScorePlan';
import Bank from '../components/Bank';
import { expandFiles, readBatchFile, readExam, readPdf, validateFileSize } from '../parsers/batchFiles';
import StudioEdits from '../components/StudioEdits';
import ScanCorners from '../components/ScanCorners';
import Preview from '../components/Preview';
import { headerInfo } from '../parsers/intake';
import { ruleLines, partition } from '../utils/examStudio';
import { sheetQuestions, scorePlanError } from '../../../../functions/questionTypes';
import { loadDraft,writeDraft } from '../services/draftStore';
import BulkReview from '../components/BulkReview';
import {pageReader,pauseControl,clearScan} from '../services/ocrProgress';
import ImportProfiles from '../components/ImportProfiles';
import RecognitionInfo from '../components/RecognitionInfo';
import { applyVariant, remapSource } from '../utils/bulkEdit';
import SheetStarter from '../components/SheetStarter';
import PaperBuilder from '../components/PaperBuilder';
import AuditList from '../components/AuditList';
import { auditQuestions } from '../utils/examAudit';
import DocumentReview from '../components/DocumentReview';
import { mapSource, wordSource } from '../parsers/documentLayout';
import QuestionExplanation from '../components/QuestionExplanation';
import { mapConcurrent, storageOperation } from '@/shared/utils/runtimeSafety';
import AccountMenu from '@/shared/components/AccountMenu';
import { validateQuestions } from '../utils/examSafety';
import { validateFlowSettings, MAX_PAGE_SIZE } from '../utils/examFlow';
import TeacherSidebar from '../components/TeacherSidebar';
import ExamSecurityOptions from '../components/ExamSecurityOptions';
import { storedSecurity } from '../utils/examSecurity';
import { useState, useEffect, useRef, useMemo } from "react";

import { db } from "@/shared/config/firestore";
import { collection, query, where, getDocs, doc, updateDoc, orderBy, limit, getCountFromServer, Timestamp } from "firebase/firestore";
import { storeExamImage, publishExam, deleteExam, updateExamSettings } from '../services/examApi';
import { useAuth } from "@/features/auth/hooks/useAuth";
import { Link, useSearchParams } from "react-router-dom";
import { fillMissingKeys } from "../parsers/answerTable";
import { parseQuestionsFromHtml } from "../parsers/questionParser";
import { plainTextToHtml } from "../parsers/txtExtractor";
import { importProblem, isImportProblem } from "../parsers/inputProfile";
import { extractDocument } from "../services/importApi";
import QuestionEditorCard, { MoveButtons } from "../components/QuestionEditorCard";
import { convertQuestionType, getQuestionIssues, TYPE_LABELS, TYPE_OPTIONS, hasOptionList, EMPTY_SHORT_ANSWER, EMPTY_DROPDOWN, normalizeQuestion, describeShortAnswer, dropdownKey } from "../utils/questionEditing";
import ShortAnswerEditor from "../components/ShortAnswerEditor";
import { reviewQuestionKinds, stemHasCode, stemToCode, stemToText } from "../utils/codeReview";
import DropdownEditor from "../components/DropdownEditor";
import RichTextEditor from "@/shared/components/RichTextEditor";
import { htmlToPlain, normalizeQuestionExplanation, normalizeExplanation } from "@/shared/utils/richText";
import RichTextRenderer from "@/shared/components/RichTextRenderer";
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";

// Configure PDF.js worker
// pdf.js (~1 MB) and JSZip are only downloaded when a teacher actually imports a file.
const loadPdfjs = async () => {
    const [pdfjsLib, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
    pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjsLib;
};

function AnswerKeyPaste({ questions, onApply }) {
    const [error, setError] = useState('');
    return (
        <details className="text-xs text-gray-600">
            <summary className="cursor-pointer font-bold">Dán đáp án còn thiếu</summary>
            <p className="my-2">Dùng số câu trong bản xem trước, ví dụ 1-A 3-C. Nếu toàn đề là câu chọn một đáp án, có thể dán cả chuỗi như ABCD.</p>
            <form className="flex items-center gap-2" onSubmit={e => {
                e.preventDefault();
                try {
                    const next = fillMissingKeys(questions, e.currentTarget.elements.keysInput.value);
                    setError('');
                    e.currentTarget.reset();
                    onApply(next);
                } catch (err) { setError(err.message); }
            }}>
                <textarea name="keysInput" rows={2} className="flex-1 border rounded p-2" aria-label="Bảng đáp án" placeholder="1-A 2-B 3-C" required />
                <button type="submit" className="px-3 py-2 text-white bg-blue-600 font-bold rounded">Điền đáp án</button>
            </form>
            {error && <p className="mt-1 text-red-700" role="alert">{error}</p>}
        </details>
    );
}

const SHORT_ANSWER_SAMPLE = `Câu 1: Đĩa có 8 mặt, 512 rãnh/mặt, 64 sector/rãnh, sector 1 kB. Dung lượng đĩa? [Loại: Điền]
Đơn vị: KB, MB, GB
Đáp án: 4096 KB
Sai số: 0`;
const DROPDOWN_SAMPLE = `Câu 2: Cho biết giá trị DL sau mỗi lệnh [Loại: Chọn]
Lựa chọn: 38h | 41h | 55h | 0FFh | 10h
A. DL=10 → 38h
B. DL=8 → 41h
C. DL=55h → 55h
D. DL=0FFh → 0FFh`;

/** How to write short-answer and dropdown questions in pasted text or a document. */
function ImportSyntaxHelp() {
    return (
        <details className="text-[11px] text-gray-500 bg-gray-50 border border-gray-100 rounded px-3 py-2">
            <summary className="cursor-pointer font-bold select-none">Cách viết câu Điền đáp án và Chọn từ danh sách</summary>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
                <div>
                    <p className="font-bold text-cyan-700 mb-1">[Loại: Điền] hoặc [Loại: Trả lời ngắn]</p>
                    <pre className="whitespace-pre-wrap bg-white border border-gray-200 rounded p-2 font-mono text-[11px] text-gray-700">{SHORT_ANSWER_SAMPLE}</pre>
                    <p className="mt-1">Nhiều cách viết đúng: <b>Đáp án: Hà Nội | Ha Noi</b>. <b>Đơn vị</b> và <b>Sai số</b> (VD: 0,5 hoặc 1%) không bắt buộc.</p>
                </div>
                <div>
                    <p className="font-bold text-indigo-700 mb-1">[Loại: Chọn]</p>
                    <pre className="whitespace-pre-wrap bg-white border border-gray-200 rounded p-2 font-mono text-[11px] text-gray-700">{DROPDOWN_SAMPLE}</pre>
                    <p className="mt-1">Đáp án mỗi dòng viết sau dấu <b>→</b> (hoặc <b>-&gt;</b>), hoặc gom lại: <b>Đáp án: 38h | 41h | 55h | 0FFh</b>. <b>Lựa chọn</b> dùng để thêm phương án gây nhiễu.</p>
                </div>
            </div>
        </details>
    );
}

/** Each dropdown row with its right choice, for the teacher's preview and question list. */
function DropdownKeyList({ question, mathDict }) {
    const key = dropdownKey(question);
    return (
        <div className="mt-2 flex flex-wrap gap-1.5">
            {(question.options || []).map((row, i) => (
                <span key={i} className="text-[11px] px-2 py-0.5 rounded border bg-gray-50 border-gray-200 text-gray-600 flex items-baseline gap-1">
                    {row ? <RichTextRenderer content={row} mathDict={mathDict} /> : <i className="text-gray-300">Trống</i>}
                    <span aria-hidden="true">→</span>
                    <b className={key[i] ? 'text-emerald-700' : 'text-red-500'}>{key[i] || 'chưa chọn'}</b>
                </span>
            ))}
        </div>
    );
}

const isShortOptions = (options) => {
    if (!options || options.length === 0) return false;
    return options.every(opt => {
        if (!opt) return true;
        if (opt.includes('[IMG:') || opt.includes('<img')) return false;
        const cleanText = opt.replace(/<[^>]+>/g, '').replace(/\$/g, '');
        return cleanText.trim().length < 35;
    });
};

// --- TOGGLE SWITCH COMPONENT ---
/** 1-based number of the main question an understanding check at `index` follows (null for the first). */
const mainQuestionNumber = (questions, index) => {
    let k = index - 1;
    while (k >= 0 && questions[k]?.check) k--;
    return k >= 0 ? k + 1 : null;
};

const ToggleSwitch = ({ enabled, onChange, label, description }) => (
    <div className="flex items-center justify-between py-3">
        <div className="flex items-start gap-3">
            <div>
                <p className="font-semibold text-gray-800 text-sm">{label}</p>
                {description && <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{description}</p>}
            </div>
        </div>
        <button type="button" role="switch" aria-checked={enabled} aria-label={label} onClick={() => onChange(!enabled)} className="toggle-control" data-on={enabled}>
            {enabled ? 'Bật' : 'Tắt'}
        </button>
    </div>
);

const loadRecentExams = async (uid) => {
    const q = query(collection(db, "exams"), where("teacherId", "==", uid), where('archived', '==', false));
    const exams = (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
    exams.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
    return exams.slice(0, 4); // Chỉ hiện 4 đề gần nhất ở Dashboard
};

const submittedMillis = (item) => item.submittedAt?.toMillis ? item.submittedAt.toMillis() : new Date(item.submittedAt).getTime();

// Bài nộp mới nhất của các đề do giáo viên sở hữu, kèm số bài chưa xem.
const NOTIFICATION_LIMIT = 10;

// One ordered, limited query plus a server-side count (needs the submissions index in
// firestore.indexes.json). Every submission carries its exam owner's teacherId, so this covers
// all of the teacher's exams, archived ones included, without one query per exam.
const loadNotificationsIndexed = async (uid, lastSeenTime) => {
    const mine = [collection(db, "submissions"), where("teacherId", "==", uid), where("schemaVersion", "==", 2)];
    const [latest, unread] = await Promise.all([
        getDocs(query(...mine, orderBy("submittedAt", "desc"), limit(NOTIFICATION_LIMIT))),
        getCountFromServer(query(...mine, where("submittedAt", ">", Timestamp.fromMillis(lastSeenTime)))),
    ]);
    return {
        notifications: latest.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })),
        unread: unread.data().count,
    };
};

// Previous approach, kept for a project whose index is not deployed yet: one query per exam.
const loadNotificationsPerExam = async (uid, lastSeenTime) => {
    const examsSnap = await getDocs(query(collection(db, "exams"), where("teacherId", "==", uid)));
    const myExamIds = examsSnap.docs.map((d) => d.id);
    if (myExamIds.length === 0) return { notifications: [], unread: 0 };
    const subSnaps = await mapConcurrent(myExamIds, examId => getDocs(query(
        collection(db, "submissions"), where("examId", "==", examId), where("teacherId", "==", uid), where("schemaVersion", "==", 2)
    )));
    const list = subSnaps.flatMap(subSnap => subSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
    list.sort((a, b) => submittedMillis(b) - submittedMillis(a));
    return { notifications: list.slice(0, NOTIFICATION_LIMIT), unread: list.filter(item => submittedMillis(item) > lastSeenTime).length };
};

const loadNotifications = async (uid) => {
    const lastSeenTime = Number(storageOperation('getItem', `notifications_last_seen_${uid}`).value || 0);
    try {
        return await loadNotificationsIndexed(uid, lastSeenTime);
    } catch (err) {
        if (err?.code !== 'failed-precondition') throw err; // missing composite index
        console.warn('Thiếu index Firestore cho thông báo; dùng cách truy vấn theo từng đề:', err.message);
        return loadNotificationsPerExam(uid, lastSeenTime);
    }
};

export default function TeacherDashboard() {
    const { currentUser } = useAuth();
    useDocumentTitle("Dolphin | Tạo đề thi");

    // --- DỮ LIỆU ĐỀ THI ---
    const [examTitle, setExamTitle] = useState("");
    const [duration, setDuration] = useState(45);
    const [questions, setQuestions] = useState([]);
    const [historyKey,setHistoryKey]=useState(0);
    const ruleKey='dolphin-prefix-'+currentUser?.uid;
    const [prefix,setPrefix]=useState(()=>{try{return localStorage.getItem(ruleKey)||'';}catch{return '';}});
    const [heading,setHeading]=useState('');
    const [brackets,setBrackets]=useState(false);
    const recognition={prefix,heading,brackets};
    const [autoRead,setAutoRead]=useState(false);
    const [preferPreview,setPreferPreview]=useState(false);
    const [examsList, setExamsList] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // --- CÀI ĐẶT NÂNG CAO ---
    const [queryParams] = useSearchParams();
    const [questionTab, setQuestionTab] = useState(() => queryParams.get('source') === 'file' ? 'file' : 'manual');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [examSecurityLevel, setExamSecurityLevel] = useState('strict');
    const [examAllowMobile, setExamAllowMobile] = useState(false);
    const [examPassword, setExamPassword] = useState('');
    const [shuffleQuestions, setShuffleQuestions] = useState(true);
    const [shuffleOptions, setShuffleOptions] = useState(false);
    const [personalVariants, setPersonalVariants] = useState(false);
    const [verifyUnderstanding, setVerifyUnderstanding] = useState(false);
    const [checksPerMain, setChecksPerMain] = useState(0);
    const [attemptLimit, setAttemptLimit] = useState(0);
    const [displayMode, setDisplayMode] = useState('all'); // 'all' | 'single' | 'group'
    const [pageSize, setPageSize] = useState(5);
    const [allowBack, setAllowBack] = useState(true);
    const [reviewMode, setReviewMode] = useState('always'); // 'always', 'never', 'after_time'
    const [reviewTime, setReviewTime] = useState('');

    // --- QUẢN LÝ QUYỀN TRUY CẬP ---
    const [accessType, setAccessType] = useState('public'); // 'public' | 'restricted'
    const [allowedUsers, setAllowedUsers] = useState([]); // array of { name, shortId }
    const [friendsList, setFriendsList] = useState([]);
    const [selectedFriendId, setSelectedFriendId] = useState('');
    const [manualAllowedName, setManualAllowedName] = useState('');
    const [manualAllowedId, setManualAllowedId] = useState('');

    // --- CHỈNH SỬA QUYỀN TRUY CẬP ĐÃ TẠO ---
    const [selectedExamForAccess, setSelectedExamForAccess] = useState(null);
    const [modalAccessType, setModalAccessType] = useState('public');
    const [modalAllowedUsers, setModalAllowedUsers] = useState([]);
    const [modalSelectedFriendId, setModalSelectedFriendId] = useState('');
    const [modalManualName, setModalManualName] = useState('');
    const [modalManualId, setModalManualId] = useState('');
    const [isSavingAccess, setIsSavingAccess] = useState(false);

    // --- CHỈNH SỬA THỜI GIAN ĐỀ THI ĐÃ TẠO ---
    const [selectedExamForDuration, setSelectedExamForDuration] = useState(null);
    const [modalDuration, setModalDuration] = useState(45);
    const [isSavingDuration, setIsSavingDuration] = useState(false);

    // --- QUẢN LÝ THÔNG BÁO ---
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [showNotifications, setShowNotifications] = useState(false);

    // --- SOẠN THẢO CÂU HỎI ---
    const [currentQText, setCurrentQText] = useState("");
    const [manualType, setManualType] = useState("single");
    const [options, setOptions] = useState(["", "", "", ""]);
    const [correctAnswer, setCorrectAnswer] = useState(0);
    const [manualExplanation, setManualExplanation] = useState("");
    const [scoringMethod, setScoringMethod] = useState("linear");
    const [shortAnswer, setShortAnswer] = useState(EMPTY_SHORT_ANSWER);
    const [dropdown, setDropdown] = useState(EMPTY_DROPDOWN);
    const [importText, setImportText] = useState("");
    const [isFileProcessing, setIsFileProcessing] = useState(false);
    const [fileError, setFileError] = useState('');
    const [fileWarning, setFileWarning] = useState('');
    const [fileName, setFileName] = useState('');
    // A scanned PDF / photo the offline importer cannot read: offered to "Trích xuất bằng AI".
    const [aiFile, setAiFile] = useState(null);
    const [isAiExtracting, setIsAiExtracting] = useState(false);
    const [codes,setCodes]=useState(null);
    const setVariantReport = report => setCodes(report.variants ? {tables:report.variants,active:report.variant} : null);
    const [paperSource,setPaperSource] = useState(null);
    const [originalPaper,setOriginalPaper] = useState(null);
    const requiresPaper = questions.some(q => q.sheetOnly);
    const [buildingPaper,setBuildingPaper] = useState(false);
    const [reviewSource, setReviewSource] = useState(null);
    const [reviewIndex, setReviewIndex] = useState(null);
    const prepareReview = (file, kind, lines, parsed, rotations={},mathPairs=[]) => {
        setReviewSource({ file, kind, lines, rotations, mathPairs, entries:mapSource(lines, parsed) });
    };
    const saveReview = (entries,lines) => {
        setReviewSource(prev => ({...prev,entries,lines}));
        setReviewWork(null);
        setPreviewQuestions(entries.map(e => e.q));
        setReviewIndex(null);
        setEditingPreviewIdx(null);
        setFileError('');
        setAiFile(null);
        setFileWarning('Đã cập nhật bản xem trước. Hãy kiểm tra ảnh cắt và đáp án trước khi thêm.');
    };
    const [previewQuestions, setPreviewQuestions] = useState([]);
    const [editingPreviewIdx, setEditingPreviewIdx] = useState(null);
    const [editingQuestionIdx, setEditingQuestionIdx] = useState(null);
    const [mathDictionary] = useState({}); // token → LaTeX map
    const fileInputRef = useRef(null);
    const fileRequestRef = useRef(0);
    const ocrRef = useRef(null);
    const [rememberScan,setRememberScan]=useState(false);
    const [paused,setPaused]=useState(false);
    const [pageStats,setPageStats]=useState([]);
    const pauseRef=useRef(null);
    const [ocrStatus, setOcrStatus] = useState('');
    useEffect(() => () => { ocrRef.current?.abort(); }, []);
    const saveInFlightRef = useRef(false);
    const [isDragOver, setIsDragOver] = useState(false);

    // Kiểm tra lỗi từng câu – tính lại chỉ khi danh sách đổi (không phải mỗi lần gõ phím)
    const warnings = useMemo(() => auditQuestions(questions,{shuffleQuestions,shuffleOptions}),[questions,shuffleQuestions,shuffleOptions]);
    const previewWarnings = useMemo(() => auditQuestions(previewQuestions),[previewQuestions]);
    const focusQuestion = (i,preview=false) => {
        if (preview) setEditingPreviewIdx(i);
        else setEditingQuestionIdx(i);
        requestAnimationFrame(() => document.getElementById(preview ? 'preview-editor' : 'question-editor')?.scrollIntoView({block:'nearest'}));
    };
    const questionIssues = useMemo(() => questions.map(getQuestionIssues), [questions]);
    const previewIssues = useMemo(() => previewQuestions.map(getQuestionIssues), [previewQuestions]);
    // Code / maths / "cần xem lại" per preview question: the importer never decides silently.
    const previewKinds = useMemo(() => previewQuestions.map(reviewQuestionKinds), [previewQuestions]);
    const previewSummary = useMemo(() => ({
        issues: previewIssues.filter((x) => x.length > 0).length,
        ambiguous: previewKinds.filter((k) => k.ambiguous.length > 0).length,
    }), [previewIssues, previewKinds]);
    const issueCount = useMemo(() => questionIssues.filter((x) => x.length > 0).length, [questionIssues]);

    // Keep the source, in-progress review and approved pages on this device.
    // Deliberately exclude the exam password and authentication credentials.
    const draftKey=currentUser?.uid ? 'dolphin-exam-draft-'+currentUser.uid : null;
    const [draftOffer,setDraftOffer]=useState(null);
    const [storedDraft,setStoredDraft]=useState(null);
    const [draftLoaded,setDraftLoaded]=useState(null);
    const [draftSavedAt,setDraftSavedAt]=useState(null);
    const [draftError,setDraftError]=useState('');
    const [reviewWork,setReviewWork]=useState(null);
    const [paperWork,setPaperWork]=useState(null);
    const draft=useMemo(()=>({
        examTitle, duration, questions, examSecurityLevel, examAllowMobile, reviewSource,
        reviewWork, paperSource, paperWork, originalPaper, buildingPaper, previewQuestions,
        questionTab, fileName, fileWarning, importText, aiFile, codes,
        shuffleQuestions, shuffleOptions, displayMode, pageSize, allowBack, startDate,
        endDate, attemptLimit, reviewMode, reviewTime, accessType, allowedUsers,
        currentQText, manualType, options, correctAnswer, manualExplanation, scoringMethod,
        shortAnswer, dropdown, personalVariants, verifyUnderstanding, checksPerMain
    }),[
        examTitle, duration, questions, examSecurityLevel, examAllowMobile, reviewSource,
        reviewWork, paperSource, paperWork, originalPaper, buildingPaper, previewQuestions,
        questionTab, fileName, fileWarning, importText, aiFile, codes,
        shuffleQuestions, shuffleOptions, displayMode, pageSize, allowBack, startDate,
        endDate, attemptLimit, reviewMode, reviewTime, accessType, allowedUsers,
        currentQText, manualType, options, correctAnswer, manualExplanation, scoringMethod,
        shortAnswer, dropdown, personalVariants, verifyUnderstanding, checksPerMain
    ]);
    useEffect(()=>{
        if(!draftKey) return;
        let live=true;
        loadDraft(draftKey).then(value=>{
            if(live){setDraftOffer(value || null);setDraftLoaded(draftKey);}
        }).catch(()=>{if(live)setDraftError('Không thể mở bộ nhớ nháp trên thiết bị này.');});
        return ()=>{live=false;};
    },[draftKey]);

    const pendingDraft=useRef(null);
    useEffect(()=>{
        if(!draftKey || draftLoaded!==draftKey || draftOffer) return;
        const hasData=draft.examTitle.trim() || draft.questions.length || draft.reviewSource ||
            draft.previewQuestions.length || draft.importText || draft.currentQText;
        let live=true;
        const save=()=>{
            if(!pendingDraft.current) return;
            pendingDraft.current=null;
            const savedAt=Date.now();
            writeDraft(draftKey,hasData?{...draft,savedAt}:null).then(()=>{
                if(live){setStoredDraft(hasData?draft:null);setDraftSavedAt(hasData?savedAt:null);setDraftError('');}
            }).catch(()=>{if(live)setDraftError('Không lưu được nháp. Kiểm tra dung lượng trống trên thiết bị.');});
        };
        pendingDraft.current=save;
        const timer=setTimeout(save,750);
        window.addEventListener('pagehide',save);
        return ()=>{live=false;clearTimeout(timer);window.removeEventListener('pagehide',save);};
    },[draft,draftKey,draftLoaded,draftOffer]);
    useEffect(()=>()=>pendingDraft.current?.(),[]);

    const restoreDraft=()=>{
        if(!draftOffer) return;
        const setters={
        examTitle:setExamTitle, duration:setDuration, questions:setQuestions, examSecurityLevel:setExamSecurityLevel, examAllowMobile:setExamAllowMobile, reviewSource:setReviewSource,
        reviewWork:setReviewWork, paperSource:setPaperSource, paperWork:setPaperWork, originalPaper:setOriginalPaper, buildingPaper:setBuildingPaper, previewQuestions:setPreviewQuestions,
        questionTab:setQuestionTab, fileName:setFileName, fileWarning:setFileWarning, importText:setImportText, aiFile:setAiFile, codes:setCodes,
        shuffleQuestions:setShuffleQuestions, shuffleOptions:setShuffleOptions, displayMode:setDisplayMode, pageSize:setPageSize, allowBack:setAllowBack, startDate:setStartDate,
        endDate:setEndDate, attemptLimit:setAttemptLimit, reviewMode:setReviewMode, reviewTime:setReviewTime, accessType:setAccessType, allowedUsers:setAllowedUsers,
        currentQText:setCurrentQText, manualType:setManualType, options:setOptions, correctAnswer:setCorrectAnswer, manualExplanation:setManualExplanation, scoringMethod:setScoringMethod,
        shortAnswer:setShortAnswer, dropdown:setDropdown, personalVariants:setPersonalVariants, verifyUnderstanding:setVerifyUnderstanding, checksPerMain:setChecksPerMain
        };
        for(const [key,set] of Object.entries(setters)) if(draftOffer[key]!==undefined) set(draftOffer[key]);
        if(draftOffer.reviewWork) setReviewIndex(draftOffer.reviewWork.index);
        setExamPassword('');
        setDraftOffer(null);
    };
    const discardDraft=()=>{
        pendingDraft.current=null;
        if(draftKey) writeDraft(draftKey,null).catch(()=>setDraftError('Không xóa được nháp.'));
        setDraftOffer(null);
    };

    // Cảnh báo khi rời trang mà đề chưa xuất bản
    useEffect(() => {
        if (!questions.length && !reviewSource && !previewQuestions.length) return;
        const onBeforeUnload = (e) => { pendingDraft.current?.(); e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [questions.length,reviewSource,previewQuestions.length]);

    // State điều khiển dropdown tùy chọn đề thi
    const [activeDropdownId, setActiveDropdownId] = useState(null);

    useEffect(() => {
        const handleClose = () => setActiveDropdownId(null);
        document.addEventListener("click", handleClose);
        return () => document.removeEventListener("click", handleClose);
    }, []);

    const toggleDropdown = (examId) => {
        setActiveDropdownId(activeDropdownId === examId ? null : examId);
    };

    const handleDeleteExam = async (id) => {
        if (window.confirm("Bạn có chắc chắn muốn xóa đề thi này?")) {
            try {
                await deleteExam({ examId: id });
                fetchExams();
            } catch (error) {
                console.error("Lỗi khi xóa đề thi:", error);
                alert("Không thể xóa đề thi lúc này.");
            }
        }
    };

    const fetchExams = async () => {
        if (!currentUser) return;
        try { setExamsList(await loadRecentExams(currentUser.uid)); } catch (error) { console.error("Lỗi fetch:", error); }
    };

    useEffect(() => {
        if (!currentUser) return;
        let active = true;
        loadRecentExams(currentUser.uid)
            .then((exams) => { if (active) setExamsList(exams); })
            .catch((error) => console.error("Lỗi fetch:", error));
        return () => { active = false; };
    }, [currentUser]);

    // Fetch danh sách bạn bè để quản lý quyền truy cập
    useEffect(() => {
        if (!currentUser) return;
        const fetchFriends = async () => {
            try {
                const q = query(collection(db, "friendships"), where("userId", "==", currentUser.uid));
                const snap = await getDocs(q);
                const list = [];
                snap.forEach((docSnap) => {
                    list.push({ id: docSnap.id, ...docSnap.data() });
                });
                setFriendsList(list);
            } catch (err) {
                console.error("Lỗi fetch bạn bè:", err);
            }
        };
        fetchFriends();
    }, [currentUser]);

    // Fetch thông báo nộp bài cho giáo viên
    useEffect(() => {
        if (!currentUser) return;
        let active = true;
        loadNotifications(currentUser.uid)
            .then(({ notifications, unread }) => {
                if (!active) return;
                setNotifications(notifications);
                setUnreadCount(unread);
            })
            .catch((err) => console.error("Lỗi fetch thông báo:", err));
        return () => { active = false; };
    }, [currentUser]);

    const handleToggleNotifications = () => {
        setShowNotifications(!showNotifications);
        if (!showNotifications) {
            setUnreadCount(0);
            storageOperation('setItem', `notifications_last_seen_${currentUser.uid}`, Date.now().toString());
        }
    };

    const handleAddFriendToAllowed = () => {
        if (!selectedFriendId) return alert("Vui lòng chọn một người bạn.");
        const friend = friendsList.find(f => f.id === selectedFriendId);
        if (!friend) return;

        const exists = allowedUsers.some(u => u.shortId === friend.friendShortId && u.name.toLowerCase() === friend.friendName.toLowerCase());
        if (exists) return alert("Học sinh này đã có trong danh sách được cho phép.");

        setAllowedUsers([...allowedUsers, { name: friend.friendName, shortId: friend.friendShortId }]);
        setSelectedFriendId('');
    };

    const handleAddManualToAllowed = () => {
        if (!manualAllowedName.trim() || !manualAllowedId.trim()) {
            return alert("Vui lòng nhập đầy đủ họ tên và ID định danh.");
        }
        if (manualAllowedId.trim().length !== 4 || isNaN(manualAllowedId.trim())) {
            return alert("ID định danh phải là mã 4 chữ số.");
        }

        const exists = allowedUsers.some(u => u.shortId === manualAllowedId.trim() && u.name.toLowerCase() === manualAllowedName.trim().toLowerCase());
        if (exists) return alert("Học sinh này đã có trong danh sách được cho phép.");

        setAllowedUsers([...allowedUsers, { name: manualAllowedName.trim(), shortId: manualAllowedId.trim() }]);
        setManualAllowedName('');
        setManualAllowedId('');
    };

    const handleRemoveFromAllowed = (idx) => {
        setAllowedUsers(allowedUsers.filter((_, i) => i !== idx));
    };

    // Điều khiển modal chỉnh sửa quyền truy cập trực tiếp
    const handleOpenAccessModal = (exam) => {
        setSelectedExamForAccess(exam);
        setModalAccessType(exam.accessType || 'public');
        setModalAllowedUsers(exam.allowedUsers || []);
        setModalSelectedFriendId('');
        setModalManualName('');
        setModalManualId('');
    };

    const handleAddFriendToModalAllowed = () => {
        if (!modalSelectedFriendId) return alert("Vui lòng chọn một người bạn.");
        const friend = friendsList.find(f => f.id === modalSelectedFriendId);
        if (!friend) return;

        const exists = modalAllowedUsers.some(u => u.shortId === friend.friendShortId && u.name.toLowerCase() === friend.friendName.toLowerCase());
        if (exists) return alert("Học sinh này đã có trong danh sách được cho phép.");

        setModalAllowedUsers([...modalAllowedUsers, { name: friend.friendName, shortId: friend.friendShortId }]);
        setModalSelectedFriendId('');
    };

    const handleAddManualToModalAllowed = () => {
        if (!modalManualName.trim() || !modalManualId.trim()) {
            return alert("Vui lòng nhập đầy đủ họ tên và ID định danh.");
        }
        if (modalManualId.trim().length !== 4 || isNaN(modalManualId.trim())) {
            return alert("ID định danh phải là mã 4 chữ số.");
        }

        const exists = modalAllowedUsers.some(u => u.shortId === modalManualId.trim() && u.name.toLowerCase() === modalManualName.trim().toLowerCase());
        if (exists) return alert("Học sinh này đã có trong danh sách được cho phép.");

        setModalAllowedUsers([...modalAllowedUsers, { name: modalManualName.trim(), shortId: modalManualId.trim() }]);
        setModalManualName('');
        setModalManualId('');
    };

    const handleRemoveFromModalAllowed = (idx) => {
        setModalAllowedUsers(modalAllowedUsers.filter((_, i) => i !== idx));
    };

    const handleSaveAccessSettings = async () => {
        if (!selectedExamForAccess) return;
        setIsSavingAccess(true);
        try {
            await updateExamSettings({ examId: selectedExamForAccess.id, settings: {
                accessType: modalAccessType,
                allowedUsers: modalAccessType === 'restricted' ? modalAllowedUsers : []
            } });
            alert("Cập nhật quyền truy cập đề thi thành công!");
            setSelectedExamForAccess(null);
            fetchExams();
        } catch (e) {
            console.error(e);
            alert("Lỗi khi cập nhật quyền truy cập.");
        }
        setIsSavingAccess(false);
    };

    // Điều khiển modal chỉnh sửa thời gian làm bài trực tiếp
    const handleOpenDurationModal = (exam) => {
        setSelectedExamForDuration(exam);
        setModalDuration(exam.duration || 45);
    };

    const handleSaveDurationSettings = async () => {
        if (!selectedExamForDuration) return;
        const durationNum = parseInt(modalDuration);
        if (isNaN(durationNum) || durationNum <= 0) {
            return alert("Thời gian làm bài phải là một số nguyên dương.");
        }
        setIsSavingDuration(true);
        try {
            const examRef = doc(db, "exams", selectedExamForDuration.id);
            await updateDoc(examRef, {
                duration: durationNum
            });
            alert("Cập nhật thời gian làm bài thành công!");
            setSelectedExamForDuration(null);
            fetchExams();
        } catch (e) {
            console.error(e);
            alert("Lỗi khi cập nhật thời gian làm bài.");
        }
        setIsSavingDuration(false);
    };

    const handleOptionChange = (index, value) => {
        const newOptions = [...options];
        newOptions[index] = value;
        setOptions(newOptions);
    };

    const handleAddOption = () => {
        setOptions([...options, ""]);
    };

    const handleRemoveOption = (index) => {
        if (options.length <= 1) {
            return alert("Câu hỏi cần ít nhất 1 đáp án!");
        }
        const newOptions = options.filter((_, idx) => idx !== index);
        setOptions(newOptions);

        // Cập nhật correctAnswer sau khi xóa option
        if (manualType === 'multiple') {
            const arr = Array.isArray(correctAnswer) ? correctAnswer : [];
            const filtered = arr
                .filter(idx => idx !== index)
                .map(idx => (idx > index ? idx - 1 : idx));
            setCorrectAnswer(filtered);
        } else if (manualType === 'multi_true_false') {
            const arr = Array.isArray(correctAnswer) ? [...correctAnswer] : [];
            arr.splice(index, 1);
            setCorrectAnswer(arr);
        } else {
            if (correctAnswer === index) {
                setCorrectAnswer(0);
            } else if (correctAnswer > index) {
                setCorrectAnswer(correctAnswer - 1);
            }
        }
    };

    const handleManualTypeChange = (newType) => {
        setManualType(newType);
        if (!hasOptionList(newType)) {
            setOptions([]);
            setCorrectAnswer('');
        } else if (newType === 'true_false') {
            setOptions(["Đúng", "Sai"]);
            setCorrectAnswer(0);
        } else if (newType === 'multi_true_false') {
            setOptions(["", "", "", ""]);
            setCorrectAnswer([true, true, true, true]);
        } else if (newType === 'multiple') {
            setOptions(["", "", "", ""]);
            setCorrectAnswer([]);
        } else { // single
            setOptions(["", "", "", ""]);
            setCorrectAnswer(0);
        }
    };

    const handleToggleMultiTrueFalse = (index, value) => {
        const arr = Array.isArray(correctAnswer) ? [...correctAnswer] : Array(options.length).fill(true);
        arr[index] = value;
        setCorrectAnswer(arr);
    };

    const toggleCorrectAnswerMultiple = (idx) => {
        const arr = Array.isArray(correctAnswer) ? [...correctAnswer] : [];
        const pos = arr.indexOf(idx);
        if (pos >= 0) {
            arr.splice(pos, 1);
        } else {
            arr.push(idx);
        }
        setCorrectAnswer(arr);
    };

    const handleAddQuestion = () => {
        if (originalPaper) return alert('Hãy bỏ chế độ đề nguyên bản trước khi thay đổi danh sách câu.');
        if (!htmlToPlain(currentQText).trim() && !currentQText.includes('[IMG:')) {
            return alert("Vui lòng nhập nội dung câu hỏi!");
        }
        if (hasOptionList(manualType) && options.some(opt => !htmlToPlain(opt).trim() && !opt.includes('[IMG:'))) {
            return alert("Vui lòng điền đầy đủ nội dung cho các đáp án!");
        }
        const ownFields = manualType === 'short_answer' ? shortAnswer : manualType === 'dropdown' ? dropdown : null;
        if (ownFields) {
            const issue = getQuestionIssues({ ...ownFields, type: manualType, content: currentQText })[0];
            if (issue) return alert(issue);
        }
        if (manualType === 'multiple' && (!Array.isArray(correctAnswer) || correctAnswer.length === 0)) {
            return alert("Vui lòng chọn ít nhất một đáp án đúng!");
        }

        const explanation = normalizeExplanation(manualExplanation);
        const question = ownFields
            ? normalizeQuestion({ ...ownFields, content: currentQText, type: manualType })
            : {
                content: currentQText,
                options: manualType === 'essay' ? [] : options,
                correctAnswer: correctAnswer,
                type: manualType,
                ...(manualType === 'multi_true_false' && { scoringMethod }),
            };
        setPaperSource(null);
        setQuestions([...questions, { ...question, ...(explanation && { explanation }) }]);

        // Reset form
        setCurrentQText("");
        setManualExplanation("");
        // Short answers keep their kind, units and tolerance: consecutive questions usually share them.
        setShortAnswer(s => ({ ...s, acceptedAnswers: [''] }));
        // Dropdowns keep their choices, row count and scoring; rows and keys are cleared.
        setDropdown(d => ({ ...d, options: d.options.map(() => ''), correctAnswer: d.options.map(() => null) }));
        if (!hasOptionList(manualType)) {
            setOptions([]);
            setCorrectAnswer('');
        } else if (manualType === 'true_false') {
            setOptions(["Đúng", "Sai"]);
            setCorrectAnswer(0);
        } else if (manualType === 'multi_true_false') {
            setOptions(["", "", "", ""]);
            setCorrectAnswer([true, true, true, true]);
        } else if (manualType === 'multiple') {
            setOptions(["", "", "", ""]);
            setCorrectAnswer([]);
        } else {
            setOptions(["", "", "", ""]);
            setCorrectAnswer(0);
        }
    };

    // ─── ADVANCED TEXT PARSING (uses new parser) ───
    const handleProcessImportText = () => {
        if (!importText.trim()) return;
        // AsciiMath → LaTeX now happens inside the parser, outside code blocks only
        const report={};
        const html=plainTextToHtml(importText);
        const header=headerInfo(html);
        const parsed = parseQuestionsFromHtml(ruleLines(partition(html,report),recognition),report).map(q=>({...header,...q}));
        setVariantReport(report);
        if (parsed.length === 0) {
            return alert(importProblem('no-questions').message);
        }
        ocrRef.current?.abort();
        setOcrStatus('');
        fileRequestRef.current++;
        setReviewSource(null);
        setIsFileProcessing(false);
        setIsAiExtracting(false);
        setFileError('');
        setFileName('');
        setFileWarning('');
        setAiFile(null);
        setEditingPreviewIdx(null);
        setPreviewQuestions(parsed);
    };

// ─── FILE UPLOAD HANDLER ───
    // .docx → docxExtractor (giữ đậm/nghiêng/gạch chân/chỉ số/code/tab/xuống dòng, toán OMML → LaTeX)
    // .txt  → txtExtractor (tự nhận UTF-8 / UTF-16 / ANSI tiếng Việt, giữ tab & thụt lề)
    // .pdf  → pdfExtractor (văn bản theo dòng + font đậm/nghiêng/mono)
    // Excel rows already have separate cells for the stem, choices and key.
    async function chooseFiles(files){
        const list=Array.from(files||[]);
        if(!list.length)return;
        if(list.length===1&&!/\.zip$/i.test(list[0].name)){
            const file=list[0];
            await handleFileUpload(file);
            return;
        }
        if(isFileProcessing||isAiExtracting)return;
        const requestId=++fileRequestRef.current;
        setIsFileProcessing(true);setFileError('');
        try{
            const batch=await expandFiles(list),rows=[];
            for(const file of batch){
                if(requestId!==fileRequestRef.current)return;
                try{rows.push(...await readBatchFile(file,loadPdfjs,recognition));}
                catch(e){throw Error(file.name+' · '+e.message,{cause:e});}
                if(rows.length>500)throw Error('Lô đề vượt 500 câu.');
            }
            if(requestId!==fileRequestRef.current)return;
            setReviewSource(null);setAiFile(null);setCodes(null);setPreviewQuestions(rows);
            setEditingPreviewIdx(null);setFileName(batch.length+' tệp');
            setFileWarning('Đã ghép theo thứ tự tệp. Nhập riêng nếu cần đối chiếu từng trang.');
        }catch(e){setFileError(e.message);}
        finally{setIsFileProcessing(false);}
    }
    const handleFileUpload = async (file) => {
        if (!file) return;
        ocrRef.current?.abort();
        setOcrStatus('');
        const requestId = ++fileRequestRef.current;
        setFileError('');
        setFileWarning('');
        setFileName(file.name);
        setCodes(null);
        setReviewSource(null);
        setIsFileProcessing(true);
        setPreviewQuestions([]);
        setEditingPreviewIdx(null);
        setAiFile(null);
        setIsAiExtracting(false);

        try {
            if (/^image\/(?:png|jpeg|webp)$/.test(file.type)) {
                validateFileSize(file);
                prepareReview(file, 'image', [], []);
                setAiFile(file);
                if(autoRead)return await handleLocalOcr(file);
                throw new Error('Chọn cách đọc ảnh đề bên dưới.');
            }
            const { ext, html, rows: parsed, report, undisplayable } =
                await readExam(file, loadPdfjs, { prefix:recognition, preferPreview });
            if (requestId !== fileRequestRef.current) return;
            const scanned = report.profile?.scannedPages || [];
            if (ext === 'pdf' && scanned.length) {
                setAiFile(file);
                if (autoRead) return await handleLocalOcr(file);
            }
            if (ext === 'pdf' || ext === 'docx') prepareReview(file, ext, ext === 'docx' ? wordSource(html) : report.lines, parsed,{},report.mathPairs);
            if (parsed.length === 0) {
                if (ext === 'pdf') setAiFile(file);
                throw importProblem('no-questions');
            }
            const broken = undisplayable
                ? parsed.filter((q) => [q.content, q.explanation, ...(q.options || [])].some((v) => undisplayable.test(v || ''))).map((q) => q.num)
                : [];
            setVariantReport(report);
            setPreviewQuestions(parsed);
            setFileWarning([
                report.warning,
                report.parts?.length?'Đã phát hiện mục '+report.parts.join(', ')+'. Kiểm tra phần phụ lục.':'',
                report.bankRows?'Đã đọc '+report.bankRows+' dòng trong bảng câu hỏi.':'',
                report.columns ? 'Đã tách cột trang '+Object.keys(report.columns).join(', ')+'.' : '',
                report.removedMargins ? 'Đã bỏ '+report.removedMargins+' dòng đầu hoặc chân trang.' : '',
                report.conflicts?.length ? 'Câu ' + report.conflicts.join(', ') + ' có đáp án mâu thuẫn. Hãy đối chiếu với đề gốc.' : '',
                report.metafiles ? 'Đã chuyển ' + report.metafiles + ' hình WMF/EMF thành PNG. Hãy đối chiếu ký hiệu với bản gốc.' : '',
                report.mathTypeCount ? 'Đã chuyển ' + report.mathTypeCount + ' công thức MathType sang LaTeX.' : '',
                report.mathTypeFallback ? 'Có ' + report.mathTypeFallback + ' công thức chưa chuyển thành LaTeX. Hãy kiểm tra ảnh thay thế.' : '',
                report.imageCount ? 'Đã tách ' + report.imageCount + ' hình từ PDF. Hãy kiểm tra vị trí và nội dung của từng hình.' : '',
                broken.length ? `Câu ${broken.join(', ')} có công thức MathType hoặc Equation 3.0 được lưu dạng ảnh WMF/EMF. Trình duyệt không hiển thị được loại ảnh này. Hãy gõ lại các công thức đó bằng Insert → Equation của Word (hoặc dạng LaTeX $...$) rồi nhập lại file.` : '',
                scanned.length ? `Trang ${scanned.join(', ')} là ảnh scan nên chưa đọc được; các câu trên những trang đó bị thiếu.` : '',
            ].filter(Boolean).join(' '));
        } catch (err) {
            if (!isImportProblem(err, 'pdf-scan')) console.error('File processing error:', err);
            if (requestId === fileRequestRef.current) {
                if (isImportProblem(err, 'pdf-scan')) {
                    setAiFile(file);
                    prepareReview(file, 'pdf', [], []);
                    if(autoRead)return await handleLocalOcr(file);
                }
                setFileError(err.message || 'Lỗi khi xử lý file.');
            }
        } finally {
            if (requestId === fileRequestRef.current) setIsFileProcessing(false);
        }
    };

    const handleLocalOcr = async (file) => {
        setIsFileProcessing(false);
        if (!file || isAiExtracting) return;
        const requestId = ++fileRequestRef.current;
        const controller = new AbortController();
        ocrRef.current = controller;
        const control=pauseControl(controller.signal);
        pauseRef.current=control;
        setPaused(false);
        setPageStats([]);
        const current = () => requestId === fileRequestRef.current;
        setIsAiExtracting(true);
        setFileError('');
        setOcrStatus('Đang mở tài liệu…');
        const report = {lines: []};
        try {
            const { withLocalOcr } = await import('../parsers/scanOcr');
            const html = await withLocalOcr(async read => {
                const readPage=await pageReader({file,uid:currentUser?.uid,remember:rememberScan,read,report,control,
                    progress:info=>{if(current())setPageStats(list=>[...list,info]);}});
                if (/^image\//.test(file.type)) {
                    const image = await createImageBitmap(file);
                    try { return await readPage(image, 1, 1); } finally { image.close(); }
                }
                return readPdf(await file.arrayBuffer(), loadPdfjs, report, readPage);
            }, report, status => { if (current()) setOcrStatus(status); }, controller.signal);
            if (!current()) return;
            const header=headerInfo(html);
            const parsed = parseQuestionsFromHtml(ruleLines(partition(html,report),recognition), report).map(q=>({...header,...q}));
            if (parsed.length) prepareReview(file, file.type.startsWith('image/') ? 'image' : 'pdf', report.lines, parsed,report.rotations);
            if (!parsed.length) throw new Error('OCR chưa tách được câu hỏi. Hãy kiểm tra bản scan hoặc thử trích xuất bằng AI.');
            setEditingPreviewIdx(null);
            setVariantReport(report);
            setPreviewQuestions(parsed);
            setFileWarning([
                'Đã đọc bản scan trên máy. Hãy soát lại số câu, dấu tiếng Việt, hình, công thức và đáp án.',
                report.cacheFailed?'Không lưu được tiến trình trên máy.':'',
                report.conflicts?.length ? 'Đáp án mâu thuẫn ở câu ' + report.conflicts.join(', ') + '.' : '',
                report.markedPages?.size ? 'Có dấu màu ở trang '+[...report.markedPages].join(', ')+'. Kiểm tra đáp án đã nhận.' : '',
                report.rotations ? 'Đã căn lại trang '+Object.keys(report.rotations).join(', ')+'.' : '',
                report.repairedLabels?.length?'Kiểm tra nhãn đáp án OCR đã khôi phục tại trang '+[...new Set(report.repairedLabels)].join(', ')+'.':'',
                report.uncertainPages?.length ? 'Trang khó đọc: ' + report.uncertainPages.join(', ') + '.' : '',
                report.mathImages ? 'Đã giữ ' + report.mathImages + ' dòng toán dưới dạng ảnh.' : '',
                report.warning,
            ].filter(Boolean).join(' '));
            setAiFile(null);
        } catch (err) {
            if (current() && !controller.signal.aborted) setFileError(err.message || 'Không đọc được bản scan trên máy.');
        } finally {
            if (current()) {
                setIsAiExtracting(false);
                setOcrStatus('');
                ocrRef.current = null;
            }
        }
    };

    // AI only proposes: its text goes through the normal importer into the preview for the teacher to check.
    const handleAiExtract = async () => {
        if (!aiFile || isAiExtracting) return;
        const requestId = ++fileRequestRef.current;
        setIsAiExtracting(true);
        setFileError('');
        try {
            const { text, warnings } = await extractDocument(aiFile);
            const report={};
            const parsed = parseQuestionsFromHtml(plainTextToHtml(text),report);
            if (parsed.length === 0) throw new Error('AI chưa nhận ra câu hỏi nào trong file này.');
            if (requestId !== fileRequestRef.current) return;
            setVariantReport(report);
            prepareReview(aiFile, aiFile.type.startsWith('image/') ? 'image' : 'pdf', reviewSource?.lines || [], parsed,reviewSource?.rotations);
            setPreviewQuestions(parsed);
            setAiFile(null);
            setFileWarning(['Các câu dưới đây do AI đọc từ file — hãy kiểm tra từng câu và đáp án trước khi thêm vào đề.', ...(warnings || [])].join(' '));
        } catch (err) {
            if (requestId === fileRequestRef.current) setFileError(err.message || 'Chưa trích xuất được bằng AI.');
        } finally {
            if (requestId === fileRequestRef.current) setIsAiExtracting(false);
        }
    };

const handleDropFile = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    chooseFiles(e.dataTransfer?.files);
};

const editFirstIssue = () => {
    const index = previewIssues.findIndex(issues => issues.length);
    if (index < 0) return;
    setEditingPreviewIdx(index);
    requestAnimationFrame(() => document.getElementById('preview-editor')?.scrollIntoView({ block: 'nearest' }));
};

const handleConfirmPreview = () => {
    if (isAiExtracting) return;
    if (codes && !codes.active) return alert('Vui lòng chọn mã đề trước khi thêm.');
    if(new Set(previewQuestions.map(q=>q.examCode).filter(Boolean)).size>1)return alert('Chọn một mã trong mục Kiểm tra, nhóm câu và mã đề.');
    if (previewSummary.issues) return editFirstIssue();
    if (previewQuestions.length === 0) return;
    if (questions.length + previewQuestions.length > 500) return alert('Một đề chỉ được có tối đa 500 câu hỏi.');
    setEditingPreviewIdx(null);
    if (originalPaper) return alert('Hãy bỏ chế độ đề nguyên bản trước khi thay đổi danh sách câu.');
    setPaperSource(!questions.length && reviewSource && reviewSource.kind !== 'docx' ?
        {...reviewSource, entries:previewQuestions.map((_,i) => reviewSource.entries[i])} : null);
    const batch=crypto.randomUUID();
    setQuestions([...questions, ...previewQuestions.map(q=>q.group?{...q,groupBatch:q.groupBatch||batch}:q)]);
    setReviewSource(null);
    setAiFile(null);
    setPreviewQuestions([]);
    setImportText('');
    setFileName('');
    setFileWarning('');
    setQuestionTab('manual');
};

/** Change type of a single question in the preview list */
const handlePreviewTypeChange = (idx, newType) => {
    setPreviewQuestions(prev => prev.map((q, i) => (i === idx ? convertQuestionType(q, newType) : q)));
};

const updatePreview = (idx, q) => setPreviewQuestions(prev => prev.map((x, i) => (i === idx ? q : x)));
const deletePreview = (idx) => {
    setReviewSource(prev => prev && ({...prev, entries:prev.entries.filter((_,i) => i !== idx)}));
    setPreviewQuestions(prev => prev.filter((_, i) => i !== idx));
    setEditingPreviewIdx(null);
};
const updateQuestion = (idx, q) => setQuestions(prev => prev.map((x, i) => (i === idx ? q : x)));
// Insert an understanding check right after its main question and open it for editing.
const addCheckAfter = (idx) => {
    if (originalPaper) return;
    setPaperSource(prev => prev && {...prev,saved:null,entries:[...prev.entries.slice(0, idx + 1), null, ...prev.entries.slice(idx + 1)]});
    setQuestions(prev => [...prev.slice(0, idx + 1), { type: 'single', content: '', options: ['', ''], correctAnswer: 0, check: 'next_step', checkApproved: false }, ...prev.slice(idx + 1)]);
    setEditingQuestionIdx(idx + 1);
};
const deleteQuestion = (idx) => {
    if (originalPaper) return alert('Hãy bỏ chế độ đề nguyên bản trước khi thay đổi danh sách câu.');
    if (!window.confirm('Xóa câu hỏi này khỏi đề?')) return;
    setPaperSource(prev => prev && {...prev,saved:null,entries:prev.entries.filter((_,i) => i !== idx)});
    setQuestions(prev => prev.filter((_, i) => i !== idx));
    setEditingQuestionIdx(null);
};
const moveQuestion = (from, to) => {
    if (originalPaper) return alert('Hãy bỏ chế độ đề nguyên bản trước khi thay đổi danh sách câu.');
    setPaperSource(s=>{
        if(!s) return null;
        const entries=s.entries.slice();
        entries.splice(to,0,...entries.splice(from,1));
        return {...s,saved:null,entries};
    });
    setQuestions(prev => {
        const next = [...prev];
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        return next;
    });
    setEditingQuestionIdx(null);
};

    const storeImage = data => storeExamImage({data});

    // Scan each field twice regardless of the number of unique images.
    const uploadAllImagesInQuestions = async questions => {
        const images = new Map();
        const token=/\[IMG:\s*(data:image\/[\w.+-]+;base64,[^\]]+)\]/g;
        const fields=q=>[q.content,q.explanation,...(q.options||[]),...(q.choices||[])];
        for(const q of questions) for(const s of fields(q)){
            for(const match of (s||'').matchAll(token)) images.set(match[1],null);
        }
        if(images.size+(originalPaper?.pages.length||0)>490) throw new Error('Đề vượt 490 ảnh. Hãy chia nhỏ đề.');
        await mapConcurrent([...images.keys()],async data=>{
            const {url}=await storeImage(data);
            images.set(data,url);
        },3);
        const replace=s=>s.replace(token,(_,data)=>'[IMG: '+images.get(data)+']');
        return questions.map(q=>({
            ...q,content:replace(q.content),
            ...(q.explanation && {explanation:replace(q.explanation)}),
            ...(q.options && {options:q.options.map(replace)}),
            ...(q.choices && {choices:q.choices.map(replace)}),
        }));
    };

const handleSaveExam = async () => {
    if (saveInFlightRef.current) return;
    if (!currentUser?.uid) return alert('Hãy đăng nhập bằng tài khoản giáo viên để xuất bản đề.');
    if (!examTitle.trim() || questions.length === 0) return alert("Vui lòng nhập tên đề và câu hỏi!");
    if (!Number.isFinite(Number(duration)) || Number(duration) <= 0) return alert('Thời lượng phải là số phút lớn hơn 0.');
    if (!Number.isInteger(Number(attemptLimit)) || Number(attemptLimit) < 0) return alert('Số lượt thi phải là số nguyên không âm.');
    if (startDate && endDate && new Date(endDate) <= new Date(startDate)) return alert('Ngày kết thúc phải sau ngày bắt đầu.');
    { const flowError = validateFlowSettings({ mode: displayMode, pageSize }, questions.length); if (flowError) return alert(flowError); }
    if (reviewMode === 'after_time' && !Number.isFinite(new Date(reviewTime).getTime())) return alert('Vui lòng chọn thời điểm công bố đáp án.');
    if (requiresPaper && !originalPaper) return alert('Phiếu trả lời cần ảnh đề. Hãy duyệt đề nguyên bản trước khi xuất bản.');
    const invalidPlan=scorePlanError(questions);
    if(invalidPlan)return alert(invalidPlan);
    const conflictIndex=questions.findIndex(q=>q.keyConflict||q.ocrKeyReview);
    if(conflictIndex>=0){focusQuestion(conflictIndex);return alert('Câu '+(conflictIndex+1)+' có đáp án mâu thuẫn hoặc cần kiểm tra OCR. Xác nhận đáp án trước khi xuất bản.');}
    if (issueCount) {
        focusQuestion(questionIssues.findIndex(list => list.length));
        return alert('Còn ' + issueCount + ' câu có lỗi. Hãy sửa trước khi xuất bản.');
    }
    if (originalPaper && (originalPaper.starts.length !== questions.length || shuffleQuestions || shuffleOptions || displayMode !== 'all'))
        return alert('Cần duyệt lại thứ tự đề nguyên bản.');
    const flagged = warnings.flatMap((list,i) => list.length ? ['Câu ' + (i+1) + ' · ' + list.join(' · ')] : []);
    if (flagged.length && !window.confirm('Có ' + flagged.length + ' câu cần xem lại.\n' + flagged.slice(0,5).join('\n') + '\nBạn đã kiểm tra và muốn xuất bản?')) {
        focusQuestion(warnings.findIndex(list => list.length));
        return;
    }
    saveInFlightRef.current = true;
    setIsSubmitting(true);
    try {
        const prepared = questions.map(q => {
            const clean = normalizeQuestion(normalizeQuestionExplanation(q));
            delete clean.cropWarnings;
            return clean;
        });
        validateQuestions(prepared);
        const finalQuestions = await uploadAllImagesInQuestions(
            originalPaper ? sheetQuestions(prepared,originalPaper) : prepared
        );

        let paper;
        if (originalPaper) {
            const images = await mapConcurrent(originalPaper.pages, storeImage, 3);
            paper = {pages:images.map(img => img.url), starts:originalPaper.starts};
        }
        await publishExam({
            ...(paper && {originalPaper:paper}),
            teacherId: currentUser.uid,
            teacherName: currentUser.displayName || "Giáo viên",
            title: examTitle,
            duration: Number(duration),
            questions: finalQuestions,
            startDate: startDate ? new Date(startDate).toISOString() : null,
            endDate: endDate ? new Date(endDate).toISOString() : null,
            ...storedSecurity(examSecurityLevel, examAllowMobile),
            password: examPassword.trim() || null,
            shuffleQuestions,
            shuffleOptions,
            personalVariants: personalVariants && !originalPaper,
            verifyUnderstanding: verifyUnderstanding && !originalPaper,
            ...(verifyUnderstanding && !originalPaper && Number(checksPerMain) > 0 && { checksPerMain: Number(checksPerMain) }),
            attemptLimit: Number(attemptLimit),
            examFlow: {
                mode: displayMode,
                pageSize: displayMode === 'single' ? 1 : displayMode === 'group' ? Number(pageSize) : 0,
                allowBack: displayMode === 'all' ? true : allowBack,
            },
            mathDictionary: originalPaper ? {} : mathDictionary || {},
            accessType,
            allowedUsers: accessType === 'restricted' ? allowedUsers : [],
            reviewSettings: { mode: reviewMode, time: reviewMode === 'after_time' ? new Date(reviewTime).toISOString() : null },
        });
        alert("Xuất bản đề thi thành công!");
        setOriginalPaper(null); setPaperSource(null);
        setHistoryKey(v=>v+1);
        setExamTitle(""); setQuestions([]); setExamPassword('');
        discardDraft();
        setDraftSavedAt(null);
        setStartDate(''); setEndDate('');
        setReviewMode('always'); setReviewTime('');
        setAccessType('public');
        setAllowedUsers([]);
        fetchExams();
    } catch (error) {
        console.error(error);
        alert("Lỗi khi lưu đề thi: " + (error.message || error));
    }
    finally { saveInFlightRef.current = false; setIsSubmitting(false); }
};

return (
    <div className="teacher-layout min-h-screen flex w-full">
        {/* Sidebar - Dolphin Style */}
        <TeacherSidebar />

        {/* Main Area */}
        <div className="flex-1 flex flex-col min-w-0">
            <header className="border-b border-gray-200 bg-white sticky top-0 z-40 px-8 py-4 flex justify-between items-center">
                <nav aria-label="Vị trí" className="workspace-crumbs">
                    <Link to="/" className="back-home">Trang chủ</Link>
                    <span aria-hidden="true">/</span>
                    <span aria-current="page">Tạo đề thi</span>
                </nav>

                <div className="flex items-center gap-4">
                    {/* Hộp chứa Chuông thông báo */}
                    <div className="relative">
                        <button
                            aria-label="Thông báo bài nộp" aria-expanded={showNotifications} onClick={handleToggleNotifications}
                            className="rounded hover:bg-gray-50 flex items-center justify-center border border-gray-100 relative cursor-pointer text-action"
                        >
                            Thông báo
                            {unreadCount > 0 && (
                                <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-[10px] font-black rounded flex items-center justify-center border-2 border-white">
                                    {unreadCount}
                                </span>
                            )}
                        </button>

                        {showNotifications && (
                            <div className="notice-list absolute right-0 mt-3 w-80 bg-white rounded border border-gray-200 z-50 overflow-hidden">
                                <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                                    <span className="font-extrabold text-sm text-gray-800 flex items-center gap-1.5">
                                         Thông báo gần đây
                                    </span>
                                    {unreadCount > 0 && (
                                        <button
                                            onClick={() => {
                                                setUnreadCount(0);
                                                storageOperation('setItem', `notifications_last_seen_${currentUser.uid}`, Date.now().toString());
                                            }}
                                            className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                                        >
                                            Đánh dấu đã đọc
                                        </button>
                                    )}
                                </div>
                                <div className="max-h-80 overflow-y-auto divide-y divide-gray-100">
                                    {notifications.length === 0 ? (
                                        <div className="p-8 text-center text-gray-400 text-xs">
                                            <p className="font-medium">Chưa có thông báo nào.</p>
                                            <p className="text-[10px] text-gray-400 mt-0.5">Khi có học sinh nộp bài thi, thông báo sẽ xuất hiện ở đây.</p>
                                        </div>
                                    ) : (
                                        notifications.map((notif) => {
                                            const notifTime = notif.submittedAt?.toDate
                                                ? notif.submittedAt.toDate().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                                                : new Date(notif.submittedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

                                            const notifDate = notif.submittedAt?.toDate
                                                ? notif.submittedAt.toDate().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
                                                : new Date(notif.submittedAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });

                                            return (
                                                <div key={notif.id} className="p-4 hover:bg-blue-50/30 text-xs text-gray-600 text-left">
                                                    <p className="leading-relaxed">
                                                        Học sinh <span className="font-extrabold text-gray-900">{notif.studentName}</span> đã nộp bài thi <span className="font-bold text-blue-600">{notif.examTitle}</span>.
                                                    </p>
                                                    <div className="flex items-center justify-between mt-2 text-[10px] font-bold text-gray-400">
                                                        <span>Điểm số: <span className="text-emerald-600 font-extrabold">{notif.score}/10</span></span>
                                                        <span>{notifTime} - {notifDate}</span>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Nút hiển thị thông tin tên giáo viên giống ở ngoài */}
                    <AccountMenu className="workspace-account" />
                </div>
            </header>

            <section
                className="workspace-main teacher-workspace teacher-create p-8 w-full max-w-7xl mx-auto"
                onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && questionTab === 'manual') {
                        e.preventDefault();
                        handleAddQuestion();
                    }
                }}
            >
                <div className="teacher-page-heading">
                    <div>
                    <h2>Tạo đề thi</h2></div>
                    <a href="#exam-settings" className="teacher-secondary-action"> Cài đặt & xuất bản</a>
                </div>
                <History key={historyKey} blocked={isFileProcessing||isAiExtracting||isSubmitting||reviewIndex!==null||buildingPaper}
                    snapshot={{questions,previewQuestions,reviewSource,paperSource,originalPaper,questionTab,fileName,codes,aiFile}}
                    restore={s=>{
                        setQuestions(s.questions);setPreviewQuestions(s.previewQuestions);
                        setReviewSource(s.reviewSource);setPaperSource(s.paperSource);setOriginalPaper(s.originalPaper);
                        setFileName(s.fileName);setQuestionTab(s.questionTab);setCodes(s.codes);setAiFile(s.aiFile);
                        setEditingPreviewIdx(null);setEditingQuestionIdx(null);setFileError('');setFileWarning('');
                    }}/>
                <Bank key={currentUser?.uid} uid={currentUser?.uid} title={examTitle} rows={questions} locked={!!originalPaper||requiresPaper}
                    onLoad={next=>{
                        if(questions.length&&!confirm('Thay danh sách câu đang soạn bằng đề con?'))return;
                        setPaperSource(null);setEditingQuestionIdx(null);setQuestions(next);
                    }}/>
                {draftError && <p className="dr-note" role="alert">{draftError}</p>}
                {draftOffer && (
                    <div className="draft-banner" role="status">

                        <div>
                            <strong>Bạn có một đề đang soạn dở</strong>
                            <span>
                                {draftOffer.examTitle ? `“${draftOffer.examTitle}” · ` : ''}
                                {(draftOffer.questions?.length||0)+(draftOffer.previewQuestions?.length||0)} câu hỏi · Nhập lại mật khẩu nếu có{draftOffer.savedAt ? ` · lưu lúc ${new Date(draftOffer.savedAt).toLocaleString('vi-VN')}` : ''}
                            </span>
                        </div>
                        <button type="button" onClick={restoreDraft} className="button-primary">Khôi phục</button>
                        <button type="button" onClick={discardDraft} className="button-secondary">Bỏ qua</button>
                    </div>
                )}
                <div className="teacher-create-flow">
                    <div className="teacher-compose-stack">
                        {/* Form tạo đề */}
                        <div className="teacher-compose-panel bg-white rounded border border-gray-200 p-8">
                            <h3 className="text-xl font-bold text-gray-900 mb-6 flex items-center gap-2">
                                 Nội dung đề thi
                            </h3>
                            <div className="space-y-6">
                                <div>
                                    <label htmlFor="exam-title" className="block text-sm font-semibold mb-2">Tên đề thi</label><input id="exam-title" type="text" value={examTitle} onChange={(e) => setExamTitle(e.target.value)} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded outline-none" placeholder="Tên đề thi..." />
                                </div>

                                <div className="teacher-input-tabs action-row">
                                    {[['file', 'Nhập tài liệu'], ['manual', 'Soạn câu hỏi'], ['text', 'Dán văn bản']].map(([value, label]) => (
                                        <button type="button" key={value} aria-pressed={questionTab === value}
                                            onClick={() => setQuestionTab(value)}>{label}</button>
                                    ))}
                                </div>

                                {questionTab === 'manual' ? (
                                    <div className="space-y-6">
                                        {/* Chọn loại câu hỏi */}
                                        <div className="flex flex-wrap items-center gap-2 bg-gray-50 p-2 rounded border border-gray-100">
                                            <span className="text-[11px] font-black uppercase tracking-wider text-gray-400 px-2">Loại câu hỏi:</span>
                                            {[
                                                { value: 'single', label: 'Trắc nghiệm' },
                                                { value: 'multiple', label: 'Chọn nhiều' },
                                                { value: 'true_false', label: 'Đúng / Sai' },
                                                { value: 'multi_true_false', label: 'Đúng / Sai Nhiều Ý' },
                                                { value: 'dropdown', label: 'Chọn từ danh sách' },
                                                { value: 'short_answer', label: 'Điền đáp án' },
                                                { value: 'essay', label: 'Tự luận' }
                                            ].map(opt => (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    onClick={() => handleManualTypeChange(opt.value)}
                                                    className={`text-xs px-3 py-2 rounded font-bold  ${manualType === opt.value
                                                            ? 'bg-blue-600 text-white '
                                                            : 'text-gray-600 hover:bg-gray-200'
                                                        }`}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>

                                        {manualType === 'multi_true_false' && (
                                            <div className="flex items-center gap-3 p-4 bg-orange-50/50 border border-orange-200 rounded">
                                                <span className="text-sm font-bold text-orange-800 shrink-0">Cấu hình chấm điểm:</span>
                                                <select
                                                    value={scoringMethod}
                                                    onChange={(e) => setScoringMethod(e.target.value)}
                                                    className="flex-1 bg-white border border-orange-300 rounded px-3 py-2 text-sm font-medium text-orange-900 outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
                                                >
                                                    <option value="linear">Điểm chia đều (VD: 4 ý = 0.25đ/ý)</option>
                                                    <option value="gdpt_2018">Quy chuẩn GDPT 2018 (0.1, 0.25, 0.5, 1.0)</option>
                                                </select>
                                            </div>
                                        )}

                                        <RichTextEditor value={currentQText} onChange={setCurrentQText} minHeight={80} placeholder="Nhập nội dung câu hỏi..." />

                                        {/* Câu hỏi Tự luận */}
                                        {manualType === 'essay' && (
                                            <div className="p-6 bg-emerald-50/50 border border-dashed border-emerald-200 rounded text-center">
                                                <p className="text-sm font-bold text-emerald-800">Câu hỏi tự luận</p>
                                                <p className="text-xs text-emerald-600/80 mt-1">Học sinh sẽ điền câu trả lời trực tiếp bằng văn bản khi làm bài thi.</p>
                                            </div>
                                        )}

                                        {manualType === 'short_answer' && (
                                            <ShortAnswerEditor question={shortAnswer} onChange={patch => setShortAnswer(s => ({ ...s, ...patch }))} />
                                        )}
                                        {manualType === 'dropdown' && (
                                            <DropdownEditor question={dropdown} onChange={patch => setDropdown(d => ({ ...d, ...patch }))} />
                                        )}

                                        {/* Câu hỏi có đáp án lựa chọn */}
                                        {hasOptionList(manualType) && (
                                            <div className="space-y-4">
                                                <p className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                                                    Danh sách đáp án (Tick chọn đáp án đúng):
                                                </p>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    {options.map((option, idx) => {
                                                        const isMulti = manualType === 'multiple';
                                                        const isCorrect = isMulti
                                                            ? Array.isArray(correctAnswer) && correctAnswer.includes(idx)
                                                            : correctAnswer === idx;

                                                        const isMultiTF = manualType === 'multi_true_false';

                                                        const cardStyle = isMultiTF
                                                            ? "border-orange-200 bg-orange-50/30"
                                                            : isCorrect
                                                                ? isMulti
                                                                    ? "border-purple-500 bg-purple-50/60 ring-1 ring-purple-500"
                                                                    : "border-blue-500 bg-blue-50/60 ring-1 ring-blue-500"
                                                                : "border-gray-100 bg-white hover:border-gray-200";

                                                        return (
                                                            <div key={idx} className={`flex items-center gap-3 p-3 rounded border-2  ${cardStyle}`}>
                                                                <div className="flex items-center justify-center shrink-0">
                                                                    {isMultiTF ? (
                                                                        <div className="flex items-center gap-2 bg-white px-2 py-1 rounded border border-orange-200">
                                                                            <label className="flex items-center gap-1 cursor-pointer">
                                                                                <input type="radio" checked={correctAnswer[idx] === true} onChange={() => handleToggleMultiTrueFalse(idx, true)} className="w-3.5 h-3.5 accent-orange-600" />
                                                                                <span className="text-[10px] font-bold text-gray-700">Đ</span>
                                                                            </label>
                                                                            <label className="flex items-center gap-1 cursor-pointer">
                                                                                <input type="radio" checked={correctAnswer[idx] === false} onChange={() => handleToggleMultiTrueFalse(idx, false)} className="w-3.5 h-3.5 accent-orange-600" />
                                                                                <span className="text-[10px] font-bold text-gray-700">S</span>
                                                                            </label>
                                                                        </div>
                                                                    ) : isMulti ? (
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={isCorrect}
                                                                            onChange={() => toggleCorrectAnswerMultiple(idx)}
                                                                            className="w-4 h-4 text-purple-600 rounded cursor-pointer accent-purple-600 focus:ring-0"
                                                                        />
                                                                    ) : (
                                                                        <input
                                                                            type="radio"
                                                                            checked={isCorrect}
                                                                            onChange={() => setCorrectAnswer(idx)}
                                                                            className="w-4 h-4 text-blue-600 cursor-pointer accent-blue-600 focus:ring-0"
                                                                        />
                                                                    )}
                                                                </div>
                                                                <div className="w-full min-w-0">
                                                                    <RichTextEditor
                                                                        value={option}
                                                                        onChange={(v) => handleOptionChange(idx, v)}
                                                                        disabled={manualType === 'true_false'}
                                                                        compact
                                                                        placeholder={isMultiTF ? `Ý ${idx + 1}` : `Đáp án ${String.fromCharCode(65 + idx)}`}
                                                                    />
                                                                </div>
                                                                {(manualType === 'single' || manualType === 'multiple' || manualType === 'multi_true_false') && options.length > 1 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleRemoveOption(idx)}
                                                                        className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded shrink-0 text-action"
                                                                        title="Xóa đáp án"
                                                                    >
                                                                        Xóa
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>

                                                {(manualType === 'single' || manualType === 'multiple' || manualType === 'multi_true_false') && (
                                                    <button
                                                        type="button"
                                                        onClick={handleAddOption}
                                                        className={`w-full py-2.5 border-2 border-dashed rounded font-bold  text-xs flex items-center justify-center gap-1.5 ${manualType === 'multi_true_false'
                                                                ? "border-orange-200 hover:border-orange-500 text-orange-600 hover:bg-orange-50"
                                                                : "border-blue-200 hover:border-blue-500 text-blue-600 hover:bg-blue-50"
                                                            }`}
                                                    >
                                                         Thêm {manualType === 'multi_true_false' ? 'ý / phát biểu' : 'đáp án lựa chọn'}
                                                    </button>
                                                )}
                                            </div>
                                        )}

                                        <details className="text-xs">
                                            <summary className="cursor-pointer text-gray-500 font-bold select-none">Giải thích (không bắt buộc)</summary>
                                            <div className="mt-2">
                                                <p className="text-gray-500 mb-2">Chỉ hiển thị khi có nội dung và học sinh được phép xem lại bài.</p>
                                                <RichTextEditor value={manualExplanation} onChange={setManualExplanation} placeholder="Nhập giải thích, công thức hoặc hình minh họa…" minHeight={56} />
                                            </div>
                                        </details>

                                        <button onClick={handleAddQuestion} className="w-full py-4 bg-gray-900 text-white rounded font-bold hover:bg-black flex items-center justify-center gap-2">
                                             Thêm vào đề thi <kbd className="kbd-hint">Ctrl + Enter</kbd>
                                        </button>
                                    </div>
                                ) : questionTab === 'text' ? (
                                    <div className="space-y-4">
                                        <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={8} className="w-full p-4 bg-purple-50/30 border border-purple-100 rounded outline-none font-mono text-sm resize-none focus:ring-2 focus:ring-purple-400 focus:border-transparent" placeholder={`Câu 1: Thủ đô của Việt Nam là gì?\nA. Hà Nội\nB. Hồ Chí Minh\nC. Đà Nẵng\nD. Huế\nĐáp án: A\nGiải thích: Hà Nội là thủ đô của Việt Nam.\n\nCâu 2: ...`} />
                                        <div className="flex items-start gap-2 text-[11px] text-gray-400">

                                            <span>Hỗ trợ: <b>Đáp án: A</b> (1 đáp), <b>Đáp án: A, B</b> (nhiều đáp), <b>Giải thích:</b> (lời giải), <b>[Loại: Tự luận]</b>, <b>[Loại: Đúng/Sai]</b>, <b>[Loại: Chọn nhiều]</b>, <b>[Loại: Điền]</b>, <b>[Loại: Chọn]</b></span>
                                        </div>
                                        <ImportSyntaxHelp />
                                        <button onClick={handleProcessImportText} className="w-full py-4 bg-purple-600 text-white rounded font-bold hover:bg-purple-700 flex items-center justify-center gap-2">
                                             Nhận diện câu hỏi
                                        </button>
                                    </div>
                                ) : (
                                    /* ─── FILE UPLOAD TAB ─── */
                                    <div className="space-y-4">
                                        <div
                                            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                                            onDragLeave={() => setIsDragOver(false)}
                                            onDrop={handleDropFile}
                                            onClick={() => fileInputRef.current?.click()}
                                            className={`relative border border-dashed p-5 text-center cursor-pointer   ${isDragOver
                                                ? 'border-emerald-400 bg-emerald-50 '
                                                : 'border-gray-200 bg-gray-50/50 hover:border-blue-400 hover:bg-blue-50/30'
                                                }`}
                                        >
                                            <input
                                                ref={fileInputRef}
                                                type="file"
                                                multiple accept=".docx,.xlsx,.pdf,.tex,.txt,.md,.zip,text/plain,image/png,image/jpeg,image/webp"
                                                className="hidden"
                                                onChange={(e) => { chooseFiles(e.target.files); e.target.value = ''; }}
                                            />
                                            {isFileProcessing ? (
                                                <div className="flex flex-col items-center gap-3">

                                                    <p className="text-sm font-bold text-gray-600">Đang phân tích file...</p>
                                                    <p className="text-xs text-gray-400">{fileName}</p>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col items-center gap-3">

                                                    <div>
                                                        <p className="text-sm font-bold text-gray-700"><button type="button" className="button-primary" disabled={isFileProcessing}>Chọn tệp</button> <span className="inline-block">hoặc kéo thả tệp vào đây</span></p>
                                                        <p className="text-xs text-gray-400 mt-1">Word (.docx), Excel (.xlsx), LaTeX (.tex), PDF, TXT hoặc Markdown · Tối đa 20 MB. Ảnh và PDF scan có thể đọc trên máy.</p>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <p className="text-xs text-gray-500">
                                            Với Excel, mỗi dòng là một câu hỏi. <a className="font-bold text-blue-700 underline" href="/mau-de-thi.xlsx" download>Tải file Excel mẫu</a> · <a className="font-bold text-blue-700 underline" href="/mau-de-thi.tex" download>Tải file LaTeX mẫu</a>
                                        </p>

                                        <details className="studio">
                                            <summary>Tùy chọn đọc tệp và nhập nhiều đề</summary>
                                            <ImportProfiles key={currentUser?.uid} uid={currentUser?.uid} fileName={fileName}
                                                settings={{...recognition,autoRead,preferPreview}} onApply={p=>{
                                                    setHeading(p.heading);setBrackets(!!p.brackets);setPrefix(p.prefix);
                                                    setAutoRead(!!p.autoRead);setPreferPreview(!!p.preferPreview);
                                                }}/>
                                            {reviewSource?.file&&!isFileProcessing&&!isAiExtracting&&<button type="button" onClick={()=>{
                                                if(!previewQuestions.length||confirm('Đọc lại tệp theo tùy chọn hiện tại và thay bản xem trước?'))handleFileUpload(reviewSource.file);
                                            }}>Đọc lại theo mẫu</button>}
                                            <label>Tiêu đề phần đáp án tùy chỉnh <input maxLength={48} value={heading} onChange={e=>setHeading(e.target.value)}/></label>
                                            <label><input type="checkbox" checked={brackets} onChange={e=>setBrackets(e.target.checked)}/> Đọc nhãn [A] hoặc (A) đầu dòng</label>
                                            <p>Chọn nhiều tệp Word, PDF có chữ, Excel, LaTeX, TXT hoặc một ZIP. Tối đa 30 tệp và 500 câu.</p>
                                            <label className="block"><input type="checkbox" checked={preferPreview} onChange={e=>setPreferPreview(e.target.checked)}/> Ưu tiên hình gốc MathType trong Word nếu có</label>
                                            <label><input type="checkbox" disabled={!!ocrStatus} checked={rememberScan} onChange={e=>setRememberScan(e.target.checked)}/> Lưu trang OCR trên máy. Bật lại và chọn cùng tệp để đọc tiếp. Chỉ giữ một tệp cho mỗi tài khoản.</label>
                                            <button type="button" disabled={!!ocrStatus} onClick={()=>clearScan(currentUser.uid).then(()=>setFileWarning('Đã xóa các trang OCR đã lưu.')).catch(()=>setFileError('Không xóa được tiến trình.'))}>Xóa tiến trình OCR</button>
                                            <label><input type="checkbox" checked={autoRead} onChange={e=>setAutoRead(e.target.checked)}/> Tự chạy OCR trên máy khi gặp ảnh hoặc trang scan trong một tệp</label>
                                            <div className="action-row">
                                                <label>Tiền tố câu tùy chỉnh <input value={prefix} placeholder="Ví dụ Bài tập" maxLength={48} onChange={e=>setPrefix(e.target.value)}/></label>
                                                <button type="button" onClick={()=>{try{localStorage.setItem(ruleKey,prefix);setFileWarning('Đã ghi nhớ trên máy. Áp dụng từ lần nhập tiếp theo.');}catch{setFileError('Không lưu được quy tắc.');}}}>Nhớ quy tắc</button>
                                            </div>
                                        </details>
                                        {aiFile?.type.startsWith('image/')&&<ScanCorners key={aiFile.name} file={aiFile} onFile={handleFileUpload}/>}
                                        {fileName && !isFileProcessing && !fileError && (
                                            <div className="flex items-center gap-3 p-3 bg-emerald-50 border border-emerald-200 rounded">

                                                <div className="flex-1 min-w-0">
                                                    <p className="text-sm font-bold text-emerald-800 truncate">{fileName}</p>
                                                    <p className="text-[10px] text-emerald-600 font-medium uppercase">Đã xử lý thành công</p>
                                                </div>

                                            </div>
                                        )}

                                        {fileWarning && !fileError && (
                                            <div role="alert" className="flex items-start gap-3 p-3 bg-amber-50 border border-amber-200 rounded">

                                                <p className="text-sm font-medium text-amber-800 flex-1">{fileWarning}</p>
                                                <button onClick={() => setFileWarning('')} aria-label="Đóng cảnh báo" className="p-1 hover:bg-amber-100 rounded text-action">Đóng</button>
                                            </div>
                                        )}

                                        {fileError && (
                                            <div className="flex items-center gap-3 p-3 bg-red-50 border border-red-200 rounded">

                                                <p className="text-sm font-medium text-red-700 flex-1">{fileError}</p>
                                                <button onClick={() => { setFileError(''); setFileName(''); setAiFile(null); }} className="p-1 hover:bg-red-100 rounded text-action">Đóng</button>
                                            </div>
                                        )}

                                        {aiFile && !isFileProcessing && (
                                            <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 bg-violet-50 border border-violet-200 rounded">
                                                <p className="text-xs text-violet-800 flex-1">
                                                    {ocrStatus || <><b>{aiFile.name}</b> có trang ảnh. Đọc trên máy để giữ tệp trong trình duyệt hoặc chọn gửi tệp cho AI. Hãy kiểm tra kết quả trước khi thêm.</>}
                                                </p>
                                                {ocrStatus&&<>
                                                    <button type="button" onClick={()=>{
                                                        if(paused)pauseRef.current.resume();else pauseRef.current.pause();
                                                        setPaused(!paused);
                                                    }}>{paused?'Tiếp tục':'Tạm dừng sau trang này'}</button>
                                                    {paused&&<span>Tạm dừng khi đọc xong trang hiện tại.</span>}
                                                    {pageStats.length>0&&<details><summary>Đã xử lý {pageStats.length} trang OCR</summary>
                                                        {pageStats.map(s=><p key={s.n}>Trang {s.n}/{s.total} · {s.lines} dòng · {s.sample} {s.reused?'· đã lưu':s.failed?'· không lưu được':''}</p>)}
                                                    </details>}
                                                </>}
                                                <button type="button" disabled={isAiExtracting && !ocrStatus}
                                                    onClick={ocrStatus ? () => ocrRef.current?.abort() : () => handleLocalOcr(aiFile)}
                                                    className="shrink-0 px-4 py-2 rounded border border-violet-300 bg-white text-sm font-bold text-violet-800 disabled:opacity-60">
                                                    {ocrStatus ? 'Dừng đọc' : 'Đọc trên máy'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleAiExtract}
                                                    disabled={isAiExtracting}
                                                    aria-busy={isAiExtracting}
                                                    className="shrink-0 px-4 py-2 rounded bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-60 flex items-center justify-center gap-2"
                                                >
                                                    {isAiExtracting && !ocrStatus ? 'Đang trích xuất…' : 'Trích xuất bằng AI'}
                                                </button>
                                            </div>
                                        )}

                                        <div className="flex items-start gap-2 text-[11px] text-gray-400">

                                            <span>Nhận diện tự động: <b>đáp án in đậm/gạch chân</b> trong Word, <b>Đáp án: A</b> sau mỗi câu, hoặc <b>bảng đáp án</b> cuối tài liệu.</span>
                                        </div>
                                        <ImportSyntaxHelp />
                                    </div>
                                )}

                                {reviewSource && !isFileProcessing && !isAiExtracting && (
                                    <div className="flex flex-wrap items-center gap-3 mt-4">
                                        <button type="button" className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded text-sm font-semibold" onClick={() => setReviewIndex(0)}>
                                             {reviewSource.kind === 'docx' ? 'Đối chiếu Word' : 'Đối chiếu và cắt đề'}
                                        </button>
                                        <span className="text-xs text-slate-500">{reviewSource.kind === 'docx' ? 'So sánh bản đọc Word với từng câu.' : 'Xem bản gốc, chỉnh khung câu và phương án hoặc cắt thủ công.'}</span>
                                        {!questions.length && reviewSource.kind !== 'docx' && <SheetStarter onCreate={rows => {
                                            if (previewQuestions.length && !window.confirm('Thay bản xem trước hiện tại bằng phiếu trống?')) return;
                                            prepareReview(reviewSource.file,reviewSource.kind,reviewSource.lines,rows,reviewSource.rotations);
                                            setCodes(null);
                                            setPreviewQuestions(rows);
                                            setEditingPreviewIdx(null);
                                            setFileError('');
                                            setFileWarning('Điền đáp án, xác nhận thêm câu rồi duyệt các trang đề gốc.');
                                            setAiFile(null);
                                        }}/>}
                                        {questions.length > 0 && reviewSource.kind !== 'docx' && <span className="text-xs">Để giữ nguyên trang, đính kèm tệp ở danh sách câu hỏi.</span>}
                                    </div>
                                )}
                                {reviewIndex !== null && reviewSource && (
                                    <DocumentReview source={reviewSource} questions={previewQuestions} initialIndex={reviewIndex}
                                        loadPdfjs={loadPdfjs} resume={reviewWork} onProgress={setReviewWork} draftState={draftKey ? draftError || (storedDraft===draft ? 'Đã lưu nháp' : 'Đang lưu nháp…') : ''} onClose={() => {setReviewIndex(null);setReviewWork(null);}} onSave={saveReview}/>
                                )}

                                {/* ─── PREVIEW PANEL: shows parsed questions before confirming ─── */}
                                {previewQuestions.length > 0 && (
                                    <div className="mt-4 border-t border-gray-100 pt-6 space-y-4">
                                        <div className="flex items-center justify-between">
                                            <h4 className="text-sm font-black text-gray-700 uppercase tracking-wider flex items-center gap-2">

                                                Xem trước ({previewQuestions.length} câu nhận diện)
                                            </h4>
                                            <button onClick={() => {setPreviewQuestions([]);setReviewSource(null);}} className="text-xs text-gray-400 hover:text-red-500 font-bold">Xóa tất cả</button>
                                        </div>
                                        {codes && <label className="text-sm">Mã đề trong bảng đáp án <select aria-label="Mã đề trong bảng đáp án" className="dr-select" value={codes.active}
                                            onChange={e=>{
                                                const code=e.target.value;
                                                if(!code || !window.confirm('Dùng bảng mã '+code+' thay đáp án trắc nghiệm? Câu thiếu khóa sẽ để trống.')) return;
                                                try {
                                                    setPreviewQuestions(applyVariant(previewQuestions,codes.tables[code]));
                                                    setCodes({...codes,active:code});
                                                }catch(error){alert(error.message);}
                                            }}>
                                            <option disabled value="">Chọn mã đề</option>
                                            {Object.keys(codes.tables).map(code=><option key={code}>{code}</option>)}
                                        </select></label>}
                                        <StudioEdits uid={currentUser?.uid} rows={previewQuestions} sourceEntries={reviewSource?.entries} mathPairs={reviewSource?.mathPairs} apply={setPreviewQuestions} loadPdfjs={loadPdfjs} selectPaper={code=>{setPreviewQuestions(previewQuestions.filter(q=>q.examCode===code));setReviewSource(null);setCodes(null);setEditingPreviewIdx(null);}}/>
                                        <BulkReview key={'bulk-'+previewQuestions.length} questions={previewQuestions} onApply={(next,params)=>{
                                            setPreviewQuestions(next);
                                            setEditingPreviewIdx(null);
                                            setReviewSource(s=>remapSource(s,next,params));
                                            if(['numbers','split','merge'].includes(params.action)) setCodes(null);
                                        }}/>
                                        <AuditList issues={previewIssues} warnings={previewWarnings} onEdit={i => focusQuestion(i,true)}/>
                                        {(previewSummary.issues > 0 || previewSummary.ambiguous > 0) && (
                                            <div role="status" className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">

                                                <span>
                                                    {previewSummary.issues > 0 && <><b>{previewSummary.issues} câu</b> còn thiếu nội dung hoặc đáp án. <button type="button" className="font-bold underline" onClick={editFirstIssue}>Sửa câu đầu tiên</button> </>}
                                                    {previewSummary.ambiguous > 0 && <><b>{previewSummary.ambiguous} câu</b> có dòng có thể là code hoặc công thức toán — xem nhãn <b>Cần xem lại</b> và bấm nút chuyển nếu nhận nhầm.</>}
                                                </span>
                                            </div>
                                        )}
                                        {previewQuestions.some(q => ['single', 'true_false'].includes(q.type) && q.correctAnswer === -1) && (
                                            <AnswerKeyPaste key={'paste-'+previewQuestions.length} questions={previewQuestions} onApply={setPreviewQuestions} />
                                        )}
                                        <div className="max-h-[32rem] overflow-y-auto space-y-3 pr-1 scrollbar-thin">
                                            {previewQuestions.map((q, idx) => {
                                                const qType = q.type || 'single';
                                                const typeInfo = TYPE_LABELS[qType] || TYPE_LABELS.single;
                                                const isEssay = qType === 'essay';
                                                if (editingPreviewIdx === idx) {
                                                    return (
                                                        <div key={idx} id="preview-editor">
                                                            {previewIssues[idx].length > 0 && <p className="text-xs text-amber-800 mb-2">Câu {idx + 1} · {previewIssues[idx].join('. ')}</p>}
                                                            <QuestionEditorCard
                                                                question={q}
                                                                onChange={(nq) => updatePreview(idx, nq)}
                                                                onDone={() => setEditingPreviewIdx(null)}
                                                                onDelete={() => deletePreview(idx)}
                                                            />
                                                        </div>
                                                    );
                                                }
                                                return (
                                                    <div key={idx} className="offscreen-skip p-4 bg-gray-50 border border-gray-100 rounded">
                                                        <RecognitionInfo q={q} index={idx} entry={reviewSource?.entries[idx]} issues={previewIssues[idx]}/>
                                                        {/* Header row: number + type badge + type selector */}
                                                        <div className="flex flex-col xl:flex-row items-start justify-between gap-2 mb-2">
                                                            <div className="text-sm font-bold text-gray-800 flex flex-wrap items-baseline gap-1 flex-1 min-w-0 max-w-full">
                                                                <span className="shrink-0">Câu {idx + 1}:</span>
                                                                {previewIssues[idx]?.length > 0 && <span className="issue-badge shrink-0" title={previewIssues[idx].join('\n')}>Cần kiểm tra</span>}
                                                                <div className="min-w-0 font-semibold"><RichTextRenderer content={q.content} mathDict={mathDictionary} /></div>
                                                            </div>
                                                            {/* Type selector */}
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                {reviewSource && !isAiExtracting && <button type="button" onClick={() => setReviewIndex(idx)} title="Xem trong đề gốc" aria-label={'Đối chiếu câu ' + (idx + 1)} className="p-1.5 text-blue-700 hover:bg-blue-100 rounded text-action">Đối chiếu</button>}
                                                                {previewKinds[idx]?.code && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-slate-100 text-slate-700 border-slate-300">Code</span>}
                                                                {previewKinds[idx]?.math && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-indigo-50 text-indigo-700 border-indigo-200">Toán</span>}
                                                                {previewKinds[idx]?.ambiguous.length > 0 && (
                                                                    <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-300" title={`Có thể là code hoặc toán:\n${previewKinds[idx].ambiguous.join('\n')}`}>Cần xem lại</span>
                                                                )}
                                                                {qType !== 'dropdown' && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => updatePreview(idx, { ...q, content: stemHasCode(q.content) ? stemToText(q.content) : stemToCode(q.content) })}
                                                                        className="text-[10px] font-bold px-2 py-1 rounded bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 flex items-center gap-1"
                                                                        title={stemHasCode(q.content) ? 'Khối code trong câu hỏi là văn bản/công thức toán' : 'Các dòng sau câu hỏi là code'}
                                                                    >
                                                                        {stemHasCode(q.content) ? 'Thành văn bản' : 'Thành code'}
                                                                    </button>
                                                                )}
                                                                <span className={`text-[9px] font-black px-2 py-0.5 rounded border ${typeInfo.color}`}>
                                                                    {typeInfo.label}
                                                                </span>
                                                                <select
                                                                    value={qType}
                                                                    onChange={(e) => handlePreviewTypeChange(idx, e.target.value)}
                                                                    className="text-[10px] border border-gray-200 rounded px-1.5 py-1 bg-white text-gray-600 outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer"
                                                                    title="Đổi loại câu hỏi"
                                                                >
                                                                    {TYPE_OPTIONS.map(opt => (
                                                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                                    ))}
                                                                </select>
                                                                <button type="button" onClick={() => setEditingPreviewIdx(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100">Sửa</button>
                                                                <button type="button" onClick={() => deletePreview(idx)} className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa câu này">Xóa</button>
                                                            </div>
                                                        </div>
                                                        {/* Essay: show placeholder */}
                                                        {qType === 'short_answer' ? (
                                                            <div className="text-xs px-3 py-2 bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold rounded">
                                                                Đáp án: {describeShortAnswer(q)}
                                                            </div>
                                                        ) : qType === 'dropdown' ? (
                                                            <DropdownKeyList question={q} mathDict={mathDictionary} />
                                                        ) : isEssay ? (
                                                            <div className="text-xs italic text-gray-400 px-2 py-3 bg-white border border-dashed border-gray-200 rounded">
                                                                (Câu hỏi tự luận — học sinh sẽ điền câu trả lời khi làm bài)
                                                            </div>
                                                        ) : (
                                                            <div className={`grid gap-2 ${isShortOptions(q.options) ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
                                                                {q.options.map((opt, oi) => {
                                                                    let labelSuffix = '';
                                                                    let itemBg = 'bg-white border-gray-100 text-gray-600';

                                                                    if (qType === 'multi_true_false') {
                                                                        const corAns = q.correctAnswer?.[oi];
                                                                        labelSuffix = corAns == null ? 'Chưa chọn' : corAns ? 'Đúng' : 'Sai';
                                                                        itemBg = corAns == null ? itemBg : corAns
                                                                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                                                                            : 'bg-rose-50 border-rose-300 text-rose-800 font-bold';
                                                                    } else {
                                                                        const isCorrect = qType === 'multiple'
                                                                            ? Array.isArray(q.correctAnswer) && q.correctAnswer.map(Number).includes(oi)
                                                                            : oi === q.correctAnswer;
                                                                        if (isCorrect) {
                                                                            itemBg = 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold';
                                                                        }
                                                                    }
                                                                    return (
                                                                        <div key={oi} className={`text-xs px-3 py-2 rounded border font-medium ${itemBg} flex items-center justify-between gap-2`}>
                                                                            <div className="flex items-center gap-1">
                                                                                <span className="option-letter mr-1">{String.fromCharCode(65 + oi)}.</span>
                                                                                {opt ? <RichTextRenderer content={opt} mathDict={mathDictionary} /> : <span className="italic text-gray-300">Trống</span>}
                                                                            </div>
                                                                            {labelSuffix && (
                                                                                <span className={`text-[10px] font-black px-2 py-0.5 rounded shrink-0 border ${
                                                                                    labelSuffix === 'Chưa chọn' ? 'bg-amber-50 text-amber-800' : labelSuffix === 'Đúng'
                                                                                        ? 'bg-emerald-100 border-emerald-200 text-emerald-700'
                                                                                        : 'bg-rose-100 border-rose-200 text-rose-700'
                                                                                }`}>
                                                                                    {labelSuffix}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                        <QuestionExplanation content={q.explanation} mathDict={mathDictionary} compact />
                                                    </div>
                                                );
                                            })}
                                        </div>
                                        <button onClick={handleConfirmPreview} className="w-full py-4 bg-emerald-600 text-white rounded font-black hover:bg-emerald-700 flex items-center justify-center gap-2">
                                             {previewSummary.issues ? 'SỬA CÂU CÒN THIẾU' : 'XÁC NHẬN THÊM ' + previewQuestions.length + ' CÂU HỎI'}
                                        </button>
                                    </div>
                                )}

                                {/* ─── DANH SÁCH CÂU HỎI TRONG ĐỀ: xem / sửa / xóa / đổi thứ tự ─── */}
                                {questions.length > 0 && (
                                    <div className="mt-4 border-t border-gray-100 pt-6 space-y-3">
                                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                                            <h4 className="text-sm font-black text-gray-700 uppercase tracking-wider">
                                                Danh sách câu hỏi trong đề ({questions.length})
                                            </h4>
                                            <span className="text-xs text-gray-500">
                                                {(() => {
                                                    const n = issueCount;
                                                    return n > 0 ? <span className="issue-badge">{n} câu cần kiểm tra</span> : warnings.some(w => w.length) ? 'Xem cảnh báo bên dưới' : 'Tất cả câu hỏi hợp lệ';
                                                })()}
                                                {draftSavedAt && <> · Đã tự lưu nháp lúc {new Date(draftSavedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</>}
                                            </span>
                                        </div>
                                        <StudioEdits uid={currentUser?.uid} rows={questions} apply={setQuestions} loadPdfjs={loadPdfjs} locked={!!originalPaper}/>
                                        <ScorePlan rows={questions} apply={setQuestions}/>
                                        <Preview rows={questions} title={examTitle} paper={originalPaper} mathDictionary={mathDictionary}/>
                                        <BulkReview key={'bulk-'+questions.length+'-'+!!originalPaper} questions={questions} locked={!!originalPaper} onApply={(next,params)=>{
                                            setQuestions(next);
                                            setEditingQuestionIdx(null);
                                            setPaperSource(s=>remapSource(s,next,params));
                                        }}/>
                                        <AuditList issues={questionIssues} warnings={warnings} onEdit={i => focusQuestion(i)}/>
                                        {!paperSource && <label className="block text-xs font-semibold text-blue-700">
                                            {requiresPaper ? 'Cần đính kèm lại đề nguyên bản' : 'Đính kèm PDF hoặc ảnh để dùng đề nguyên bản'}
                                            <input type="file" className="block mt-1" accept=".pdf,image/png,image/jpeg,image/webp" onChange={e => {
                                                const file = e.target.files?.[0];
                                                if (!file) return;
                                                if (!file.size || file.size > 20*1024*1024) return alert('Chọn tệp đến 20 MB.');
                                                setPaperSource({file,lines:[],entries:questions.map(() => ({}))});
                                                setBuildingPaper(true);
                                            }}/>
                                        </label>}
                                        {paperSource && <div className="p-3 border border-slate-200 rounded text-sm space-y-2">
                                            <b>{originalPaper ? 'Đề nguyên bản · ' + originalPaper.pages.length + ' trang' : 'Giữ bố cục PDF hoặc ảnh gốc'}</b>
                                            <p className="text-xs">Học sinh xem ảnh từng trang và điền phiếu riêng. Sửa chữ trong câu không thay đổi ảnh trang. Nháp được lưu trên thiết bị này.</p>
                                            <button type="button" className="text-blue-700 font-semibold" onClick={() => setBuildingPaper(true)}>
                                                {originalPaper ? 'Duyệt lại từ bản gốc' : 'Duyệt đề nguyên bản'}
                                            </button>
                                            {!originalPaper && <button type="button" className="ml-4 underline" onClick={() => setPaperSource(null)}>Đổi tệp</button>}
                                            {originalPaper && <button type="button" className="ml-4 underline" onClick={() => setOriginalPaper(null)}>Bỏ chế độ nguyên bản</button>}
                                        </div>}
                                        {buildingPaper && paperSource && <PaperBuilder source={paperSource} loadPdfjs={loadPdfjs}
                                            resume={paperWork || paperSource.saved} onProgress={setPaperWork} draftState={draftKey ? draftError || (storedDraft===draft ? 'Đã lưu nháp' : 'Đang lưu nháp…') : ''}
                                            onClose={() => {setPaperWork(null);setBuildingPaper(false);}} onApply={paper => {
                                                setPaperSource(s=>({...s,saved:paperWork}));
                                                setPaperWork(null);
                                                setOriginalPaper(paper);
                                                setShuffleOptions(false);
                                                setShuffleQuestions(false);
                                                setDisplayMode('all');
                                                setBuildingPaper(false);
                                            }}/>}
                                        <div className="max-h-[36rem] overflow-y-auto space-y-3 pr-1 scrollbar-thin">
                                            {questions.map((q, idx) => {
                                                if (editingQuestionIdx === idx) {
                                                    return <div id="question-editor" key={idx}>
                                                        <QuestionEditorCard question={q}
                                                            onChange={nq => updateQuestion(idx,nq)}
                                                            onDone={() => setEditingQuestionIdx(null)}
                                                            onDelete={() => deleteQuestion(idx)}
                                                            mainNumber={originalPaper ? null : mainQuestionNumber(questions, idx)}/>
                                                    </div>;
                                                }
                                                const qType = q.type || 'single';
                                                const typeInfo = TYPE_LABELS[qType] || TYPE_LABELS.single;
                                                return (
                                                    <div key={idx} draggable={!originalPaper}
                                                        onDragStart={e=>e.dataTransfer.setData('application/x-dolphin-question',String(idx))}
                                                        onDragOver={e=>e.preventDefault()}
                                                        onDrop={e=>{e.preventDefault();const n=e.dataTransfer.getData('application/x-dolphin-question');
                                                            if(/^\d+$/.test(n)&&questions[+n]&&+n!==idx)moveQuestion(+n,idx);}}
                                                        className="offscreen-skip p-3 bg-white border border-gray-200 rounded flex items-start gap-3">
                                                        <MoveButtons index={idx} total={questions.length} onMove={moveQuestion} />
                                                        <div className="flex-1 min-w-0">
                                                            <div className="flex items-center gap-2 mb-1">
                                                                <span className="text-xs font-black text-gray-500 shrink-0">Câu {idx + 1}</span>
                                                                <span className={`text-[9px] font-black px-2 py-0.5 rounded border ${typeInfo.color}`}>{typeInfo.label}</span>
                                                                {q.params && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-sky-50 text-sky-800 border-sky-200">Tham số</span>}
                                                                {q.check && <span className="text-[9px] font-black px-2 py-0.5 rounded border bg-teal-50 text-teal-800 border-teal-200">Xác minh câu {mainQuestionNumber(questions, idx)}{q.checkApproved ? '' : ' · chưa duyệt'}</span>}
                                                                <RecognitionInfo q={q} index={idx}/>
                                                                {questionIssues[idx]?.length > 0 && (
                                                                    <span className="issue-badge" title={questionIssues[idx].join('\n')}>{questionIssues[idx][0]}</span>
                                                                )}
                                                            </div>
                                                            <div className="text-sm font-semibold text-gray-800 max-h-28 overflow-hidden">
                                                                <RichTextRenderer content={q.content} mathDict={mathDictionary} />
                                                            </div>
                                                            {qType === 'short_answer' && (
                                                                <div className="mt-2 text-[11px] px-2 py-0.5 rounded border bg-emerald-50 border-emerald-300 text-emerald-800 font-bold inline-block">
                                                                    Đáp án: {describeShortAnswer(q)}
                                                                </div>
                                                            )}
                                                            {qType === 'dropdown' && <DropdownKeyList question={q} mathDict={mathDictionary} />}
                                                            {hasOptionList(qType) && (
                                                                <div className="mt-2 flex flex-wrap gap-1.5">
                                                                    {(q.options || []).map((opt, oi) => {
                                                                        const ok = qType === 'multi_true_false'
                                                                            ? q.correctAnswer?.[oi] === true
                                                                            : qType === 'multiple'
                                                                                ? Array.isArray(q.correctAnswer) && q.correctAnswer.includes(oi)
                                                                                : q.correctAnswer === oi;
                                                                        return (
                                                                            <span key={oi} className={`text-[11px] px-2 py-0.5 rounded border flex items-baseline gap-1 ${ok ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold' : 'bg-gray-50 border-gray-200 text-gray-600'}`}>
                                                                                <span className="option-letter">{String.fromCharCode(65 + oi)}.</span>
                                                                                {opt ? <RichTextRenderer content={opt} mathDict={mathDictionary} /> : <i className="text-gray-300">Trống</i>}
                                                                            </span>
                                                                        );
                                                                    })}
                                                                </div>
                                                            )}
                                                            <QuestionExplanation content={q.explanation} mathDict={mathDictionary} compact />
                                                        </div>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            <button type="button" onClick={() => setEditingQuestionIdx(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100">Sửa</button>
                                                            {verifyUnderstanding && !originalPaper && !q.check && <button type="button" onClick={() => addCheckAfter(idx)} className="text-[10px] font-bold px-2 py-1 rounded bg-teal-50 text-teal-800 border border-teal-200" title="Thêm câu xác minh hiểu bài ngay sau câu này">+ Xác minh</button>}
                                                            <button type="button" onClick={() => deleteQuestion(idx)} className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded text-action" title="Xóa câu hỏi">Xóa</button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Cài đặt đề thi */}
                        <div id="exam-settings" className="teacher-settings-panel bg-white rounded border border-gray-200 p-8">
                            <h3 className="text-xl font-bold text-gray-900 mb-6 flex items-center gap-2">
                                 Cài đặt đề thi
                            </h3>

                            <div className="teacher-settings-grid">
                                {/* NHÓM 1: THỜI GIAN */}
                                <details className="teacher-setting-group" open>
                                    <summary> Thời gian</summary>
                                    <div className="space-y-4">
                                        <div>
                                            <label htmlFor="exam-duration" className="block text-sm font-semibold text-gray-700 mb-1.5">Thời gian làm bài</label>
                                            <div className="relative">
                                                <input id="exam-duration" type="number" min="1" value={duration} onChange={(e) => setDuration(e.target.value === '' ? '' : Number(e.target.value))} className="w-full px-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent pr-16" />
                                                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-semibold">phút</span>
                                            </div>
                                        </div>
                                        <div>
                                            <label htmlFor="exam-start" className="block text-sm font-semibold text-gray-700 mb-1.5">Thời gian giao đề</label>
                                            <div className="grid sm:grid-cols-2 gap-3">
                                                <div>
                                                    <p className="text-[11px] text-gray-400 font-bold uppercase mb-1">Từ</p>
                                                    <input id="exam-start" type="datetime-local" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full px-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm" />
                                                </div>
                                                <div>
                                                    <p className="text-[11px] text-gray-400 font-bold uppercase mb-1">Đến</p>
                                                    <input aria-label="Thời gian kết thúc giao đề" type="datetime-local" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full px-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm" />
                                                </div>
                                            </div>
                                        </div>
                                        <div>
                                            <label htmlFor="exam-attempt-limit" className="block text-sm font-semibold text-gray-700 mb-1.5">Số lượt làm bài tối đa</label>
                                            <p className="text-xs text-gray-500 mb-1">Nhập 0 nếu muốn cho phép làm bài không giới hạn</p>
                                            <div className="relative">
                                                <input id="exam-attempt-limit" type="number" min="0" value={attemptLimit} onChange={(e) => setAttemptLimit(e.target.value === '' ? '' : Number(e.target.value))} className="w-full px-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent pr-16" />
                                                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-semibold">lượt</span>
                                            </div>
                                        </div>
                                    </div>
                                </details>

                                {/* NHÓM 2: BẢO MẬT */}
                                <details className="teacher-setting-group">
                                    <summary> Bảo mật & Quyền truy cập</summary>
                                    <div className="space-y-4">
                                        <div>
                                            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Quyền truy cập đề thi</label>
                                            <select aria-label="Quyền truy cập đề thi"
                                                value={accessType}
                                                onChange={(e) => setAccessType(e.target.value)}
                                                className="w-full px-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm font-medium cursor-pointer"
                                            >
                                                <option value="public">Bất kỳ ai có đường liên kết</option>
                                                <option value="restricted">Hạn chế (Chỉ học sinh được chỉ định)</option>
                                            </select>
                                        </div>

                                        {accessType === 'restricted' && (
                                            <div className="p-4 bg-white rounded border border-gray-200 space-y-4">
                                                <p className="text-xs font-bold text-gray-500 uppercase">Danh sách học sinh được phép làm bài:</p>

                                                {/* Add from friends list */}
                                                <div className="space-y-2">
                                                    <label className="block text-xs font-semibold text-gray-600">Thêm từ bạn bè có sẵn:</label>
                                                    <div className="flex gap-2">
                                                        <select
                                                            value={selectedFriendId}
                                                            onChange={(e) => setSelectedFriendId(e.target.value)}
                                                            className="flex-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                                                        >
                                                            <option value="">-- Chọn bạn bè --</option>
                                                            {friendsList.map(friend => (
                                                                <option key={friend.id} value={friend.id}>
                                                                    {friend.friendName} #{friend.friendShortId}
                                                                </option>
                                                            ))}
                                                        </select>
                                                        <button
                                                            type="button"
                                                            onClick={handleAddFriendToAllowed}
                                                            className="px-3 py-2 bg-blue-600 text-white rounded text-xs font-bold hover:bg-blue-700"
                                                        >
                                                            Thêm
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* Add manually by name and ID */}
                                                <div className="space-y-2 pt-2 border-t border-gray-100">
                                                    <label className="block text-xs font-semibold text-gray-600">Nhập thủ công học sinh khác:</label>
                                                    <div className="grid grid-cols-2 gap-2">
                                                        <input
                                                            type="text"
                                                            aria-label="Tên học sinh được phép làm bài" placeholder="Tên học sinh"
                                                            value={manualAllowedName}
                                                            onChange={(e) => setManualAllowedName(e.target.value)}
                                                            className="px-3 py-2 bg-gray-50 border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500"
                                                        />
                                                        <input
                                                            type="text"
                                                            aria-label="ID học sinh được phép làm bài" placeholder="ID (4 chữ số)"
                                                            maxLength={4}
                                                            value={manualAllowedId}
                                                            onChange={(e) => setManualAllowedId(e.target.value)}
                                                            className="px-3 py-2 bg-gray-50 border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500"
                                                        />
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={handleAddManualToAllowed}
                                                        className="w-full mt-1 py-2 bg-gray-900 text-white rounded text-xs font-bold hover:bg-black"
                                                    >
                                                        Thêm học sinh thủ công
                                                    </button>
                                                </div>

                                                {/* Display allowed list */}
                                                <div className="pt-2 border-t border-gray-100">
                                                    <p className="text-[10px] font-black text-gray-400 uppercase mb-2">Đã thêm ({allowedUsers.length}):</p>
                                                    {allowedUsers.length === 0 ? (
                                                        <p className="text-[11px] text-gray-400 italic">Chưa có học sinh nào được chỉ định. Đề thi sẽ không thể làm bởi bất kì ai.</p>
                                                    ) : (
                                                        <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                                                            {allowedUsers.map((user, idx) => (
                                                                <div key={idx} className="flex items-center justify-between p-2 bg-gray-50 rounded border border-gray-100 text-xs">
                                                                    <span className="font-semibold text-gray-700">{user.name} <span className="text-gray-400">#{user.shortId}</span></span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleRemoveFromAllowed(idx)}
                                                                        className="p-1 text-red-500 hover:bg-red-50 rounded text-action"
                                                                        title="Xóa khỏi danh sách"
                                                                    >
                                                                        Xóa
                                                                    </button>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        <div>
                                            <label htmlFor="exam-password" className="block text-sm font-semibold text-gray-700 mb-1.5">Mật khẩu đề thi</label>
                                            <div className="relative">

                                                <input id="exam-password" type="text" value={examPassword} onChange={(e) => setExamPassword(e.target.value)} placeholder="Bỏ trống nếu không dùng" className="w-full pl-11 pr-4 py-3 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                                            </div>
                                        </div>
                                        <div className="pt-2">
                                            <ExamSecurityOptions value={examSecurityLevel} onChange={setExamSecurityLevel} allowMobile={examAllowMobile} onAllowMobileChange={setExamAllowMobile} />
                                        </div>
                                    </div>
                                </details>

                                {/* NHÓM 3: CẤU HÌNH */}
                                <details className="teacher-setting-group">
                                    <summary> Cấu hình</summary>
                                    <div className="divide-y divide-gray-100">
                                        {originalPaper ? <p className="py-3 text-sm">Đề nguyên bản · Hiển thị tất cả câu theo thứ tự gốc.</p> : <>
                                        <div className="py-3" role="group" aria-labelledby="flow-title">
                                            <p id="flow-title" className="text-sm font-semibold text-gray-700 mb-1">Cách hiển thị khi làm bài</p>
                                            <p className="text-xs text-gray-400 leading-relaxed mb-3">Học sinh thấy toàn bộ đề, từng câu một, hoặc từng nhóm câu.</p>
                                            <div className="flow-choices" role="radiogroup" aria-labelledby="flow-title">
                                                {[
                                                    { value: 'all', title: 'Tất cả câu', hint: 'Cuộn trên một trang' },
                                                    { value: 'single', title: 'Từng câu', hint: 'Mỗi trang một câu' },
                                                    { value: 'group', title: 'Theo nhóm', hint: 'Mỗi trang n câu' },
                                                ].map((o) => (
                                                    <button key={o.value} type="button" role="radio" aria-checked={displayMode === o.value} data-active={displayMode === o.value} onClick={() => setDisplayMode(o.value)}>
                                                        <strong>{o.title}</strong><span>{o.hint}</span>
                                                    </button>
                                                ))}
                                            </div>
                                            {displayMode === 'group' && (
                                                <div className="mt-3 flex items-center gap-3">
                                                    <label htmlFor="exam-page-size" className="text-sm font-medium text-gray-700">Số câu mỗi trang</label>
                                                    <input id="exam-page-size" type="number" min="2" max={MAX_PAGE_SIZE} value={pageSize} onChange={(e) => setPageSize(e.target.value)} className="w-24 px-3 py-2 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 text-sm font-semibold" />
                                                    {questions.length > 0 && Number(pageSize) >= 2 && <span className="text-xs text-gray-400">≈ {Math.ceil(questions.length / Number(pageSize))} trang</span>}
                                                </div>
                                            )}
                                        </div>
                                        {displayMode !== 'all' && (
                                            <ToggleSwitch
                                                enabled={allowBack}
                                                onChange={setAllowBack}
                                                label="Cho phép quay lại câu trước"
                                                description={allowBack ? 'Học sinh có thể xem và sửa các câu đã làm.' : 'Đã sang trang tiếp theo là khóa trang trước – không thể xem hay sửa lại.'}
                                            />
                                        )}
                                        <ToggleSwitch
                                            enabled={shuffleQuestions}
                                            onChange={setShuffleQuestions}
                                            label="Đảo câu hỏi"
                                            description="Xáo trộn thứ tự câu hỏi cho mỗi học sinh."
                                        />
                                        <ToggleSwitch
                                            enabled={shuffleOptions}
                                            onChange={setShuffleOptions}
                                            label="Đảo đáp án"
                                            description="Xáo trộn vị trí các đáp án A, B, C, D."
                                        />
                                        <ToggleSwitch
                                            enabled={personalVariants}
                                            onChange={setPersonalVariants}
                                            label="Sinh biến thể đề riêng"
                                            description={personalVariants ? 'Mỗi học sinh nhận dữ kiện riêng cho các câu có tham số; máy chủ tính đáp án và lưu biến thể để chấm lại, phúc khảo.' : 'Đang tắt: câu có tham số dùng giá trị mặc định giống nhau cho mọi học sinh.'}
                                        />
                                        <ToggleSwitch
                                            enabled={verifyUnderstanding}
                                            onChange={setVerifyUnderstanding}
                                            label="Câu hỏi xác minh hiểu bài"
                                            description={verifyUnderstanding ? 'Giao các câu xác minh đã duyệt ngay sau câu chính; không tính điểm, mỗi câu được cộng 1 phút. Kết quả lưu để giáo viên xem xét.' : 'Đang tắt: câu xác minh trong đề không được giao cho học sinh.'}
                                        />
                                        {verifyUnderstanding && <div className="py-2 flex items-center justify-between gap-3">
                                            <label htmlFor="checks-per-main" className="text-sm text-gray-700">Số câu xác minh mỗi câu chính</label>
                                            <select id="checks-per-main" value={checksPerMain} onChange={e => setChecksPerMain(Number(e.target.value))} className="px-2 py-1 border border-gray-200 rounded text-sm">
                                                <option value={0}>Tất cả câu đã duyệt (tối đa 3)</option>
                                                <option value={1}>Máy chủ chọn ngẫu nhiên 1 câu</option>
                                                <option value={2}>Máy chủ chọn ngẫu nhiên 2 câu</option>
                                                <option value={3}>Máy chủ chọn ngẫu nhiên 3 câu</option>
                                            </select>
                                        </div>}
                                        </>}
                                        <div className="py-3">
                                            <label className="block text-sm font-semibold text-gray-700 mb-1.5 flex items-center gap-2">
                                                 Chế độ xem lại bài thi
                                            </label>
                                            <p className="text-xs text-gray-400 mt-0.5 leading-relaxed mb-3">Quyết định khi nào học sinh có thể xem lại chi tiết đáp án.</p>
                                            <select aria-label="Chế độ xem lại bài thi"
                                                value={reviewMode}
                                                onChange={(e) => setReviewMode(e.target.value)}
                                                className="w-full px-4 py-2 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm cursor-pointer font-medium"
                                            >
                                                <option value="always">Luôn cho phép (Ngay sau khi nộp)</option>
                                                <option value="never">Không bao giờ cho phép</option>
                                                <option value="after_time">Mở sau một thời gian cụ thể</option>
                                            </select>
                                            {reviewMode === 'after_time' && (
                                                <div className="mt-3 pl-3 border-l-2 border-blue-200">
                                                    <p className="text-[11px] text-gray-400 font-bold uppercase mb-1">Thời điểm mở khóa xem lại</p>
                                                    <input
                                                        type="datetime-local"
                                                        value={reviewTime}
                                                        onChange={(e) => setReviewTime(e.target.value)}
                                                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </details>

                                </div>
                            <div className="teacher-publish-row">
                                <div><strong>{questions.length} câu hỏi trong đề</strong><p>Kiểm tra nội dung và cài đặt trước khi xuất bản.</p></div>
                                {/* NÚT XUẤT BẢN */}
                                <button onClick={handleSaveExam} disabled={isSubmitting} className="w-full py-4 bg-blue-600 text-white rounded font-black text-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">
                                    {isSubmitting ? "ĐANG LƯU..." : `Xuất bản đề thi (${questions.length} câu)`}
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Đề thi gần đây */}
                    <div className="teacher-recent space-y-6">
                        <div className="flex items-center justify-between px-2">
                            <h3 className="text-lg font-bold text-gray-900">Đề thi gần đây</h3>
                            <Link to="/teacher/exams" className="text-blue-600 text-xs font-bold hover:underline">Xem tất cả</Link>
                        </div>
                        <div className="teacher-recent-grid">
                            {examsList.length === 0 && <p className="teacher-recent-empty">Đề thi đã xuất bản sẽ xuất hiện ở đây.</p>}
                            {examsList.map((exam) => (
                                <div key={exam.id} className="bg-white p-5 rounded border border-gray-100 group relative">
                                    <div className="flex justify-between items-start gap-3">
                                        <h4 className="font-bold text-gray-900 mb-1 group-hover:text-blue-600 line-clamp-2 flex-1 text-left">{exam.title}</h4>

                                        <div className="relative shrink-0">
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleDropdown(exam.id);
                                                }}
                                                className="p-1.5 hover:bg-gray-100 rounded text-gray-400 hover:text-gray-700 cursor-pointer text-action"
                                                title="Tùy chọn"
                                            >
                                                Tùy chọn
                                            </button>

                                            {activeDropdownId === exam.id && (
                                                <div className="absolute right-0 mt-1 w-48 bg-white rounded border border-gray-100 py-1.5 overflow-hidden z-50 text-left">
                                                    <button
                                                        onClick={() => {
                                                            navigator.clipboard.writeText(`${window.location.origin}/student/exam/${exam.id}`);
                                                            alert("Sao chép link bài thi thành công!");
                                                        }}
                                                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-blue-50 hover:text-blue-700 text-left cursor-pointer"
                                                    >
                                                         Sao chép liên kết
                                                    </button>
                                                    <Link
                                                        to={`/teacher/exam/${exam.id}/submissions`}
                                                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-purple-50 hover:text-purple-700 text-left cursor-pointer"
                                                    >
                                                         Thống kê điểm
                                                    </Link>
                                                    <button
                                                        onClick={() => handleOpenAccessModal(exam)}
                                                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 text-left cursor-pointer"
                                                    >
                                                         Quyền truy cập
                                                    </button>
                                                    <button
                                                        onClick={() => handleOpenDurationModal(exam)}
                                                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-indigo-50 hover:text-indigo-700 text-left cursor-pointer"
                                                    >
                                                         Điều chỉnh thời gian
                                                    </button>
                                                    <div className="border-t border-gray-100 my-1"></div>
                                                    <button
                                                        onClick={() => handleDeleteExam(exam.id)}
                                                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 text-left cursor-pointer"
                                                    >
                                                         Xóa đề thi
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 mb-3">
                                        <span className="text-[10px] font-mono font-bold text-blue-600 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded select-all cursor-text" title="Mã đề thi">{exam.id}</span>
                                        <button onClick={() => { navigator.clipboard.writeText(exam.id); }} className="text-[10px] text-gray-400 hover:text-blue-600 text-action" title="Sao chép mã đề thi">
                                            Sao chép
                                        </button>
                                    </div>
                                    <div className="flex gap-4 text-[11px] text-gray-400 font-bold">
                                        <span className="flex items-center gap-1"> {exam.questions?.length || 0} câu</span>
                                        <span className="flex items-center gap-1"> {exam.duration}p</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* Modal chỉnh sửa Quyền truy cập trực tiếp */}
            {selectedExamForAccess && (
                <div className="fixed inset-0 bg-black/55 flex items-center justify-center z-50 p-4 text-left">
                    <div className="bg-white rounded w-full max-w-lg overflow-hidden border border-gray-150">
                        <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                            <div className="flex items-center gap-2">

                                <h3 className="font-extrabold text-gray-900 text-lg">Quyền truy cập đề thi</h3>
                            </div>
                            <button onClick={() => setSelectedExamForAccess(null)} className="p-1.5 hover:bg-gray-150 rounded text-gray-400 hover:text-gray-700 text-action">
                                Đóng
                            </button>
                        </div>
                        <div className="p-6 space-y-6 max-h-[500px] overflow-y-auto">
                            <div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Tên đề thi chỉnh sửa</p>
                                <p className="text-base font-bold text-gray-900">{selectedExamForAccess.title}</p>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Quyền truy cập</label>
                                <select
                                    value={modalAccessType}
                                    onChange={(e) => setModalAccessType(e.target.value)}
                                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 text-sm font-semibold cursor-pointer"
                                >
                                    <option value="public">Bất kỳ ai có đường liên kết</option>
                                    <option value="restricted">Hạn chế (Chỉ những học sinh được chỉ định)</option>
                                </select>
                            </div>

                            {modalAccessType === 'restricted' && (
                                <div className="p-4 bg-gray-50 border border-gray-200 rounded space-y-4">
                                    <p className="text-xs font-black text-gray-500 uppercase tracking-widest leading-none">Cấu hình danh sách học sinh</p>

                                    {/* Thêm từ bạn bè */}
                                    <div className="space-y-2">
                                        <label className="block text-[11px] font-bold text-gray-500">Thêm từ bạn bè có sẵn:</label>
                                        <div className="flex gap-2">
                                            <select
                                                value={modalSelectedFriendId}
                                                onChange={(e) => setModalSelectedFriendId(e.target.value)}
                                                className="flex-1 px-3 py-2 bg-white border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer font-medium"
                                            >
                                                <option value="">-- Chọn bạn bè --</option>
                                                {friendsList.map(friend => (
                                                    <option key={friend.id} value={friend.id}>
                                                        {friend.friendName} #{friend.friendShortId}
                                                    </option>
                                                ))}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={handleAddFriendToModalAllowed}
                                                className="px-4 py-2 bg-blue-600 text-white rounded text-xs font-bold hover:bg-blue-700"
                                            >
                                                Thêm
                                            </button>
                                        </div>
                                    </div>

                                    {/* Nhập thủ công */}
                                    <div className="space-y-2 pt-3 border-t border-gray-200/60">
                                        <label className="block text-[11px] font-bold text-gray-500">Nhập thủ công học sinh khác:</label>
                                        <div className="grid grid-cols-2 gap-2">
                                            <input
                                                type="text"
                                                placeholder="Tên học sinh"
                                                value={modalManualName}
                                                onChange={(e) => setModalManualName(e.target.value)}
                                                className="px-3 py-2 bg-white border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500 font-semibold"
                                            />
                                            <input
                                                type="text"
                                                placeholder="ID (4 chữ số)"
                                                maxLength={4}
                                                value={modalManualId}
                                                onChange={(e) => setModalManualId(e.target.value)}
                                                className="px-3 py-2 bg-white border border-gray-200 rounded text-xs outline-none focus:ring-1 focus:ring-blue-500 font-semibold"
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleAddManualToModalAllowed}
                                            className="w-full py-2 bg-gray-900 hover:bg-black text-white rounded text-xs font-bold flex items-center justify-center gap-1"
                                        >
                                             Thêm học sinh thủ công
                                        </button>
                                    </div>

                                    {/* Danh sách đã thêm */}
                                    <div className="pt-3 border-t border-gray-200/60 text-left">
                                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Đã thêm ({modalAllowedUsers.length}):</p>
                                        {modalAllowedUsers.length === 0 ? (
                                            <p className="text-xs text-gray-400 italic">Chưa có học sinh nào được chỉ định. Đề thi sẽ không thể làm bởi bất kì ai.</p>
                                        ) : (
                                            <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                                                {modalAllowedUsers.map((user, idx) => (
                                                    <div key={idx} className="flex items-center justify-between p-2 bg-white rounded border border-gray-200/60 text-xs">
                                                        <span className="font-bold text-gray-700">{user.name} <span className="text-gray-400 font-medium">#{user.shortId}</span></span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveFromModalAllowed(idx)}
                                                            className="p-1 text-red-500 hover:bg-red-50 rounded text-action"
                                                            title="Xóa khỏi danh sách"
                                                        >
                                                            Xóa
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="p-6 border-t border-gray-100 flex gap-3 bg-gray-50/50">
                            <button
                                onClick={() => setSelectedExamForAccess(null)}
                                className="flex-1 py-3 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 font-bold rounded text-sm"
                            >
                                Hủy bỏ
                            </button>
                            <button
                                onClick={handleSaveAccessSettings}
                                disabled={isSavingAccess}
                                className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded text-sm disabled:opacity-50"
                            >
                                {isSavingAccess ? "Đang lưu..." : "Lưu thay đổi"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal chỉnh sửa Thời gian đề thi */}
            {selectedExamForDuration && (
                <div className="fixed inset-0 bg-black/55 flex items-center justify-center z-50 p-4 text-left">
                    <div className="bg-white rounded w-full max-w-md overflow-hidden border border-gray-150">
                        <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                            <div className="flex items-center gap-2">

                                <h3 className="font-extrabold text-gray-900 text-lg">Điều chỉnh thời gian đề thi</h3>
                            </div>
                            <button onClick={() => setSelectedExamForDuration(null)} className="p-1.5 hover:bg-gray-150 rounded text-gray-400 hover:text-gray-700 text-action">
                                Đóng
                            </button>
                        </div>
                        <div className="p-6 space-y-6">
                            <div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Đề thi</p>
                                <p className="text-base font-bold text-gray-900">{selectedExamForDuration.title}</p>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Thời gian làm bài (phút)</label>
                                <div className="relative">
                                    <input
                                        type="number"
                                        min="1"
                                        value={modalDuration}
                                        onChange={(e) => setModalDuration(e.target.value)}
                                        className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 text-sm font-semibold pr-16"
                                        placeholder="Nhập số phút làm bài..."
                                    />
                                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-semibold">phút</span>
                                </div>
                            </div>
                        </div>
                        <div className="p-6 border-t border-gray-100 flex gap-3 bg-gray-50/50">
                            <button
                                onClick={() => setSelectedExamForDuration(null)}
                                className="flex-1 py-3 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 font-bold rounded text-sm"
                            >
                                Hủy bỏ
                            </button>
                            <button
                                onClick={handleSaveDurationSettings}
                                disabled={isSavingDuration}
                                className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded text-sm disabled:opacity-50"
                            >
                                {isSavingDuration ? "Đang lưu..." : "Lưu thay đổi"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    </div>
);
}
