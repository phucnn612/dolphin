import test from 'node:test';
import assert from 'node:assert/strict';
import { signedLink, r2Store } from '../r2.js';
import { documentService, DOCUMENT_LIMITS } from '../documentService.js';
import { memoryDb } from './memoryDb.js';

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
  const request = async (url, { method, headers }) => {
    const path = new URL(url).pathname;
    if (method === 'DELETE') { files.delete(path); return new Response(null, { status: 204 }); }
    if (method === 'PUT') { files.set(path, files.get(headers['x-amz-copy-source'])); return new Response('<CopyObjectResult/>'); }
    const file = files.get(path);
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
  assert.deepEqual([...files.keys()], [`/b/documents/${documentId}`]);
  const [doc] = (await api.listDocuments('b', {})).documents;
  assert.deepEqual([doc.size, doc.inFiles, doc.chunks], [12, true, 0]);
  assert.equal(new URL((await api.getDocumentLink('b', { documentId })).url).pathname, `/b/documents/${documentId}`);
  assert.deepEqual([rows.get('documentStats/files').length, rows.has('documentStats/all')], [12, false]);
  await api.deleteDocument('a', { documentId });
  assert.deepEqual([files.size, rows.get('documentStats/files').length], [0, 0]);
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
