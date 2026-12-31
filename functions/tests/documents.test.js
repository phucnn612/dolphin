import test from 'node:test';
import assert from 'node:assert/strict';
import { documentService, DOCUMENT_LIMITS } from '../documentService.js';
import { memoryDb } from './memoryDb.js';

const thumb = 'data:image/jpeg;base64,AAAA';
const pdf = 'JVBERi0x' + 'A'.repeat(DOCUMENT_LIMITS.chunk); // two parts
const info = { title: ' Ôn tập ', length: pdf.length, pages: 3, thumb };

function shelf() {
  const { db, rows } = memoryDb({ 'users/a': { displayName: 'An' }, 'users/b': { displayName: 'Bình' }, 'users/boss': { role: 'admin' } });
  let clock = 1000;
  return { api: documentService(db, () => clock), rows, tick: ms => { clock += ms; } };
}
async function publish(api, uid, data = pdf) {
  const { documentId, chunkSize } = await api.createDocument(uid, { ...info, length: data.length });
  for (let i = 0; i * chunkSize < data.length; i++) await api.uploadDocumentPart(uid, { documentId, index: i, data: data.slice(i * chunkSize, (i + 1) * chunkSize) });
  await api.publishDocument(uid, { documentId });
  return documentId;
}

test('anyone signed in publishes; others read it back whole and cannot delete it', async () => {
  const { api } = shelf();
  const documentId = await publish(api, 'a');
  const [doc] = (await api.listDocuments('b', {})).documents;
  assert.deepEqual([doc.id, doc.title, doc.authorName, doc.pages, doc.canDelete], [documentId, 'Ôn tập', 'An', 3, false]);
  const first = await api.getDocumentPart('b', { documentId, index: 0 });
  const second = await api.getDocumentPart('b', { documentId, index: 1 });
  assert.equal(first.chunks, 2);
  assert.equal(first.data + second.data, pdf);
  await assert.rejects(api.deleteDocument('b', { documentId }), { code: 'permission-denied' });
  await assert.rejects(api.uploadDocumentPart('a', { documentId, index: 0, data: first.data }), { code: 'permission-denied' });
});

test('an unfinished upload is invisible, only its author writes it, and only a PDF is accepted', async () => {
  const { api } = shelf();
  const { documentId } = await api.createDocument('a', info);
  assert.equal((await api.listDocuments('a', {})).documents.length, 0);
  await assert.rejects(api.getDocumentPart('a', { documentId, index: 0 }), { code: 'not-found' });
  await assert.rejects(api.uploadDocumentPart('b', { documentId, index: 0, data: pdf.slice(0, DOCUMENT_LIMITS.chunk) }), { code: 'permission-denied' });
  await assert.rejects(api.uploadDocumentPart('a', { documentId, index: 0, data: 'PCFkb2N0' + 'A'.repeat(DOCUMENT_LIMITS.chunk - 8) }), { code: 'invalid-argument' });
  await assert.rejects(api.publishDocument('a', { documentId }), { code: 'failed-precondition' });
});

test('limits: file size, files per account, the whole shelf; space returns when a file goes', async () => {
  const { api, rows, tick } = shelf();
  await assert.rejects(api.createDocument('a', { ...info, length: DOCUMENT_LIMITS.length + 4 }), { code: 'invalid-argument' });
  const documentId = await publish(api, 'a', 'JVBERi0x');
  assert.equal(rows.get('documentStats/all').length, 8);
  await api.deleteDocument('boss', { documentId });
  assert.equal(rows.get('documentStats/all').length, 0);

  await api.createDocument('a', info);               // abandoned
  tick(3600001);
  await api.createDocument('b', { ...info, length: 8 });
  assert.equal(rows.get('documentStats/all').length, 8, 'the abandoned upload was cleared');

  for (let i = 0; i < DOCUMENT_LIMITS.perUser; i++) await api.createDocument('a', { ...info, length: 8 });
  await assert.rejects(api.createDocument('a', info), { code: 'resource-exhausted' });
  rows.set('documentStats/all', { length: DOCUMENT_LIMITS.total });
  await assert.rejects(api.createDocument('boss', info), { code: 'resource-exhausted' });
});
