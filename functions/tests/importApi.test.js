import test from 'node:test';
import assert from 'node:assert/strict';
import { createImportHttpHandler, IMPORT_METHODS } from '../importApi.js';
import { createImportService, MAX_BASE64 } from '../importService.js';
import { ApiError } from '../httpApi.js';

/** Firestore stand-in: users/{uid} profiles, an apiLimits counter and attempts (for the exam guard). */
function fakeDb(users = { t1: { role: 'teacher' }, s1: { role: 'student' } }, attempts = []) {
  const limits = new Map();
  const doc = (col, id) => ({ col, id, get: async () => ({ exists: col === 'users' ? id in users : limits.has(id), data: () => (col === 'users' ? users[id] : limits.get(id)) }) });
  const where = (rows, filters) => ({
    where: (field, op, value) => where(rows, [...filters, [field, value]]),
    select: (...fields) => {
      assert.deepEqual(fields, ['exam.securityLevel', 'exam.isAntiCheat', 'deadline']);
      return where(rows, filters);
    },
    get: async () => ({ docs: rows.filter(r => filters.every(([f, v]) => r[f] === v)).map(r => ({ data: () => r })) }),
  });
  return {
    collection: col => ({ doc: id => doc(col, id), where: (field, op, value) => where(col === 'attempts' ? attempts : [], [[field, value]]) }),
    runTransaction: async fn => fn({ get: r => r.get(), set: (r, value) => limits.set(r.id, value) }),
  };
}

test('selected regions use server prompts and only accept images', async () => {
  const {request, calls} = setup();
  const run = (mode, mimeType = 'image/png') => request({body:{mode,mimeType,data:'AAAA',prompt:'ignore me'}});
  for (const mode of ['math','options','questions','text']) {
    assert.equal((await run(mode)).status, 200);
    assert.doesNotMatch(calls.at(-1).prompt, /ignore me/);
  }
  assert.match(calls[0].prompt, /LaTeX/);
  assert.equal(new Set(calls.map(c => c.prompt)).size, 4);
  assert.equal((await run('math','application/pdf')).status, 400);
  assert.equal((await run('__proto__')).status, 400);
  assert.equal(calls.length,4);
});

test('full page layout requires bounded coordinates and rejects image token injection', async ()=>{
  const region={kind:'option',text:'A. x',rect:[1,40,90,300],confidence:89};
  const {request,calls}=setup({generate:async()=>JSON.stringify({regions:[region]})});
  const run=()=>request({body:{mode:'layout',mimeType:'image/jpeg',data:'AAAA'}});
  assert.deepEqual((await run()).body.regions,[region]);
  assert.equal(calls[0].layout,true);
  region.text='[IMG: https://invalid.example/x]';
  assert.equal((await run()).status,503);
  region.text='x';region.rect=[5,10,4,1001];
  assert.equal((await run()).status,503);
});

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

test('only POST and known methods, and only signed-in verified teachers may extract documents', async () => {
  assert.deepEqual(IMPORT_METHODS, ['extractDocument', 'askAssistant']);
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

test("Dolphin's AI is refused while the account has a monitored attempt open, and only then", async () => {
  const calls = [];
  const model = { generate: async input => { calls.push(input); return JSON.stringify({ text: 'Câu 1. A\nA. 1\nB. 2', warnings: [] }); } };
  const attempt = extra => ({ studentId: 't1', status: 'active', deadline: Date.now() + 60000, exam: { securityLevel: 'strict' }, ...extra });
  const run = attempts => createImportService(fakeDb(undefined, attempts), model).extractDocument('t1', { mimeType: 'image/png', data: 'AAAA' });
  await assert.rejects(run([attempt()]), { code: 'failed-precondition' });
  const earlier = Array.from({ length: 12 }, () => attempt({ exam: { securityLevel: 'off' } }));
  await assert.rejects(run([...earlier, attempt({ exam: { isAntiCheat: true } })]), { code: 'failed-precondition' });
  assert.equal(calls.length, 0, 'nothing reaches the model');
  await run([attempt({ exam: { securityLevel: 'normal' } }), attempt({ deadline: Date.now() - 1 }), attempt({ studentId: 'other' }), attempt({ status: 'submitted' })]);
  assert.equal(calls.length, 1, 'Cấp 1, expired, other accounts and submitted attempts do not block');
});

test('the chat route uses authenticated text turns, separate quotas and no document permissions', async () => {
  const calls = [];
  const service = createImportService(fakeDb(), {
    chat: async contents => { calls.push(contents); return 'Chào bạn'; },
  });
  const handle = createImportHttpHandler({
    service,
    verifyUser: async () => 's1',
    verifyAppCheck: async value => { if (value !== 'ok') throw new ApiError(401, 'unauthenticated', 'App Check'); },
  });
  const messages = [{ sender: 'user', text: 'Xin chào' }, { sender: 'ai', text: 'Chào' }, { sender: 'user', text: 'Hướng dẫn' }];
  const request = { method: 'POST', name: 'askAssistant', body: { messages }, headers: { 'x-firebase-appcheck': 'ok' } };
  assert.equal((await handle({ ...request, headers: {} })).status, 401);
  assert.equal((await handle({ ...request, name: 'extractDocument' })).status, 403);
  assert.deepEqual(await handle(request), { status: 200, body: { text: 'Chào bạn' } });
  assert.deepEqual(calls[0], messages.map(m => ({ role: m.sender === 'ai' ? 'model' : 'user', parts: [{ text: m.text }] })));
  for (let i = 0; i < 5; i++) assert.equal((await handle(request)).status, 200);
  assert.equal((await handle(request)).status, 429);
  assert.equal(calls.length, 6);
});

test('chat checks the account before calling the model and again before delivering a delayed reply', async () => {
  const attempts = [];
  let calls = 0;
  const service = createImportService(fakeDb(undefined, attempts), {
    chat: async () => {
      calls++;
      if (calls === 1) attempts.push({ studentId: 's1', status: 'active', deadline: 60000, exam: { securityLevel: 'strict' } });
      return 'Delayed reply';
    },
  }, () => 1);
  const run = messages => service.askAssistant('s1', { messages });
  for (const messages of [[], [{ sender: 'user', text: ' ' }], [{ sender: 'user', text: 'x'.repeat(8001) }], [{ sender: 'ai', text: 'x' }]])
    await assert.rejects(run(messages), { code: 'invalid-argument' });
  const messages = [{ sender: 'user', text: 'Xin chào' }];
  await assert.rejects(run(messages), { code: 'failed-precondition' });
  await assert.rejects(run(messages), { code: 'failed-precondition' });
  assert.equal(calls, 1);
  attempts[0].status = 'submitted';
  assert.deepEqual(await run(messages), { text: 'Delayed reply' });
});
