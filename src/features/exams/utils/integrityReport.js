// Teacher-side reading of monitoring records: labels, the merged chronological log, filters
// and a CSV export that spreadsheet programs cannot execute. No conclusions are drawn here:
// levels only order a teacher's attention.
import { RISK, SESSION } from '../../../../functions/monitorConfig.js';
import { VIOLATION_LABELS, formatAway } from './examSecurity.js';

export const LEVEL_LABELS = RISK.labels;
export const LEVEL_TONES = ['normal', 'notice', 'review', 'direct'];

export const KIND_LABELS = {
  open: 'Bắt đầu làm bài', resume: 'Mở lại trong cùng cửa sổ', reopen: 'Mở lại sau khi lưu và thoát',
  takeover: 'Chuyển sang cửa sổ hoặc thiết bị khác', gap: 'Không nhận được tín hiệu giám sát', leave: 'Lưu và thoát',
  submit: 'Nộp bài', violation: 'Sự kiện giám sát',
};
export const GAP_CAUSES = {
  network: 'trình duyệt báo mất mạng', suspended: 'trình duyệt báo trang bị tạm ngưng', hidden: 'trang bị ẩn', unknown: 'không rõ nguyên nhân',
};
const REASON_LABELS = {
  awayLong: 'Rời bài trên 30 giây', awayVeryLong: 'Rời bài trên 2 phút',
  gap_unknown: 'Mất tín hiệu giám sát không rõ nguyên nhân', gap_suspended: 'Trang bị tạm ngưng', gap_hidden: 'Trang bị ẩn khi mất tín hiệu',
  gap_network: 'Mất mạng (chỉ để tham khảo)', takeover: 'Chuyển cửa sổ hoặc thiết bị',
  leaveAnswer: 'Trả lời ngay sau khi quay lại, lặp lại nhiều lần', blockedBurst: 'Nhiều thao tác bị chặn liên tiếp',
  automation: 'Trình duyệt báo đang bị điều khiển tự động',
  holdAnswer: 'Trả lời ngay sau khi nhấn giữ chuột phải, lặp lại nhiều lần',
  captureChord: 'Nhấn phím chụp màn hình hoặc phím Windows nhiều lần',
  foreign: 'Trang thi bị chèn thêm thành phần (thường do tiện ích trình duyệt; chỉ để tham khảo)',
  touch: 'Thiết bị cảm ứng (một số tín hiệu chuột không áp dụng; chỉ để tham khảo)',
  assistive: 'Đang dùng chế độ tương phản cao hoặc công nghệ hỗ trợ (chỉ để tham khảo)',
  netTime: 'Thời gian gián đoạn mạng, giây (chỉ để tham khảo)',
};
/** Why a reason matters, in plain words, for the teacher's tooltip. */
export const REASON_HELP = {
  rightHold: 'Một số trợ lý AI mở bằng cách giữ chuột phải. Đề đã bị che ngay khi nhấn.',
  holdAnswer: 'Câu trả lời xuất hiện ngay sau các lần giữ chuột phải; nên hỏi lại học sinh về cách giải.',
  captureKey: 'Trình duyệt nhận được phím chụp màn hình. Không chắc ảnh đã được chụp.',
  captureChord: 'Phím Windows (hoặc Cmd+Shift trên Mac) thường mở công cụ chụp màn hình; cũng có thể chỉ mở menu Start.',
  leaveAnswer: 'Học sinh rời bài rồi trả lời ngay khi quay lại, nhiều lần.',
  tamper: 'Thuộc tính che đề bị một chương trình khác thay đổi; hệ thống đã khôi phục và khóa bài.',
  gap_unknown: 'Không nhận được tín hiệu mà trình duyệt không báo mất mạng hay tạm ngưng.',
  focus: 'Cửa sổ thi mất tiêu điểm: có thể do thông báo hệ thống hoặc chuyển ứng dụng.',
};

/** "Giữ chuột phải từ 1 giây × 2" */
export function reasonLabel({ c, n }) {
  const label = VIOLATION_LABELS[c] || REASON_LABELS[c] || c;
  return n > 1 ? label + ' × ' + n : label;
}

/** Event type used for filtering: a violation code, or the server event kind. */
export const eventType = row => (row.kind === 'violation' ? row.code : row.kind);
export function eventLabel(row) {
  if (row.kind === 'violation') return VIOLATION_LABELS[row.code] || KIND_LABELS.violation;
  if (row.kind === 'gap') return KIND_LABELS.gap + ' (' + (GAP_CAUSES[row.cause] || GAP_CAUSES.unknown) + ')';
  if (row.kind === 'submit' && row.auto) return 'Hệ thống tự nộp khi hết giờ';
  return KIND_LABELS[row.kind] || row.kind;
}
/**
 * How a question's time was spent, for reading the totals without guessing:
 * reading or choosing (active with input), thinking (no input for a while), typing, away, network.
 */
