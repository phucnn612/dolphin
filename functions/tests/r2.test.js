import test from 'node:test';
import assert from 'node:assert/strict';
import { signedLink, r2Store } from '../r2.js';
import { documentService, DOCUMENT_LIMITS } from '../documentService.js';
import { memoryDb } from './memoryDb.js';
import { mediaService, attachMedia, sweepMedia, releaseMedia } from '../examMedia.js';

test('links are signed as in the example Amazon publishes', () => {
  const url = signedLink({
    host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', expires: 86400, now: Date.UTC(2013, 4, 24),
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  });
  assert.equal(new URL(url).searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
});

const env = { R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b' };
/** A bucket in memory that understands the few requests the store makes. */
function bucket() {
  const files = new Map();
  const request = async (url, { method, headers, body }) => {
    const path = new URL(url).pathname;
    if (method === 'DELETE') { files.delete(path); return new Response(null, { status: 204 }); }
    if (method === 'PUT') { files.set(path, body ?? files.get(headers['x-amz-copy-source'])); return new Response('<CopyObjectResult/>'); }
    const file = files.get(path);
    if (path.includes('/images/') && file) return new Response(file);
    return file === undefined ? new Response('', { status: 404 })
      : new Response(file.slice(0, 5), { status: 206, headers: { etag: '"e"', 'content-range': `bytes 0-4/${file.length}` } });
  };
  return { files, store: r2Store(env, request) };
}

test('without all four settings there is no store', () => {
  assert.equal(r2Store({}), null);
  assert.equal(r2Store({ ...env, R2_BUCKET: '' }), null);
});

test('a failed request, or a copy that fails after its 200, is an error', async () => {
  await assert.rejects(r2Store(env, async () => new Response('', { status: 403 })).remove('x'), /403/);
  await assert.rejects(r2Store(env, async () => new Response('<Error></Error>')).remove('x'));
});

const pdf = '%PDF-1.7 abc';
const info = { title: 'Ôn tập', length: 16, bytes: 12, pages: 1, thumb: 'data:image/jpeg;base64,AAAA' };
function shelf() {
  const { db, rows } = memoryDb({ 'users/a': { displayName: 'An' }, 'users/b': { displayName: 'Bình', shortId: '1' }, 'users/c': {} });
  const { files, store } = bucket();
  let clock = 1000;
  return { api: documentService(db, () => clock, store), old: documentService(db, () => clock, null), rows, files, tick: ms => { clock += ms; } };
}
const upload = (files, url, data = pdf) => files.set(new URL(url).pathname, data);

test('a file goes to R2, is read by link, and leaves nothing behind when deleted', async () => {
  const { api, rows, files } = shelf();
  const { documentId, uploadUrl } = await api.createDocument('a', info);
  assert.equal(new URL(uploadUrl).searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host');
  await assert.rejects(api.publishDocument('a', { documentId }), { code: 'failed-precondition' }, 'nothing uploaded');
  upload(files, uploadUrl);
  await assert.rejects(api.getDocumentLink('a', { documentId }), { code: 'not-found' }, 'not published yet');
  await api.publishDocument('a', { documentId });
  assert.deepEqual([...files.keys()].sort(), [`/b/covers/${documentId}`, `/b/documents/${documentId}`]);
  assert.equal(rows.get('documents/' + documentId).thumb, undefined, 'no cover in Firestore');
  const [doc] = (await api.listDocuments('b', {})).documents;
  assert.deepEqual([doc.size, doc.inFiles, doc.chunks], [12, true, 0]);
  assert.equal(new URL((await api.getDocumentLink('b', { documentId })).url).pathname, `/b/documents/${documentId}`);
  assert.equal(new URL(doc.thumb).pathname, `/b/covers/${documentId}`);
  assert.equal(new URL((await api.listDocuments('b', { search: 'ôn' })).documents[0].thumb).pathname, `/b/covers/${documentId}`);
  assert.deepEqual([rows.get('documentStats/files').length, rows.has('documentStats/all')], [15, false], 'the file and its cover');
  await api.deleteDocument('a', { documentId });
  assert.deepEqual([files.size, rows.get('documentStats/files').length], [0, 0]);
});

test('a cover keeps one link for half an hour, which then runs out', () => {
  const at = minutes => r2Store(env, null, () => minutes * 60000).coverLink('x');
  assert.equal(at(0), at(29));
  assert.notEqual(at(29), at(30));
  assert.equal(new URL(at(0)).searchParams.get('X-Amz-Expires'), '3600');
});

test('covers still in Firestore are shown beside those in R2', async () => {
  const { api, rows, files } = shelf();
  rows.set('documents/old', { title: 'Ôn tập cũ', authorId: 'a', authorName: 'An', publishedAt: 1, pages: 1, length: 16, chunks: 0, bytes: 12, thumb: info.thumb, status: 'ready' });
  const { documentId, uploadUrl } = await api.createDocument('a', info);
  upload(files, uploadUrl);
  await api.publishDocument('a', { documentId });
  for (const input of [{}, { search: 'ôn tập' }]) {
    const covers = Object.fromEntries((await api.listDocuments('b', input)).documents.map(doc => [doc.id, doc.thumb]));
    assert.equal(covers.old, info.thumb);
    assert.match(covers[documentId], /covers/);
  }
});

test('a wrong size, something other than a PDF, or a full store is refused', async () => {
  const { api, rows, files } = shelf();
  await assert.rejects(api.createDocument('a', { ...info, bytes: 99 }), { code: 'invalid-argument' });
  for (const data of ['%PDF-1.7 abcd', '<html>123456']) {
    const { documentId, uploadUrl } = await api.createDocument('a', info);
    upload(files, uploadUrl, data);
    await assert.rejects(api.publishDocument('a', { documentId }), { code: 'failed-precondition' });
  }
  rows.set('documentStats/files', { length: DOCUMENT_LIMITS.filesTotal });
  await assert.rejects(api.createDocument('a', info), { code: 'resource-exhausted' });
});

test('links to a private file are for the chosen people only', async () => {
  const { api, files } = shelf();
  const { documentId, uploadUrl } = await api.createDocument('a', { ...info, audience: 'chosen', viewers: [{ name: 'Bình', shortId: '1' }] });
  upload(files, uploadUrl);
  await api.publishDocument('a', { documentId });
  assert.ok((await api.getDocumentLink('b', { documentId })).url);
  await assert.rejects(api.getDocumentLink('c', { documentId }), { code: 'not-found' });
});

test('abandoned uploads are cleared; old pages and a server without R2 still use parts', async () => {
  const { api, old, rows, files, tick } = shelf();
  upload(files, (await api.createDocument('a', info)).uploadUrl);
  tick(3600001);
  const { bytes, ...before } = info;
  assert.ok((await api.createDocument('b', before)).chunkSize);
  assert.deepEqual([files.size, rows.get('documentStats/files').length], [0, 0]);
  assert.ok((await old.createDocument('b', { ...info, bytes })).chunkSize);
});

test('exam pictures go to R2, are read by a link or through the server, and count as used space', async () => {
  const { db, rows } = memoryDb({ 'users/t': { role: 'teacher' }, 'users/s': { role: 'student' } });
  const { files, store } = bucket();
  const media = mediaService(db, () => 1000, (uid, exam) => uid + '-' + exam, store);
  const data = 'data:image/jpg;base64,' + Buffer.from('a picture').toString('base64');
  await assert.rejects(media.storeExamImage('s', { data }), { code: 'permission-denied' });
  const { url } = await media.storeExamImage('t', { data }), imageId = url.split('/').pop();
  assert.deepEqual([...files.keys()], [`/b/images/${imageId}`]);
  assert.equal(rows.get('documentStats/files').length, 9);
  await assert.rejects(media.getExamImage('t', { imageId, link: true }), { code: 'permission-denied' }, 'not in an exam yet');

  rows.set('examMedia/' + imageId, { ...rows.get('examMedia/' + imageId), examId: 'e' });
  const link = new URL((await media.getExamImage('t', { imageId, link: true })).url);
  assert.deepEqual([link.pathname, link.searchParams.get('X-Amz-Expires'), link.searchParams.get('response-cache-control')], [`/b/images/${imageId}`, '3600', 'private, max-age=1800']);
  assert.equal((await media.getExamImage('t', { imageId })).data, data.replace('jpg', 'jpeg'));
  await assert.rejects(media.getExamImage('s', { imageId, link: true }), { code: 'permission-denied' });

  rows.set('documentStats/files', { length: DOCUMENT_LIMITS.filesTotal });
  await assert.rejects(media.storeExamImage('t', { data }), { code: 'resource-exhausted' });
});

test('a picture never used in an exam is swept from R2 and its space comes back; an attached one stays', async () => {
  const { db, rows } = memoryDb({ 'users/t': { role: 'teacher' } });
  const { files, store } = bucket();
  const media = mediaService(db, () => 1000, () => '', store);
  const data = 'data:image/png;base64,AAAA';
  const used = (await media.storeExamImage('t', { data })).url, lost = (await media.storeExamImage('t', { data })).url;
  // memoryDb keeps dates as they are; the service reads Firestore timestamps.
  for (const url of [used, lost]) { const key = 'examMedia/' + url.split('/').pop(); rows.get(key).expiresAt.toMillis = () => rows.get(key).expiresAt.getTime(); }
  await attachMedia(db, db.batch(), 't', 'e', [{ content: `[IMG: ${used}]` }], null, () => 1000);
  await sweepMedia(db, () => 1000 + 2 * 86400000, store);
  assert.deepEqual([...files.keys()], [`/b/images/${used.split('/').pop()}`]);
  assert.equal(rows.get('documentStats/files').length, 3);
});

test('several pictures are linked at once; only an unmonitored exam lets the browser keep them', async () => {
  const key = n => String(n).padStart(20, 'p'), url = n => 'https://dolphin.invalid/media/' + key(n);
  const picture = more => ({ teacherId: 't', examId: 'e', bytes: 5, type: 'image/png', reviewOnly: false, ...more });
  const attempt = { studentId: 's', examId: 'e', status: 'active', deadline: 9000, exam: { securityLevel: 'off' }, questions: [{ content: url(1) }, { content: url(2) }] };
  const { db, rows } = memoryDb({ 'exams/e': { teacherId: 't', securityLevel: 'off', reviewSettings: { mode: 'never' } }, 'attemptStates/s-e': { activeId: 'a', count: 1 }, 'attempts/a': attempt,
    ['examMedia/' + key(1)]: picture(), ['examMedia/' + key(2)]: picture(), ['examMedia/' + key(3)]: picture({ reviewOnly: true }),
    ['examMedia/' + key(4)]: picture({ examId: 'other' }), ['examMedia/' + key(5)]: picture({ bytes: undefined, chunks: 1 }) });
  const media = mediaService(db, () => 1000, (uid, exam) => uid + '-' + exam, bucket().store);
  const ask = (uid, pageId) => media.getExamImages(uid, { imageIds: [1, 2, 3, 4, 5, 9].map(key), pageId });
  const life = links => Object.fromEntries(Object.entries(links).map(([k, v]) => [+k.at(-1), new URL(v).searchParams.get('X-Amz-Expires')]));
  assert.deepEqual(life((await ask('s')).links), { 1: '3600', 2: '3600' });
  assert.deepEqual((await ask('x')).links, {});
  assert.deepEqual(life((await ask('t')).links), { 1: '3600', 2: '3600', 3: '3600', 4: '3600' });
  rows.set('attempts/a', { ...attempt, exam: { securityLevel: 'strict' }, deliveryIndex: 1, activePage: 'w', pageUntil: 5000 });
  assert.deepEqual(life((await ask('s', 'w')).links), { 2: '60' });
  assert.deepEqual((await ask('s', 'other')).links, {});
  await assert.rejects(media.getExamImages('s', { imageIds: [] }), { code: 'invalid-argument' });
  await assert.rejects(media.getExamImages('s', { imageIds: Array(41).fill(key(1)) }), { code: 'invalid-argument' });
});

test('removing an exam nobody took frees its pictures; one that was taken keeps them', async () => {
  const key = n => String(n).padStart(20, 'q');
  for (const taken of ['', 'attempts/a', 'submissions/a']) {
    const { files, store } = bucket();
    const { db, rows } = memoryDb({ 'documentStats/files': { length: 5 * 31 + 7 }, ['examMedia/' + key(99)]: { teacherId: 't', examId: 'other', bytes: 7, type: 'image/png', expiresAt: null },
      ...Object.fromEntries(Array.from({ length: 31 }, (_, n) => ['examMedia/' + key(n), { teacherId: 't', examId: 'e', bytes: 5, type: 'image/png', expiresAt: null }])), ...(taken && { [taken]: { examId: 'e' } }) });
    for (const n of [...Array(31).keys(), 99]) await store.putImage(key(n), Buffer.from('x'), 'image/png');
    await releaseMedia(db, 'e', () => 5000, store);
    assert.deepEqual([files.size, rows.get('documentStats/files').length], taken ? [32, 162] : [1, 7], taken || 'not taken');
    assert.ok(rows.has('examMedia/' + key(99)));
  }
});
