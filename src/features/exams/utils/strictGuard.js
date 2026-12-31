import { GUARD, BEHAVIOR } from '../../../../functions/monitorConfig.js';
import { createShield, insidePaper, COVER_REASONS } from './examShield.js';

// Hide immediately. Ignore a brief edge crossing unless another signal confirms it.
export const EDGE_DELAY = GUARD.edgeDelayMs;
export const RIGHT_HOLD_MS = GUARD.rightHoldMs;
export const STILL_HOLD_MS = GUARD.stillHoldMs;
const messages = {
  rightHold: 'Bạn đã giữ chuột phải từ một giây. Hãy thả chuột để tiếp tục.',
  longHold: 'Phát hiện nhấn giữ chuột lâu trên vùng đề thi.',
  captureKey: 'Không sử dụng phím chụp màn hình khi thi.',
  pointer: 'Con trỏ chuột đã rời vùng thi. Hãy đưa chuột trở lại.',
  focus: 'Cửa sổ bài thi mất tiêu điểm. Hãy quay lại cửa sổ này.',
  clipboard: 'Không được sao chép, cắt hoặc dán khi thi.',
  drag: 'Không được kéo hoặc thả dữ liệu khi thi.',
  shortcut: 'Phím tắt này bị chặn trong lúc thi.',
  print: 'Không được in hoặc xem trước bản in khi thi.',
  pip: 'Hãy đóng cửa sổ hình trong hình của trang thi.',
  hidden: 'Trang thi đã bị đóng hoặc tạm ngưng.',
};

const isMac = win => /Mac|iPhone|iPad/.test(win.navigator?.platform || win.navigator?.userAgentData?.platform || '');

/**
 * Keys that usually start an operating-system capture: hide the paper while they are held so a
 * capture taken a moment later shows the cover. Windows key (Win+Shift+S, Win+PrintScreen) on
 * Windows and Linux; Cmd+Shift (Cmd+Shift+3/4/5) on macOS. Never triggered while composing text.
 */
export function captureChord(e, mac) {
  if (e.isComposing) return false;
  const key = e.key || '';
  if (key === 'PrintScreen' || e.code === 'PrintScreen') return true;
  return mac ? !!(e.metaKey && e.shiftKey) : key === 'Meta' || key === 'OS' || e.code === 'MetaLeft' || e.code === 'MetaRight';
}

export function shortcut(e) {
  if (e.isComposing || e.getModifierState?.('AltGraph')) return '';
  const key = (e.code?.replace(/^Key/, '') || e.key || '').toLowerCase();
  if (key === 'printscreen' || (e.metaKey && e.shiftKey && ['s', 'digit3', 'digit4', 'digit5'].includes(key))) return 'captureKey';
  if (key === 'contextmenu' || (e.shiftKey && key === 'f10')) return 'shortcut';
  if (key === 'f12') return 'shortcut';
  if (key === 'insert' && (e.shiftKey || e.ctrlKey)) return 'clipboard';
  if (!(e.ctrlKey || e.metaKey)) return '';
  if (key === 'p') return 'print';
  if (['c', 'x', 'v'].includes(key)) return 'clipboard';
  if (['u', 's'].includes(key) || ((e.shiftKey || e.altKey) && ['i', 'j', 'k'].includes(key))) return 'shortcut';
  return '';
}

/**
 * Installs every listener a monitored attempt needs and returns one cleanup function.
 * `observe(kind, code)` (optional) receives 'blocked' for each cancelled action, for the
 * behaviour aggregates; it never receives what was typed or where the pointer moved.
 */
