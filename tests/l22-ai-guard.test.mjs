// 2.2.2 – Dolphin AI off during a monitored exam, and protection that restores itself.
// Unit tests with stand-in storage and DOM objects; the real-browser checks are in l22-e2e.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { examActive, EXAM_ACTIVE_KEY, updateMarks } from '../src/shared/utils/examActivity.js';
import { createShield, SHIELD_ATTRIBUTE, STATE_ATTRIBUTE } from '../src/features/exams/utils/examShield.js';
import { protectionStatus, watchExamDom } from '../src/features/exams/utils/domWatch.js';

test('the exam marker turns the assistant off only while a monitored attempt is signalling', () => {
  const store = new Map();
  const read = key => store.get(key) ?? null;
  assert.equal(examActive(1000, read), false);
  store.set(EXAM_ACTIVE_KEY, JSON.stringify({ attempt: 'abc', until: 61000 }));
  assert.equal(examActive(60000, read), true);
  assert.equal(examActive(61001, read), false, 'a closed or crashed exam tab expires on its own');
  store.set(EXAM_ACTIVE_KEY, '{bad json');
  assert.equal(examActive(0, read), false);
  assert.doesNotMatch(JSON.stringify({ attempt: 'abc', until: 1 }), /content|question/);
});

/** Element and document stand-ins with real inline-style semantics. */
function element(cls) {
  const props = new Map(), attrs = new Map();
  return { cls, attrs,
    style: { setProperty: (n, v, p) => props.set(n, [v, p]), removeProperty: n => props.delete(n),
      getPropertyValue: n => props.get(n)?.[0] ?? '', getPropertyPriority: n => props.get(n)?.[1] ?? '' },
    setAttribute: (k, v) => attrs.set(k, v), getAttribute: k => (attrs.has(k) ? attrs.get(k) : null), hasAttribute: k => attrs.has(k), removeAttribute: k => attrs.delete(k) };
}
function page() {
  const root = element('html'), content = element('strict-exam-content'), cover = element('exam-cover');
  const els = { '.strict-exam-content': content, '.exam-cover': cover };
  root.querySelector = s => els[s];
  const doc = { documentElement: root, querySelector: s => els[s] };
  return { doc, root, content, cover, els };
}

test('the shield pins styles inline so an injected style sheet cannot reveal the paper', () => {
  const { doc, root, content, cover } = page();
  const shield = createShield(root);
  shield.raise('away');
  assert.equal(content.style.getPropertyValue('visibility'), 'hidden');
  assert.equal(content.style.getPropertyPriority('visibility'), 'important');
  assert.equal(cover.style.getPropertyValue('display'), 'flex');
  assert.equal(protectionStatus(doc, shield), 'ok');
  cover.style.removeProperty('opacity');
  assert.equal(protectionStatus(doc, shield), 'tampered');
  shield.reapply();
  assert.equal(cover.style.getPropertyValue('opacity'), '1');
  shield.raise('lock');
  assert.equal(content.style.getPropertyValue('display'), 'none');
  assert.equal(protectionStatus(doc, shield), 'ok');
  shield.clear();
  assert.equal(content.style.getPropertyValue('display'), '');
  assert.equal(protectionStatus(doc, shield), 'ok');
});

test('changed protection is told apart from a re-mounted element and restored', () => {
  const { doc, root, content, els } = page();
  const shield = createShield(root);
  shield.raise('blur');
  content.style.removeProperty('visibility');
  assert.equal(protectionStatus(doc, shield), 'tampered', 'a style the shield set was removed');
  shield.reapply();
  assert.equal(protectionStatus(doc, shield), 'ok');
  root.removeAttribute(STATE_ATTRIBUTE);
  assert.equal(protectionStatus(doc, shield), 'tampered', 'the state attribute was removed');
  shield.reapply();
  root.setAttribute(SHIELD_ATTRIBUTE, 'away');
  assert.equal(protectionStatus(doc, shield), 'tampered', 'reasons were rewritten');
  shield.reapply();
  els['.strict-exam-content'] = element('strict-exam-content');
  assert.equal(protectionStatus(doc, shield), 'fresh', 'a new element is styled without a report');
  shield.reapply();
  assert.equal(protectionStatus(doc, shield), 'ok');
});

test('the mounted paper keeps its cover but navigation never reattaches an old cover', () => {
  const { doc, root, content, cover, els } = page();
  const shield = createShield(root);
  const observers = new Map();
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(node) { observers.set(node, this.callback); }
    disconnect() { for (const [node, fn] of observers) if (fn === this.callback) observers.delete(node); }
  }
  doc.body = {};
  const host = { isConnected: true, querySelector: doc.querySelector, insertBefore(node, next) {
    assert.equal(next, content);
    node.parentNode = host;
    els['.exam-cover'] = node;
  } };
  cover.parentNode = content.parentNode = host;
  let locks = 0;
  const stop = watchExamDom({ document: doc, MutationObserver }, shield, { onTamper: () => { locks++; shield.raise('lock'); } });
  shield.raise('away');
  delete els['.exam-cover'];
  cover.parentNode = null;
  observers.get(host)();
  assert.equal(els['.exam-cover'], cover);
  assert.equal(shield.state(), 'locked');
  assert.equal(protectionStatus(doc, shield), 'ok');
  delete els['.exam-cover'];
  cover.parentNode = content.parentNode = null;
  observers.get(host)();
  assert.equal(cover.parentNode, null);
  assert.equal(locks, 1);
  stop();
  assert.equal(observers.size, 0);
});

test('ending one exam keeps the assistant off until the other exam ends or expires', () => {
  let marks = [];
  const read = () => JSON.stringify({ marks });
  marks = updateMarks('a', true, 10, read);
  marks = updateMarks('b', true, 20, read);
  marks = updateMarks('a', false, 30, read);
  assert.deepEqual(marks, [{ attempt: 'b', until: 60020 }]);
  assert.equal(examActive(40, read), true);
  assert.equal(examActive(60020, read), false);
});
