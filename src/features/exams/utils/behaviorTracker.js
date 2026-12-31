// Per-question behaviour aggregates for monitored attempts (Cấp 2), independent of the UI.
//
// What is kept: durations and counters per question (see BEHAVIOR_FIELDS) and how often a few
// sequences repeated. What is never kept: keystrokes or typed text, pointer coordinates or
// paths, timings of individual keys, anything outside the exam page. Answering quickly, sitting
// still or not moving the mouse are recorded only as durations and are not review signals.
//
// Time on screen is split so a teacher can tell situations apart: usable time (activeMs) holds
// typing (typingMs) and time with no pointer or key activity (idleMs: reading, thinking); time
// away is split into leaving the window (focusMs) and network or suspension (netMs).
//
// The tracker owns no listeners or timers; the page reports transitions to it. Snapshots are
// cumulative for this browser session, so the server can merge late or repeated deliveries.
import { BEHAVIOR, BEHAVIOR_FIELDS, BEHAVIOR_PATTERNS, GUARD } from '../../../../functions/monitorConfig.js';

const FIELD = Object.fromEntries(BEHAVIOR_FIELDS.map((name, i) => [name, i]));
const TEXT_TYPES = new Set(['essay', 'short_answer']);
const SYSTEM = new Set(['offline', 'suspended']);
// Reasons the paper is unusable. 'pointer', 'focus' and 'lock' mean the student left; 'cover'
// (right button or capture chord held) hides the paper without leaving.
const LEAVES = new Set(['pointer', 'focus', 'lock', 'shield']);
const empty = () => BEHAVIOR_FIELDS.map(name => (name === 'firstMs' ? -1 : 0));
const capOf = name => (name.endsWith('Ms') ? BEHAVIOR.maxMs : BEHAVIOR.maxCount);

/**
 * @param {{ now?: () => number, device?: 'mouse'|'touch' }} options `now` must be monotonic (performance.now).
 */
