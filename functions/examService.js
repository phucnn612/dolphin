import { monitored, startIndex, nextIndex, answersToSave, examForStudent, pageCount, revealedChecks } from './strictDelivery.js';
import { mediaService, attachMedia, sweepMedia, releaseMedia } from './examMedia.js';
import { documentService } from './documentService.js';
import { sharedExams } from './sharedExams.js';
import { rosterResolver } from './roster.js';
import { identify, alignKeys, keyManager } from './keyManager.js';
import { sheetQuestions } from './questionTypes.js';
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { ExamError, id, fail, pick, examInfo, publicQuestions, passwordHash, validateQuestions, validateVariants, validateChecks, validatePaper, attemptQuestions, gradeExam, millis, reviewAllowed, authorizeStart, mergeViolations } from './policy.js';
import { SESSION, CHECKS } from './monitorConfig.js';
import { isCheck, deliveredCount, checkResults, finalization } from './checks.js';
import { sanitizeBehavior, sanitizeEnv, mergeBehavior, detectGap, appendTimeline, violationEntries, alertDocument, attemptRisk, integrityReport, sweepIntegrity } from './integrity.js';

// One active writer per monitored attempt. Firestore serializes competing claims.
// The page identity is not an authentication credential. Ownership is checked separately.
const LEASE_MS = SESSION.leaseMs;
// What a teacher's list of exams shows. The questions of every exam would be megabytes.
const LISTED = ['title', 'duration', 'questionCount', 'createdAt', 'accessType', 'allowedUsers', 'reviewSettings', 'securityLevel', 'isAntiCheat', 'allowMobile', 'hasPassword', 'publicAt'];
// Short, stable lookup label within one exam. Not an authorization token.
const traceCode = attemptId => createHash('sha256').update('dolphin:mark:' + attemptId).digest('hex').slice(0, 12).toUpperCase();
// Exams or papers in one call: a page that shows many of them must not use up the caller's rate limit.
const SETTINGS_PER_CALL = 100, RECALCULATED_PER_CALL = 25;
const listOfIds = (list, max) => {
  if (!Array.isArray(list) || !list.length || list.length > max) fail('invalid-argument', 'Danh sách mã không hợp lệ.');
  return [...new Set(list.map(id))];
};
const NOTABLE = new Set(['v', 'gap', 'takeover']);

/** What a claim did, for the server's own record: first open, same window, return after leaving, or another window. */
function openingEvent(attempt, pageId, time) {
  if (!attempt.sessionVersion) return { k: 'open', rx: time, s: 1 };
  if (attempt.activePage === pageId) return { k: 'resume', rx: time, s: attempt.sessionVersion };
  const s = attempt.sessionVersion + 1;
  if (!attempt.activePage) return { k: 'reopen', rx: time, s };
  const since = Number.isFinite(attempt.lastSeen) ? attempt.lastSeen : attempt.pageUntil - LEASE_MS;
  return { k: 'takeover', rx: time, s, ms: Math.max(0, time - since) };
}
const sessionKey = pageId => createHash('sha256').update(String(pageId)).digest('hex').slice(0, 12);
// Teachers may change supervision between visits. Keep the paper and original deadline.
function withCurrentSecurity(attempt, exam) {
  const settings = {
    securityLevel: exam.securityLevel ?? (exam.isAntiCheat ? 'strict' : 'off'),
    isAntiCheat: monitored(exam),
    allowMobile: exam.allowMobile === true || exam.securityLevel === 'mobile',
  };
  return { ...attempt, exam: { ...attempt.exam, ...settings } };
}

function claim(attempt, input, time, opening = false) {
  if (!monitored(attempt.exam)) {
    if (!opening && input.pageId && attempt.sessionVersion)
      fail('session-conflict', 'Chế độ thi đã thay đổi. Vui lòng mở lại bài thi.');
    return {};
  }
  const pageId = input.pageId;
  if (typeof pageId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(pageId))
    fail('failed-precondition', 'Vui lòng tải lại trang để dùng phiên bản thi mới.');
  if (attempt.activePage && attempt.activePage !== pageId && (!opening || attempt.pageUntil > time))
    fail('session-conflict', 'Lượt thi đang mở ở cửa sổ hoặc thiết bị khác. Hãy lưu và thoát ở đó hoặc chờ 45 giây sau khi đóng rồi thử lại.');
  if (!opening && attempt.activePage !== pageId)
    fail('session-conflict', 'Phiên đã kết thúc. Hãy mở lại bài thi.');
  const lease = { activePage: pageId, pageUntil: time + LEASE_MS };
  if (opening && attempt.activePage !== pageId) {
    // Only the immediately preceding writer can have pending local edits.
    lease.sessionVersion = (attempt.sessionVersion || 0) + 1;
    if (attempt.activePage) lease.recoveries = (attempt.recoveries || 0) + 1;
  }
  return lease;
}

