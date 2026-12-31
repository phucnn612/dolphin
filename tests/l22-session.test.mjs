// 2.2.3 – the writer ID survives a reload of the same tab but never a duplicated tab.
// BroadcastChannel and sessionStorage are stand-ins here; the real browser flow is in l22-e2e.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claimWriterId, rememberWriterId, answerWriterQueries, writerKey } from '../src/features/exams/utils/writerIdentity.js';

function hub() {
  const open = new Set();
  class Channel {
    constructor() { open.add(this); }
    postMessage(data) { for (const other of open) if (other !== this) queueMicrotask(() => other.onmessage?.({ data })); }
    close() { open.delete(this); }
  }
  return { Channel, open };
}
const storage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
let n = 0;
const random = () => '00000000-0000-4000-8000-' + String(++n).padStart(12, '0');

test('a reloaded tab keeps its writer ID when no other tab uses it', async () => {
  const { Channel } = hub(), store = storage();
  const first = await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel, random });
  assert.equal(first.reused, false);
  rememberWriterId({ examId: 'e', uid: 'u', id: first.id, storage: store });
  const reload = await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel, random, wait: 30 });
  assert.deepEqual(reload, { id: first.id, reused: true });
  assert.equal(store.getItem(writerKey('e', 'u')), first.id);
});

test('a duplicated tab gets a new ID because the original still answers for its own', async () => {
  const { Channel, open } = hub(), store = storage();
  const original = await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel, random });
  rememberWriterId({ examId: 'e', uid: 'u', id: original.id, storage: store });
  const stop = answerWriterQueries(() => original.id, Channel);
  const copy = await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel, random, wait: 200 });
  assert.equal(copy.reused, false);
  assert.notEqual(copy.id, original.id);
  stop();
  assert.equal(open.size, 0, 'every channel is closed');
});

test('without BroadcastChannel or storage the page always takes a fresh ID', async () => {
  const store = storage();
  store.setItem(writerKey('e', 'u'), '00000000-0000-4000-8000-000000000999');
  assert.equal((await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel: null, random })).reused, false);
  const broken = { getItem() { throw new Error('blocked'); } };
  assert.equal((await claimWriterId({ examId: 'e', uid: 'u', storage: broken, Channel: hub().Channel, random })).reused, false);
  store.setItem(writerKey('e', 'u'), 'not-a-uuid');
  assert.equal((await claimWriterId({ examId: 'e', uid: 'u', storage: store, Channel: hub().Channel, random })).reused, false);
});

test('a browser with the channel API disabled by policy can still start a fresh writer', async () => {
  class Disabled { constructor() { throw new Error('unavailable'); } }
  const saved = random();
  const claim = await claimWriterId({ examId: 'e', uid: 'u', storage: { getItem: () => saved }, Channel: Disabled, random });
  assert.equal(claim.reused, false);
  assert.notEqual(claim.id, saved);
  assert.doesNotThrow(() => answerWriterQueries(() => saved, Disabled)());
});