export function strictGuard(win, profile, tracker, check, outside, holding = { current: false },
  shield = createShield(win.document.documentElement), observe = () => {}) {
  const doc = win.document, root = doc.documentElement;
  const listeners = [];
  let timer;
  function on(target, type, handler, capture = false) {
    target.addEventListener(type, handler, { capture });
    listeners.push(() => target.removeEventListener(type, handler, { capture }));
  }
  function lock(code) {
    if (!tracker.isOpen()) tracker.raise({ code, message: messages[code] });
  }

  const mouse = e => (!e.pointerType || e.pointerType === 'mouse') && !e.sourceCapabilities?.firesTouchEvents;
  // Pointer and compatibility mouse events can describe the same physical press.
  // A secondary press conceals the paper synchronously, even before contextmenu.
  let press;
  const clock = () => win.performance?.now() ?? Date.now();
  function release(cancel = false) {
    if (!press) return;
    const { code, started, delay, timeout } = press;
    press = null;
    win.clearTimeout(timeout);
    if (!cancel && clock() - started >= delay) lock(code);
    if (holding.current) {
      holding.current = false;
      shield.lower('hold');
    }
  }
  function down(e) {
    if (!mouse(e) || doc.hidden || ![0, 1, 2].includes(e.button)) return;
    const right = e.button === 2 || (e.button === 0 && e.ctrlKey && /Mac/.test(win.navigator?.platform || ''));
    if (right) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!press) { observe('blocked', 'mouse'); observe('hold'); }
    }
    if (tracker.isOpen() || (press && (!right || holding.current))) return;
    if (!right && (e.target?.closest?.('textarea,input,select,button,a,[contenteditable]') ||
        e.clientX >= root.clientWidth || e.clientY >= root.clientHeight)) return;
    release(true);
    const code = right ? 'rightHold' : 'longHold';
    const delay = right ? RIGHT_HOLD_MS : STILL_HOLD_MS;
    if (right) {
      holding.current = true;
      shield.raise('hold');
    }
    const current = { code, delay, started: clock(), button: e.button, x: e.clientX, y: e.clientY };
    press = current;
    current.timeout = win.setTimeout(() => {
      if (press === current) lock(code);
    }, delay);
  }
  function up(e) {
    if (mouse(e) && press?.button === e.button) release();
  }
  // Activity is only a time stamp for the behaviour totals, at most once a second.
  let activeAt = -Infinity;
  const active = () => { const t = clock(); if (t - activeAt >= BEHAVIOR.activityThrottleMs) { activeAt = t; observe('activity'); } };
  function moving(e) {
    active();
    // A capture chord whose key-up the page never saw (focus moved away) ends here.
    if (shield.has('capture') && !e.metaKey && !e.getModifierState?.('Meta')) shield.lower('capture');
    if (!press || !mouse(e)) return;
    const mask = [1, 4, 2][press.button];
    if (Number.isInteger(e.buttons) && !(e.buttons & mask)) release();
    else if (!holding.current && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) release(true);
  }
  const cancel = () => release(true);
  for (const type of ['pointerdown', 'mousedown']) on(win, type, down, true);
  for (const type of ['pointerup', 'mouseup']) on(win, type, up, true);
  for (const type of ['pointermove', 'mousemove']) on(win, type, moving, true);
  on(win, 'pointercancel', e => { if (mouse(e)) cancel(); }, true);
  // Covers come first in each handler, before any tracker, storage or network work.
  on(win, 'blur', () => { if (profile.focus) shield.raise('blur'); cancel(); });
  on(doc, 'visibilitychange', () => { if (doc.hidden) { shield.raise('hidden'); cancel(); } });
  on(win, 'contextmenu', e => {
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  const mac = isMac(win);
  on(win, 'keyup', e => {
    if (e.key === 'PrintScreen' || e.code === 'PrintScreen') { shield.raise('capture'); stop(e, 'captureKey'); return; }
    // The chord is over once its modifiers are released; a capture that did happen also blurred
    // the window, which locked the attempt.
    if (shield.has('capture') && !(mac ? e.metaKey && e.shiftKey : e.metaKey)) shield.lower('capture');
  }, true);

  function leave(e) {
    if (!mouse(e) || e.relatedTarget != null || doc.hidden || outside.current) return;
    outside.current = true;
    shield.raise('away');
    timer = win.setTimeout(() => { if (outside.current) lock('pointer'); }, EDGE_DELAY);
  }
  function move(e) {
    if (!mouse(e)) return;
    // A control holding pointer capture can receive moves beyond the viewport.
    if (e.clientX < 0 || e.clientY < 0 || e.clientX >= win.innerWidth || e.clientY >= win.innerHeight) {
      leave(e);
      return;
    }
    if (!outside.current) return;
    win.clearTimeout(timer);
    outside.current = false;
    shield.lower('away');
    check();
  }
  if (profile.focus) {
    on(win, 'blur', () => lock('focus'));
    on(root, 'pointerleave', leave);
    on(doc, 'pointerout', leave, true);
    if (!win.PointerEvent) {
      on(root, 'mouseleave', leave);
      on(doc, 'mouseout', leave, true);
    }
    for (const type of ['pointerover', 'pointermove', 'pointerdown', 'mousemove']) on(doc, type, move, true);
  }

  function stop(e, code) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) {
      observe('blocked', code === 'drag' ? 'mouse' : 'keys');
      lock(code);
    }
  }
  // Content under the shield must not change: hidden fields keep focus for a quick return,
  // so their keystrokes are discarded rather than typed blind. IME composition is not affected
  // while the paper is visible.
  const shielded = e => (shield.up() || tracker.isOpen()) && insidePaper(e.target);
  const discard = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  on(win, 'keydown', e => {
    active();
    if (captureChord(e, mac) && !shield.has('capture')) { shield.raise('capture'); observe('captureChord'); }
    const code = shortcut(e);
    if (code) stop(e, code);
    else if (shielded(e)) discard(e);
  }, true);
  on(win, 'auxclick', e => { if (e.button === 1) e.preventDefault(); }, true);
  on(win, 'selectstart', e => {
    if (!e.target?.closest?.('textarea,input,[contenteditable]') && insidePaper(e.target)) e.preventDefault();
  }, true);
  on(win, 'resize', check);
  for (const type of ['copy', 'cut', 'paste']) on(win, type, e => stop(e, 'clipboard'), true);
  for (const type of ['dragstart', 'drop']) on(win, type, e => stop(e, 'drag'), true);
  on(win, 'dragover', e => e.preventDefault(), true);
  on(win, 'beforeinput', e => {
    if (/^insertFrom(?:Paste|Drop|Yank)/.test(e.inputType)) {
      stop(e, e.inputType === 'insertFromDrop' ? 'drag' : 'clipboard');
    } else if (shielded(e) && e.cancelable) discard(e);
  }, true);
  on(win, 'beforeprint', () => { shield.raise('print'); lock('print'); });
  on(win, 'afterprint', () => { shield.lower('print'); check(); });
  on(doc, 'enterpictureinpicture', () => { shield.raise('pip'); lock('pip'); }, true);
  on(doc, 'leavepictureinpicture', check, true);
  const restore = () => { if (!doc.hidden) tracker.visible(); check(); };
  on(win, 'pageshow', restore);
  on(doc, 'resume', restore);
  const suspend = () => { shield.raise('hidden'); cancel(); if (!tracker.hidden(profile.countEveryLeave)) lock('hidden'); };
  on(win, 'pagehide', suspend);
  on(doc, 'freeze', suspend);
  return () => {
    cancel();
    for (const remove of listeners) remove();
    listeners.length = 0;
    win.clearTimeout(timer);
    outside.current = false;
    for (const reason of COVER_REASONS) shield.lower(reason);
  };
}
