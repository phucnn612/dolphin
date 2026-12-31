import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { saveAnswers } from '../services/examApi';
import { storageOperation } from '@/shared/utils/runtimeSafety';
import { SESSION } from '../../../../functions/monitorConfig.js';
import { markExamActive, clearExamActive } from '@/shared/utils/examActivity';

/**
 * The page's claim on a monitored attempt (Cấp 2): its writer identity, liveness and what the
 * browser saw while it could not reach the server. The server decides ownership and records gaps;
 * this hook only reports why the page was silent (network, suspended page or hidden page) so a
 * teacher can tell an outage from a monitoring event.
 *
 * `payload()` returns the heartbeat's monitoring data ({ violations, behavior }).
 */
export default function useExamSession({ monitored, hasStarted, submissionAttempted, progressKey, contentRef, attemptIdRef, isSubmittingRef, payload }) {
  const pageId = useRef(null);
  const sessionVersion = useRef(0);
  const lastContact = useRef(0);
  const pendingSync = useRef(false);
  const [syncRetry, setSyncRetry] = useState(0);
  const [connection, setConnection] = useState('');
  const activeSession = hasStarted && connection !== 'lost';
  const payloadRef = useRef(payload);
  useLayoutEffect(() => { payloadRef.current = payload; });
  // Ongoing pauses by kind (start time) and the longest finished one not yet delivered.
  const pauses = useRef({ open: {}, done: null });

  const beginPause = useCallback(kind => { pauses.current.open[kind] ??= performance.now(); }, []);
  const endPause = useCallback((kind, ms) => {
    const open = pauses.current.open;
    const length = ms ?? (open[kind] == null ? null : performance.now() - open[kind]);
    delete open[kind];
    if (length == null) return;
    const done = pauses.current.done;
    if (!done || length > done.ms) pauses.current.done = { kind, ms: length };
  }, []);
  const pauseNote = useCallback(() => {
    const time = performance.now();
    let best = pauses.current.done;
    for (const [kind, since] of Object.entries(pauses.current.open)) {
      if (!best || time - since > best.ms) best = { kind, ms: time - since };
    }
    return best && { kind: best.kind, ms: Math.round(best.ms) };
  }, []);

  /** Calls the API with the pause note attached; a delivered note is not sent again. */
  const send = useCallback(async (call, input) => {
    const note = monitored ? pauseNote() : null;
    try {
      const result = await call(note ? { ...input, pause: note } : input);
      delete pauses.current.open.network;
      if (note) pauses.current.done = null;
      return result;
    } catch (error) {
      if (error.code === 'functions/unavailable') beginPause('network');
      throw error;
    }
  }, [monitored, pauseNote, beginPause]);

  const loseSession = useCallback(() => {
    contentRef.current?.setAttribute('hidden', '');
    pageId.current = null;
    setConnection('lost');
  }, [contentRef]);
  const sessionError = useCallback(error => {
    if (error.code === 'functions/session-conflict') loseSession();
  }, [loseSession]);

  // A suspended tab may wake after a newer tab has claimed the attempt.
  // Never overwrite that tab's browser backup, even before the next network response.
  const canWrite = useCallback(() => {
    if (!monitored) return true;
    if (!pageId.current) return false;
    try {
      const local = JSON.parse(storageOperation('getItem', progressKey).value || 'null');
      if (local?.attemptId === attemptIdRef.current && local.sessionVersion > sessionVersion.current) {
        loseSession();
        return false;
      }
    } catch { /* The server still enforces ownership when storage is unavailable. */ }
    return true;
  }, [monitored, progressKey, loseSession, attemptIdRef]);

  const confirmSession = useCallback(sent => {
    lastContact.current = Math.max(sent, lastContact.current);
    if (performance.now() - lastContact.current < SESSION.offlineMs) setConnection(v => v === 'lost' ? v : '');
  }, []);
  const pulse = useCallback(async () => {
    const attemptId = attemptIdRef.current, writer = pageId.current;
    if (!attemptId || !writer || isSubmittingRef.current) return false;
    const sent = performance.now();
    try {
      const result = await send(saveAnswers, { attemptId, pageId: writer, heartbeat: true, ...payloadRef.current?.() });
      if (writer === pageId.current && result.alive) {
        confirmSession(sent);
        if (pendingSync.current) {
          pendingSync.current = false;
          setSyncRetry(v => v + 1);
        }
        return true;
      }
    } catch (error) {
      if (writer === pageId.current) sessionError(error);
      if (error.code === 'functions/session-conflict') return 'conflict';
    }
    return false;
  }, [sessionError, confirmSession, send, attemptIdRef, isSubmittingRef]);

  /** Forget the previous attempt when another exam is opened. */
  const reset = useCallback(() => {
    setConnection('');
    pageId.current = null; sessionVersion.current = 0; pendingSync.current = false;
    pauses.current = { open: {}, done: null };
  }, []);

  useEffect(() => {
    if (!activeSession || submissionAttempted) return;
    // Ordinary papers have no heartbeat. Replay a failed save to reveal checks
    // when the browser reconnects, without starting any monitoring.
    if (!monitored) {
      const retry = () => { if (pendingSync.current) setSyncRetry(v => v + 1); };
      window.addEventListener('online', retry);
      return () => window.removeEventListener('online', retry);
    }
    // The same heartbeat tells other tabs of this site that a monitored exam is open.
    const markedAttempt = attemptIdRef.current;
    const beat = () => { markExamActive(markedAttempt); return pulse(); };
    markExamActive(markedAttempt);
    const renew = setInterval(beat, SESSION.heartbeatMs);
    let tick = performance.now();
    const check = () => {
      const time = performance.now();
      // A one-second timer that fires much later means the page or the device was suspended.
      if (time - tick > 1000 + SESSION.driftMs) endPause('suspended', time - tick);
      tick = time;
      if (time - lastContact.current >= SESSION.offlineMs) setConnection(v => v || 'offline');
    };
    const watchdog = setInterval(check, 1000);
    const reconnect = () => {
      if (document.hidden) beginPause('hidden'); else endPause('hidden');
      check();
      if (!document.hidden) void pulse();
    };
    const offline = () => beginPause('network');
    const freeze = () => beginPause('suspended');
    const resume = () => endPause('suspended');
    const changed = e => { if (e.key === progressKey) canWrite(); };
    window.addEventListener('storage', changed);
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', reconnect);
    document.addEventListener('freeze', freeze);
    document.addEventListener('resume', resume);
    return () => {
      clearExamActive(markedAttempt);
      clearInterval(renew);
      clearInterval(watchdog);
      window.removeEventListener('storage', changed);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', reconnect);
      document.removeEventListener('freeze', freeze);
      document.removeEventListener('resume', resume);
    };
  }, [monitored, activeSession, pulse, submissionAttempted, progressKey, canWrite, beginPause, endPause, attemptIdRef]);

  return {
    pageIdRef: pageId, sessionVersionRef: sessionVersion, lastContactRef: lastContact, pendingSyncRef: pendingSync,
    syncRetry, connection, setConnection, activeSession,
    loseSession, sessionError, canWrite, confirmSession, pulse, send, reset,
  };
}
