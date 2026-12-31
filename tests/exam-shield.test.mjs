// 2.1.1 – immediate shielding, input discarding, deduplication and listener cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShield, insidePaper, SHIELD_ATTRIBUTE } from '../src/features/exams/utils/examShield.js';
import { strictGuard, shortcut } from '../src/features/exams/utils/strictGuard.js';
import { createViolationTracker } from '../src/features/exams/utils/examSecurity.js';

function fakeRoot() {
  const attrs = new Map();
  return { attrs, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) };
}

/** A window whose listeners and timers are counted, so cleanup can be proven complete. */
function countingWindow() {
  const live = new Map();
  const counted = target => {
    const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
    target.addEventListener = (type, fn, options) => { live.set(target.name + ':' + type + ':' + live.size, { target, type, fn }); add(type, fn, options); };
    target.removeEventListener = (type, fn, options) => {
      for (const [key, entry] of live) if (entry.target === target && entry.type === type && entry.fn === fn) { live.delete(key); break; }
      remove(type, fn, options);
    };
    return target;
  };
  const win = counted(Object.assign(new EventTarget(), { name: 'win' }));
  const doc = counted(Object.assign(new EventTarget(), { name: 'doc' }));
  const root = Object.assign(new EventTarget(), fakeRoot());
  const timers = new Map(); let seq = 0;
  Object.assign(win, {
    document: doc, innerWidth: 900, innerHeight: 600, PointerEvent: Event, navigator: { platform: 'Win32' },
    setTimeout: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; }, clearTimeout: id => timers.delete(id),
  });
  doc.documentElement = root;
  return { win, doc, root, live, timers };
}

function setup({ focus = true } = {}) {
  const { win, doc, root, live, timers } = countingWindow();
  let t = 0;
  const tracker = createViolationTracker(() => t);
  const records = [], observed = [];
  tracker.setReport({ violation: r => records.push(r), update: p => Object.assign(records.at(-1), p) });
  const shield = createShield(root);
  const outside = { current: false }, holding = { current: false };
  const cleanup = strictGuard(win, { focus, countEveryLeave: !focus }, tracker, () => {}, outside, holding, shield, (k, c) => observed.push([k, c]));
  const send = (target, type, props = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), props);
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const fire = () => { for (const [id, { fn }] of [...timers]) { timers.delete(id); fn(); } };
  return { win, doc, root, live, timers, tracker, records, observed, shield, cleanup, send, fire, wait: ms => { t += ms; } };
}

const paperTarget = { closest: selector => (selector === '.strict-exam-content' ? {} : null) };
const answerBox = { closest: selector => (selector.includes('textarea') || selector === '.strict-exam-content' ? {} : null) };

test('the shield holds several reasons on one attribute and only drops when all are gone', () => {
  const root = fakeRoot();
  const shield = createShield(root);
  const seen = [];
  const stop = shield.subscribe(up => seen.push(up));
  shield.raise('away'); shield.raise('hold'); shield.raise('hold');
  assert.equal(root.attrs.get(SHIELD_ATTRIBUTE), 'away hold');
  shield.lower('away');
  assert.equal(root.attrs.get(SHIELD_ATTRIBUTE), 'hold');
  assert.equal(shield.up(), true);
  shield.lower('hold');
  assert.equal(root.attrs.has(SHIELD_ATTRIBUTE), false);
  stop(); shield.raise('away'); shield.clear();
  assert.deepEqual(seen, [true, true, true, false]);
  assert.equal(insidePaper(paperTarget), true);
  assert.equal(insidePaper({}), false);
  assert.equal(insidePaper(null), false);
});

test('a secondary press shields synchronously; typing into the hidden paper is discarded, shortcuts still detected', () => {
  const { win, root, send, shield, records, observed, cleanup } = setup();
  assert.equal(send(win, 'pointerdown', { button: 2, pointerType: 'mouse' }), true);
  assert.equal(root.attrs.get(SHIELD_ATTRIBUTE), 'hold');
  send(win, 'mousedown', { button: 2 });
  // One blocked action and one right-button press, however many event kinds describe it.
  assert.deepEqual(observed.filter(([kind]) => kind !== 'activity'), [['blocked', 'mouse'], ['hold', undefined]], 'pointer and compatibility mouse events are one action');
  const typed = Object.assign(new Event('keydown', { cancelable: true }), { key: 'a', code: 'KeyA' });
  Object.defineProperty(typed, 'target', { value: answerBox });
  win.dispatchEvent(typed);
  assert.equal(typed.defaultPrevented, true);
  const typedOutside = Object.assign(new Event('keydown', { cancelable: true }), { key: 'a', code: 'KeyA' });
  Object.defineProperty(typedOutside, 'target', { value: {} });
  win.dispatchEvent(typedOutside);
  assert.equal(typedOutside.defaultPrevented, false, 'controls outside the paper stay usable');
  assert.ok(send(win, 'keydown', { code: 'PrintScreen' }));
  assert.equal(records.at(-1).code, 'captureKey');
  send(win, 'pointerup', { button: 2, pointerType: 'mouse' });
  // The right-button cover ends with the press; the capture cover lasts until the capture chord is over.
  assert.equal(shield.has('hold'), false);
  assert.equal(shield.has('capture'), true);
  send(win, 'keyup', { code: 'PrintScreen', key: 'PrintScreen' });
  assert.equal(shield.has('capture'), true, 'releasing PrintScreen itself is part of the capture');
  send(win, 'pointermove', { pointerType: 'mouse', clientX: 10, clientY: 10 });
  assert.equal(shield.up(), false);
  cleanup();
});

