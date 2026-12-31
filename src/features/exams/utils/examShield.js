// Central protection of the exam paper (Cấp 2). One attribute on <html> lists every reason the
// paper must not be visible; it is set synchronously in the event handler that detected the
// risk, before any storage, network or React work. The paper opens again only when the last
// reason is gone. CSS reads the attributes, so no render is needed to hide anything.
//
// Reasons fall into states that the page shows differently (highest first):
//   lost       – another window owns the attempt
//   submitted  – the attempt was submitted (or is being submitted)
//   expired    – time is up
//   offline    – the server has not confirmed the session recently
//   locked     – a monitoring event locked the attempt; only a server-confirmed resume reopens it
//   covered    – a short, self-clearing cover: pointer away, right button held, capture key held,
//                window blurred, page hidden, fullscreen left, print preview, PiP, extra screen
//   loading    – a page of the paper is being exchanged
export const SHIELD_ATTRIBUTE = 'data-exam-shield';
export const STATE_ATTRIBUTE = 'data-exam-state';
export const CONTENT_SELECTOR = '.strict-exam-content';

export const COVER_REASONS = Object.freeze(['away', 'hold', 'capture', 'blur', 'hidden', 'fullscreen', 'print', 'pip', 'screens']);
const STATES = [
  ['lost', ['lost']], ['submitted', ['submitted']], ['expired', ['expired']], ['offline', ['offline']],
  ['locked', ['lock']], ['covered', COVER_REASONS], ['loading', ['loading']],
];
const KNOWN = new Set(STATES.flatMap(([, reasons]) => reasons));

/** The state a set of reasons puts the paper in: 'open' when nothing hides it. */
export function shieldState(reasons) {
  for (const [state, list] of STATES) if (list.some(reason => reasons.has(reason))) return state;
  return 'open';
}

export const COVER_SELECTOR = '.exam-cover';

/**
 * Inline !important styles on the paper and the cover, in addition to the stylesheet: a style
 * sheet injected by another script cannot reveal the paper while a reason holds.
 */
function pin(root, state) {
  const content = root?.querySelector?.(CONTENT_SELECTOR), cover = root?.querySelector?.(COVER_SELECTOR);
  if (content?.style) {
    content.style.removeProperty('visibility');
    content.style.removeProperty('display');
    if (state === 'covered') content.style.setProperty('visibility', 'hidden', 'important');
    else if (state !== 'open') content.style.setProperty('display', 'none', 'important');
    // Marks an element this shield styled, so a later loss of the style is known to be outside interference.
    content.setAttribute?.('data-exam-pinned', state);
  }
  if (cover?.style) {
    if (state === 'covered' || state === 'locked') {
      cover.style.setProperty('display', 'flex', 'important');
      cover.style.setProperty('opacity', '1', 'important');
    } else { cover.style.removeProperty('display'); cover.style.removeProperty('opacity'); }
    cover.setAttribute?.('data-exam-pinned', state);
  }
}

export function createShield(root) {
  const reasons = new Set();
  const listeners = new Set();
  let shown = 'open';
  const apply = () => {
    const state = shieldState(reasons);
    if (reasons.size) {
      root?.setAttribute?.(SHIELD_ATTRIBUTE, [...reasons].join(' '));
      root?.setAttribute?.(STATE_ATTRIBUTE, state);
    } else {
      root?.removeAttribute?.(SHIELD_ATTRIBUTE);
      root?.removeAttribute?.(STATE_ATTRIBUTE);
    }
    pin(root, state);
    shown = state;
    for (const listener of listeners) listener(reasons.size > 0, state);
  };
  const shield = {
    raise(reason) {
      if (!KNOWN.has(reason)) throw new Error('Unknown shield reason: ' + reason);
      if (!reasons.has(reason)) { reasons.add(reason); apply(); }
    },
    lower(reason) { if (reasons.delete(reason)) apply(); },
    /** Raise or lower in one call, e.g. from a React effect. */
    set(reason, on) { if (on) shield.raise(reason); else shield.lower(reason); },
    clear() { if (reasons.size) { reasons.clear(); apply(); } },
    /** Write the attributes and pinned styles again (after outside interference or a re-mounted element). */
    reapply: () => apply(),
    has: reason => reasons.has(reason),
    up: () => reasons.size > 0,
    /** Covers only: true while a self-clearing reason (not a lock or session state) holds. */
    covered: () => COVER_REASONS.some(reason => reasons.has(reason)),
    state: () => shown,
    reasons: () => [...reasons],
    /** fn(up, state) on every change; returns the unsubscribe function. */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return shield;
}

/** Whether an event target belongs to the exam paper. */
export function insidePaper(target) {
  return !!target?.closest?.(CONTENT_SELECTOR);
}
