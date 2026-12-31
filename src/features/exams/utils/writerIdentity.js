// The writer ID of a monitored attempt (one window may write; see functions/examService.js).
//
// A reload of the same tab keeps its ID: sessionStorage survives a reload but is not shared with
// other tabs, so the student can continue at once instead of waiting for the previous lease to
// expire. A tab duplicated from this one starts with a copy of sessionStorage, so before reusing
// an ID the page asks the other open tabs of this site whether one of them still uses it; if so,
// it takes a new ID and the server keeps the one-writer rule as before.
export const WRITER_CHANNEL = 'dolphin-exam-writer';
export const writerKey = (examId, uid) => `dolphin:writer:${examId}:${uid}`;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function safeStorage() {
  try { return globalThis.sessionStorage; } catch { return null; }
}
function openChannel(Channel) {
  if (typeof Channel !== 'function') return null;
  try { return new Channel(WRITER_CHANNEL); } catch { return null; }
}

/** @returns {Promise<{ id: string, reused: boolean }>} */
export async function claimWriterId({ examId, uid, storage = safeStorage(), Channel = globalThis.BroadcastChannel,
  random = () => globalThis.crypto.randomUUID(), wait = 250 }) {
  let saved = null;
  try { saved = storage?.getItem(writerKey(examId, uid)); } catch { /* storage blocked: a new ID is always safe */ }
  const channel = UUID.test(saved || '') && openChannel(Channel);
  if (!channel) return { id: random(), reused: false };
  const nonce = random();
  const inUse = await new Promise(done => {
    const timer = setTimeout(() => done(false), wait);
    channel.onmessage = ({ data }) => { if (data?.type === 'mine' && data.nonce === nonce) { clearTimeout(timer); done(true); } };
    try { channel.postMessage({ type: 'who', id: saved, nonce }); }
    catch { clearTimeout(timer); done(true); }
  });
  channel.close();
  return inUse ? { id: random(), reused: false } : { id: saved, reused: true };
}

export function rememberWriterId({ examId, uid, id, storage = safeStorage() }) {
  try { storage?.setItem(writerKey(examId, uid), id); } catch { /* the next load takes a new ID */ }
}

/** Answer other tabs asking about this page's ID; returns the cleanup. */
export function answerWriterQueries(currentId, Channel = globalThis.BroadcastChannel) {
  const channel = openChannel(Channel);
  if (!channel) return () => {};
  channel.onmessage = ({ data }) => {
    const id = currentId();
    if (data?.type === 'who' && id && data.id === id) channel.postMessage({ type: 'mine', nonce: data.nonce });
  };
  return () => channel.close();
}
