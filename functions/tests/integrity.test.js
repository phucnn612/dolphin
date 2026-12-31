import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamService } from '../examService.js';
import { assessRisk } from '../risk.js';
import { sanitizeBehavior, mergeBehavior, totalBehavior, sanitizePause, sanitizeEnv, appendTimeline } from '../integrity.js';
import { SESSION, BEHAVIOR, BEHAVIOR_FIELDS, RISK } from '../monitorConfig.js';
import { memoryDb } from './memoryDb.js';

const one = '11111111-1111-4111-8111-111111111111', two = '22222222-2222-4222-8222-222222222222';
const exam = {
  title: 'Giải tích', duration: 30, attemptLimit: 0, reviewSettings: { mode: 'always' }, securityLevel: 'strict', isAntiCheat: true,
  examFlow: { mode: 'single', allowBack: true },
  questions: [
    { type: 'single', content: 'Q1', options: ['A', 'B'], correctAnswer: 1 },
    { type: 'short_answer', content: 'Q2', answerKind: 'number', acceptedAnswers: ['4'] },
    { type: 'essay', content: 'Q3' },
  ],
};
const row = (patch = {}) => BEHAVIOR_FIELDS.map(name => patch[name] ?? (name === 'firstMs' ? -1 : 0));

async function opened(start = 1_000_000) {
  const { db, rows } = memoryDb({ 'users/t': { displayName: 'T' }, 'users/s': { displayName: 'S', shortId: '8202' } });
  let time = start;
  const api = createExamService(db, () => time);
  const { examId } = await api.publishExam('t', exam);
  const session = await api.startAttempt('s', { examId, pageId: one, env: { brand: 'Microsoft Edge', major: 142, automation: false, touch: false, extra: 'x' } });
  return { db, rows, api, examId, session, attempt: () => rows.get('attempts/' + session.attemptId),
    alert: () => rows.get('exams/' + examId + '/alerts/' + session.attemptId), report: () => rows.get('integrityReports/' + session.attemptId),
    advance: ms => { time += ms; }, now: () => time };
}

test('the server records opening, violations with the question on screen, and the browser facts it was given', async () => {
  const ctx = await opened();
  const { api, session, attempt } = ctx;
  assert.deepEqual(attempt().timeline, [{ k: 'open', rx: ctx.now(), s: 1 }]);
  assert.deepEqual(attempt().env, { brand: 'Microsoft Edge', major: 142, mobile: null, touch: false, automation: false, managed: null, fullscreen: null, screenApi: null, keyboardLock: null, broadcastChannel: null,
    forcedColors: null, documentPip: null, mutationObserver: null });
  ctx.advance(5000);
  const violations = [{ code: 'rightHold', at: 1, awayMs: null, q: 0 }];
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, violations });
  // Same heartbeat delivered twice (retry after a lost response) and once more late.
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, violations });
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, violations: [] });
  const entries = attempt().timeline.filter(e => e.k === 'v');
  assert.deepEqual(entries, [{ k: 'v', rx: ctx.now(), i: 0, q: 0 }]);
  assert.equal(attempt().violations.length, 1);
  const alert = ctx.alert();
  assert.equal(alert.code, 'rightHold');
  assert.equal(alert.q, 1, 'teachers read the published question number');
  assert.equal(alert.status, 'active');
  assert.ok(alert.receivedAt instanceof Date);
  assert.doesNotMatch(JSON.stringify(alert), /correctAnswer|acceptedAnswers|answers|pageId|activePage|Microsoft/);
});

