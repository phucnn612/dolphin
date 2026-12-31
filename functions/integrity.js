// Session integrity for monitored attempts: a server-recorded timeline, gaps in monitoring,
// per-question behaviour aggregates, the teacher's live alert and the final report.
// Everything here is written by the API only; clients can neither write nor rewrite it.
import { SESSION, BEHAVIOR, BEHAVIOR_FIELDS, LEGACY_BEHAVIOR_FIELDS, BEHAVIOR_PATTERNS, RETENTION } from './monitorConfig.js';
import { assessRisk } from './risk.js';

const PAUSE_KINDS = ['network', 'suspended', 'hidden'];
const clampInt = (value, min, max) => Math.round(Math.min(max, Math.max(min, value)));
const finite = value => typeof value === 'number' && Number.isFinite(value);

/** A browser's note about why it was silent: { kind, ms } or null. Client-reported, labelled as such. */
export function sanitizePause(pause) {
  if (!pause || typeof pause !== 'object' || !PAUSE_KINDS.includes(pause.kind) || !finite(pause.ms) || pause.ms < 0) return null;
  return { kind: pause.kind, ms: clampInt(pause.ms, 0, BEHAVIOR.maxMs) };
}

/** Browser facts sent once at start; no identifiers, no fingerprinting detail. */
export function sanitizeEnv(env) {
  if (!env || typeof env !== 'object') return null;
  const bool = v => (typeof v === 'boolean' ? v : null);
  const brand = typeof env.brand === 'string' && /^[\w .()-]{1,40}$/.test(env.brand) ? env.brand : 'unknown';
  return {
    brand, major: Number.isInteger(env.major) && env.major > 0 && env.major < 10000 ? env.major : null,
    mobile: bool(env.mobile), touch: bool(env.touch), automation: bool(env.automation), managed: bool(env.managed),
    fullscreen: bool(env.fullscreen), screenApi: bool(env.screenApi), keyboardLock: bool(env.keyboardLock), broadcastChannel: bool(env.broadcastChannel),
    forcedColors: bool(env.forcedColors), documentPip: bool(env.documentPip), mutationObserver: bool(env.mutationObserver),
  };
}

/**
 * The browser's cumulative aggregates for its own session (see BEHAVIOR_FIELDS), or null when
 * malformed. Bounded in size and value; only counts and durations survive.
 */
export function sanitizeBehavior(input, questionCount) {
  if (!input || typeof input !== 'object' || input.v !== 1 || !input.q || typeof input.q !== 'object' || Array.isArray(input.q)) return null;
  const keys = Object.keys(input.q);
  if (keys.length > Math.min(BEHAVIOR.maxQuestions, questionCount)) return null;
  const q = {};
  for (const key of keys) {
    const row = input.q[key];
    if (!/^\d{1,3}$/.test(key) || Number(key) >= questionCount || !Array.isArray(row) ||
      (row.length !== BEHAVIOR_FIELDS.length && row.length !== LEGACY_BEHAVIOR_FIELDS) || !row.every(finite)) return null;
    // A page still running the previous version sends fewer fields; the rest count as zero.
    const full = row.concat(Array(BEHAVIOR_FIELDS.length - row.length).fill(0));
    q[key] = full.map((value, i) => BEHAVIOR_FIELDS[i] === 'firstMs'
      ? (value < 0 ? -1 : clampInt(value, 0, BEHAVIOR.maxMs))
      : clampInt(value, 0, BEHAVIOR_FIELDS[i].endsWith('Ms') ? BEHAVIOR.maxMs : BEHAVIOR.maxCount));
  }
  const p = {};
  for (const name of BEHAVIOR_PATTERNS) p[name] = finite(input.p?.[name]) ? clampInt(input.p[name], 0, BEHAVIOR.maxCount) : 0;
  return { device: input.device === 'touch' ? 'touch' : 'mouse', q, p };
}

// Rows stored by the previous version have fewer fields; missing ones are zero.
const pad = row => (row.length >= BEHAVIOR_FIELDS.length ? row : row.concat(Array(BEHAVIOR_FIELDS.length - row.length).fill(0)));
function maxRow(a, b) {
  a = pad(a); b = pad(b);
  return a.map((value, i) => (BEHAVIOR_FIELDS[i] === 'firstMs' ? (b[i] >= 0 ? b[i] : value) : Math.max(value, b[i])));
}
function sumRow(a, b) {
  a = pad(a); b = pad(b);
  // Sessions are folded in order. The first answer in a later session includes
  // previous viewing time, but never time spent with the exam closed.
  const previousMs = a[BEHAVIOR_FIELDS.indexOf('shownMs')];
  return a.map((value, i) => (BEHAVIOR_FIELDS[i] === 'firstMs'
    ? (value >= 0 ? value : b[i] < 0 ? -1 : Math.min(BEHAVIOR.maxMs, previousMs + b[i])) : Math.min(BEHAVIOR_FIELDS[i].endsWith('Ms') ? BEHAVIOR.maxMs : BEHAVIOR.maxCount, value + b[i])));
}
function sumSessions(a, b) {
  const q = { ...a.q };
  for (const [key, row] of Object.entries(b.q)) q[key] = q[key] ? sumRow(q[key], row) : row;
  const p = {};
  for (const name of BEHAVIOR_PATTERNS) p[name] = Math.min(BEHAVIOR.maxCount, (a.p[name] || 0) + (b.p[name] || 0));
  return { device: b.device, q, p };
}

