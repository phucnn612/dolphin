// During a monitored attempt, watch only what Dolphin itself owns: the protection attributes on
// <html>, the inline styles that pin the paper and the cover, and elements added directly to
// <body>. Nothing about other scripts or extensions is read; the page only notices that its
// own protection was changed (restored at once and reported) or that something was inserted
// next to it (counted as context, since extensions do this routinely).
import { SHIELD_ATTRIBUTE, STATE_ATTRIBUTE, CONTENT_SELECTOR, COVER_SELECTOR } from './examShield.js';

/**
 * Compare the page with what the shield last applied:
 *   'ok'       – intact
 *   'fresh'    – an element the shield never styled (React re-mounted it): style it, no report
 *   'tampered' – attributes or styles the shield set were changed by someone else
 */
export function protectionStatus(doc, shield) {
  const root = doc.documentElement;
  const state = shield.state();
  const attrs = state === 'open'
    ? !root.hasAttribute(SHIELD_ATTRIBUTE) && !root.hasAttribute(STATE_ATTRIBUTE)
    : root.getAttribute(STATE_ATTRIBUTE) === state && root.getAttribute(SHIELD_ATTRIBUTE) === shield.reasons().join(' ');
  if (!attrs) return 'tampered';
  const want = [];
  const content = doc.querySelector(CONTENT_SELECTOR), cover = doc.querySelector(COVER_SELECTOR);
  if (state === 'covered') want.push([content, 'visibility', 'hidden']);
  else if (state !== 'open') want.push([content, 'display', 'none']);
  if (state === 'covered' || state === 'locked') want.push([cover, 'display', 'flex'], [cover, 'opacity', '1']);
  let fresh = false;
  for (const [el, name, value] of want) {
    if (!el) continue;
    if (el.style.getPropertyValue(name) === value && el.style.getPropertyPriority(name) === 'important') continue;
    if (el.getAttribute('data-exam-pinned') === null) fresh = true; else return 'tampered';
  }
  return fresh ? 'fresh' : 'ok';
}

/**
 * @param {{ onTamper?: () => void, onForeign?: (count: number) => void }} handlers
 * @returns {() => void} stop watching
 */
export function watchExamDom(win, shield, { onTamper = () => {}, onForeign = () => {} } = {}) {
  const doc = win.document;
  if (typeof win.MutationObserver !== 'function' || !doc?.body) return () => {};
  const verify = () => {
    const status = protectionStatus(doc, shield);
    if (status === 'ok') return;
    shield.reapply();
    if (status === 'tampered') onTamper();
  };
  // Watch the two stable React siblings, not every style change in the question.
  const content = doc.querySelector(CONTENT_SELECTOR);
  const cover = doc.querySelector(COVER_SELECTOR);
  const host = cover?.parentNode;
  const attributes = new win.MutationObserver(verify);
  const children = new win.MutationObserver(records => {
    let foreign = 0;
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && node.id !== 'root') foreign++;
    if (foreign) onForeign(foreign);
  });
  const structure = new win.MutationObserver(() => {
    // During navigation React removes the paper too. Never reinsert into an old tree.
    if (!host?.isConnected || content?.parentNode !== host || cover.parentNode === host) return;
    if (host.querySelector(COVER_SELECTOR)) return;
    host.insertBefore(cover, content);
    shield.reapply();
    onTamper();
  });
  attributes.observe(doc.documentElement, { attributes: true, attributeFilter: [SHIELD_ATTRIBUTE, STATE_ATTRIBUTE] });
  for (const el of [content, cover]) {
    if (el) attributes.observe(el, { attributes: true, attributeFilter: ['style'] });
  }
  if (host) structure.observe(host, { childList: true });
  children.observe(doc.body, { childList: true });
  return () => { attributes.disconnect(); children.disconnect(); structure.disconnect(); };
}