test('gaps in monitoring are told apart: network outage, suspended page or unexplained', async () => {
  const ctx = await opened();
  const { api, session, attempt } = ctx;
  const beat = extra => api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, ...extra });
  ctx.advance(SESSION.heartbeatMs); await beat();
  ctx.advance(60000); await beat({ pause: { kind: 'network', ms: 55000 } });
  ctx.advance(40000); await beat({ pause: { kind: 'network', ms: 30000 } });
  ctx.advance(90000); await beat({ pause: { kind: 'suspended', ms: 88000 } });
  ctx.advance(50000); await beat({ pause: { kind: 'network', ms: 1000 } });
  ctx.advance(44000); await beat();
  const gaps = attempt().timeline.filter(e => e.k === 'gap').map(g => [g.cause, g.ms]);
  assert.deepEqual(gaps, [['network', 60000], ['suspended', 90000], ['unknown', 50000], ['unknown', 44000]]);
  const risk = ctx.alert();
  assert.ok(risk.reasons.some(r => r.c === 'gap_network' && r.w === 0), 'an outage is context, not a review signal');
  assert.equal(sanitizePause({ kind: 'bogus', ms: 1 }), null);
  assert.equal(sanitizePause({ kind: 'network', ms: -1 }), null);
});

test('a new window after the lease is a recorded change of session; save-and-exit is a reopen, not a takeover', async () => {
  const ctx = await opened();
  const { api, session, attempt, examId } = ctx;
  await assert.rejects(api.startAttempt('s', { examId, pageId: two }), { code: 'session-conflict' });
  assert.equal(attempt().timeline.length, 1, 'a refused claim records nothing');
  ctx.advance(SESSION.leaseMs + 1000);
  const next = await api.startAttempt('s', { examId, pageId: two });
  assert.equal(next.sessionVersion, 2);
  const takeover = attempt().timeline.at(-1);
  assert.equal(takeover.k, 'takeover'); assert.equal(takeover.s, 2); assert.equal(takeover.ms, SESSION.leaseMs + 1000);
  assert.equal(attempt().recoveries, 1);
  assert.equal(ctx.alert().code, 'takeover');
  // The old window cannot write any more, even a heartbeat.
  await assert.rejects(api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true }), { code: 'session-conflict' });
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: two, fromPage: 0, revision: 1, answers: { 0: 1 }, leave: true });
  assert.equal(attempt().timeline.at(-1).k, 'leave');
  ctx.advance(600000);
  await api.startAttempt('s', { examId, pageId: one });
  assert.equal(attempt().timeline.at(-1).k, 'reopen');
  assert.equal(attempt().timeline.filter(e => e.k === 'gap').length, 0, 'time after save-and-exit is not a monitoring gap');
  assert.equal(attempt().recoveries, 1);
});

test('submission writes a teacher-only report, clears monitoring detail from the attempt and keeps the review mark', async () => {
  const ctx = await opened();
  const { api, session, attempt, rows, examId } = ctx;
  const behavior = { v: 1, device: 'mouse', q: { 0: row({ shownMs: 40000, firstMs: 9000, activeMs: 38000, changes: 2, views: 1 }) }, p: { leaveAnswer: 0 } };
  ctx.advance(10000);
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, behavior, violations: [{ code: 'focus', at: 2, awayMs: 4000 }] });
  await api.reviewIntegrity('t', { examId, attemptId: session.attemptId });
  assert.ok(ctx.alert().reviewedAt);
  ctx.advance(10000);
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true, violations: [{ code: 'focus', at: 2, awayMs: 4000 }, { code: 'clipboard', at: 3 }] });
  assert.ok(ctx.alert().reviewedAt, 'later updates keep the review mark');
  assert.equal(ctx.alert().reviewedTotal, 2, 'the log has grown since review');
  assert.equal(ctx.alert().logTotal, 3);
  ctx.advance(10000);
  await api.submitAttempt('s', { attemptId: session.attemptId, pageId: one, fromPage: 0, answers: { 0: 1 }, behavior });
  const report = ctx.report();
  assert.equal(report.teacherId, 't'); assert.equal(report.examId, examId);
  assert.deepEqual(report.log.map(r => r.kind), ['open', 'violation', 'violation', 'submit']);
  assert.deepEqual(report.log.map(r => r.rx), [...report.log.map(r => r.rx)].sort((a, b) => a - b), 'chronological');
  assert.equal(report.log[1].ms, 4000);
  assert.equal(report.behavior.questions[0].q, 1);
  assert.equal(report.behavior.questions[0].changes, 2);
  assert.ok(report.expireAt > new Date(ctx.now()));
  assert.equal(ctx.alert().status, 'submitted');
  assert.equal(attempt().behavior, null); assert.equal(attempt().timeline, null);
  assert.doesNotMatch(JSON.stringify(report), /correctAnswer|acceptedAnswers|"answers"/);
  // A duplicate submit returns the same result and writes nothing new.
  const before = JSON.stringify([...rows.entries()]);
  await api.submitAttempt('s', { attemptId: session.attemptId, pageId: one, fromPage: 0, answers: { 0: 0 } });
  assert.equal(JSON.stringify([...rows.entries()]), before);
  await assert.rejects(api.reviewIntegrity('s', { examId, attemptId: session.attemptId }), { code: 'permission-denied' });
  await assert.rejects(api.reviewIntegrity('t', { examId, attemptId: 'missing' }), { code: 'not-found' });
});