/**
 * Store one browser session's cumulative snapshot. Values only grow, so a duplicate or late
 * request cannot lower them. Sessions beyond the limit are folded into one bucket.
 */
export function mergeBehavior(stored, sessionKey, snapshot) {
  if (!snapshot) return stored || null;
  const sessions = { ...(stored?.sessions || {}) };
  const order = [...(stored?.order || [])];
  const old = sessions[sessionKey];
  if (old) {
    const q = { ...old.q };
    for (const [key, row] of Object.entries(snapshot.q)) q[key] = q[key] ? maxRow(row, q[key]) : row;
    const p = {};
    for (const name of BEHAVIOR_PATTERNS) p[name] = Math.max(old.p[name] || 0, snapshot.p[name] || 0);
    sessions[sessionKey] = { device: snapshot.device, q, p };
  } else {
    sessions[sessionKey] = snapshot;
    order.push(sessionKey);
    while (order.length > BEHAVIOR.maxSessions) {
      const [first, second] = order.splice(0, 2, '_');
      const folded = sumSessions(sessions[first] || { q: {}, p: {} }, sessions[second] || { q: {}, p: {} });
      delete sessions[first]; delete sessions[second];
      sessions._ = folded;
    }
  }
  return { sessions, order };
}

/** All sessions added together: { device, q: { index: row }, p }. */
export function totalBehavior(stored) {
  const order = stored?.order || [];
  if (!order.length) return null;
  return order.map(key => stored.sessions[key]).filter(Boolean).reduce(sumSessions);
}

/** A gap in monitoring, detected when the next request arrives. */
export function detectGap(attempt, now, pause) {
  const last = attempt.lastSeen;
  if (!finite(last) || !attempt.activePage || now - last <= SESSION.gapMs) return null;
  const ms = now - last;
  const note = sanitizePause(pause);
  return { k: 'gap', rx: now, ms, cause: note && note.ms >= ms / 2 ? note.kind : 'unknown' };
}

/** Append server events. The first entries are never rewritten; overflow is counted. */
export function appendTimeline(attempt, entries) {
  const timeline = attempt.timeline || [];
  if (!entries.length) return { timeline, timelineDropped: attempt.timelineDropped || 0 };
  const room = Math.max(0, SESSION.maxTimeline - timeline.length);
  // A submission always closes the record.
  const kept = entries.slice(0, room);
  const final = entries.find(e => e.k === 'submit');
  if (final && !kept.includes(final)) kept.push(final);
  return { timeline: timeline.concat(kept), timelineDropped: (attempt.timelineDropped || 0) + entries.length - kept.length };
}

/** Events for violations appended by this request, tagged with the question on screen. */
export function violationEntries(stored, merged, incoming, now, questionAt) {
  const entries = [];
  for (let i = stored.length; i < merged.length; i++) {
    const q = Array.isArray(incoming) ? incoming[i]?.q : undefined;
    entries.push({ k: 'v', rx: now, i, q: questionAt(q) });
  }
  return entries;
}

/** What a teacher reads for question `index` of this attempt: the published number, or a page. */
export function subjectOf(attempt, index) {
  if (!Number.isInteger(index) || index < 0) return null;
  if (attempt.exam?.originalPaper) return index < attempt.exam.originalPaper.pages.length ? { page: index + 1 } : null;
  const q = attempt.questions?.[index];
  if (!q) return null;
  return { q: (Number.isInteger(q.sourceId) ? q.sourceId : index) + 1, ...(q.check && { check: true }) };
}

/** Timeline joined with the violation list, oldest first, in the form teachers read. */
export function readableLog(attempt, violations = attempt.violations || [], timeline = attempt.timeline || []) {
  return timeline.map(entry => {
    const row = { kind: entry.k === 'v' ? 'violation' : entry.k, rx: entry.rx };
    if (entry.k === 'v') {
      const v = violations[entry.i] || {};
      Object.assign(row, { code: v.code || 'unknown', at: v.at ?? null, ms: v.awayMs ?? null });
    }
    if (entry.k === 'gap') Object.assign(row, { ms: entry.ms, cause: entry.cause });
    if (entry.k === 'takeover') Object.assign(row, { ms: entry.ms ?? null });
    if (entry.k === 'submit' && entry.auto) row.auto = true;
    if (Number.isInteger(entry.s)) row.session = entry.s;
    const subject = Number.isInteger(entry.q) ? subjectOf(attempt, entry.q) : null;
    if (subject) Object.assign(row, subject);
    return row;
  });
}