export function timeBreakdown(row) {
  const active = row.activeMs || 0, typing = Math.min(row.typingMs || 0, active), idle = Math.min(row.idleMs || 0, active - typing);
  return { reading: Math.max(0, active - typing - idle), thinking: idle, typing, away: row.focusMs || 0, network: row.netMs || 0 };
}
export const subjectLabel = row => (row.page ? 'Trang ' + row.page : row.q ? (row.check ? 'Câu xác minh ' : 'Câu ') + row.q : '');
export const durationLabel = row => (Number.isFinite(row.ms) ? formatAway(row.ms) : '');
const millisOf = value => (typeof value?.toMillis === 'function' ? value.toMillis() : value instanceof Date ? value.getTime() : Number(value) || 0);

/** Whether a record has new entries or a higher level since the teacher reviewed it. */
export function reviewState(alert) {
  if (!alert?.reviewedAt) return 'open';
  const total = alert.logTotal ?? alert.log?.length ?? 0;
  return total > (alert.reviewedTotal ?? 0) || (alert.level || 0) > (alert.reviewedLevel || 0) ? 'changed' : 'reviewed';
}

/** Every alert's log as one chronological list, each row naming its student and attempt. */
export function mergedLog(alerts) {
  const rows = [];
  for (const alert of alerts) {
    for (const row of alert.log || []) {
      rows.push({ ...row, attemptId: alert.id, studentName: alert.studentName || '', shortId: alert.shortId || '', attemptNumber: alert.attemptNumber || 1 });
    }
  }
  return rows.sort((a, b) => a.rx - b.rx || String(a.attemptId).localeCompare(String(b.attemptId)));
}

export function filterLog(rows, { student = '', type = '' } = {}) {
  return rows.filter(row => (!student || row.attemptId === student) && (!type || eventType(row) === type));
}

/** Alerts sorted for review: highest level first, then most recent. */
export function byAttention(alerts) {
  return [...alerts].sort((a, b) => (b.level || 0) - (a.level || 0) || millisOf(b.receivedAt) - millisOf(a.receivedAt));
}

/** A CSV cell that Excel or Sheets will never evaluate as a formula. */
export function csvCell(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r|%]/.test(text)) text = "'" + text;
  return '"' + text.replace(/[\r\n]+/g, ' ').replace(/"/g, '""') + '"';
}
export const toCsv = rows => '﻿' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');

const timeText = ms => (ms ? new Date(ms).toLocaleString('vi-VN', { hour12: false }) : '');

export const normalizeTrace = value => String(value || '').toUpperCase().replace(/[\s-]+/g, '');
export const matchesTrace = (alert, input) => !normalizeTrace(input) || normalizeTrace(alert.traceCode).includes(normalizeTrace(input));
export const isIncident = a => !!(a.count || a.gaps || a.recoveries || ['gap', 'takeover'].includes(a.code));

// Position is the last delivered page on the student's screen, not the source
// question number of an older log entry. Silence alone cannot identify its cause.
export function presence(a, now) {
  const seen = millisOf(a.lastSeen);
  const position = a.currentNumber ? (a.currentKind === 'page' ? 'Trang ' : 'Câu ') + a.currentNumber : '';
  const state = a.status === 'submitted' ? 'Đã nộp' : a.status === 'stopped' ? 'Đã tắt giám sát' :
    a.deadline && now > millisOf(a.deadline) ? 'Hết giờ' : a.status === 'paused' ? 'Đã lưu và thoát' :
    !seen ? 'Không đủ dữ liệu' : now - seen > SESSION.presenceMs + SESSION.heartbeatMs * 2 ?
      'Chưa nhận được tín hiệu mới' : 'Đang làm · Đã nhận tín hiệu';
  const observation = isIncident(a) ? 'Đã quan sát' : a.level > 0 ? 'Có dấu hiệu cần xem xét' :
    !seen ? 'Không đủ dữ liệu' : 'Chưa ghi nhận sự kiện bất thường';
  return { state, seen, position, observation };
}

/** Rows for the monitoring CSV, one per logged event, with the attempt's current level. */
export function logCsvRows(rows, alertsById, now = Date.now()) {
  return [
    ['Thoi diem may chu nhan', 'Hoc sinh', 'Ma hoc sinh', 'Ma luot thi', 'Lan thi', 'Cau hoi / trang', 'Loai su kien', 'Thoi luong', 'Muc xem xet', 'Ly do', 'Da xem xet',
      'Ma watermark', 'Trang thai luot', 'Vi tri gan nhat', 'Tin hieu gan nhat', 'Quan sat', 'Mat tieu diem', 'Giu chuot phai', 'Phim chup'],
    ...rows.map(row => {
      const alert = alertsById.get(row.attemptId) || {};
      const live = presence(alert, now);
      return [timeText(row.rx), row.studentName, row.shortId, String(row.attemptId).slice(-8), row.attemptNumber,
        subjectLabel(row), eventLabel(row), durationLabel(row), LEVEL_LABELS[alert.level || 0],
        (alert.reasons || []).map(reasonLabel).join('; '), alert.reviewedAt ? timeText(millisOf(alert.reviewedAt)) : '',
        alert.traceCode || '', live.state, live.position, timeText(live.seen), live.observation,
        alert.focusCount ?? '', alert.holdCount ?? '', alert.captureCount ?? ''];
    }),
  ];
}