test('an attempt nobody returned to is closed with the silence up to its deadline recorded', async () => {
  const ctx = await opened();
  const { api, session, examId } = ctx;
  ctx.advance(20000);
  await api.saveAnswers('s', { attemptId: session.attemptId, pageId: one, heartbeat: true });
  const lastSeen = ctx.now();
  ctx.advance(exam.duration * 60000);
  const info = await api.getExamInfo('s', { examId });
  assert.equal(info.autoSubmitted.submissionId, session.attemptId);
  const log = ctx.report().log;
  assert.deepEqual(log.slice(-2).map(r => r.kind), ['gap', 'submit']);
  assert.equal(log.at(-2).ms, session.deadline - lastSeen);
  assert.equal(log.at(-1).auto, true);
});

test('behaviour aggregates are bounded, numeric only and safe against retries and reloads', () => {
  assert.equal(sanitizeBehavior({ v: 1, q: { 0: [1, 2] } }, 3), null);
  assert.equal(sanitizeBehavior({ v: 1, q: { 9: row() } }, 3), null);
  assert.equal(sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 'x' }) } }, 3), null);
  assert.equal(sanitizeBehavior({ v: 2, q: {} }, 3), null);
  assert.equal(sanitizeBehavior({ v: 1, q: Object.fromEntries(Array.from({ length: 600 }, (_, i) => [i, row()])) }, 1000), null);
  const clean = sanitizeBehavior({ v: 1, device: 'tablet', text: 'secret', q: { 1: row({ shownMs: 9e12, changes: -5, firstMs: -7 }) }, p: { leaveAnswer: 2, typed: 'abc' } }, 3);
  assert.deepEqual(Object.keys(clean), ['device', 'q', 'p']);
  assert.equal(clean.device, 'mouse');
  assert.equal(clean.q[1][0], BEHAVIOR.maxMs);
  assert.equal(clean.q[1][3], 0);
  assert.equal(clean.q[1][1], -1);
  assert.deepEqual(clean.p, { leaveAnswer: 2, leaveAnswerText: 0, blockedBurst: 0, holdAnswer: 0, captureChord: 0, foreign: 0 });
  // Order and duplicates do not matter within one browser session.
  const early = sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 1000, changes: 1, firstMs: 400 }) } }, 3);
  const late = sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 5000, changes: 3, firstMs: 400 }) } }, 3);
  const a = mergeBehavior(mergeBehavior(null, 'p1', late), 'p1', early);
  const b = mergeBehavior(mergeBehavior(mergeBehavior(null, 'p1', early), 'p1', late), 'p1', late);
  assert.deepEqual(a, b);
  // A reloaded page starts from zero; its totals add to the previous session's.
  const reloaded = mergeBehavior(a, 'p2', early);
  assert.equal(totalBehavior(reloaded).q[0][0], 6000);
  assert.equal(totalBehavior(reloaded).q[0][1], 400);
  let many = null;
  for (let i = 0; i < 12; i++) many = mergeBehavior(many, 's' + i, early);
  assert.ok(many.order.length <= BEHAVIOR.maxSessions);
  assert.equal(totalBehavior(many).q[0][0], 12000, 'folding keeps every session counted');
  assert.equal(sanitizeEnv({ brand: '<script>', major: 1e9 }).brand, 'unknown');
  const full = appendTimeline({ timeline: Array.from({ length: SESSION.maxTimeline }, () => ({ k: 'v' })) }, [{ k: 'gap' }, { k: 'submit' }]);
  assert.equal(full.timeline.at(-1).k, 'submit');
  assert.equal(full.timelineDropped, 1);
});