/** Per-question rows for the report, numbered as the teacher published them. */
export function behaviorReport(attempt, behavior) {
  const total = totalBehavior(behavior);
  if (!total) return null;
  const questions = Object.entries(total.q).map(([key, row]) => ({
    ...subjectOf(attempt, Number(key)), type: attempt.questions?.[Number(key)]?.type || 'single',
    ...Object.fromEntries(BEHAVIOR_FIELDS.map((name, i) => [name, pad(row)[i]])),
  })).sort((a, b) => (a.q ?? a.page) - (b.q ?? b.page));
  return { device: total.device, questions, patterns: total.p };
}

const expireAt = now => new Date(now + RETENTION.reportDays * 86400000);

/** The teacher's live summary of one attempt. Rewritten only when something changes. */
export function alertDocument(attempt, attemptId, { risk, now, status }) {
  const log = readableLog(attempt);
  const latest = [...log].reverse().find(row => row.kind === 'violation' || row.kind === 'gap' || row.kind === 'takeover') || log.at(-1);
  return {
    attemptId, studentName: attempt.studentName || '', shortId: attempt.shortId || 'N/A', attemptNumber: attempt.attemptNumber || 1,
    traceCode: attempt.traceCode ?? null, lastSeen: attempt.lastSeen ?? null,
    // This is the number printed on the student's screen. Incident q/page remains the published number.
    currentNumber: Number.isInteger(attempt.currentIndex) ? attempt.currentIndex + 1 : null,
    currentKind: attempt.exam?.originalPaper ? 'page' : 'question',
    capabilities: attempt.env ? { keyboardLock: attempt.env.keyboardLock ?? null, mutationObserver: attempt.env.mutationObserver ?? null,
      broadcastChannel: attempt.env.broadcastChannel ?? null, documentPip: attempt.env.documentPip ?? null } : null,
    focusCount: (attempt.violations || []).filter(v => v.code === 'focus').length,
    holdCount: (attempt.violations || []).filter(v => v.code === 'rightHold').length,
    captureCount: (attempt.violations || []).filter(v => v.code === 'captureKey').length,
    status, code: latest?.code || latest?.kind || 'session', count: (attempt.violations || []).length,
    receivedAt: new Date(latest?.rx || now), deadline: attempt.deadline,
    level: risk.level, score: risk.score, reasons: risk.reasons,
    // Alert documents are merged to preserve review marks. Explicitly clear stale subjects.
    q: latest?.q ?? null, page: latest?.page ?? null,
    durationMs: latest?.ms ?? null, gaps: log.filter(row => row.kind === 'gap').length, recoveries: attempt.recoveries || 0,
    log: log.slice(-RETENTION.logShown), logTotal: log.length, updatedAt: new Date(now), expireAt: expireAt(attempt.deadline || now),
  };
}

/** Risk for the attempt as it now stands. */
export const attemptRisk = (attempt, behavior = attempt.behavior) => assessRisk({
  violations: attempt.violations || [], timeline: attempt.timeline || [], behavior: totalBehavior(behavior), env: attempt.env,
});

/** The complete, teacher-only record kept with a submission. */
export function integrityReport(attempt, attemptId, { risk, now, checks }) {
  return {
    teacherId: attempt.teacherId, examId: attempt.examId, attemptId, submissionId: attemptId,
    ...(attempt.traceCode && { traceCode: attempt.traceCode }),
    studentName: attempt.studentName || '', shortId: attempt.shortId || 'N/A', attemptNumber: attempt.attemptNumber || 1,
    securityLevel: attempt.exam?.securityLevel || 'off', level: risk.level, score: risk.score, reasons: risk.reasons,
    log: readableLog(attempt), logDropped: attempt.timelineDropped || 0,
    behavior: behaviorReport(attempt, attempt.behavior), env: attempt.env || null,
    ...(checks && { checks }), ...(attempt.variant && { variant: true }),
    recoveries: attempt.recoveries || 0, createdAt: new Date(now), expireAt: expireAt(now), reviewedAt: null,
  };
}

/** Delete expired monitoring records in bounded batches (TTL may be off on small plans). */
export async function sweepIntegrity(db, now) {
  if (typeof db.collection('integrityReports').where !== 'function') return 0;
  const stale = await db.collection('integrityReports').where('expireAt', '<', new Date(now)).limit(25).get();
  if (stale.empty) return 0;
  const batch = db.batch();
  for (const doc of stale.docs) {
    batch.delete(doc.ref);
    const { examId } = doc.data();
    if (typeof examId === 'string') batch.delete(db.collection('exams').doc(examId).collection('alerts').doc(doc.id));
  }
  await batch.commit();
  return stale.size;
}
