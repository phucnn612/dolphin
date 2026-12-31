import './StrictExam.css';
import useExamSecurity from '../hooks/useExamSecurity';
import useExamSession from '../hooks/useExamSession';
import { GUARD, SESSION } from '../../../../functions/monitorConfig.js';
import { createBehaviorTracker } from '../utils/behaviorTracker';
import { claimWriterId, rememberWriterId, answerWriterQueries } from '../utils/writerIdentity';
import { browserEnvironment } from '../utils/browserEnvironment';
import BrowserReadiness from '../components/BrowserReadiness';
import { lockedMains as finalMains, lockAnsweredMains } from '../../../../functions/checks.js';
import { storedSecurity, securityLevel, allowsMobile, effectiveMode, isMonitoredLevel, normalizeViolations } from '../utils/examSecurity';
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/features/auth/hooks/useAuth";
import ExamQuestion from '../components/ExamQuestion';
import QuestionGrid from '../components/QuestionGrid';
import { isAnswered } from '../utils/isAnswered';
import ExamWatermark from '../components/ExamWatermark';
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";

import { OriginalPaper } from '../components/OriginalPaper';
import { storageOperation } from '@/shared/utils/runtimeSafety';
import { openDelivery, restoredAnswers, pendingChecks, applyReveal } from '../utils/examDelivery';
import { ExamImageAccess } from '@/shared/components/ExamImageAccess';

import { getExamInfo, startAttempt, saveAnswers, submitAttempt } from '../services/examApi';
import { readExamProgress, removeExamProgress } from '../utils/examProgress';
import { normalizeFlow, pageOf, pageStart, pageEnd, describeFlow } from '../utils/examFlow';

// ── Helpers ──────────────────────────────────────────────
/** Toggle index in a multiple-choice answer array */
function toggleMultiple(prev, idx) {
  idx = Number(idx);
  const arr = Array.isArray(prev) ? [...prev].map(Number) : [];
  const pos = arr.indexOf(idx);
  if (pos >= 0) arr.splice(pos, 1);
  else arr.push(idx);
  return arr;
}

/** 1-based number of the main question an understanding check follows. */
const mainNumber = (questions, i) => { let k = i - 1; while (k >= 0 && questions[k]?.check) k--; return k + 1; };

const scrollToQuestion = (i) => {
  const el = document.getElementById(`q-${i + 1}`);
  if (el) el.scrollIntoView({ block: "start" }); // instant: smooth scrolling misses skipped cards
};