export function createBehaviorTracker({ now = () => performance.now(), device = 'mouse' } = {}) {
  const rows = new Map();          // key -> aggregate row
  const types = new Map();         // key -> question type
  const lastEdit = new Map();      // key -> time of the last accepted text change
  const lastBlocked = new Map();   // kind -> time, to count one action once
  let blockedTimes = [];
  const patterns = Object.fromEntries(BEHAVIOR_PATTERNS.map(name => [name, 0]));
  let visible = [];
  let shownSince = null;
  let activeSince = null;
  const awayReasons = new Set();   // the paper is unusable because of the student: pointer, focus, lock, cover
  const pauses = new Set();        // the system interrupted: offline, suspended
  let awaySince = null;
  let awaySegment = null;
  let focusSegment = null;
  let netSegment = null;
  let returnedAt = null;
  let heldAt = null;
  let lastActivity = null;

  const row = key => {
    if (!rows.has(key)) {
      if (rows.size >= BEHAVIOR.maxQuestions) return null;
      rows.set(key, empty());
    }
    return rows.get(key);
  };
  const add = (key, name, value) => {
    const r = row(key);
    if (r) r[FIELD[name]] = Math.min(capOf(name), r[FIELD[name]] + Math.max(0, value));
  };
  const bump = name => { patterns[name] = Math.min(BEHAVIOR.maxCount, patterns[name] + 1); };
  const leaving = () => [...awayReasons].some(reason => LEAVES.has(reason));
  // Close the running intervals at time t.
  const settle = t => {
    if (awaySegment != null) { for (const key of visible) add(key, 'awayMs', t - awaySegment); awaySegment = t; }
    if (focusSegment != null) { for (const key of visible) add(key, 'focusMs', t - focusSegment); focusSegment = t; }
    if (netSegment != null) { for (const key of visible) add(key, 'netMs', t - netSegment); netSegment = t; }
    if (shownSince != null) { for (const key of visible) add(key, 'shownMs', t - shownSince); shownSince = t; }
    if (activeSince != null) {
      // Usable time after idleAfterMs without any activity is idle (reading, thinking).
      const idleFrom = Math.max(activeSince, (lastActivity ?? activeSince) + BEHAVIOR.idleAfterMs);
      for (const key of visible) { add(key, 'activeMs', t - activeSince); if (t > idleFrom) add(key, 'idleMs', t - idleFrom); }
      activeSince = t;
    }
  };
  const isActive = () => visible.length > 0 && awayReasons.size === 0 && pauses.size === 0;
  const resetFocus = t => { focusSegment = awayReasons.has('focus') ? (focusSegment ?? t) : null; };

  return {
    /** A route or account change can reuse the same React component. */
    reset() {
      rows.clear(); types.clear(); lastEdit.clear(); lastBlocked.clear();
      blockedTimes = [];
      for (const key of Object.keys(patterns)) patterns[key] = 0;
      visible = [];
      shownSince = activeSince = awaySince = awaySegment = focusSegment = netSegment = returnedAt = heldAt = lastActivity = null;
      awayReasons.clear(); pauses.clear();
    },
    /** The questions (or original pages) now on screen, with their types. */
    view(keys, typeList = []) {
      const t = now();
      settle(t);
      const next = keys.filter(Number.isInteger).slice(0, BEHAVIOR.maxQuestions);
      for (const [i, key] of next.entries()) {
        if (!visible.includes(key)) add(key, 'views', 1);
        if (typeList[i]) types.set(key, typeList[i]);
      }
      visible = next;
      shownSince = visible.length ? t : null;
      activeSince = isActive() ? t : null;
      lastActivity = t; // opening a question is activity
    },
    /** Nothing is on screen (page turn in progress, submitted, left). */
    hide() { this.view([]); },
    /**
     * The paper stopped being usable for `reason`. The student left ('pointer', 'focus', 'lock';
     * 'shield' is the 2.1 name for any cover), a cover is held ('cover'), or the system
     * interrupted the session ('offline', 'suspended'). Only leaving counts as a leave.
     */
    away(reason) {
      const t = now();
      settle(t);
      if (SYSTEM.has(reason)) {
        if (!pauses.has(reason)) for (const key of visible) add(key, 'interrupts', 1);
        pauses.add(reason);
        netSegment ??= t;
      } else {
        const wasLeaving = leaving();
        awayReasons.add(reason);
        if (!wasLeaving && LEAVES.has(reason)) {
          awaySince = awaySegment = t;
          for (const key of visible) add(key, 'leaves', 1);
        }
        resetFocus(t);
      }
      activeSince = null;
    },
    /** `reason` no longer applies; the student is back once no reason remains. */
    back(reason) {
      const t = now();
      settle(t);
      if (SYSTEM.has(reason)) {
        if (!pauses.delete(reason)) return;
        if (!pauses.size) netSegment = null;
      } else {
        if (!awayReasons.delete(reason)) return;
        resetFocus(t);
        if (!leaving() && awaySince != null) {
          const ms = t - awaySince;
          awaySince = awaySegment = null;
          returnedAt = ms >= BEHAVIOR.minAwayForPatternMs ? t : null;
        }
      }
      activeSince = isActive() ? t : null;
      if (activeSince != null) lastActivity = t;
    },
    /** Pointer or key activity on the page (the caller throttles it). Only the time is kept. */
    activity() {
      const t = now();
      settle(t);
      lastActivity = t;
    },
    /** A right-button press on the paper. */
    hold() {
      const t = now();
      for (const key of visible) add(key, 'holds', 1);
      heldAt = t;
    },
    /** Something the page notices without a question: 'captureChord' or 'foreign' (count). */
    note(name, count = 1) {
      if (!Object.hasOwn(patterns, name) || !['captureChord', 'foreign'].includes(name)) return;
      patterns[name] = Math.min(BEHAVIOR.maxCount, patterns[name] + Math.max(1, Math.round(count)));
    },
    /** An answer was accepted for `key`. Typing within editIdleMs is one change. */
    answer(key, type = types.get(key) || 'single') {
      if (!Number.isInteger(key)) return;
      const t = now();
      settle(t);
      lastActivity = t;
      const r = row(key);
      if (!r) return;
      types.set(key, type);
      if (r[FIELD.firstMs] < 0) r[FIELD.firstMs] = r[FIELD.shownMs];
      const text = TEXT_TYPES.has(type);
      const previous = lastEdit.get(key);
      if (!text || previous == null || t - previous > BEHAVIOR.editIdleMs) add(key, 'changes', 1);
      else add(key, 'typingMs', t - previous);
      if (text) lastEdit.set(key, t);
      if (returnedAt != null && t - returnedAt <= BEHAVIOR.leaveAnswerMs) {
        bump('leaveAnswer');
        if (text) bump('leaveAnswerText');
        returnedAt = null;
      }
      if (heldAt != null && t - heldAt <= BEHAVIOR.holdAnswerMs) { bump('holdAnswer'); heldAt = null; }
    },
    /** A cancelled action: 'mouse' (right button, drag) or 'keys' (shortcut, clipboard, print). */
    blocked(kind) {
      const t = now();
      if (t - (lastBlocked.get(kind) ?? -Infinity) < GUARD.blockedRepeatMs) return;
      lastBlocked.set(kind, t);
      for (const key of visible) add(key, kind === 'mouse' ? 'blockedMouse' : 'blockedKeys', 1);
      blockedTimes = blockedTimes.filter(at => t - at < BEHAVIOR.blockedBurstMs).concat(t);
      if (blockedTimes.length >= BEHAVIOR.blockedBurst) {
        bump('blockedBurst');
        blockedTimes = [];
      }
    },
    /** Cumulative aggregates for this browser session, in the shape the API accepts. */
    snapshot() {
      settle(now());
      return { v: 1, device, q: Object.fromEntries([...rows].map(([key, r]) => [key, r.map(Math.round)])), p: { ...patterns } };
    },
    empty: () => rows.size === 0,
  };
}