test('review levels combine signals, never treat fast answers as evidence and stay within four levels', () => {
  assert.deepEqual(assessRisk({}), { level: 0, score: 0, reasons: [] });
  const fast = { p: { leaveAnswer: 0 }, q: { 0: row({ firstMs: 200 }) } };
  assert.equal(assessRisk({ behavior: fast }).level, 0);
  assert.equal(assessRisk({ violations: [{ code: 'focus' }] }).level, 0);
  assert.equal(assessRisk({ violations: [{ code: 'focus' }, { code: 'clipboard' }] }).level, 1);
  assert.equal(assessRisk({ violations: [{ code: 'hidden', awayMs: 200000 }, { code: 'print' }] }).level, 2);
  assert.equal(assessRisk({ violations: [{ code: 'screens' }, { code: 'screens' }] }).level, 3);
  assert.equal(assessRisk({ violations: [{ code: 'hidden', awayMs: RISK.directAwayMs }] }).level, 3);
  const pattern = assessRisk({ behavior: { p: { leaveAnswer: BEHAVIOR.patternRepeat, leaveAnswerText: 1 } } });
  assert.equal(pattern.reasons[0].c, 'leaveAnswer');
  assert.equal(pattern.level, 1);
  assert.equal(assessRisk({ timeline: [{ k: 'gap', cause: 'network' }, { k: 'gap', cause: 'network' }] }).level, 0);
  assert.ok(assessRisk({ violations: Array.from({ length: 200 }, () => ({ code: 'pointer' })) }).level <= 3);
});

test('five quiet heartbeats cost five attempt writes and exactly one presence update in 75 seconds', async () => {
  const ctx = await opened();
  const writes = [];
  const { rows } = ctx;
  const set = rows.set.bind(rows);
  rows.set = (path, value) => { writes.push(path); return set(path, value); };
  const beat = extra => ctx.api.saveAnswers('s', { attemptId: ctx.session.attemptId, pageId: one, heartbeat: true, ...extra });
  for (let i = 0; i < 5; i++) { ctx.advance(SESSION.heartbeatMs); await beat({ behavior: { v: 1, q: { 0: row({ shownMs: i * 1000 }) } } }); }
  const attempt = 'attempts/' + ctx.session.attemptId;
  const presence = 'exams/' + ctx.examId + '/alerts/' + ctx.session.attemptId;
  assert.deepEqual(writes, [attempt, attempt, attempt, presence, attempt, attempt]);
  assert.equal(ctx.alert().lastSeen, ctx.attempt().startedAt + SESSION.presenceMs);
  assert.equal(ctx.alert().receivedAt.getTime(), ctx.attempt().startedAt);
  writes.length = 0;
  ctx.advance(SESSION.heartbeatMs); await beat({ violations: [{ code: 'focus', at: 1 }] });
  assert.equal(writes.filter(p => p.includes('/alerts/')).length, 1);
  writes.length = 0;
  ctx.advance(SESSION.heartbeatMs); await beat({ violations: [{ code: 'focus', at: 1 }] });
  assert.equal(writes.filter(p => p.includes('/alerts/')).length, 0, 'a repeated report does not rewrite the alert');
});

