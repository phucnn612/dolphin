// "A monitored (Cấp 2) attempt is open in this browser": a short-lived marker shared by every tab
// of this site, so Dolphin's own AI assistant stays off in other tabs during the exam. Only a
// timestamp and an attempt reference are stored, never exam content. The server applies the same
// rule to Dolphin's AI endpoints (functions/importService.js).
import { useEffect, useState } from 'react';
import { storageOperation } from './runtimeSafety.js';

export const EXAM_ACTIVE_KEY = 'dolphin:exam-active';
const TTL_MS = 60000; // refreshed by the exam page's heartbeat; expires on its own if the tab dies

const readLocal = key => storageOperation('getItem', key).value;
const activeMarks = (now, read) => {
  try {
    const value = JSON.parse(read(EXAM_ACTIVE_KEY) || 'null');
    const marks = Array.isArray(value?.marks) ? value.marks : [value];
    return marks.filter(item => typeof item?.attempt === 'string' && Number.isFinite(item.until) && item.until > now);
  } catch { return []; }
};

// A tab that finishes one paper must not clear the marker of another active exam.
export function updateMarks(attemptId, active, now, read) {
  const attempt = String(attemptId || '').slice(-12);
  const marks = activeMarks(now, read).filter(item => item.attempt !== attempt);
  if (active) marks.push({ attempt, until: now + TTL_MS });
  return marks;
}

function storeMarks(attemptId, active, now) {
  const marks = updateMarks(attemptId, active, now, readLocal);
  if (marks.length) storageOperation('setItem', EXAM_ACTIVE_KEY, JSON.stringify({ marks }));
  else storageOperation('removeItem', EXAM_ACTIVE_KEY);
}
export function markExamActive(attemptId, now = Date.now()) { storeMarks(attemptId, true, now); }
export function clearExamActive(attemptId) { storeMarks(attemptId, false, Date.now()); }
export function examActive(now = Date.now(), read = readLocal) { return activeMarks(now, read).length > 0; }

/** React view of examActive(): updates when another tab starts or ends an attempt. */
export function useExamActive() {
  const [active, setActive] = useState(() => examActive());
  useEffect(() => {
    let timer;
    const update = () => {
      clearTimeout(timer);
      const now = Date.now();
      const marks = activeMarks(now, readLocal);
      setActive(marks.length > 0);
      if (marks.length) timer = setTimeout(update, Math.min(TTL_MS, Math.max(...marks.map(m => m.until)) - now) + 1);
    };
    update();
    window.addEventListener('storage', update);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', update);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return active;
}