export default function TakeExam() {
  const { examId } = useParams();
  const { currentUser } = useAuth();
  const navigate = useNavigate();

  const [exam, setExam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submissionAttempted, setSubmissionAttempted] = useState(false);
  const [savedProgress, setSavedProgress] = useState(null);
  const [progressError, setProgressError] = useState('');
  const [legacyBackup, setLegacyBackup] = useState(null);
  const [autoSubmitted, setAutoSubmitted] = useState(null); // previous attempt submitted by the server when its time ran out
  const [deadline, setDeadline] = useState(null);
  const [userAnswers, setUserAnswers] = useState({});
  const [confirmedMains, setConfirmedMains] = useState([]);
  const [timeLeft, setTimeLeft] = useState(0);
  const [cheatCount, setCheatCount] = useState(0);
  const [violations, setViolations] = useState([]); // [{ code, at, awayMs }] sent with the attempt
  const [flaggedQuestions, setFlaggedQuestions] = useState(new Set());
  const [submissionCount, setSubmissionCount] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const [fontSize, setFontSize] = useState(15);
  const [studentManualName, setStudentManualName] = useState(currentUser?.displayName || "");
  const [isInterrupted, setIsInterrupted] = useState(false);
  const [inputPassword, setInputPassword] = useState("");
  const [isGridOpen, setIsGridOpen] = useState(false);
  const [securityMessage, setSecurityMessage] = useState('');
  const [starting, setStarting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [showConfirmExit, setShowConfirmExit] = useState(false);
  const [paperPage, setPaperPage] = useState(1);
  const [turning, setTurning] = useState(false);
  const [retryTurn, setRetryTurn] = useState(null);
  const turningRef = useRef(false);
  const [imageWriter, setImageWriter] = useState(null);
  const [watermark, setWatermark] = useState('');
  const [page, setPage] = useState(0);         // current page (examFlow)
  const [maxPage, setMaxPage] = useState(0);    // furthest page reached – locks earlier pages when going back is off
  const [showConfirmNext, setShowConfirmNext] = useState(false);
  const scrollRef = useRef(null);
  const examContentRef = useRef(null);

  useDocumentTitle(hasStarted ? "Dolphin | Đang làm bài thi..." : "Dolphin | Chuẩn bị thi");

  const isSubmittingRef = useRef(false);
  const attemptIdRef = useRef(null);
  const payloadRef = useRef(null);
  const autoSubmittedRef = useRef(false);
  const saveProgressRef = useRef(null);
  const revisionRef = useRef(0);
  const serverOffsetRef = useRef(0);
  const [syncMessage, setSyncMessage] = useState('');

  const level = securityLevel(exam);
  const mode = effectiveMode(level, allowsMobile(exam));
  const monitored = isMonitoredLevel(mode);
  const fromPage = exam?.delivery?.index;

  const violationsRef = useRef([]);
  const recordingIncident = useRef(false);
  const progressKey = 'exam_progress_' + examId + '_' + (currentUser?.uid || 'anonymous');
  const violationsKey = 'exam_violations_' + examId + '_' + (currentUser?.uid || 'anonymous');

  const deliveryRef = useRef(null);
  const examRef = useRef(null);
  useLayoutEffect(() => { deliveryRef.current = fromPage; examRef.current = exam; });
  // Cấp 2 only: per-question totals (no keystrokes, no pointer paths), sent with heartbeats.
  const [behavior] = useState(() => createBehaviorTracker({ device: window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'mouse' }));
  const behaviorPayload = useCallback(() => (monitored && !behavior.empty() ? { behavior: behavior.snapshot() } : {}), [monitored, behavior]);
  const examSession = useExamSession({
    monitored, hasStarted, submissionAttempted, progressKey, contentRef: examContentRef, attemptIdRef, isSubmittingRef,
    payload: () => ({ violations: violationsRef.current, ...behaviorPayload() }),
  });
  const { pageIdRef, sessionVersionRef, lastContactRef, pendingSyncRef, syncRetry, connection, setConnection, activeSession,
    sessionError, canWrite, confirmSession, pulse, send, reset: resetSession } = examSession;

  // A phone can suspend the tab before React renders again.
  const storeViolations = useCallback(list => {
    if (!canWrite()) return;
    violationsRef.current = list;
    setViolations(list);
    storageOperation('setItem', violationsKey, JSON.stringify({
      attemptId: attemptIdRef.current, sessionVersion: sessionVersionRef.current, list,
    }));
  }, [violationsKey, canWrite, sessionVersionRef]);
  const report = useMemo(() => ({
    violation(record) {
      if (isSubmittingRef.current) return;
      // Hide before any storage or network work. The tab may freeze before React commits.
      examContentRef.current?.setAttribute('hidden', '');
      recordingIncident.current = violationsRef.current.length < 200;
      if (recordingIncident.current) {
        // q: the question or page on screen, so the teacher's log names it. Never what was typed.
        storeViolations([...violationsRef.current, { code: record.code, at: record.at, awayMs: null,
          ...(Number.isInteger(deliveryRef.current) && { q: deliveryRef.current }) }]);
      }
      behavior.away('lock');
      void pulse();
      setCheatCount(v => v + 1); setIsInterrupted(true); setSecurityMessage(record.message);
    },
    observe(kind, detail) {
      if (kind === 'blocked') behavior.blocked(detail);
      else if (kind === 'hold') behavior.hold();
      else if (kind === 'activity') behavior.activity();
      else if (kind === 'captureChord' || kind === 'foreign') behavior.note(kind, detail);
    },
    update(patch) {
      const list = violationsRef.current;
      if (!list.length || !recordingIncident.current) return;
      const last = { ...list[list.length - 1] };
      if (patch.code) last.code = patch.code;
      if ('awayMs' in patch) last.awayMs = patch.awayMs;
      storeViolations([...list.slice(0, -1), last]);
      if (patch.message) setSecurityMessage(patch.message);
    },
  }), [storeViolations, pulse, behavior]);
  const security = useExamSecurity(mode, activeSession && !submissionAttempted, report);
  // Behaviour: what is on screen, and when the paper is shielded or the session interrupted.
  const viewKey = monitored && activeSession && !submissionAttempted && !turning && !retryTurn && exam?.delivery
    ? JSON.stringify(exam.originalPaper ? { keys: [exam.delivery.index], types: ['page'] }
      : { keys: exam.delivery.indices, types: exam.delivery.indices.map(i => exam.delivery.types[i]) }) : '';
  useEffect(() => {
    if (!viewKey) { behavior.hide(); return; }
    const { keys, types } = JSON.parse(viewKey);
    behavior.view(keys, types);
  }, [viewKey, behavior]);
  // Covers are told apart for the totals: pointer out of the window, window or page left, and
  // covers held without leaving (right button, capture chord). Session states are tracked below.
  useEffect(() => {
    if (!monitored) return undefined;
    const kinds = { pointer: ['away'], focus: ['blur', 'hidden', 'fullscreen', 'pip', 'screens'], cover: ['hold', 'capture'] };
    return security.shield.subscribe(() => {
      for (const [kind, reasons] of Object.entries(kinds)) {
        if (reasons.some(reason => security.shield.has(reason))) behavior.away(kind); else behavior.back(kind);
      }
    });
  }, [monitored, security.shield, behavior]);
  useEffect(() => {
    if (!monitored) return;
    if (connection) behavior.away('offline'); else behavior.back('offline');
  }, [monitored, connection, behavior]);
  // A tab duplicated from this one asks before reusing this page's writer ID.
  useEffect(() => (monitored && hasStarted ? answerWriterQueries(() => pageIdRef.current) : undefined), [monitored, hasStarted, pageIdRef]);
  // Session states hide the paper through the same shield as monitoring events, each shown
  // with its own message: lost window, submitted, time up, offline, page not received.
  const timeUp = hasStarted && timeLeft <= 0;
  useEffect(() => {
    const { shield } = security;
    if (!monitored || !hasStarted) { shield.clear(); return; }
    shield.set('lost', connection === 'lost');
    shield.set('offline', connection === 'offline');
    shield.set('submitted', submissionAttempted);
    shield.set('expired', timeUp);
    shield.set('loading', !!retryTurn);
  }, [monitored, hasStarted, connection, submissionAttempted, timeUp, retryTurn, security]);
  const { profile } = security;
  // Cấp 1 always needs fullscreen; the phone level only where the device has it (not iPhone).
  const fullscreenRequired = level === 'normal' || (monitored && profile.fullscreen);
  const screenVerificationRequired = profile.screens;
  const startInFlightRef = useRef(false);
  // Browser facts for the lobby check and the teacher's report (Cấp 2 only, read once).
  const [browserEnv, setBrowserEnv] = useState(null);
  useEffect(() => {
    if (!monitored || hasStarted) return undefined;
    let live = true;
    browserEnvironment().then(env => { if (live) setBrowserEnv(env); }).catch(() => {});
    return () => { live = false; };
  }, [monitored, hasStarted]);

  // Fetch exam
  useEffect(() => {
    let active = true;
    const fetchExam = async () => {
      setPaperPage(1);
      setImageWriter(null); setWatermark(''); setTurning(false); setRetryTurn(null); turningRef.current = false;
      setIsInterrupted(false); resetSession(); behavior.reset();
      setSyncMessage(''); setSecurityMessage('');
      setLoading(true); setLoadError(''); setExam(null);
      setSavedProgress(null); setProgressError('');
      setLegacyBackup(null);
      setHasStarted(false); setUserAnswers({}); setConfirmedMains([]); setSubmissionAttempted(false); setSubmitting(false); setPage(0); setMaxPage(0); setShowConfirmNext(false);
      setCheatCount(0); violationsRef.current = []; setViolations([]); setDeadline(null); setSubmissionCount(0); setStorageWarning(''); setAutoSubmitted(null);
      attemptIdRef.current = null; payloadRef.current = null; isSubmittingRef.current = false; autoSubmittedRef.current = false;
      try {
        const data = await getExamInfo({ examId });
        if (!active) return;
        const session = data.activeAttempt;
        setSubmissionCount(data.submissionCount);
        setAutoSubmitted(data.autoSubmitted || null);
        setSavedProgress(session);
        setExam({ ...data, ...(session?.exam ? storedSecurity(securityLevel(session.exam),allowsMobile(session.exam)) : {}), originalPaper: session?.exam.originalPaper, questions: session?.exam.questions || [] });
        setTimeLeft(Number(data.duration) * 60);
        if (session?.studentName) setStudentManualName(session.studentName);
        // Sanitize any legacy local snapshot, retaining answers for recovery.
        try {
          let local = readExamProgress(examId, currentUser.uid, data.duration * 60);
          // The server just submitted this attempt (time ran out): nothing left to recover.
          if (local && data.autoSubmitted && local.attemptId === data.autoSubmitted.submissionId) {
            try { removeExamProgress(examId, currentUser.uid); } catch { /* storage unavailable: nothing to clean */ }
            local = null;
          }
          if (local) {
            if (local.monitored || (session?.attemptId === local.attemptId && securityLevel(session.exam) === 'strict')) {
              local.monitored = true;
              local.examSnapshot = [];
              local.mathDictionary = {};
            }
            storageOperation('setItem', `exam_progress_${examId}_${currentUser.uid}`, JSON.stringify(local));
            if (!session || local.attemptId !== session.attemptId) {
              const backup = { userAnswers: local.userAnswers, examSnapshot: local.examSnapshot };
              const archived = storageOperation('setItem', `exam_legacy_progress_${examId}_${currentUser.uid}`, JSON.stringify(backup));
              if (!archived.ok) throw new Error('Không lưu được bản sao bài cũ.');
              setLegacyBackup(backup);
              storageOperation('removeItem', `exam_progress_${examId}_${currentUser.uid}`);
              setStorageWarning('Bản làm chưa xong cũ đã được giữ lại trên thiết bị. Lượt mới dùng hạn giờ và dữ liệu do máy chủ xác nhận.');
            }
          }
          const legacy = storageOperation('getItem', `exam_legacy_progress_${examId}_${currentUser.uid}`);
          if (legacy.ok && legacy.value) setLegacyBackup(JSON.parse(legacy.value));
        } catch { setProgressError('Không đọc được bản lưu trên thiết bị. Hãy liên hệ giáo viên trước khi bắt đầu lượt mới.'); }
      } catch (e) {
        console.error(e);
        if (active) setLoadError(e.message || 'Không tải được đề thi.');
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchExam();
    return () => { active = false; };
  }, [examId, navigate, currentUser, resetSession, behavior]);

  // Fullscreen
  const enterFullScreen = useCallback(async () => {
    try {
      if (document.fullscreenElement !== document.documentElement) await document.documentElement.requestFullscreen();
      if (document.fullscreenElement !== document.documentElement) throw new Error('Toàn màn hình chưa được mở.');
      return true;
    } catch (e) {
      console.warn(e); setSecurityMessage('Không mở được toàn màn hình. Hãy cho phép toàn màn hình rồi thử lại.'); return false;
    }
  }, []);

  // The absolute deadline avoids per-second serialization of the entire exam.
  useEffect(() => {
    if (!activeSession || !exam || isSubmittingRef.current) return;
    const snapshot = JSON.stringify({
      userAnswers, deadline, cheatCount, examSnapshot: monitored ? [] : exam.questions, monitored, sessionVersion: sessionVersionRef.current,
      attemptId: attemptIdRef.current, submissionAttempted, page, maxPage,
      examId, studentId: currentUser?.uid, examTitle: exam.title, studentName: studentManualName,
      examFlow: exam.examFlow || null, mathDictionary: monitored ? {} : exam.mathDictionary || {},
      flaggedQuestions: [...flaggedQuestions], savedAt: Date.now(),
    });
    const save = () => {
      if (isSubmittingRef.current || !canWrite()) return false;
      const result = storageOperation('setItem', progressKey, snapshot);
      if (!result.ok) setStorageWarning('Không thể lưu bài trên thiết bị này. Không tải lại hoặc đóng trang trước khi nộp bài thành công.');
      return result.ok;
    };
    saveProgressRef.current = save;
    save();
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', save);
    return () => {
      saveProgressRef.current = null;
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', save);
    };
  }, [monitored, canWrite, progressKey, userAnswers, deadline, cheatCount, activeSession, examId, currentUser?.uid, exam, submissionAttempted, submitting, page, maxPage, studentManualName, flaggedQuestions, sessionVersionRef]);

  useEffect(() => {
    if (!activeSession || !attemptIdRef.current || submissionAttempted || submitting || leaving || turning || retryTurn) return;
    const revision = ++revisionRef.current;
    const timer = setTimeout(() => {
      const writer = pageIdRef.current, attemptId = attemptIdRef.current, sent = performance.now();
      if (!canWrite()) return;
      const pending = monitored ? [] : pendingChecks(examRef.current);
      send(saveAnswers, { pageId: writer, fromPage, attemptId, answers: userAnswers, revision, page, maxPage, cheatCount, violations,
        ...(pending.length && { pending }) })
        .then(result => {
          if (attemptId !== attemptIdRef.current || writer !== pageIdRef.current || !result.saved) return;
          // A reply from a different paper must never fill this paper's veiled slots.
          if (result.reveal) setExam(current => applyReveal(current, result.reveal));
          if (writer) confirmSession(sent);
          if (revision !== revisionRef.current) return;
          if (result.finalMains) setConfirmedMains(result.finalMains);
          pendingSyncRef.current = false;
          setSyncMessage('Đã lưu câu trả lời trên máy chủ.');
        })
        .catch(error => {
          if (attemptId !== attemptIdRef.current || writer !== pageIdRef.current || revision !== revisionRef.current) return;
          sessionError(error);
          pendingSyncRef.current = error.code !== 'functions/failed-precondition';
          setSyncMessage(error.code === 'functions/failed-precondition'
          ? 'Lượt thi đã hết giờ hoặc đã nộp.' : 'Chưa đồng bộ được câu trả lời. Kiểm tra kết nối rồi thử nộp lại.'); });
    }, 600);
    return () => clearTimeout(timer);
  }, [canWrite, confirmSession, sessionError, activeSession, leaving, userAnswers, page, maxPage, cheatCount, violations, submissionAttempted, submitting, syncRetry, turning, retryTurn, fromPage, pageIdRef, pendingSyncRef, send, monitored]);

  // Only an explicit confirmation from the current writer can reopen a locked paper.
  // Timeout leaves the answers intact and allows another try.
  const resumingRef = useRef(false);
  const handleResume = async () => {
    if (resumingRef.current) return;
    if (profile.screens && security.inspect() !== 'single') { setSecurityMessage('Hãy ngắt màn hình phụ và kiểm tra lại màn hình trước khi tiếp tục.'); return; }
    if (profile.fullscreen && !await enterFullScreen()) return;
    if (security.ready()) return;
    if (resumingRef.current || !canWrite()) return;
    resumingRef.current = true;
    const writer = pageIdRef.current;
    let timeout;
    try {
      const owned = await Promise.race([pulse(), new Promise(done => {
        timeout = setTimeout(() => done(false), GUARD.resumeCheckMs);
      })]);
      if (owned === 'conflict' || writer !== pageIdRef.current || isSubmittingRef.current) return;
      if (owned !== true) {
        setSecurityMessage('Chưa xác nhận được phiên thi. Hãy kiểm tra kết nối và thử lại.');
        return;
      }
      if (security.resume()) { setIsInterrupted(false); setSecurityMessage(''); behavior.back('lock'); }
    } finally {
      clearTimeout(timeout);
      resumingRef.current = false;
    }
  };

  const lockedMains = useMemo(() => finalMains(exam?.questions || [], userAnswers, confirmedMains), [exam, userAnswers, confirmedMains]);
  // Original papers are tracked per page, other exams per question.
  const noteAnswer = (qi, type) => {
    if (monitored) behavior.answer(exam?.originalPaper ? exam.originalPaper.starts[qi] - 1 : qi, type);
  };
  const handleSelectAnswer = (qi, oi, type, val) => {
    // Wall-clock reads run only on input events, never during rendering.
    if (turningRef.current || isSubmittingRef.current || submissionAttempted || timeLeft <= 0 || Date.now() + serverOffsetRef.current >= deadline || (monitored && (connection || isInterrupted || security.blocked()))) return;
    if (lockedMains.has(qi) || exam?.questions?.[qi]?.pending) return; // final once its understanding check is answered (the server enforces it too)
    noteAnswer(qi, type);
    setUserAnswers((p) => {
      if (type === 'multiple') {
        return { ...p, [qi]: toggleMultiple(p[qi], oi) };
      } else if (type === 'multi_true_false' || type === 'dropdown') {
        const arr = Array.isArray(p[qi]) ? [...p[qi]] : Array(exam.questions[qi].options.length).fill(null);
        arr[oi] = val;
        return { ...p, [qi]: arr };
      }
      return { ...p, [qi]: oi };
    });
  };

  const handleEssayChange = (qi, text) => {
    if (turningRef.current || isSubmittingRef.current || submissionAttempted || timeLeft <= 0 || Date.now() + serverOffsetRef.current >= deadline || (monitored && (connection || isInterrupted || security.blocked()))) return;
    if (lockedMains.has(qi) || exam?.questions?.[qi]?.pending) return; // final once its understanding check is answered (the server enforces it too)
    noteAnswer(qi, 'essay');
    setUserAnswers((p) => ({ ...p, [qi]: text }));
  };

  const handleShortAnswerChange = (qi, patch) => {
    if (turningRef.current || isSubmittingRef.current || submissionAttempted || timeLeft <= 0 || Date.now() + serverOffsetRef.current >= deadline || (monitored && (connection || isInterrupted || security.blocked()))) return;
    if (lockedMains.has(qi) || exam?.questions?.[qi]?.pending) return; // final once its understanding check is answered (the server enforces it too)
    noteAnswer(qi, 'short_answer');
    setUserAnswers((p) => ({ ...p, [qi]: { value: '', unit: null, ...(p[qi] && typeof p[qi] === 'object' ? p[qi] : {}), ...patch } }));
  };

  const toggleFlag = useCallback((i) => setFlaggedQuestions((p) => {
    const n = new Set(p); n.has(i) ? n.delete(i) : n.add(i); return n;
  }), []);

  // ── Exam flow: all questions / one by one / groups of n, with or without going back ──
  const paper = exam?.originalPaper;
  const totalQuestions = exam?.questions?.length || 0;
  const flow = useMemo(() => normalizeFlow(exam, totalQuestions), [exam, totalQuestions]);
  const paged = flow.mode !== 'all';
  const visibleStart = paged ? pageStart(page, flow) : 0;
  const visibleEnd = paged ? pageEnd(page, flow, totalQuestions) : totalQuestions;
  const isLastPage = page >= flow.totalPages - 1;
  const canJumpTo = (idx) => {
    if (!paged) return true;
    const target = pageOf(idx, flow);
    return flow.allowBack ? true : target === page;
  };
  // Persist the visible answers and fetch the next page in the same transaction.
  // Do not queue another navigation while a response is outstanding.
  const requestPage = useCallback(async (next, scrollIndex) => {
    if (turningRef.current || next === fromPage || connection || isInterrupted || security.blocked() ||
        !canWrite() || timeLeft <= 0 || submissionAttempted || isSubmittingRef.current || leaving) return;
    const currentWriter = pageIdRef.current;
    turningRef.current = true;
    setTurning(true);
    setRetryTurn(null);
    setSyncMessage('Đang lưu và chuyển trang…');
    const sent = performance.now();
    try {
      const result = await send(saveAnswers, {
        pageId: currentWriter, attemptId: attemptIdRef.current, revision: ++revisionRef.current,
        fromPage, nextPage: next, answers: userAnswers, cheatCount, violations: violationsRef.current, ...behaviorPayload(),
      });
      if (currentWriter !== pageIdRef.current || isSubmittingRef.current) return;
      if (!result.saved || result.exam?.delivery?.index !== next) throw Error('Không nhận được trang đề.');
      const nextExam = openDelivery(result.exam, true);
      confirmSession(sent);
      pendingSyncRef.current = false;
      revisionRef.current = Math.max(result.revision, revisionRef.current);
      setExam(nextExam);
      setConfirmedMains(result.finalMains || []);
      setUserAnswers(result.userAnswers);
      setPage(paper ? 0 : next);
      if (paper) setPaperPage(next + 1);
      setMaxPage(m => Math.max(m, next));
      setSyncMessage('Đã lưu câu trả lời trên máy chủ.');
      if (scrollIndex >= 0) setTimeout(() => scrollToQuestion(scrollIndex), 60);
    } catch (error) {
      if (currentWriter !== pageIdRef.current) return;
      sessionError(error);
      // The write may have committed even when its response was lost. Freeze the
      // previous page until retry confirms which question the server granted.
      setRetryTurn({ next, scrollIndex });
      setSyncMessage('');
    } finally {
      if (currentWriter === pageIdRef.current) {
        turningRef.current = false;
        setTurning(false);
      }
    }
  }, [fromPage, connection, isInterrupted, security, canWrite, timeLeft, submissionAttempted, leaving, pageIdRef, pendingSyncRef, send,
      userAnswers, cheatCount, confirmSession, paper, sessionError, behaviorPayload]);
  const changePaperPage = (n, index = paper.starts.indexOf(n)) => {
    if (monitored && n !== paperPage) return void requestPage(n - 1, index);
    setPaperPage(n);
    if (index >= 0) scrollToQuestion(index);
  };
  const showPage = (next) => {
    const clamped = Math.max(0, Math.min(flow.totalPages - 1, next));
    if (monitored) return void requestPage(clamped);
    setPage(clamped);
    setMaxPage((m) => Math.max(m, clamped));
  };
  const unansweredOnPage = () => {
    let n = 0;
    for (let i = visibleStart; i < visibleEnd; i++) if (!isAnswered(userAnswers[i], exam.questions[i].type || 'single')) n++;
    return n;
  };
  const goPrev = () => { if (flow.allowBack && page > 0) showPage(page - 1); };
  const goNext = () => {
    if (isLastPage) return;
    if (!flow.allowBack) setShowConfirmNext(true); // irreversible → confirm
    else showPage(page + 1);
  };
  const confirmNext = () => { setShowConfirmNext(false); showPage(page + 1); };
  const goToQuestion = (idx) => {
    if (!canJumpTo(idx)) return;
    if (paper) return changePaperPage(paper.starts[idx], idx);
    const target = pageOf(idx, flow);
    if (paged && target !== page) {
      if (monitored) return void requestPage(target, idx);
      showPage(target);
      setTimeout(() => scrollToQuestion(idx), 60); // after the new page has rendered
    } else scrollToQuestion(idx);
  };

  // Stable wrappers around the latest handlers, so the memoised questions and grid skip the
  // per-second timer re-render (the handlers themselves read timeLeft/deadline each render).
  const handlersRef = useRef(null);
  useLayoutEffect(() => {
    handlersRef.current = { handleSelectAnswer, handleEssayChange, handleShortAnswerChange, changePaperPage, goToQuestion };
  });
  const handlers = useMemo(() => ({
    handleSelectAnswer: (...args) => handlersRef.current.handleSelectAnswer(...args),
    handleEssayChange: (...args) => handlersRef.current.handleEssayChange(...args),
    handleShortAnswerChange: (...args) => handlersRef.current.handleShortAnswerChange(...args),
    setPaperPage: (...args) => handlersRef.current.changePaperPage(...args),
  }), []);
  const pickQuestion = useCallback((idx) => handlersRef.current.goToQuestion(idx), []);
  const pickFromDrawer = useCallback((idx) => { handlersRef.current.goToQuestion(idx); setIsGridOpen(false); }, []);

  // New page → start at the top of the paper
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [page]);

  // ← / → move between pages (not while typing in an essay box)
  useEffect(() => {
    if (!activeSession || connection || turning || retryTurn || !paged) return undefined;
    const onKey = (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (showConfirmNext || showConfirmSubmit || showConfirmExit || isInterrupted || security.blocked()) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); goNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goPrev(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const formatTime = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${h.toString().padStart(2, "0")} : ${m.toString().padStart(2, "0")} : ${sec.toString().padStart(2, "0")}`;
  };

  const handleSubmitExam = () => {
    if (turningRef.current || (monitored && (connection || isInterrupted || security.blocked()))) return;
    if (timeLeft > 0) {
      setShowConfirmSubmit(true);
      return;
    }
    processSubmit();
  };

  const processSubmit = useCallback(async () => {
    setShowConfirmSubmit(false);
    if (isSubmittingRef.current || !exam || !currentUser || !canWrite()) return;
    isSubmittingRef.current = true;
    setSubmitting(true);
    setSubmissionAttempted(true);
    try {
      payloadRef.current ||= { attemptId: attemptIdRef.current, answers: userAnswers };
      const backup = storageOperation('setItem', `exam_progress_${examId}_${currentUser.uid}`, JSON.stringify({
        userAnswers: payloadRef.current.answers, deadline, cheatCount, examSnapshot: monitored ? [] : exam.questions, monitored, sessionVersion: sessionVersionRef.current,
        attemptId: attemptIdRef.current, submissionAttempted: true, examId, studentId: currentUser.uid,
        examTitle: exam.title, studentName: studentManualName, examFlow: exam.examFlow || null,
        mathDictionary: monitored ? {} : exam.mathDictionary || {}, page, maxPage, flaggedQuestions: [...flaggedQuestions], savedAt: Date.now(),
      }));
      if (!backup.ok) setStorageWarning('Không lưu được bản dự phòng. Hãy giữ trang mở cho đến khi nộp thành công.');
      const result = await send(submitAttempt, { ...payloadRef.current, fromPage, pageId:pageIdRef.current, cheatCount, violations: violationsRef.current, ...behaviorPayload() });

      // Xóa tiến trình đã lưu sau khi nộp bài thành công
      storageOperation('removeItem', progressKey);
      storageOperation('removeItem', violationsKey);

      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      alert(`Nộp bài thành công!\nĐiểm: ${result.score}/10 (${result.correctCount}/${result.gradable} câu đúng)${result.expired ? '\nBài hết giờ: chấm câu trả lời đã lưu trên máy chủ.' : ''}`);
      navigate("/student");
    } catch (e) {
      isSubmittingRef.current = false;
      if(e.code==='functions/session-conflict'){sessionError(e);return;}
      console.error(e);
      alert('Chưa xác nhận được bài đã lưu. Giữ trang này mở và bấm nộp lại; hệ thống sẽ dùng cùng mã bài làm để tránh nộp trùng.');
    } finally { setSubmitting(false); }

  }, [canWrite, monitored, sessionError, progressKey, fromPage, exam, currentUser, examId, userAnswers, studentManualName, cheatCount, deadline, navigate, page, maxPage, flaggedQuestions, violationsKey, pageIdRef, send, sessionVersionRef, behaviorPayload]);

  // Timer
  useEffect(() => {
    if (!activeSession || !exam) return;
    if (timeLeft <= 0) {
      if (!autoSubmittedRef.current) { autoSubmittedRef.current = true; processSubmit(); }
      return;
    }
    const t = setInterval(() => setTimeLeft(Math.max(0, Math.ceil((deadline - Date.now() - serverOffsetRef.current) / 1000))), 1000);
    return () => clearInterval(t);
  }, [timeLeft, exam, activeSession, deadline, processSubmit]);

  const answeredCount = exam?.questions
    ? exam.questions.filter((q, i) => isAnswered(userAnswers[i], q.type || 'single')).length
    : 0;
  const totalQ = exam?.questions?.length || 0;
  const limitReached = !savedProgress && exam?.attemptLimit > 0 && submissionCount >= exam.attemptLimit;
  const isTimeLow = timeLeft <= 120 && timeLeft > 0;

  if (loading) return (
    <div className="min-h-screen bg-[#f4f5f7] flex items-center justify-center select-none">
      <p role="status">Đang tải…</p>
    </div>
  );
  if (!exam) return <div className="p-8 text-center"><p role="alert">{loadError || 'Không tải được đề thi.'}</p><button onClick={() => window.location.reload()} className="mt-4 px-4 py-2 rounded bg-blue-600 text-white">Thử lại</button></div>;

  const lobbyFlow = normalizeFlow(exam, exam.questionCount);
  const instructions = monitored && exam.hasOriginalPaper ? 'Từng trang đề gốc'
    : describeFlow(monitored ? { ...lobbyFlow, mode: 'single' } : lobbyFlow);
  const isRestricted = exam.accessType === 'restricted';
  const isAllowed = true; // The backend checks the actual roster before creating a new attempt.

  // ── PHASE 1: Lobby ──────────────────────────────────────────────────
  if (!hasStarted) {
    return (
      <div className="min-h-screen bg-[#f4f5f7] flex items-center justify-center p-4 select-none">
        <div className="bg-white rounded border border-gray-200 max-w-md w-full overflow-hidden">
          <div className="bg-blue-600 px-6 py-5">
            <div className="flex items-center gap-3">
              <div>
                <h1 className="text-lg font-bold text-white leading-tight">{exam.title}</h1>
                <p className="text-xs text-blue-200 font-mono mt-0.5">
                  Mã đề: {examId.slice(0, 8).toUpperCase()}
                </p>
              </div>
            </div>
          </div>
          <div className="px-6 py-5 space-y-3">
            {[
              { label: "Thời gian làm bài", value: `${exam.duration} phút` },
              { label: "Số lượng câu hỏi", value: `${exam.questionCount} câu` },
              { label: "Hình thức", value: "Trắc nghiệm" },
              { label: "Cách làm bài", value: instructions },
              { label: "Giáo viên", value: exam.teacherName },
            ].map((item, i) => (
              <div key={i} className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0">
                <div className="flex items-center gap-2.5 text-gray-500">
                  <span className="text-sm">{item.label}</span>
                </div>
                <span className="text-sm font-semibold text-gray-900">{item.value}</span>
              </div>
            ))}
            {/* Exam attempt status */}
            <div className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0">
              <div className="flex items-center gap-2.5 text-gray-500">

                <span className="text-sm">Lượt làm bài</span>
              </div>
              <span className="text-sm font-semibold text-gray-900">
                Bạn đã làm bài {submissionCount}/{exam.attemptLimit === 0 ? "Không giới hạn" : exam.attemptLimit} lần
              </span>
            </div>
            {level !== 'off' && <div className="bg-amber-50 border border-amber-200 rounded p-3 space-y-2">
              <p className="text-sm font-bold">{{ strict: 'Cấp 2 — Bảo mật cao nhất', mobile: 'Cấp 2 — Cho phép điện thoại', normal: 'Cấp 1 — Toàn màn hình bình thường' }[mode]}</p>
              {monitored && <p className="text-xs">Chỉ mở bài ở một cửa sổ. Đề có dấu nhận diện. Nhấn chuột phải sẽ che đề, giữ từ 1 giây sẽ khóa bài. Nhấn giữ chuột lâu trên đề và phím chụp màn hình có thể được ghi nhận. Giáo viên có thể xem cảnh báo trong khi thi. {profile.focus && 'Rời vùng thi bằng chuột sẽ che đề ngay và khóa sau 0,35 giây. Mất tiêu điểm sẽ khóa ngay. '}Sao chép, dán, kéo thả và in bị chặn và ghi nhận. Khi mất kết nối lâu, đề sẽ tạm ẩn. Chọn Lưu và thoát để chuyển thiết bị. Nếu đóng đột ngột, có thể phải chờ 45 giây để vào lại.</p>}
              {screenVerificationRequired && <p className="text-xs">Chỉ dùng một màn hình. Cần cấp quyền kiểm tra màn hình trước khi vào thi.</p>}
              {monitored && <BrowserReadiness env={browserEnv} profile={profile}/>}
              <p className="text-xs">{level === 'normal'
                ? 'Chỉ mở toàn màn hình lúc bắt đầu. Không kiểm tra màn hình phụ, không giám sát hoặc ghi nhận việc chuyển tab/thoát toàn màn hình.'
                : profile.screens
                  ? 'Rời tab/cửa sổ, thoát toàn màn hình hoặc kết nối thêm màn hình phụ sẽ khóa bài và ghi nhận sự kiện. Đồng hồ vẫn tiếp tục chạy.'
                  : `Rời khỏi trang bài thi (chuyển ứng dụng, chuyển tab, về màn hình chính, khóa màn hình)${profile.fullscreen ? ' hoặc thoát toàn màn hình' : ''} sẽ khóa bài và ghi nhận sự kiện kèm thời gian rời. Màn hình được giữ sáng trong lúc thi. Đồng hồ vẫn tiếp tục chạy.`}</p>
              {screenVerificationRequired && <>
              <button type="button" onClick={security.prepare} disabled={security.checking} className="px-3 py-2 rounded bg-white border border-amber-300 text-sm font-semibold">{security.checking ? 'Đang kiểm tra…' : 'Kiểm tra màn hình'}</button>
              {security.screenState === 'single' && <p className="text-xs text-emerald-700" role="status">Đã xác minh một màn hình.</p>}
              {security.screenState === 'multiple' && <p className="text-xs text-red-700" role="alert">Phát hiện màn hình phụ. Hãy ngắt kết nối và kiểm tra lại.</p>}
              {security.error && <p className="text-xs text-red-700" role="alert">{security.error}</p>}
              </>}
              {securityMessage && <p className="text-xs text-red-700" role="alert">{securityMessage}</p>}
            </div>}
          </div>
          <div className="px-6 pb-6">
            {savedProgress && <div role="status" className="mb-4 rounded border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
              <p className="font-bold">Bạn có bài thi đang làm chưa xong</p>
              <p>Câu trả lời, thứ tự câu hỏi và vị trí đang làm sẽ được khôi phục. Thời gian tiếp tục tính từ lúc bắt đầu, không được đặt lại.</p>
            </div>}
            {securityMessage && <p role="alert" className="mb-4 text-sm text-red-700">{securityMessage}</p>}
            {autoSubmitted && <div role="status" className="mb-4 rounded border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <p className="font-bold">Lượt thi trước đã hết giờ và được tự động nộp</p>
              <p>Bài được chấm theo các câu trả lời đã lưu trên máy chủ. Điểm: {autoSubmitted.score}/10 ({autoSubmitted.correctCount}/{autoSubmitted.gradable} câu đúng).</p>
            </div>}
            {storageWarning && <p role="status" className="mb-4 text-sm text-amber-800">{storageWarning}</p>}
            {progressError && <p role="alert" className="mb-4 text-sm text-red-700">{progressError}</p>}
            {legacyBackup && <div className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>Bài làm chưa xong từ phiên bản cũ được giữ riêng. Tải bản sao câu trả lời để gửi giáo viên trước khi bắt đầu lượt mới.</p>
              <button type="button" className="mt-2 font-bold underline" onClick={() => {
                const url = URL.createObjectURL(new Blob([JSON.stringify(legacyBackup, null, 2)], { type: 'application/json' }));
                const link = document.createElement('a'); link.href = url; link.download = `bai-lam-cu-${examId}.json`; link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}>Tải bản sao câu trả lời</button>
            </div>}
            {isRestricted && (
              <div className={`p-4 rounded border ${isAllowed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'} mb-4`}>
                <p className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 mb-1">
                   Chế độ truy cập: Hạn chế
                </p>
                {isAllowed ? (
                  <p className="text-[11px] font-medium">Quyền tham gia được kiểm tra trên máy chủ khi vào thi. Hãy nhập đúng họ tên của bạn.</p>
                ) : (
                  <p className="text-[11px] font-medium">
                    Bạn <b>chưa có tên</b> trong danh sách học sinh được phép tham gia. Vui lòng nhập đúng Họ và tên (ví dụ: trùng với tên kết bạn) hoặc liên hệ Giáo viên để được cấp quyền với mã định danh <b>#{currentUser?.shortId}</b>.
                  </p>
                )}
              </div>
            )}
            <div className="mb-4">
              <label className="block text-xs font-black text-gray-400 uppercase tracking-wider mb-2">Họ và tên của bạn</label>
              <input
                type="text"
                value={studentManualName}
                onChange={(e) => setStudentManualName(e.target.value)}
                placeholder="Nhập họ và tên..."
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 font-bold text-gray-900"
              />
            </div>
            {exam.hasPassword && (
              <div className="mb-4">
                <label className="block text-xs font-black text-gray-400 uppercase tracking-wider mb-2">Mật khẩu đề thi</label>
                <input
                  type="password"
                  value={inputPassword}
                  onChange={(e) => setInputPassword(e.target.value)}
                  placeholder="Nhập mật khẩu do giáo viên cung cấp..."
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded outline-none focus:ring-2 focus:ring-blue-500 font-bold text-gray-900"
                />
              </div>
            )}
            {limitReached && (
              <div className="mb-3 text-sm text-red-600 flex items-center gap-2">

                Bạn đã đạt giới hạn số lần thực hiện lại cho đề thi này.
              </div>
            )}
            <button
              onClick={async () => {
                if (startInFlightRef.current || limitReached || progressError) return;
                if (!studentManualName.trim()) return alert("Vui lòng nhập họ tên trước khi bắt đầu!");

                if (isRestricted && !isAllowed) {
                  return alert("Bạn không có quyền tham gia đề thi này. Vui lòng nhập đúng họ tên hoặc liên hệ giáo viên!");
                }

                if (screenVerificationRequired && security.inspect() !== 'single') {
                  setSecurityMessage('Hãy kiểm tra màn hình và ngắt màn hình phụ trước khi bắt đầu.'); return;
                }
                startInFlightRef.current = true; setStarting(true);
                try {
                  if (fullscreenRequired && !await enterFullScreen()) return;
                  if (screenVerificationRequired && security.inspect() !== 'single') { setSecurityMessage('Cấu hình màn hình vừa thay đổi. Hãy kiểm tra lại.'); return; }
                  if(monitored && (window.self!==window.top || security.blocked())){
                    setSecurityMessage('Hãy mở trực tiếp cửa sổ thi và đóng các cửa sổ hình trong hình trước khi vào bài.');return;
                  }
                  let reusedWriter = false;
                  if (monitored && !pageIdRef.current) {
                    const writer = await claimWriterId({ examId, uid: currentUser.uid });
                    pageIdRef.current = writer.id; reusedWriter = writer.reused;
                  }
                  const sent = performance.now();
                  const session = await startAttempt({ pageId: pageIdRef.current, examId, password: inputPassword, studentName: studentManualName, ...(monitored && browserEnv && { env: browserEnv }) });
                  lastContactRef.current = sent;
                  if (monitored && performance.now() - sent >= SESSION.offlineMs) setConnection('offline');
                  const opened = openDelivery(session.exam, monitored);
                  setImageWriter(pageIdRef.current);
                  if (monitored) rememberWriterId({ examId, uid: currentUser.uid, id: pageIdRef.current });
                  setWatermark(session.watermark || '');
                  let local = null;
                  try { local = readExamProgress(examId, currentUser.uid, exam.duration * 60); } catch { /* Server recovery is still available. */ }
                  sessionVersionRef.current = session.sessionVersion || 0;
                  // The previous writer's backup, or this tab's own backup when a reload kept its writer ID.
                  const previousWriter = saved => saved?.attemptId === session.attemptId &&
                    (!monitored || (saved.sessionVersion || 0) === sessionVersionRef.current - 1 ||
                      (reusedWriter && (saved.sessionVersion || 0) === sessionVersionRef.current));
                  const sameAttempt = previousWriter(local);
                  serverOffsetRef.current = session.serverNow - Date.now();
                  revisionRef.current = session.revision || 0;
                  const remaining = Math.max(0, Math.ceil((session.deadline - session.serverNow) / 1000));
                  // Local pending edits can only be submitted while server time remains.
                  const restoredAnswersForPage = restoredAnswers(opened, session.userAnswers, sameAttempt && remaining > 0 ? local.userAnswers : null);
                  setConfirmedMains(session.finalMains || []);
                  setUserAnswers(lockAnsweredMains(opened.questions, session.userAnswers, restoredAnswersForPage, session.finalMains));
                  setDeadline(session.deadline); setTimeLeft(remaining);
                  let stored = null;
                  try { stored = JSON.parse(storageOperation('getItem', violationsKey).value || 'null'); } catch { /* unreadable: use the server copy */ }
                  const deviceList = normalizeViolations(previousWriter(stored) ? stored.list : []);
                  const serverList = normalizeViolations(session.violations);
                  const reopenedAt = Date.now();
                  const restored = (deviceList.length >= serverList.length ? deviceList : serverList)
                    .map(v => (v.code === 'hidden' && v.awayMs == null ? { ...v, awayMs: reopenedAt - v.at } : v));
                  attemptIdRef.current = session.attemptId;
                  storeViolations(restored);
                  setCheatCount(Math.max(session.cheatCount, sameAttempt ? local.cheatCount : 0, restored.length));
                  setExam({ ...opened, questionCount: opened.questions.length });
                  setStudentManualName(session.studentName);
                  const f = normalizeFlow(opened, opened.questions.length);
                  const savedPage = opened.delivery?.index ?? (sameAttempt ? local.page || 0 : session.page);
                  const p = Math.max(0, Math.min(f.totalPages - 1, savedPage));
                  if (opened.originalPaper && monitored) setPaperPage(savedPage + 1);
                  setPage(p); setMaxPage(Math.max(p, Math.min(f.totalPages - 1, session.maxPage)));
                  setFlaggedQuestions(new Set(sameAttempt && Array.isArray(local.flaggedQuestions) ? local.flaggedQuestions : []));
                  setSubmissionAttempted(!!(sameAttempt && local.submissionAttempted));
                  setSecurityMessage(''); setHasStarted(true);
                } catch (error) { setSecurityMessage(error.message || 'Không mở được lượt thi.'); }
                finally { startInFlightRef.current = false; setStarting(false); }
              }}
              disabled={starting || !!progressError || limitReached || (isRestricted && !isAllowed) || (screenVerificationRequired && security.screenState !== 'single')}
              className={`w-full py-3.5 ${limitReached || (isRestricted && !isAllowed) || (screenVerificationRequired && security.screenState !== 'single') ? "bg-gray-400 cursor-not-allowed" : "bg-orange-500 hover:bg-orange-600 active:bg-orange-700"} text-white font-bold rounded  flex items-center justify-center gap-2 `}
            >
              {starting ? 'Đang mở bài thi…' : progressError ? 'Không đọc được bản lưu' : limitReached ? "Đã hết lượt làm bài" : isRestricted && !isAllowed ? "Bị hạn chế truy cập" : (screenVerificationRequired && security.screenState !== 'single') ? security.screenState === 'multiple' ? 'Tắt màn hình phụ để thi' : 'Kiểm tra màn hình trước' : savedProgress ? "Tiếp tục làm bài" : "Bắt đầu thi"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (connection === 'lost') return (
    <div role="alert" className="m-auto p-6 text-center">
      <p>Phiên thi đã kết thúc hoặc chuyển sang cửa sổ khác. Không thể tiếp tục ở đây.</p>
      <button type="button" onClick={() => navigate('/student')}>Về trang học sinh</button>
    </div>
  );

  const hidePaper = monitored && (!!connection || isInterrupted || submissionAttempted || !!retryTurn);
  // ── PHASE 2: Main Exam ───────────────────────────────────────────────
  return (
    <div className="fixed inset-0 bg-[#f4f5f7] flex flex-col select-none overflow-hidden pb-[env(safe-area-inset-bottom)]">
      {storageWarning && <p role="alert" className="bg-amber-50 text-amber-900 p-3">{storageWarning}</p>}
      {syncMessage && <p role="status" className="bg-blue-50 p-2 text-sm">{syncMessage}</p>}
      {submitting && <p role="status" className="bg-blue-50 p-3">Đang lưu bài làm…</p>}
      {activeSession && submissionAttempted && !submitting && <div role="alert" className="bg-red-50 p-3">Chưa xác nhận nộp thành công. <button onClick={processSubmit} className="font-bold underline">Nộp lại bài</button></div>}

      {connection && <div role="alert" className="m-auto p-6 text-center">
        <p>Chưa xác nhận được phiên thi với máy chủ. Hãy kết nối lại mạng. Đồng hồ vẫn chạy.</p>
        <button type="button" onClick={pulse}>Kết nối lại</button>
      </div>}
      {retryTurn && !submissionAttempted && !connection && !isInterrupted &&
        <div role="alert" className="m-auto p-6 text-center">
          <p>Chưa nhận được trang đề. Hãy kiểm tra kết nối rồi thử lại. Đồng hồ vẫn chạy.</p>
          <button type="button" onClick={() => requestPage(retryTurn.next, retryTurn.scrollIndex)}>Thử lại</button>
        </div>}
      {/* Interruption Modal (Force Fullscreen) */}
      {!connection && !submissionAttempted && isInterrupted && monitored && (
        <div role="alertdialog" aria-modal="true" aria-label="Bài thi tạm khóa" className="fixed inset-0 z-[9999] bg-gray-900 flex items-center justify-center p-6">
          <div className="bg-white rounded p-8 max-w-md w-full text-center zoom-in">

            <h2 className="text-2xl font-black text-gray-900 mb-2">BÀI THI TẠM KHÓA</h2>
            <p className="text-gray-500 font-medium mb-8">
              {securityMessage} Sự kiện này sẽ được gửi cho giáo viên. Đồng hồ vẫn tiếp tục chạy.
            </p>
            <div className="p-4 bg-gray-50 rounded mb-8 flex items-center justify-between">
              <span className="text-sm font-bold text-gray-400 uppercase">Số sự kiện đã ghi nhận</span>
              <span className="text-2xl font-black text-red-600">{cheatCount}</span>
            </div>
            {profile.screens && <button type="button" onClick={security.prepare} disabled={security.checking} className="mb-3 underline text-blue-700">{security.checking ? 'Đang kiểm tra…' : 'Kiểm tra lại màn hình'}</button>}
            {security.error && <p role="alert" className="text-red-600 mb-3">{security.error}</p>}
            <button
              onClick={handleResume}
              className="w-full py-4 bg-blue-600 text-white rounded font-black text-lg hover:bg-blue-700"
            >
              TIẾP TỤC LÀM BÀI
            </button>
            {timeLeft <= 0 && <button disabled={submitting} onClick={processSubmit} className="mt-4 underline">{submitting ? 'Đang nộp bài…' : 'Nộp bài đã hết giờ'}</button>}

          </div>
        </div>
      )}

      {monitored && <div className="exam-cover" aria-hidden="true"><p>Nội dung bài thi đang được che.</p></div>}
      <ExamImageAccess.Provider value={imageWriter}>
      <div ref={examContentRef} className={monitored ? 'strict-exam-content notranslate' : 'contents'} translate={monitored ? 'no' : undefined} hidden={hidePaper} inert={hidePaper || turning}>
      {monitored && watermark && <ExamWatermark base={watermark}
        subject={exam.delivery ? (paper ? 'Trang ' + (exam.delivery.index + 1) : 'Câu ' + (exam.delivery.index + 1)) : ''}/>}
      {/* ── STICKY HEADER ── */}
      <header className="shrink-0 bg-white border-b border-gray-200 z-50 pt-[env(safe-area-inset-top)]">
        <div className="flex flex-wrap items-center justify-between px-2 sm:px-4 py-2 gap-2 sm:gap-3">
          {/* Left: back */}
          <button
            onClick={() => setShowConfirmExit(true)}
            className="flex items-center gap-1.5 text-gray-500 hover:text-gray-900 text-sm font-medium shrink-0"
          >
             <span>Quay lại</span>
          </button>

          <button type="button" className="lg:hidden text-action" onClick={() => setIsGridOpen(true)}>
            Danh sách câu
          </button>
          {/* Center: student name */}
          <p className="hidden md:block text-sm font-semibold text-gray-800 truncate">
            Thí sinh: <span className="text-blue-700">{studentManualName}</span>
          </p>

          {/* Right: timer + zoom + submit */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 ml-auto">
            {cheatCount > 0 && (
              <span className="px-2 py-1 bg-red-50 border border-red-200 rounded text-[11px] font-bold text-red-600 flex items-center gap-1">
                {cheatCount} sự kiện
              </span>
            )}
            {/* Timer */}
            <div className={`flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded border font-mono font-bold text-xs sm:text-sm ${
              isTimeLow ? "bg-red-50 border-red-200 text-red-600 " : "bg-gray-50 border-gray-200 text-gray-700"
            }`}>

              {formatTime(timeLeft)}
            </div>
            {/* Zoom */}
            <div className="hidden sm:flex items-center gap-1">
              <button onClick={() => setFontSize((p) => Math.min(p + 1, 20))} className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded text-action" title="Phóng to">
                Phóng to
              </button>
              <button onClick={() => setFontSize((p) => Math.max(p - 1, 12))} className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded text-action" title="Thu nhỏ">
                Thu nhỏ
              </button>
            </div>
            {/* Nộp bài */}
            <button
              onClick={handleSubmitExam}
              className="flex items-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs sm:text-sm rounded"
            >
               <span>Nộp bài</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── BODY: 2-column ── */}
      <div className={paper ? 'original-layout' : 'flex-1 flex overflow-hidden'}>
        {paper && <OriginalPaper paper={paper} page={paperPage} onPage={changePaperPage}/>}
        <div ref={scrollRef} className={paper ? 'original-sheet' : 'flex-1 overflow-y-auto bg-gray-100/50'}>
          {paper && <h2 className="text-sm font-bold px-4 pt-3">Phiếu trả lời</h2>}
          <div className={paper ? '' : 'exam-paper max-w-4xl mx-auto min-h-full bg-white  border-x border-gray-200 py-10'}>
            {exam.questions.map((question, qi) => {
              if (paper && exam.delivery && paper.starts[qi] !== paperPage) return null;
              if (qi < visibleStart || qi >= visibleEnd) return null; // other pages are not mounted
              return (
                <ExamQuestion key={qi} {...{question,qi,exam,paper,fontSize}} {...handlers} answer={userAnswers[qi]}
                  locked={lockedMains.has(qi)} checkOf={question.check ? mainNumber(exam.questions, qi) : null} guarded={monitored}
                  flagged={flaggedQuestions.has(qi)} onToggleFlag={toggleFlag}/>
              );
            })}

            {paged && (
              <nav className="exam-pager" aria-label="Chuyển trang câu hỏi">
                <button type="button" onClick={goPrev} disabled={!flow.allowBack || page === 0} className="pager-btn" title={flow.allowBack ? 'Trang trước (←)' : 'Không thể quay lại câu trước'}>
                   <span>Trước</span>
                </button>
                <div className="pager-status" role="status" aria-live="polite">
                  <strong>{flow.mode === 'single' ? `Câu ${page + 1}/${totalQuestions}` : `Trang ${page + 1}/${flow.totalPages}`}</strong>
                  <span>{flow.mode === 'single' ? `Đã trả lời ${answeredCount}/${totalQuestions}` : `Câu ${visibleStart + 1}–${visibleEnd}`}{!flow.allowBack && ' · không quay lại'}</span>
                </div>
                {isLastPage ? (
                  <button type="button" onClick={handleSubmitExam} className="pager-btn pager-primary"> <span>Nộp bài</span></button>
                ) : (
                  <button type="button" onClick={goNext} className="pager-btn pager-primary" title="Trang sau (→)"><span>Tiếp</span> </button>
                )}
              </nav>
            )}
          </div>
        </div>

        {/* RIGHT: Fixed sidebar navigation */}
        <aside className="hidden lg:block shrink-0 w-[260px] bg-white border-l border-gray-200 overflow-y-auto">
          <div className="p-4">
            <h3 className="text-sm font-bold text-gray-900 mb-4">Danh sách câu hỏi</h3>

            {/* Grid 5 columns */}
            <QuestionGrid questions={exam.questions} userAnswers={userAnswers} flagged={flaggedQuestions} flow={flow} page={page} onPick={pickQuestion}/>

            {/* Legend */}
            <div className="mt-5 pt-4 border-t border-gray-100 space-y-2">
              <div className="flex items-center gap-2 text-xs text-gray-500">
                Đã trả lời ({answeredCount})
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                Chưa trả lời ({totalQ - answeredCount})
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <span className="relative w-4 h-4 rounded-xs border border-gray-300" aria-hidden="true"><span className="flag-corner" /></span>
                Đánh cờ ({flaggedQuestions.size})
              </div>
            </div>

            {/* Progress */}
            <div className="mt-4">
              <div className="flex justify-between text-xs text-gray-400 font-medium mb-1">
                <span>Tiến độ</span>
                <span>{totalQ > 0 ? Math.round((answeredCount / totalQ) * 100) : 0}%</span>
              </div>

            </div>

          </div>
        </aside>

        {isGridOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/40 lg:hidden"
            onClick={() => setIsGridOpen(false)}
          />
        )}

        {/* Mobile Drawer Panel */}
        <div
          className={`fixed top-0 right-0 bottom-0 z-50 w-[280px] bg-white  border-l border-gray-200 transform   ease-in-out lg:hidden flex flex-col ${
            isGridOpen ? "translate-x-0" : "translate-x-full"
          }`}
        >
          {/* Header with close button */}
          <div className="flex items-center justify-between p-4 border-b border-gray-100 shrink-0">
            <h3 className="text-sm font-bold text-gray-900">Danh sách câu hỏi</h3>
            <button
              onClick={() => setIsGridOpen(false)}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded text-action"
            >
              Đóng
            </button>
          </div>

          {/* Content (Grid) */}
          <div className="flex-1 overflow-y-auto p-4">
            {isGridOpen && <QuestionGrid questions={exam.questions} userAnswers={userAnswers} flagged={flaggedQuestions} flow={flow} page={page} onPick={pickFromDrawer}/>}

            {/* Legend */}
            <div className="mt-5 pt-4 border-t border-gray-100 space-y-2">
              <div className="flex items-center gap-2 text-xs text-gray-500">
                Đã trả lời ({answeredCount})
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                Chưa trả lời ({totalQ - answeredCount})
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <span className="relative w-4 h-4 rounded-xs border border-gray-300" aria-hidden="true"><span className="flag-corner" /></span>
                Đánh cờ ({flaggedQuestions.size})
              </div>
            </div>

            {/* Progress */}
            <div className="mt-4">
              <div className="flex justify-between text-xs text-gray-400 font-medium mb-1">
                <span>Tiến độ</span>
                <span>{totalQ > 0 ? Math.round((answeredCount / totalQ) * 100) : 0}%</span>
              </div>
              <div className="h-1.5 bg-gray-100 rounded overflow-hidden">
                <div
                  className="h-full bg-blue-600 rounded"
                  style={{ width: `${totalQ > 0 ? (answeredCount / totalQ) * 100 : 0}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Confirm leaving a page when going back is disabled */}
      {showConfirmNext && (
        <div className="fixed inset-0 z-[10000] bg-gray-900/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-next-title">
          <div className="bg-white rounded p-6 max-w-sm w-full text-center">
            <h3 id="confirm-next-title" className="text-xl font-bold text-gray-900 mb-2">Sang {flow.mode === 'single' ? 'câu' : 'trang'} tiếp theo?</h3>
            <p className="text-sm text-gray-500 mb-2">Đề thi này <b>không cho phép quay lại</b>. Sau khi chuyển, bạn không thể xem hay sửa {flow.mode === 'single' ? 'câu' : 'các câu'} vừa làm.</p>
            {unansweredOnPage() > 0 && <p className="text-sm text-red-600 font-semibold mb-2" role="alert">Còn {unansweredOnPage()} câu chưa trả lời ở {flow.mode === 'single' ? 'câu này' : 'trang này'}.</p>}
            <div className="flex gap-3 mt-4">
              <button onClick={() => setShowConfirmNext(false)} className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded">Ở lại</button>
              <button onClick={confirmNext} autoFocus className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded">Tiếp tục</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Submit Modal */}
      {showConfirmSubmit && (
        <div className="fixed inset-0 z-[10000] bg-gray-900/80 flex items-center justify-center p-4">
          <div className="bg-white rounded p-6 max-w-sm w-full text-center">
            <h3 className="text-xl font-bold text-gray-900 mb-2">Nộp bài thi?</h3>
            <p className="text-sm text-gray-500 mb-6">Bạn có chắc chắn muốn nộp bài thi ngay bây giờ?</p>
            <div className="flex gap-3">
              <button onClick={() => setShowConfirmSubmit(false)} className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded">Hủy</button>
              <button onClick={processSubmit} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded">Nộp bài</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Exit Modal */}
      {showConfirmExit && (
        <div className="fixed inset-0 z-[10000] bg-gray-900/80 flex items-center justify-center p-4">
          <div className="bg-white rounded p-6 max-w-sm w-full text-center">
            <h3 className="text-xl font-bold text-gray-900 mb-2">Thoát bài thi?</h3>
            <p className="text-sm text-gray-500 mb-6">Bài làm được lưu trên trình duyệt này. Bạn có thể mở lại từ mục “Bài thi đang làm chưa xong”. Thời gian vẫn tiếp tục chạy khi thoát.</p>
            <div className="flex gap-3">
              <button onClick={() => setShowConfirmExit(false)} className="flex-1 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded">Hủy</button>
              <button disabled={leaving || submitting} onClick={async () => {
                if (leaving || submitting) return;
                if (!saveProgressRef.current?.()) {
                  setShowConfirmExit(false);
                  return;
                }
                setLeaving(true);
                try {
                  const saved=await send(saveAnswers, { pageId:pageIdRef.current, fromPage, leave:true, attemptId: attemptIdRef.current, answers: userAnswers, revision: ++revisionRef.current, page, maxPage, cheatCount, violations: violationsRef.current, ...behaviorPayload() });
                  if(!saved.saved)throw Error('Chưa lưu được phiên bản mới nhất.');
                  isSubmittingRef.current = true;
                  navigate("/student");
                  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                } catch (error) {
                  sessionError(error);
                  if (error.code === 'functions/failed-precondition') await processSubmit();
                  else {
                    setStorageWarning('Chưa lưu được câu trả lời lên máy chủ. Hãy kiểm tra kết nối và thử lưu lại trước khi thoát.');
                    setShowConfirmExit(false);
                  }
                } finally { setLeaving(false); }
              }} className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded">{leaving ? 'Đang lưu…' : 'Lưu và thoát'}</button>
            </div>
          </div>
        </div>
      )}
      </div>
      </ExamImageAccess.Provider>
    </div>
  );
}
