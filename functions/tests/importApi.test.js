import test from 'node:test';
import assert from 'node:assert/strict';
import { createImportHttpHandler, IMPORT_METHODS } from '../importApi.js';
import { createImportService, MAX_BASE64 } from '../importService.js';
import { ApiError } from '../httpApi.js';

/** Firestore stand-in: users/{uid} profiles and an apiLimits counter. */
function fakeDb(users = { t1: { role: 'teacher' }, s1: { role: 'student' } }) {
  const limits = new Map();
  const doc = (col, id) => ({ col, id, get: async () => ({ exists: col === 'users' ? id in users : limits.has(id), data: () => (col === 'users' ? users[id] : limits.get(id)) }) });
  return {
    collection: col => ({ doc: id => doc(col, id) }),
    runTransaction: async fn => fn({ get: r => r.get(), set: (r, value) => limits.set(r.id, value) }),
  };
}

function setup({ generate = async () => JSON.stringify({ text: 'Câu 1. Hai?\nA. 1\nB. 2\nĐáp án: B', warnings: ['Trang 2 mờ', 7] }), user = 't1', now } = {}) {
  const calls = [];
  const service = createImportService(fakeDb(), { generate: async input => { calls.push(input); return generate(input); } }, now);
  const handle = createImportHttpHandler({
    service,
    verifyUser: async header => { if (header !== 'Bearer good') throw new ApiError(401, 'unauthenticated', 'Vui lòng đăng nhập.'); return user; },
    verifyAppCheck: async token => { if (token !== 'app-ok') throw new ApiError(401, 'unauthenticated', 'Ứng dụng chưa được xác minh.'); },
  });
  const request = (over = {}) => handle({ method: 'POST', name: 'extractDocument', headers: { authorization: 'Bearer good', 'x-firebase-appcheck': 'app-ok' }, body: { mimeType: 'application/pdf', data: 'JVBERi0xLjQ=' }, ...over });
  return { request, calls };
}

test('a teacher gets the proposed exam text and cleaned warnings; the file goes to the model as sent', async () => {
  const { request, calls } = setup();
  const res = await request();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { text: 'Câu 1. Hai?\nA. 1\nB. 2\nĐáp án: B', warnings: ['Trang 2 mờ'] });
  assert.equal(calls[0].mimeType, 'application/pdf');
  assert.equal(calls[0].data, 'JVBERi0xLjQ=');
  assert.match(calls[0].prompt, /không tự đoán/);
});

test('only POST, only known methods, only signed-in verified teachers reach the model', async () => {
  assert.deepEqual(IMPORT_METHODS, ['extractDocument']);
  for (const [over, status] of [[{ method: 'GET' }, 405], [{ name: 'deleteAll' }, 404], [{ headers: {} }, 401], [{ headers: { authorization: 'Bearer good' } }, 401]]) {
    const { request, calls } = setup();
    assert.equal((await request(over)).status, status);
    assert.equal(calls.length, 0);
  }
  const student = setup({ user: 's1' });
  const res = await student.request();
  assert.equal(res.status, 403);
  assert.equal(student.calls.length, 0);
});

test('file type, payload and size are checked before the model is called', async () => {
  for (const body of [{ mimeType: 'text/html', data: 'AAAA' }, { mimeType: 'image/png', data: 'not base64!' }, { mimeType: 'image/png', data: 'A'.repeat(MAX_BASE64 + 4) }, null]) {
    const { request, calls } = setup();
    const res = await request({ body });
    assert.equal(res.status, 400, JSON.stringify(body)?.slice(0, 40));
    assert.equal(calls.length, 0);
  }
});

test('model failures and unusable answers become a clear "unavailable", never a crash', async () => {
  for (const generate of [async () => { throw new Error('quota'); }, async () => 'not json', async () => JSON.stringify({ text: '  ' })]) {
    const res = await setup({ generate }).request();
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'unavailable');
  }
});

test('AI extraction has its own per-minute limit', async () => {
  const { request } = setup({ now: () => 1000 });
  for (let i = 0; i < 6; i++) assert.equal((await request()).status, 200);
  const res = await request();
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, 'resource-exhausted');
});
