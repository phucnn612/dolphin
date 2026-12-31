import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { strictGuard } from '../utils/strictGuard';
import { withTimeout } from '@/shared/utils/runtimeSafety';
import { screenCheck, currentViolation, deviceCapabilities, monitoringProfile, createViolationTracker } from '../utils/examSecurity';
import { createShield } from '../utils/examShield';
import { watchExamDom } from '../utils/domWatch';

// Keys the browser would otherwise act on before the page sees them. Only effective in
// fullscreen (Keyboard Lock API, Chromium); pressing and holding Esc still leaves fullscreen.
// PrintScreen is included so that, where the platform lets the page take it, the key reaches the
// guard (and is recorded) instead of the system; this varies by OS and must be tested on devices.
const LOCKED_KEYS = ['Escape', 'MetaLeft', 'MetaRight', 'PrintScreen'];

/**
 * `report` receives the violations (see createViolationTracker) and, optionally,
 * report.observe(kind, code) for cancelled actions.
 */
export default function useExamSecurity(level, started, report) {
  const caps = useMemo(() => deviceCapabilities(), []);
  const profile = useMemo(() => monitoringProfile(level, caps), [level, caps]);
  const outside = useRef(false);
  const holding = useRef(false);
  const detailsRef = useRef(null);
  const permissionRef = useRef(null);
  const verifiedRef = useRef(false);
  const busyRef = useRef(false);
  const [tracker] = useState(() => createViolationTracker());
  const [shield] = useState(() => createShield(document.documentElement));
  const reportRef = useRef(report);
  const [screenState, setScreenState] = useState('unknown');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [version, setVersion] = useState(0);

  // A violation locks the paper before the page hears about it; only resume() (called after the
  // server confirmed the session) lowers the lock.
  useLayoutEffect(() => {
    tracker.setReport(report && { ...report, violation(record) { shield.raise('lock'); report.violation(record); } });
    reportRef.current = report;
  }, [tracker, report, shield]);
  useEffect(() => () => shield.clear(), [shield]);

  // Devices that skip the screen check report 'single' so every caller can treat them alike.
  const inspect = useCallback(() => (profile.screens
    ? screenCheck(detailsRef.current, window.screen,
      verifiedRef.current && (!permissionRef.current || permissionRef.current.state === 'granted'))
    : 'single'), [profile.screens]);

  useEffect(() => { if (!started) tracker.reset(); }, [started, tracker]);

  const state = useCallback((includeHidden) => currentViolation({
    profile, fullscreen: document.fullscreenElement === document.documentElement, hidden: document.hidden,
    focused: document.hasFocus(), screenState: inspect(), includeHidden,
  }) || (profile.monitored && (document.pictureInPictureElement || window.documentPictureInPicture?.window)
    ? {code:'pip',message:'Hãy đóng cửa sổ hình trong hình của trang thi.'} : null), [profile, inspect]);

  // Covers whose condition can be read at any time follow it: raised as a fallback if an event was
  // missed, lowered when the condition has cleared. Pointer, button and key covers stay with the guard.
  const reconcile = useCallback(screens => {
    if (!started || !profile.monitored) return;
    shield.set('blur', profile.focus && !document.hasFocus());
    shield.set('hidden', document.hidden);
    shield.set('fullscreen', profile.fullscreen && document.fullscreenElement !== document.documentElement);
    shield.set('pip', !!(document.pictureInPictureElement || window.documentPictureInPicture?.window));
    shield.set('screens', profile.screens && screens === 'multiple');
  }, [started, profile, shield]);

  const check = useCallback(() => {
    const screens = inspect();
    reconcile(screens);
    setScreenState(screens);
    // When every leave is counted on its own, the visibility handler owns "hidden".
    const violation = state(!profile.countEveryLeave);
    if (started && violation && !tracker.isOpen()) tracker.raise(violation);
    if (!violation && !outside.current && !document.hidden) tracker.returned();
    if (holding.current) return 'Hãy thả chuột phải để tiếp tục.';
    return violation?.message || (outside.current ? 'Đưa chuột trở lại vùng thi để tiếp tục.' : '');
  }, [inspect, state, profile.countEveryLeave, started, tracker, reconcile]);

  const prepare = useCallback(async () => {
    if (!profile.screens) return true;
    if (busyRef.current) return false;
    busyRef.current = true; setChecking(true); setError('');
    verifiedRef.current = false;
    try {
      if (!window.isSecureContext || typeof window.getScreenDetails !== 'function') {
        throw new Error('Trình duyệt này không hỗ trợ xác minh màn hình. Hãy mở bài thi bằng Chrome hoặc Edge trên máy tính qua HTTPS hoặc localhost.');
      }
      const details = await withTimeout(window.getScreenDetails(), 20000);
      let permission = null;
      try { permission = await navigator.permissions.query({ name: 'window-management' }); } catch { /* getScreenDetails already obtained permission */ }
      detailsRef.current = details; permissionRef.current = permission; verifiedRef.current = true;
      const screens = inspect(); setScreenState(screens); setVersion(v => v + 1);
      if (screens !== 'single') throw new Error(screens === 'multiple'
        ? 'Phát hiện màn hình phụ. Hãy ngắt kết nối màn hình phụ rồi kiểm tra lại.'
        : 'Không xác minh được một màn hình duy nhất. Không thể bắt đầu bài thi.');
      return true;
    } catch (err) {
      setError(err.name === 'NotAllowedError' ? 'Bạn cần cấp quyền quản lý cửa sổ/màn hình để kiểm tra màn hình phụ. Hãy cấp quyền trong cài đặt trang rồi kiểm tra lại.' : err.message);
      setScreenState(inspect());
      return false;
    } finally { busyRef.current = false; setChecking(false); }
  }, [inspect, profile.screens]);

  // Recheck after the start request, before painting the paper for the first time.
  useLayoutEffect(() => {
    if (!profile.monitored) return;
    const details = detailsRef.current, permission = permissionRef.current;
    const listener = () => check();
    const observe = (kind, code) => reportRef.current?.observe?.(kind, code);
    const lockKeys = () => {
      if (started && profile.fullscreen && document.fullscreenElement && navigator.keyboard?.lock)
        navigator.keyboard.lock(LOCKED_KEYS).catch(() => { /* not supported here: the guard still sees Esc */ });
    };
    const onFullscreen = () => { lockKeys(); check(); };
    const onVisibility = () => {
      if (!started) return;
      if (document.hidden) { if (!tracker.hidden(profile.countEveryLeave)) check(); return; }
      tracker.visible();
      check();
    };
    const cleanup = started ? strictGuard(window, profile, tracker, listener, outside, holding, shield, observe) : null;
    // Protection changed by another script is restored at once and locks the attempt; elements
    // inserted next to the paper (usually extensions) are only counted.
    const stopWatch = started ? watchExamDom(window, shield, {
      onTamper: () => { if (!tracker.isOpen()) tracker.raise({ code: 'tamper', message: 'Giao diện bài thi bị một chương trình khác thay đổi. Hãy tắt tiện ích hoặc công cụ đó rồi tiếp tục.' }); },
      onForeign: count => observe('foreign', count),
    }) : null;
    // Print rules for browsers without :has(); removed with the guard.
    // Ask the browser not to offer page translation (which sends the text to a translation service).
    if (started) { document.documentElement.classList.add('exam-strict-active', 'notranslate'); document.documentElement.setAttribute('translate', 'no'); }
    lockKeys();
    const timer = setInterval(listener, 500);
    if (started) onVisibility();
    details?.addEventListener('screenschange', listener);
    window.screen?.addEventListener('change', listener);
    permission?.addEventListener('change', listener);
    if (started) {
      document.addEventListener('visibilitychange', onVisibility);
      document.addEventListener('fullscreenchange', onFullscreen);
      window.addEventListener('focus', listener);
    }
    return () => {
      clearInterval(timer);
      details?.removeEventListener('screenschange', listener);
      window.screen?.removeEventListener('change', listener);
      permission?.removeEventListener('change', listener);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      stopWatch?.();
      cleanup?.();
      if (started) { document.documentElement.classList.remove('exam-strict-active', 'notranslate'); document.documentElement.removeAttribute('translate'); }
      if (started) navigator.keyboard?.unlock?.();
      window.removeEventListener('focus', listener);
    };
  }, [profile, started, check, tracker, version, shield]);

  // Keep a phone screen on: an automatic screen lock would otherwise count as leaving the exam.
  useEffect(() => {
    if (!started || !profile.countEveryLeave || !navigator.wakeLock) return undefined;
    let lock = null, alive = true;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen')
        .then(l => { if (alive) lock = l; else l.release().catch(() => {}); })
        .catch(() => { /* Not granted (low battery, unsupported): exam still works. */ });
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', acquire);
      lock?.release().catch(() => {});
    };
  }, [started, profile.countEveryLeave]);

  /** Why the attempt cannot continue yet ('' when every condition holds); resolves nothing. */
  const ready = () => {
    const reason = check() || (document.hidden ? 'Hãy quay lại trang bài thi để tiếp tục.' : '');
    setError(reason);
    return reason;
  };
  const resume = () => {
    if (ready()) return false;
    shield.lower('capture');
    shield.lower('lock');
    tracker.resolve(); setError(''); return true;
  };
  /** True while answers must not be accepted. */
  // Session states (offline, page not received, submitted…) are handled by the page itself, so
  // that its own recovery actions such as retrying a page stay possible.
  const blocked = () => profile.monitored && (holding.current || outside.current || tracker.isOpen() || shield.covered() || shield.has('lock') || !!state(true));
  return { profile, screenState, error, checking, prepare, inspect, ready, resume, blocked, shield };
}