test('worst-case inputs stay fast and small', () => {
  const big = { v: 1, device: 'mouse', q: Object.fromEntries(Array.from({ length: BEHAVIOR.maxQuestions }, (_, i) => [i, row({ shownMs: 1e6, changes: 9999, firstMs: 5 })])), p: { leaveAnswer: 50, blockedBurst: 9 } };
  const started = performance.now();
  let stored = null;
  for (let s = 0; s < 20; s++) stored = mergeBehavior(stored, 'page' + s, sanitizeBehavior(big, BEHAVIOR.maxQuestions));
  const violations = Array.from({ length: 200 }, (_, i) => ({ code: 'hidden', at: i, awayMs: 1000 * i }));
  const timeline = Array.from({ length: SESSION.maxTimeline }, (_, i) => ({ k: i % 2 ? 'v' : 'gap', rx: i, i, cause: 'unknown', ms: 50000 }));
  const risk = assessRisk({ violations, timeline, behavior: totalBehavior(stored) });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1500, 'took ' + elapsed + ' ms');
  assert.ok(risk.reasons.length <= 20);
  assert.ok(JSON.stringify(stored).length < 400000, 'stays well under the 1 MiB document limit');
});

test('live duration catches up after returning, without changing the review or the original time', async () => {
  const ctx = await opened();
  const beat = violations => ctx.api.saveAnswers('s', { attemptId: ctx.session.attemptId, pageId: one, heartbeat: true, violations });
  const event = { code: 'focus', at: ctx.now(), awayMs: null, q: 1 };
  await beat([event]);
  const received = ctx.alert().receivedAt;
  await ctx.api.reviewIntegrity('t', { examId: ctx.examId, attemptId: ctx.session.attemptId });
  ctx.advance(3200);
  await beat([{ ...event, awayMs: 3200 }]);
  assert.equal(ctx.alert().durationMs, 3200);
  assert.equal(ctx.alert().log.at(-1).ms, 3200);
  assert.deepEqual(ctx.alert().receivedAt, received);
  assert.ok(ctx.alert().reviewedAt);
  assert.equal(ctx.alert().count, 1);
});

test('an interruption after a question event never inherits that question label', async () => {
  const ctx = await opened();
  const beat = () => ctx.api.saveAnswers('s', { attemptId: ctx.session.attemptId, pageId: one, heartbeat: true,
    violations: [{ code: 'rightHold', at: 42, q: 1 }] });
  await beat();
  assert.equal(ctx.alert().q, 2);
  ctx.advance(SESSION.gapMs + 1000);
  await beat();
  assert.equal(ctx.alert().code, 'gap');
  assert.equal(ctx.alert().q ?? null, null);
});

test('first answer after reopening includes the time spent looking at the question before closing', () => {
  const first = sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 4500 }) } }, 1);
  const later = sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 2300, firstMs: 1200 }) } }, 1);
  const combined = mergeBehavior(mergeBehavior(null, 'a', first), 'b', later);
  assert.equal(totalBehavior(combined).q[0][BEHAVIOR_FIELDS.indexOf('firstMs')], 5700);
});

test('2.2 rows: browsers on the previous page version send ten fields and are padded; mixed sessions add up', () => {
  const legacy = Array.from({ length: 10 }, (_, i) => (i === 1 ? -1 : 100));
  const clean = sanitizeBehavior({ v: 1, q: { 0: legacy } }, 3);
  assert.equal(clean.q[0].length, BEHAVIOR_FIELDS.length);
  assert.deepEqual(clean.q[0].slice(10), [0, 0, 0, 0, 0]);
  assert.equal(sanitizeBehavior({ v: 1, q: { 0: legacy.slice(0, 9) } }, 3), null);
  const stored = { sessions: { old: { device: 'mouse', q: { 0: legacy }, p: {} } }, order: ['old'] };
  const merged = mergeBehavior(stored, 'new', sanitizeBehavior({ v: 1, q: { 0: row({ shownMs: 50, holds: 2, netMs: 30 }) } }, 3));
  const total = totalBehavior(merged).q[0];
  assert.equal(total[BEHAVIOR_FIELDS.indexOf('holds')], 2);
  assert.equal(total[BEHAVIOR_FIELDS.indexOf('shownMs')], 150);
  assert.ok(total.every(Number.isFinite));
});

