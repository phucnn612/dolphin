// 2.2.1 – central content protection: states, covers raised inside the event handler, capture
// chords and rapid transitions. These are unit tests with simulated events (no real browser,
// no operating-system capture); see tests/l22-e2e.browser.mjs for the real-browser checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShield, shieldState, COVER_REASONS, SHIELD_ATTRIBUTE, STATE_ATTRIBUTE } from '../src/features/exams/utils/examShield.js';
import { strictGuard, captureChord } from '../src/features/exams/utils/strictGuard.js';
import { createViolationTracker } from '../src/features/exams/utils/examSecurity.js';

const fakeRoot = () => { const attrs = new Map(); return { attrs, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) }; };

function guarded({ focus = true, platform = 'Win32' } = {}) {
  const win = new EventTarget(), doc = new EventTarget(), root = Object.assign(new EventTarget(), fakeRoot());
  const timers = new Map(); let seq = 0;
  Object.assign(win, { document: doc, innerWidth: 900, innerHeight: 600, PointerEvent: Event, navigator: { platform },
    setTimeout: (fn, ms) => { timers.set(++seq, fn); return seq; }, clearTimeout: id => timers.delete(id) });
  Object.assign(doc, { documentElement: root, hidden: false });
  const tracker = createViolationTracker(() => 0);
  const records = [];
  tracker.setReport({ violation: r => records.push(r), update() {} });
  const shield = createShield(root);
  const cleanup = strictGuard(win, { monitored: true, focus, fullscreen: true, countEveryLeave: !focus }, tracker, () => {}, { current: false }, { current: false }, shield);
  const send = (target, type, props = {}) => { const e = Object.assign(new Event(type, { cancelable: true }), props); target.dispatchEvent(e); return e; };
  return { win, doc, root, shield, tracker, records, cleanup, send, fire: () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } } };
}

test('states are ordered so a session problem is never shown as a short cover', () => {
  assert.equal(shieldState(new Set()), 'open');
  assert.equal(shieldState(new Set(['away'])), 'covered');
  assert.equal(shieldState(new Set(['away', 'lock'])), 'locked');
  assert.equal(shieldState(new Set(['lock', 'offline'])), 'offline');
  assert.equal(shieldState(new Set(['offline', 'expired'])), 'expired');
  assert.equal(shieldState(new Set(['expired', 'submitted'])), 'submitted');
  assert.equal(shieldState(new Set(['submitted', 'lost', 'hold'])), 'lost');
  assert.equal(shieldState(new Set(['loading'])), 'loading');
  assert.throws(() => createShield(fakeRoot()).raise('typo'));
});

test('the paper opens only when every reason is gone, and the attributes follow at once', () => {
  const root = fakeRoot(), shield = createShield(root), seen = [];
  shield.subscribe((up, state) => seen.push(state));
  shield.raise('blur'); shield.raise('lock'); shield.raise('fullscreen');
  assert.equal(root.attrs.get(STATE_ATTRIBUTE), 'locked');
  shield.lower('lock');
  assert.equal(root.attrs.get(STATE_ATTRIBUTE), 'covered', 'a resolved lock does not reveal a paper still covered');
  shield.lower('blur');
  assert.equal(shield.state(), 'covered');
  shield.lower('fullscreen');
  assert.equal(root.attrs.has(SHIELD_ATTRIBUTE), false);
  assert.equal(root.attrs.has(STATE_ATTRIBUTE), false);
  assert.deepEqual(seen, ['covered', 'locked', 'locked', 'covered', 'covered', 'open']);
  assert.equal(shield.covered(), false);
});

test('each monitored event covers the paper inside its own handler', () => {
  const { win, doc, shield, records, cleanup, send } = guarded();
  send(win, 'blur');
  assert.ok(shield.has('blur')); assert.equal(records.at(-1).code, 'focus');
  doc.hidden = true; send(doc, 'visibilitychange');
  assert.ok(shield.has('hidden'));
  send(win, 'beforeprint');
  assert.ok(shield.has('print'));
  send(win, 'afterprint');
  assert.equal(shield.has('print'), false);
  send(doc, 'enterpictureinpicture');
  assert.ok(shield.has('pip'));
  doc.hidden = false;
  send(win, 'pagehide');
  assert.ok(shield.has('hidden'));
  cleanup();
  assert.deepEqual(shield.reasons().filter(r => COVER_REASONS.includes(r)), [], 'every cover is removed with the guard');
});

test('phones and tablets are not covered when the keyboard or a system sheet takes focus', () => {
  const { win, shield, cleanup, send } = guarded({ focus: false });
  send(win, 'blur');
  assert.equal(shield.has('blur'), false);
  cleanup();
});

test('capture chords cover while held: Windows key, PrintScreen, Cmd+Shift on macOS; typing never does', () => {
  assert.equal(captureChord({ key: 'Meta', code: 'MetaLeft' }, false), true);
  assert.equal(captureChord({ key: 'PrintScreen', code: 'PrintScreen' }, false), true);
  assert.equal(captureChord({ key: 'Meta', metaKey: true }, true), false, 'Cmd alone is used for editing on macOS');
  assert.equal(captureChord({ key: 'Shift', metaKey: true, shiftKey: true }, true), true);
  assert.equal(captureChord({ key: 'a', code: 'KeyA' }, false), false);
  assert.equal(captureChord({ key: 'Meta', isComposing: true }, false), false);
  const { win, shield, records, cleanup, send } = guarded();
  send(win, 'keydown', { key: 'Meta', code: 'MetaLeft', metaKey: true });
  assert.ok(shield.has('capture'), 'covered before the system shortcut completes');
  assert.equal(records.length, 0, 'holding the key alone is not an event');
  send(win, 'keyup', { key: 'Meta', code: 'MetaLeft' });
  assert.equal(shield.has('capture'), false);
  cleanup();
  const mac = guarded({ platform: 'MacIntel' });
  mac.send(mac.win, 'keydown', { key: 'Meta', metaKey: true });
  assert.equal(mac.shield.has('capture'), false);
  mac.send(mac.win, 'keydown', { key: 'Shift', metaKey: true, shiftKey: true });
  assert.ok(mac.shield.has('capture'));
  mac.send(mac.win, 'keydown', { key: '3', code: 'Digit3', metaKey: true, shiftKey: true });
  assert.equal(mac.records.at(-1).code, 'captureKey');
  mac.cleanup();
});

test('rapid pointer leaves and returns settle on the real final state with no leftover reasons', () => {
  const { win, doc, root, shield, records, cleanup, send } = guarded();
  for (let i = 0; i < 200; i++) {
    send(doc, 'pointerout', { pointerType: 'mouse', relatedTarget: null });
    send(doc, 'pointermove', { pointerType: 'mouse', clientX: 50, clientY: 50 });
  }
  assert.equal(shield.up(), false);
  assert.equal(root.attrs.has(SHIELD_ATTRIBUTE), false);
  assert.equal(records.length, 0, 'brief edge crossings are covers, not events');
  send(win, 'pointerdown', { button: 2, pointerType: 'mouse' });
  send(doc, 'pointerout', { pointerType: 'mouse', relatedTarget: null });
  assert.deepEqual(shield.reasons().sort(), ['away', 'hold']);
  send(win, 'pointerup', { button: 2, pointerType: 'mouse' });
  assert.deepEqual(shield.reasons(), ['away'], 'still covered while the pointer is outside');
  cleanup();
});
