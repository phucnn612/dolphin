// 2.1.7 – the teacher's reading of monitoring records.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchesTrace, presence, isIncident, csvCell, toCsv, mergedLog, filterLog, eventType, eventLabel, subjectLabel, reviewState, byAttention, reasonLabel, logCsvRows, LEVEL_LABELS,
} from '../src/features/exams/utils/integrityReport.js';
import { readableLog, alertDocument, attemptRisk } from '../functions/integrity.js';

const alerts = [
  { id: 'attemptA', studentName: 'Nguyễn An', shortId: '1001', attemptNumber: 1, level: 1, reasons: [{ c: 'focus', n: 2, w: 2 }],
    log: [{ kind: 'open', rx: 100 }, { kind: 'violation', code: 'focus', rx: 300, q: 2, ms: 4000 }, { kind: 'gap', rx: 900, ms: 60000, cause: 'network' }] },
  { id: 'attemptB', studentName: '=HYPERLINK("http://x")', shortId: '-1002', attemptNumber: 2, level: 3, reasons: [{ c: 'screens', n: 2, w: 8 }],
    log: [{ kind: 'violation', code: 'screens', rx: 200, page: 3 }, { kind: 'takeover', rx: 500, ms: 50000 }] },
];

test('logs from every attempt merge into one chronological list and filter by student and type', () => {
  const rows = mergedLog(alerts);
  assert.deepEqual(rows.map(r => r.rx), [100, 200, 300, 500, 900]);
  assert.deepEqual(filterLog(rows, { student: 'attemptB' }).map(r => r.kind), ['violation', 'takeover']);
  assert.deepEqual(filterLog(rows, { type: 'focus' }).map(r => r.studentName), ['Nguyễn An']);
  assert.deepEqual(filterLog(rows, { student: 'attemptA', type: 'gap' }).length, 1);
  assert.equal(eventType(rows[0]), 'open');
  assert.equal(eventLabel(rows.at(-1)), 'Không nhận được tín hiệu giám sát (trình duyệt báo mất mạng)');
  assert.equal(subjectLabel(rows[1]), 'Trang 3');
  assert.equal(subjectLabel(rows[2]), 'Câu 2');
  assert.equal(subjectLabel({ q: 4, check: true }), 'Câu xác minh 4');
  assert.deepEqual(byAttention(alerts).map(a => a.id), ['attemptB', 'attemptA']);
  assert.equal(reasonLabel({ c: 'focus', n: 2 }), 'Rời cửa sổ bài thi × 2');
  assert.equal(LEVEL_LABELS.length, 4);
});

test('a review mark stays valid until the log grows or the level rises', () => {
  assert.equal(reviewState({ level: 2, logTotal: 5 }), 'open');
  assert.equal(reviewState({ level: 2, logTotal: 5, reviewedAt: 1, reviewedTotal: 5, reviewedLevel: 2 }), 'reviewed');
  assert.equal(reviewState({ level: 2, logTotal: 6, reviewedAt: 1, reviewedTotal: 5, reviewedLevel: 2 }), 'changed');
  assert.equal(reviewState({ level: 3, logTotal: 5, reviewedAt: 1, reviewedTotal: 5, reviewedLevel: 2 }), 'changed');
});

test('CSV cells cannot run as formulas, keep Vietnamese text and stay on one line', () => {
  for (const evil of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=x', '\r=x', '|calc', '%0A']) assert.match(csvCell(evil), /^"'/);
  assert.equal(csvCell('a "quoted"\nline'), '"a ""quoted"" line"');
  assert.equal(csvCell(42), '42');
  assert.equal(csvCell(null), '""');
  const csv = toCsv(logCsvRows(mergedLog(alerts), new Map(alerts.map(a => [a.id, a]))));
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('"Nguyễn An"'));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.ok(csv.includes(`"'-1002"`));
  assert.equal(csv.split('\r\n').length, 6);
  assert.ok(!/\n(?!$)/.test(csv.replace(/\r\n/g, '')));
});

test('the server builds the alert the panel reads: server times, question numbers and reasons only', () => {
  const attempt = {
    studentName: 'An', shortId: '1001', attemptNumber: 1, deadline: 10_000_000, recoveries: 1,
    exam: { securityLevel: 'strict' }, questions: [{ type: 'single', sourceId: 4 }, { type: 'essay', sourceId: 0, check: 'explain' }],
    violations: [{ code: 'clipboard', at: 5, awayMs: null }, { code: 'hidden', at: 9, awayMs: 130000 }],
    timeline: [{ k: 'open', rx: 1, s: 1 }, { k: 'v', rx: 2, i: 0, q: 0 }, { k: 'v', rx: 3, i: 1, q: 1 }, { k: 'takeover', rx: 4, s: 2, ms: 50000 }],
    answers: { 0: 1 }, activePage: 'secret-page',
  };
  const log = readableLog(attempt);
  assert.deepEqual(log[1], { kind: 'violation', rx: 2, code: 'clipboard', at: 5, ms: null, q: 5 });
  assert.deepEqual(log[2], { kind: 'violation', rx: 3, code: 'hidden', at: 9, ms: 130000, q: 1, check: true });
  const risk = attemptRisk(attempt);
  const alert = alertDocument(attempt, 'att1', { risk, now: 5, status: 'active' });
  assert.equal(alert.code, 'takeover');
  assert.equal(alert.level, risk.level);
  assert.ok(alert.level >= 2);
  assert.doesNotMatch(JSON.stringify(alert), /secret-page|answers/);
  assert.equal(alert.logTotal, 4);
});

test('quiet sessions remain searchable without generating recent incident alerts', () => {
  const a = { id: 'a', traceCode: 'A5C841DC95F0', status: 'active', currentNumber: 8, currentKind: 'page', lastSeen: 1000, deadline: 400000 };
  assert.equal(isIncident(a), false);
  assert.ok(matchesTrace(a, ' a5c8 41dc-95f0 '));
  assert.ok(!matchesTrace(a, 'ffff'));
  assert.equal(presence(a, 2000).position, 'Trang 8');
  assert.match(presence(a, 92000).state, /Chưa nhận/);
  assert.equal(presence({ ...a, status: 'paused' }, 92000).state, 'Đã lưu và thoát');
  assert.equal(presence(a, 410000).state, 'Hết giờ');
  assert.equal(presence({ ...a, status: 'submitted' }, 410000).state, 'Đã nộp');
  assert.ok(isIncident({ ...a, count: 1 }));
  assert.equal(presence({}, 500).state, 'Không đủ dữ liệu');
  const csv = logCsvRows([{ attemptId: a.id, kind: 'open' }], new Map([[a.id, a]]), 2000);
  assert.ok(csv[1].includes(a.traceCode) && csv[1].includes('Trang 8'));
  assert.equal(csv[1].length, csv[0].length);
});