test('2.2 risk: holding the right button then answering repeatedly asks for review; weak signals alone stay at attention', () => {
  const row = { 0: BEHAVIOR_FIELDS.map(() => 0) };
  assert.equal(assessRisk({ behavior: { p: { holdAnswer: BEHAVIOR.patternRepeat }, q: row } }).reasons[0].c, 'holdAnswer');
  const weakOnly = assessRisk({ violations: Array.from({ length: 6 }, () => ({ code: 'focus' })), timeline: [{ k: 'takeover' }] });
  assert.equal(weakOnly.level, 1, 'six window switches and a takeover alone: attention only');
  const piled = assessRisk({ violations: Array.from({ length: 30 }, () => ({ code: 'pointer' })) });
  assert.equal(piled.level, 2, 'very many weak signals ask for review');
  assert.equal(assessRisk({ violations: [...Array.from({ length: 4 }, () => ({ code: 'focus' })), { code: 'print' }] }).level, 2, 'one strong signal lifts the cap');
  const context = assessRisk({ behavior: { device: 'touch', p: { foreign: 4 }, q: { 0: BEHAVIOR_FIELDS.map((n) => (n === 'netMs' ? 90000 : 0)) } }, env: { forcedColors: true } });
  assert.equal(context.level, 0);
  assert.deepEqual(context.reasons.map(r => [r.c, r.w]).sort(), [['assistive', 0], ['foreign', 0], ['netTime', 0], ['touch', 0]]);
  const idle = { 0: BEHAVIOR_FIELDS.map(n => (n === 'idleMs' ? 3600000 : n === 'firstMs' ? 300 : 0)) };
  assert.equal(assessRisk({ behavior: { p: {}, q: idle } }).level, 0, 'sitting still for an hour or answering fast is not a signal');
  assert.equal(assessRisk({ violations: [{ code: 'tamper' }] }).reasons[0].w, 3);
});

test('one trace code spans quiet start, navigation, save-and-exit, resume and submission', async () => {
  const c = await opened();
  const { attemptId, traceCode } = c.session;
  assert.match(traceCode, /^[0-9A-F]{12}$/);
  assert.equal(c.session.watermark, '8202 · ' + traceCode);
  assert.equal(c.alert().traceCode, traceCode);
  assert.equal(c.alert().currentNumber, 1);
  assert.equal(c.alert().count, 0);
  assert.equal(c.alert().status, 'active');
  c.advance(SESSION.positionMs);
  await c.api.saveAnswers('s', { attemptId, pageId: one, fromPage: 0, nextPage: 1, answers: { 0: 1 }, revision: 1 });
  assert.equal(c.alert().currentNumber, 2);
  assert.equal(c.alert().q, null);
  await c.api.saveAnswers('s', { attemptId, pageId: one, fromPage: 1, leave: true, answers: {}, revision: 2 });
  assert.equal(c.alert().status, 'paused');
  const resumed = await c.api.startAttempt('s', { examId: c.examId, pageId: two });
  assert.equal(resumed.traceCode, traceCode);
  assert.equal(c.alert().status, 'active');
  await c.api.submitAttempt('s', { attemptId, pageId: two, fromPage: 1, answers: {} });
  assert.equal(c.alert().status, 'submitted');
  assert.equal(c.report().traceCode, traceCode);
  assert.equal(c.alert().traceCode, traceCode);
  const other = await c.api.startAttempt('s', { examId: c.examId, pageId: one });
  assert.notEqual(other.traceCode, traceCode);
});

test('same-tab reload retains ownership and adds new reading time without counting retries twice', async () => {
  const c = await opened();
  const { attemptId, sessionVersion } = c.session;
  const beat = ms => c.api.saveAnswers('s', { attemptId, pageId: one, heartbeat: true,
    behavior: { v: 1, q: { 0: row({ shownMs: ms }) } } });
  await beat(2300);
  const resumed = await c.api.startAttempt('s', { examId: c.examId, pageId: one });
  assert.equal(resumed.sessionVersion, sessionVersion);
  await beat(1200);
  await beat(1200);
  assert.equal(totalBehavior(c.attempt().behavior).q[0][BEHAVIOR_FIELDS.indexOf('shownMs')], 3500);
});