export function createExamService(db, now = Date.now) {
  const ref = (collection, key) => db.collection(collection).doc(id(key));
  const stateId = (uid, examId) => createHash('sha256').update(JSON.stringify([uid, examId])).digest('hex');
  const requireDoc = snapshot => { if (!snapshot.exists) fail('not-found', 'Không tìm thấy dữ liệu.'); return snapshot.data(); };
  const owner = (exam, uid) => { if (exam.teacherId !== uid) fail('permission-denied', 'Bạn không phụ trách đề thi này.'); };
  /**
   * Monitoring fields for one request on a monitored attempt: new violations and server events
   * join the timeline, the browser's aggregates are merged and the teacher's live alert is
   * refreshed when something changed. The alert is one small, teacher-only document per attempt:
   * never answers, keys, raw input, page identifiers or conclusions about the student.
   */
  const monitor = (tx, r, attempt, input, time, { violations, events = [], status = 'active', gaps = true, position = attempt.deliveryIndex }) => {
    if (!monitored(attempt.exam)) return { fields: {}, risk: null, next: attempt };
    const gap = gaps ? detectGap(attempt, time, input.pause) : null;
    const questionAt = q => (Number.isInteger(q) && q >= 0 && q < pageCount(attempt) ? q
      : Number.isInteger(attempt.deliveryIndex) ? attempt.deliveryIndex : null);
    const entries = [...(gap ? [gap] : []), ...events.filter(e => e.k !== 'submit'),
      ...violationEntries(attempt.violations || [], violations, input.violations, time, questionAt), ...events.filter(e => e.k === 'submit')];
    // Reload keeps the writer lease, but the new document's counters restart at zero.
    const epoch = (attempt.behaviorEpoch || 0) + (events.some(e => e.k === 'resume') ? 1 : 0);
    const behavior = typeof input.pageId === 'string'
      ? mergeBehavior(attempt.behavior, sessionKey(epoch ? input.pageId + ':' + epoch : input.pageId), sanitizeBehavior(input.behavior, pageCount(attempt)))
      : attempt.behavior || null;
    const next = { ...attempt, violations, ...appendTimeline(attempt, entries), behavior,
      traceCode: traceCode(r.id), currentIndex: position,
      lastSeen: events.some(event => event.auto) ? attempt.lastSeen ?? null : time };
    const risk = attemptRisk(next);
    const notable = entries.some(e => NOTABLE.has(e.k));
    // Duration and the final reason can arrive on a later heartbeat. Refresh
    // the existing event without appending a second incident or changing rx.
    const completed = violations.some((v, i) => {
      const old = attempt.violations?.[i];
      return old && (v.awayMs !== old.awayMs || v.code !== old.code);
    });
    const elapsed = time - (attempt.presenceAt ?? 0);
    const changedPosition = position !== attempt.presenceIndex && elapsed >= SESSION.positionMs;
    const write = notable || completed || risk.level !== (attempt.alertLevel || 0) ||
      events.length > 0 || attempt.presenceAt == null || elapsed >= SESSION.presenceMs || changedPosition;
    if (write) {
      const alert = ref('exams/' + id(attempt.examId) + '/alerts', r.id);
      const summary = alertDocument(next, r.id, { risk, now: time, status });
      if (events.length || notable || completed || attempt.presenceAt == null || risk.level !== attempt.alertLevel) {
        tx.set(alert, summary, { merge: true });
      } else {
        // A heartbeat must never reset a review mark or the last incident's time.
        tx.update(alert, pick(summary, ['lastSeen', 'currentNumber', 'currentKind', 'updatedAt']));
      }
    }
    return {
      risk, next,
      fields: { timeline: next.timeline, timelineDropped: next.timelineDropped, lastSeen: next.lastSeen, behavior, behaviorEpoch: epoch,
        ...(write && { presenceAt: time, presenceIndex: position ?? null }),
        alertLevel: risk.level, alerted: !!attempt.alerted || notable },
    };
  };
  const publicAttempt = (attempt, attemptId) => ({
    attemptId, deadline: attempt.deadline, serverNow: now(), userAnswers: attempt.answers,
    cheatCount: attempt.cheatCount || 0, violations: attempt.violations || [], page: attempt.page || 0, maxPage: attempt.maxPage || 0,
    revision: attempt.revision || 0, ...finalization(attempt),
    ...(attempt.sessionVersion && { sessionVersion: attempt.sessionVersion }),
    studentName: attempt.studentName, attemptNumber: attempt.attemptNumber,
    ...(monitored(attempt.exam) && {
      watermark: (attempt.shortId && attempt.shortId !== 'N/A' ? String(attempt.shortId).slice(0, 20) : 'HS-' + attempt.studentId.slice(-6)) + ' · ' + traceCode(attemptId),
      traceCode: traceCode(attemptId),
    }),
    exam: examForStudent(attempt),
  });
  /** Grade `answers` and record the submission; the attempt is closed in the same transaction. */
  const recordSubmission = async (tx, r, attempt, { answers, violations, cheatCount, autoSubmitted = false, input = {}, time = now() }) => {
    if (attempt.questions[0]?.sourceId !== undefined) {
      const master = requireDoc(await tx.get(ref('examSecrets',attempt.examId)));
      if (master.keyVersion) attempt.questions = alignKeys(attempt.questions,master.questions);
    }
    const { score, correct, gradable } = gradeExam(attempt.questions, answers);
    const result = { submissionId: r.id, score, correctCount: correct, gradable, expired: time > attempt.deadline, ...(autoSubmitted && { autoSubmitted }) };
    let monitoring = {};
    const checks = attempt.questions.some(isCheck) ? checkResults(attempt.questions, answers) : null;
    if (monitored(attempt.exam)) {
      const events = [];
      // Nobody came back before the deadline: the silence up to the deadline is a gap.
      if (autoSubmitted && attempt.activePage && Number.isFinite(attempt.lastSeen) && attempt.deadline - attempt.lastSeen > SESSION.gapMs)
        events.push({ k: 'gap', rx: attempt.deadline, ms: attempt.deadline - attempt.lastSeen, cause: 'unknown' });
      events.push({ k: 'submit', rx: time, ...(autoSubmitted && { auto: true }) });
      const { fields, risk, next } = monitor(tx, r, attempt, input, time, { violations, events, status: 'submitted', gaps: !autoSubmitted });
      tx.set(ref('integrityReports', r.id), integrityReport(next, r.id, { risk, now: time, checks }));
      // The report now holds the record; the attempt keeps no monitoring detail.
      monitoring = { ...fields, behavior: null, timeline: null };
    } else if (checks) {
      // Without monitoring the teacher-only report carries the understanding checks alone.
      tx.set(ref('integrityReports', r.id), integrityReport(attempt, r.id, { risk: { level: 0, score: 0, reasons: [] }, now: time, checks }));
    }
    tx.set(ref('submissions', r.id), { schemaVersion: 2, examId: attempt.examId, teacherId: attempt.teacherId, examTitle: attempt.exam.title,
      studentId: attempt.studentId, studentName: attempt.studentName, shortId: attempt.shortId, attemptNumber: attempt.attemptNumber,
      score, correctCount: correct, totalQuestions: attempt.questions.filter(q => !isCheck(q)).length, cheatCount, violations,
      ...(attempt.recoveries && { recoveries: attempt.recoveries }),
      submittedAt: new Date(time), securityLevel: attempt.exam.securityLevel || 'off', ...(autoSubmitted && { autoSubmitted }) });
    tx.set(ref('submissionSecrets', r.id), { teacherId: attempt.teacherId, ...(attempt.exam.originalPaper && { originalPaper: attempt.exam.originalPaper }),
      ...(attempt.variant && { variant: attempt.variant }), questions: attempt.questions, answers, mathDictionary: attempt.mathDictionary });
    tx.update(r, { status: 'submitted', answers, result, violations, cheatCount, ...monitoring });
    return result;
  };
  /** Time ran out and nobody submitted: submit the answers saved on the server. Null when still open or already submitted. */
  const closeIfExpired = attemptId => db.runTransaction(async tx => {
    const r = ref('attempts', attemptId), snap = await tx.get(r);
    const attempt = snap.exists ? snap.data() : null;
    if (attempt?.status !== 'active' || now() <= attempt.deadline) return null;
    const result = await recordSubmission(tx, r, attempt, {
      answers: attempt.answers || {}, violations: attempt.violations || [], cheatCount: attempt.cheatCount || 0, autoSubmitted: true,
    });
    return { ...result, examId: attempt.examId };
  });
  const resolveRoster = rosterResolver(db);
  return {
    ...mediaService(db,now,stateId),
    ...documentService(db,now),
    ...sharedExams(db,now),
    manageKeys: keyManager(db,ref,now),
    async checkMaintenance() {
      const config = (await db.collection('securityConfig').doc('exams').get()).data();
      if (config?.maintenance) fail('unavailable', 'Bài thi đang được bảo trì. Vui lòng thử lại sau.');
    },
    async rateLimit(uid,media='') {
      const key = createHash('sha256').update(media ? media+':'+uid : uid).digest('hex');
      const r = ref('apiLimits', key), limit = media ? 600 : 120;
      const check = old => {
        const sameWindow = old && now() - old.windowStart < 60000;
        if (sameWindow && old.count >= limit) fail('resource-exhausted', 'Bạn thao tác quá nhanh. Vui lòng thử lại sau một phút.');
        return sameWindow;
      };
      // A page makes several calls at once. Transactions on the one counter would make them wait for
      // each other and retry, so it is an atomic add: a few calls may slip past the limit.
      if (check((await r.get()).data())) await r.update({ count: FieldValue.increment(1) });
      else await r.set({ windowStart: now(), count: 1 });
    },
    async publishExam(uid, input) {
      validateQuestions(input.questions);
      validateVariants(input.questions);
      const checksPerMain = input.checksPerMain ?? 0;
      validateChecks(input.questions, input.verifyUnderstanding === true, checksPerMain);
      const originalPaper = validatePaper(input);
      if (originalPaper && input.questions.some(q => q.params !== undefined || q.check))
        fail('invalid-argument', 'Đề nguyên bản không hỗ trợ câu tham số hoặc câu xác minh.');
      const questions = identify(originalPaper ? sheetQuestions(input.questions,originalPaper) : input.questions);
      if (!String(input.title || '').trim() || !Number.isFinite(input.duration) || input.duration <= 0 || input.duration > 1440) fail('invalid-argument', 'Tên đề hoặc thời lượng không hợp lệ.');
      if (!Number.isInteger(input.attemptLimit) || input.attemptLimit < 0) fail('invalid-argument', 'Giới hạn lượt thi không hợp lệ.');
      for (const key of ['startDate', 'endDate']) if (input[key] && !Number.isFinite(millis(input[key]))) fail('invalid-argument', 'Ngày mở/đóng đề không hợp lệ.');
      if (millis(input.startDate) && millis(input.endDate) && millis(input.endDate) <= millis(input.startDate)) fail('invalid-argument', 'Ngày đóng phải sau ngày mở đề.');
      if (!['always', 'never', 'after_time'].includes(input.reviewSettings?.mode) || (input.reviewSettings.mode === 'after_time' && !millis(input.reviewSettings.time))) fail('invalid-argument', 'Thời điểm xem lại không hợp lệ.');
      const r = db.collection('exams').doc(), batch = db.batch();
      const metadata = pick(input, ['title', 'duration', 'startDate', 'endDate', 'securityLevel', 'isAntiCheat', 'allowMobile', 'shuffleQuestions', 'shuffleOptions', 'attemptLimit', 'examFlow', 'accessType', 'allowedUsers', 'reviewSettings']);
      // Both options change what students receive only when the teacher turned them on.
      metadata.personalVariants = input.personalVariants === true;
      metadata.verifyUnderstanding = input.verifyUnderstanding === true;
      if (metadata.verifyUnderstanding && checksPerMain) metadata.checksPerMain = checksPerMain;
      metadata.allowedUsers = input.accessType === 'restricted' ? await resolveRoster(input.allowedUsers) : [];
      // Cấp 1 ('normal') no longer exists: a page still open from before stores it as off.
      if (metadata.securityLevel === 'normal') metadata.securityLevel = 'off';
      // The phone switch only exists under Cấp 2; any other level stores it as off.
      metadata.allowMobile = metadata.securityLevel === 'strict' && metadata.allowMobile === true;
      const profile = requireDoc(await ref('users', uid).get());
      await attachMedia(db,batch,uid,r.id,questions,originalPaper,now);
      batch.set(r, { ...metadata, teacherId: uid, teacherName: profile.displayName || 'Giáo viên', schemaVersion: 2,
        hasOriginalPaper: !!originalPaper, questionCount: deliveredCount(input.questions, input.verifyUnderstanding === true, checksPerMain), questions: publicQuestions(questions), hasPassword: !!input.password, createdAt: new Date(now()), archived: false });
      batch.set(ref('examSecrets', r.id), { teacherId: uid, ...(originalPaper && { originalPaper }), questions, mathDictionary: originalPaper ? {} : input.mathDictionary || {}, passwordHash: passwordHash(input.password), imageDeleteUrls: input.imageDeleteUrls || [] });
      await batch.commit();
      if(db.getAll) await sweepMedia(db,now).catch(()=>{}); // best effort, publication already committed
      return { examId: r.id };
    },
    async getExamInfo(uid, { examId }) {
      const exam = requireDoc(await ref('exams', examId).get());
      if (exam.archived) fail('not-found', 'Đề thi đã được gỡ.');
      if (exam.schemaVersion !== 2) fail('failed-precondition', 'Đề thi đang được chuyển sang hệ thống bảo mật mới.');
      const state = (await ref('attemptStates', stateId(uid, examId)).get()).data();
      let activeAttempt = null, autoSubmitted = null;
      if (state?.activeId) {
        const closed = await closeIfExpired(state.activeId);
        if (closed) autoSubmitted = pick(closed, ['submissionId', 'score', 'correctCount', 'gradable']);
        const snap = closed ? null : await ref('attempts', state.activeId).get();
        if (snap?.exists && snap.data().status === 'active') {
          const active = withCurrentSecurity(snap.data(), exam);
          activeAttempt = monitored(active.exam)
            ? { attemptId: snap.id, studentName: active.studentName, deadline: active.deadline,
                exam: pick(active.exam, ['securityLevel', 'isAntiCheat', 'allowMobile']) }
            : publicAttempt(active, snap.id);
        }
      }
      return { ...examInfo(exam), hasOriginalPaper: !!exam.hasOriginalPaper || !!exam.questions?.[0]?.content?.startsWith('Câu gốc '), submissionCount: state?.count || 0, activeAttempt, autoSubmitted };
    },
    /** What the student's history shows of each exam. null: removed by the teacher. Left out: not converted yet. */
    async getExamSettings(uid, { examIds } = {}) {
      const ids = listOfIds(examIds, SETTINGS_PER_CALL);
      const found = await db.getAll(...ids.map(key => ref('exams', key)), { fieldMask: ['archived', 'schemaVersion', 'attemptLimit', 'reviewSettings'] });
      const settings = {};
      ids.forEach((key, i) => {
        const exam = found[i].exists ? found[i].data() : null;
        if (!exam || exam.archived) settings[key] = null;
        else if (exam.schemaVersion === 2) settings[key] = pick(exam, ['attemptLimit', 'reviewSettings']);
      });
      return { settings };
    },
    async startAttempt(uid, input) {
      const examRef = ref('exams', input.examId), stateRef = ref('attemptStates', stateId(uid, input.examId));
      const newRef = db.collection('attempts').doc();
      return db.runTransaction(async tx => {
        const [examSnap, secretSnap, profileSnap, stateSnap] = await Promise.all([tx.get(examRef), tx.get(ref('examSecrets', input.examId)), tx.get(ref('users', uid)), tx.get(stateRef)]);
        const exam = requireDoc(examSnap), secrets = requireDoc(secretSnap), profile = requireDoc(profileSnap), state = stateSnap.data() || { count: 0 };
        if (exam.schemaVersion !== 2 || exam.archived) fail('failed-precondition', 'Đề thi chưa sẵn sàng.');
        if (state.activeId) {
          const existing = await tx.get(ref('attempts', state.activeId));
          if (existing.exists && existing.data().status === 'active') {
            const previous = existing.data();
            const active = withCurrentSecurity(previous, exam);
            if (monitored(active.exam)) {
              const time = now();
              if (time > active.deadline) fail('failed-precondition', 'Lượt thi đã hết giờ. Hãy tải lại trang.');
              const index = startIndex(active);
              const event = openingEvent(active, input.pageId, time);
              const lease = { ...claim(active, input, time, true), deliveryIndex: index, page: index };
              const env = sanitizeEnv(input.env);
              // A change of window is its own event; the silence before it is not a separate gap.
              const { fields } = monitor(tx, ref('attempts', existing.id), { ...active, ...lease, ...(env && { env }) }, { pageId: input.pageId }, time,
                { violations: active.violations || [], events: [event], gaps: event.k === 'resume' });
              tx.update(ref('attempts', existing.id), { ...lease, exam: active.exam, ...fields, ...(env && { env }) });
              Object.assign(active, lease);
            } else if (monitored(previous.exam)) {
              if (previous.presenceAt != null) tx.update(ref('exams/' + id(active.examId) + '/alerts', existing.id),
                { status: 'stopped', updatedAt: new Date(now()) });
              tx.update(ref('attempts', existing.id), { activePage: null, pageUntil: 0, deliveryIndex: null, exam: active.exam });
            }
            return publicAttempt(active, existing.id);
          }
        }
        authorizeStart(exam, secrets, uid, input, now());
        if (exam.attemptLimit > 0 && state.count >= exam.attemptLimit) fail('resource-exhausted', 'Đã hết lượt làm bài.');
        validateQuestions(secrets.questions);
        const startedAt = now(), end = millis(exam.endDate);
        const questions = attemptQuestions(exam, secrets.questions, undefined, createHash('sha256').update(input.examId + ':' + newRef.id).digest('hex'));
        // Understanding checks add time instead of using the student's.
        const checkBonusMs = questions.filter(isCheck).length * CHECKS.bonusMs;
        const attempt = { examId: input.examId, studentId: uid, teacherId: exam.teacherId, studentName: String(input.studentName || profile.displayName || '').trim().slice(0, 200),
          shortId: profile.shortId || 'N/A', status: 'active', startedAt, deadline: Math.min(startedAt + exam.duration * 60000 + checkBonusMs, end || Infinity),
          attemptNumber: state.count + 1, exam: { ...examInfo(exam), ...(secrets.originalPaper && { originalPaper: secrets.originalPaper }) },
          questions, mathDictionary: secrets.mathDictionary || {}, answers: {}, revision: 0, ...(checkBonusMs && { checkBonusMs }) };
        if (attempt.questions.some(q => q.variant)) attempt.variant = { personal: exam.personalVariants === true, engine: 1 };
        Object.assign(attempt, claim(attempt, input, startedAt, true));
        if (monitored(attempt.exam)) {
          const env = sanitizeEnv(input.env);
          Object.assign(attempt, { deliveryIndex: 0, ...(env && { env }) });
          const { fields } = monitor(tx, newRef, attempt, {}, startedAt,
            { violations: [], events: [{ k: 'open', rx: startedAt, s: 1 }], gaps: false });
          Object.assign(attempt, fields);
        }
        tx.set(newRef, attempt);
        tx.set(stateRef, { count: state.count + 1, activeId: newRef.id });
        return publicAttempt(attempt, newRef.id);
      });
    },
    async saveAnswers(uid, input) {
      return db.runTransaction(async tx => {
        const r = ref('attempts', input.attemptId), attempt = requireDoc(await tx.get(r));
        const time = now();
        if (attempt.studentId !== uid) fail('permission-denied', 'Lượt thi không thuộc tài khoản này.');
        if (attempt.status !== 'active' || time > attempt.deadline) fail('failed-precondition', 'Lượt thi đã nộp hoặc hết giờ.');
        const lease = claim(attempt, input, time);
        if (input.heartbeat === true && monitored(attempt.exam)) {
          // Duplicate or late heartbeats are harmless: entries are appended once and aggregates only grow.
          const violations = mergeViolations(attempt.violations, input.violations);
          const { fields } = monitor(tx, r, attempt, input, time, { violations });
          tx.update(r, { ...lease, ...fields, violations, cheatCount: Math.max(attempt.cheatCount || 0, violations.length) });
          return { alive: true };
        }
        const strict = monitored(attempt.exam);
        const moving = strict && input.nextPage !== undefined;
        if (strict && !Number.isInteger(attempt.deliveryIndex))
          fail('failed-precondition', 'Vui lòng tải lại để nhận trang đề hiện tại.');
        if (strict && input.fromPage !== attempt.deliveryIndex) {
          // A lost response must not skip another page when the student retries.
          if (moving && input.nextPage === attempt.deliveryIndex) {
            const violations = mergeViolations(attempt.violations, input.violations);
            const { fields } = monitor(tx, r, attempt, input, time, { violations });
            tx.update(r, { ...lease, ...fields, violations });
            return { saved: true, revision: attempt.revision, ...finalization(attempt), exam: examForStudent(attempt), userAnswers: attempt.answers };
          }
          fail('failed-precondition', 'Trang đề đã thay đổi. Vui lòng mở lại bài.');
        }
        const answers = answersToSave(attempt, input);
        if (!Number.isSafeInteger(input.revision) || input.revision <= (attempt.revision || 0)) return { saved: false, revision: attempt.revision || 0 };
        const total = attempt.questions.length;
        const page = strict
          ? moving ? nextIndex(attempt, input.nextPage) : attempt.deliveryIndex
          : Math.max(0, Math.min(total - 1, Number(input.page) || 0));
        const violations = mergeViolations(attempt.violations, input.violations);
        const frozen = finalization(attempt, answers);
        const leaving = input.leave === true && strict;
        const { fields } = monitor(tx, r, attempt, input, time, { violations, position: page, status: leaving ? 'paused' : 'active', events: leaving ? [{ k: 'leave', rx: time }] : [] });
        tx.update(r, { ...(leaving ? { activePage: null, pageUntil: 0 } : lease), ...fields,
          answers, ...frozen, revision: input.revision, savedAt: time, page, ...(moving && { deliveryIndex: page }),
          maxPage: strict ? Math.max(attempt.maxPage || 0, page) : Math.max(page, attempt.maxPage || 0, Math.min(total - 1, Number(input.maxPage) || 0)),
          violations, cheatCount: Math.max(attempt.cheatCount || 0, Math.min(10000, Number(input.cheatCount) || 0), violations.length) });
        return { saved: true, revision: input.revision, ...frozen,
          // The page is built from the answers just saved, so a check opens as soon as its main has an answer.
          ...(moving && { exam: examForStudent({ ...attempt, answers, ...frozen, deliveryIndex: page }), userAnswers: answers }),
          ...(!strict && revealedChecks({ ...attempt, answers, ...frozen }, input.pending)) };
      });
    },
    async submitAttempt(uid, input) {
      return db.runTransaction(async tx => {
        const r = ref('attempts', input.attemptId), attempt = requireDoc(await tx.get(r));
        if (attempt.studentId !== uid) fail('permission-denied', 'Lượt thi không thuộc tài khoản này.');
        if (attempt.status === 'submitted') return attempt.result;
        const time = now();
        claim(attempt,input,time);
        // Once expired, only answers received by the server before the deadline count.
        const inTime = time <= attempt.deadline;
        if (inTime && monitored(attempt.exam) && (!Number.isInteger(attempt.deliveryIndex) || input.fromPage !== attempt.deliveryIndex))
          fail('failed-precondition', 'Trang đề đã thay đổi. Vui lòng mở lại bài.');
        const answers = inTime ? answersToSave(attempt, input) : attempt.answers;
        // A leave just before submitting may not have reached saveAnswers yet.
        const violations = mergeViolations(attempt.violations, input.violations);
        const cheatCount = Math.max(attempt.cheatCount || 0, Math.min(10000, Number(input.cheatCount) || 0), violations.length);
        return recordSubmission(tx, r, attempt, { answers, violations, cheatCount, input, time });
      });
    },
    /**
     * Submit every attempt whose time ran out while nobody had the exam open, with the answers
     * the server saved. A student closes their own; a teacher those of one of their exams.
     */
    async finishExpiredAttempts(uid, { examId } = {}) {
      let attempts = db.collection('attempts').where('status', '==', 'active');
      if (examId) {
        owner(requireDoc(await ref('exams', examId).get()), uid);
        attempts = attempts.where('examId', '==', id(examId));
      } else attempts = attempts.where('studentId', '==', uid);
      const closed = [];
      for (const doc of (await attempts.limit(200).get()).docs) {
        if (!(doc.data().deadline < now())) continue;
        const result = await closeIfExpired(doc.id);
        if (result) closed.push({ attemptId: doc.id, examId: result.examId, score: result.score });
      }
      // Teachers open this page often enough to keep expired monitoring records bounded.
      if (examId) await sweepIntegrity(db, now()).catch(() => {});
      return { closed };
    },
    /**
     * The responsible teacher marks an attempt's monitoring record as reviewed. Nothing about
     * the attempt, its score or the account changes; a later event shows as new after review.
     */
    async reviewIntegrity(uid, { examId, attemptId }) {
      const examRef = ref('exams', examId);
      const alertRef = ref('exams/' + id(examId) + '/alerts', attemptId), reportRef = ref('integrityReports', attemptId);
      return db.runTransaction(async tx => {
        const [examSnap, alertSnap, reportSnap] = await Promise.all([tx.get(examRef), tx.get(alertRef), tx.get(reportRef)]);
        owner(requireDoc(examSnap), uid);
        if (!alertSnap.exists && !reportSnap.exists) fail('not-found', 'Không có nhật ký giám sát cho lượt thi này.');
        if (reportSnap.exists && (reportSnap.data().examId !== examId || reportSnap.data().teacherId !== uid))
          fail('permission-denied', 'Bạn không phụ trách lượt thi này.');
        const time = now();
        const mark = data => ({ reviewedAt: new Date(time), reviewedLevel: data.level || 0,
          reviewedTotal: data.logTotal ?? data.log?.length ?? 0 });
        if (alertSnap.exists) tx.update(alertRef, mark(alertSnap.data()));
        if (reportSnap.exists) tx.update(reportRef, mark(reportSnap.data()));
        return { reviewedAt: time };
      });
    },
    async getReview(uid, { submissionId }) {
      const sub = requireDoc(await ref('submissions', submissionId).get());
      if (sub.schemaVersion !== 2) fail('failed-precondition', 'Bài làm đang được chuyển sang hệ thống bảo mật mới.');
      if (sub.studentId !== uid && sub.teacherId !== uid) fail('permission-denied', 'Bạn không có quyền xem bài làm này.');
      const exam = requireDoc(await ref('exams', sub.examId).get());
      const summary = { ...pick(sub, ['schemaVersion', 'examId', 'teacherId', 'examTitle', 'studentId', 'studentName', 'shortId', 'attemptNumber', 'score', 'correctCount', 'totalQuestions', 'cheatCount', 'securityLevel']), submittedAt: millis(sub.submittedAt) };
      if (!reviewAllowed(exam, uid, now())) return { submission: summary, exam: examInfo(exam), locked: true };
      const secret = requireDoc(await ref('submissionSecrets', submissionId).get());
      const examSnapshot=secret.questions.map(question=>{
        const row={...question};
        delete row.sourceId;delete row.optionIds;delete row.choiceIds;
        return row;
      });
      return { submission: { ...summary, ...(secret.originalPaper && { originalPaper: secret.originalPaper }), examSnapshot, answers: secret.answers, mathDictionary: secret.mathDictionary }, exam: examInfo(exam), locked: false };
    },
    /** The caller's own exams, newest first, without their questions. */
    async listExams(uid, { limit } = {}) {
      const { docs } = await db.collection('exams').where('teacherId', '==', uid).where('archived', '==', false).select(...LISTED).get();
      const exams = docs.map(doc => ({ ...doc.data(), id: doc.id, createdAt: millis(doc.data().createdAt) || 0 })).sort((a, b) => b.createdAt - a.createdAt);
      const shown = Number.isInteger(limit) && limit > 0 ? exams.slice(0, limit) : exams;
      // Exams from before the count was stored: read only their questions.
      const uncounted = shown.filter(exam => exam.questionCount === undefined);
      if (uncounted.length) {
        const found = await db.getAll(...uncounted.map(exam => ref('exams', exam.id)), { fieldMask: ['questions'] });
        uncounted.forEach((exam, i) => { exam.questionCount = found[i].data()?.questions?.length || 0; });
      }
      return { exams: shown };
    },
    /** Someone to befriend: both the name and the ID must be known, and only these are returned. */
    async findUser(uid, { name, shortId } = {}) {
      const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
      if (!wanted || typeof shortId !== 'string' || !/^\d{1,10}$/.test(shortId)) fail('invalid-argument', 'Vui lòng nhập đúng họ tên và ID.');
      const { docs } = await db.collection('users').where('shortId', '==', shortId).get();
      const found = docs.find(doc => String(doc.data().displayName || '').trim().toLowerCase() === wanted);
      if (!found) fail('not-found', 'Không tìm thấy người có họ tên và ID này. Hãy kiểm tra lại.');
      return { uid: found.id, displayName: found.data().displayName, shortId };
    },
    async deleteExam(uid, { examId }) {
      await db.runTransaction(async tx => {
        const r = ref('exams', examId), exam = requireDoc(await tx.get(r)); owner(exam, uid);
        tx.update(r, { archived: true });
      });
      await releaseMedia(db, examId, now).catch(() => {}); // best effort, the exam is gone already
      return { deleted: true };
    },
    async updateExamSettings(uid, { examId, settings }) {
      const examRef = ref('exams', examId);
      owner(requireDoc(await examRef.get()), uid);
      if (!['public', 'restricted'].includes(settings?.accessType)) fail('invalid-argument', 'Chế độ truy cập không hợp lệ.');
      const allowedUsers = settings.accessType === 'restricted' ? await resolveRoster(settings.allowedUsers) : [];
      await db.runTransaction(async tx => {
        owner(requireDoc(await tx.get(examRef)), uid);
        tx.update(examRef, { accessType: settings.accessType, allowedUsers });
      });
      return { updated: true };
    },
    /** Several papers in one call. One that fails carries its message and does not stop the others. */
    async recalculateSubmissions(uid, { submissionIds, apply = false } = {}) {
      const ids = listOfIds(submissionIds, RECALCULATED_PER_CALL), results = [];
      for (let i = 0; i < ids.length; i += 5) results.push(...await Promise.all(ids.slice(i, i + 5).map(async submissionId => {
        try { return { submissionId, ...await this.recalculateSubmission(uid, { submissionId, apply }) }; }
        catch (error) { return { submissionId, error: error instanceof ExamError ? error.message : 'Chưa tính lại được bài này. Vui lòng thử lại.' }; }
      })));
      return { results };
    },
    async recalculateSubmission(uid, { submissionId, apply = false }) {
      const subRef = ref('submissions', submissionId);
      return db.runTransaction(async tx => {
        const sub = requireDoc(await tx.get(subRef));
        if (sub.teacherId !== uid) fail('permission-denied', 'Bạn không phụ trách bài làm này.');
        const secret = requireDoc(await tx.get(ref('submissionSecrets', submissionId)));
        const result = gradeExam(secret.questions, secret.answers);
        if (apply) tx.update(subRef, { score: result.score, correctCount: result.correct });
        return { score: result.score, correctCount: result.correct, hasMultiple: secret.questions.some(q => q.type === 'multiple') };
      });
    },
  };
}