test('typing is untouched while the paper is visible, including Vietnamese IME composition and AltGr', () => {
  const { win, cleanup } = setup();
  for (const props of [{ key: 'a', code: 'KeyA' }, { key: 'Process', code: 'KeyW', isComposing: true }, { key: 'ư', code: 'BracketLeft' },
    { key: 'v', code: 'KeyV', isComposing: true, ctrlKey: true }, { key: '@', code: 'KeyQ', ctrlKey: true, altKey: true, getModifierState: k => k === 'AltGraph' }]) {
    const e = Object.assign(new Event('keydown', { cancelable: true }), props);
    Object.defineProperty(e, 'target', { value: answerBox });
    win.dispatchEvent(e);
    assert.equal(e.defaultPrevented, false, JSON.stringify(props));
  }
  const composing = Object.assign(new Event('beforeinput', { cancelable: false }), { inputType: 'insertCompositionText' });
  win.dispatchEvent(composing);
  assert.equal(shortcut({ code: 'KeyC', ctrlKey: true, isComposing: true }), '');
  cleanup();
});

test('one physical action is recorded once: Ctrl+P then the print dialog, Alt+Tab then fullscreen and hiding', () => {
  const { win, doc, send, records, tracker, cleanup, wait } = setup();
  send(win, 'keydown', { ctrlKey: true, code: 'KeyP' });
  send(win, 'beforeprint');
  assert.deepEqual(records.map(r => r.code), ['print']);
  tracker.resolve();
  send(win, 'blur');
  wait(300);
  send(doc, 'visibilitychange');
  send(win, 'pagehide');
  assert.deepEqual(records.map(r => r.code), ['print', 'focus']);
  cleanup();
});

test('every listener and timer installed for an attempt is removed when it ends', () => {
  const { win, live, timers, send, cleanup, fire } = setup();
  assert.ok(live.size >= 25, 'pointer, mouse, keyboard, focus, clipboard, print and lifecycle listeners are installed');
  send(win, 'pointerdown', { button: 2, pointerType: 'mouse' });
  send(win.document, 'pointerout', { pointerType: 'mouse', relatedTarget: null });
  assert.ok(timers.size > 0);
  cleanup();
  assert.equal(live.size, 0, [...live.keys()].join(', '));
  assert.equal(timers.size, 0);
  fire();
  // A repeated mount/unmount (React strict mode, reopening) never accumulates listeners.
  for (let i = 0; i < 5; i++) setup().cleanup();
});

test('blocked actions are reported as counts by kind, never with what was typed', () => {
  const { win, send, observed, tracker, cleanup } = setup();
  send(win, 'paste'); tracker.resolve();
  send(win, 'keydown', { ctrlKey: true, code: 'KeyC', repeat: true });
  send(win, 'dragstart'); tracker.resolve();
  assert.deepEqual(observed.filter(([kind]) => kind === 'blocked'), [['blocked', 'keys'], ['blocked', 'mouse']]);
  // Only kinds and, for blocked actions, mouse/keys: never a key value, text or position.
  assert.ok(observed.every(([kind, detail]) => ['blocked', 'activity'].includes(kind) && [undefined, 'keys', 'mouse'].includes(detail)));
  cleanup();
});

test('text selection and middle-click are refused on the paper only', () => {
  const { win, cleanup } = setup();
  const select = new Event('selectstart', { cancelable: true });
  Object.defineProperty(select, 'target', { value: paperTarget });
  win.dispatchEvent(select);
  assert.equal(select.defaultPrevented, true);
  const inField = new Event('selectstart', { cancelable: true });
  Object.defineProperty(inField, 'target', { value: answerBox });
  win.dispatchEvent(inField);
  assert.equal(inField.defaultPrevented, false, 'students can still select their own answer text');
  const middle = Object.assign(new Event('auxclick', { cancelable: true }), { button: 1 });
  win.dispatchEvent(middle);
  assert.equal(middle.defaultPrevented, true);
  cleanup();
});
