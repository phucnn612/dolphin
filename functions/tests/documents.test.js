import test from 'node:test';
import assert from 'node:assert/strict';
import { documentService, DOCUMENT_LIMITS } from '../documentService.js';
import { memoryDb } from './memoryDb.js';
import { rankBySearch } from '../searchRank.js';

const thumb = 'data:image/jpeg;base64,AAAA';
const pdf = 'JVBERi0x' + 'A'.repeat(DOCUMENT_LIMITS.chunk); // two parts
const info = { title: ' Ôn tập ', length: pdf.length, pages: 3, thumb };

function shelf(users = { 'users/a': { displayName: 'An' }, 'users/b': { displayName: 'Bình' } }) {
  const { db, rows } = memoryDb({ ...users, 'users/boss': { role: 'admin' } });
  let clock = 1000;
  return { api: documentService(db, () => clock), rows, tick: ms => { clock += ms; } };
}
async function publish(api, uid, data = pdf, access = {}) {
  const { documentId, chunkSize } = await api.createDocument(uid, { ...info, ...access, length: data.length });
  for (let i = 0; i * chunkSize < data.length; i++) await api.uploadDocumentPart(uid, { documentId, index: i, data: data.slice(i * chunkSize, (i + 1) * chunkSize) });
  await api.publishDocument(uid, { documentId });
  return documentId;
}

test('anyone signed in publishes; others read it back whole and cannot delete it', async () => {
  const { api } = shelf();
  const documentId = await publish(api, 'a');
  const [doc] = (await api.listDocuments('b', {})).documents;
  assert.deepEqual([doc.id, doc.title, doc.authorName, doc.pages, doc.chunks, doc.canDelete], [documentId, 'Ôn tập', 'An', 3, 2, false]);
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

test('a private file is for its author and the chosen people; only the author changes that', async () => {
  const { api } = shelf({ 'users/a': { displayName: 'An' }, 'users/b': { displayName: 'Bình', shortId: '1111' }, 'users/c': { displayName: 'Chi', shortId: '2222' } });
  const documentId = await publish(api, 'a', 'JVBERi0x', { audience: 'chosen', allowDownload: false, viewers: [{ name: 'bình', shortId: '1111' }] });
  const [mine] = (await api.listDocuments('a', {})).documents;
  assert.deepEqual([mine.audience, mine.canDownload, mine.viewers.map(v => v.uid)], ['chosen', true, ['b']]);
  const [chosen] = (await api.listDocuments('b', {})).documents;
  assert.deepEqual([chosen.canDownload, chosen.viewers], [false, undefined]);
  assert.equal((await api.getDocumentPart('b', { documentId, index: 0 })).data, 'JVBERi0x');
  for (const stranger of ['c', 'boss']) {
    assert.equal((await api.listDocuments(stranger, {})).documents.length, 0);
    await assert.rejects(api.getDocumentPart(stranger, { documentId, index: 0 }), { code: 'not-found' });
  }
  await assert.rejects(api.updateDocument('b', { documentId, audience: 'all', allowDownload: true }), { code: 'permission-denied' });
  await assert.rejects(api.updateDocument('a', { documentId, audience: 'chosen', allowDownload: true, viewers: [{ name: 'Chi', shortId: '1111' }] }), { code: 'failed-precondition' });
  await assert.rejects(api.updateDocument('a', { documentId, audience: 'friends', allowDownload: true }), { code: 'invalid-argument' });
  await api.updateDocument('a', { documentId, audience: 'all', allowDownload: true });
  assert.equal((await api.listDocuments('c', {})).documents[0].canDownload, true);
});

test('pages stay full when other people\'s private files are in between', async () => {
  const { api, tick } = shelf();
  for (let i = 0; i < 20; i++) { await publish(api, 'a', 'JVBERi0x', { audience: 'chosen' }); tick(1); }
  for (let i = 0; i < 20; i++) { await publish(api, 'b', 'JVBERi0x'); tick(1); }
  for (let i = 0; i < 20; i++) { await publish(api, 'boss', 'JVBERi0x', { audience: 'chosen' }); tick(1); }
  const first = await api.listDocuments('c', {});
  assert.deepEqual([first.documents.length, first.more], [20, false]);
  const own = await api.listDocuments('b', {});
  assert.deepEqual([own.documents.length, own.more], [20, false]);
});

test('search finds related documents on the whole shelf and keeps private files private', async () => {
  const { api, rows, tick } = shelf();
  const old = await publish(api, 'a', 'JVBERi0x');
  rows.get(`documents/${old}`).title = 'Đề cương Giải tích';
  for (let i = 0; i < 230; i++) { tick(1); rows.set(`documents/x${i}`, { ...rows.get(`documents/${old}`), title: 'Đề khác', authorName: 'Bình', publishedAt: 2000 + i }); }
  rows.set('documents/hidden', { ...rows.get(`documents/${old}`), audience: 'chosen', viewers: [], publishedAt: 1500 });
  const { documents: [found, ...rest], more } = await api.listDocuments('b', { search: 'de cuong giai tihc lop 12' });
  assert.deepEqual([found.id, found.thumb, rest.length, more], [old, thumb, 0, false]);
  assert.equal((await api.listDocuments('b', { search: 'binh' })).documents.length, 48);
  assert.equal((await api.listDocuments('b', { search: 'xyz' })).documents.length, 0);
  await assert.rejects(api.listDocuments('b', { search: 'a'.repeat(101) }), { code: 'invalid-argument' });
});

test('search forgives accents, slips, missing words and spaces; the closest comes first', () => {
  const titles = ['Đề thi Toán lớp 2', 'Đề trắc nghiệm Giải tích 2', 'Bài giảng Giải phẫu', 'Đề Python web', 'Tâm lý học trí tuệ'];
  const find = search => rankBySearch(search, titles, title => title);
  assert.equal(find('giai tich 1')[0], titles[1]);
  assert.ok(find('giai tich 1').includes(titles[2]), 'a partly related title follows');
  assert.equal(find('giaitich')[0], titles[1]);
  assert.equal(find('pyhton')[0], titles[3]);
  assert.equal(find('tam ly')[0], titles[4]);
  assert.equal(find('trac nghiem toan')[0], titles[1]);
  assert.deepEqual(find('hóa hữu cơ'), []);
});

test('the next page starts where the last one stopped', async () => {
  const { api, tick } = shelf();
  for (const uid of ['a', 'b']) for (let i = 0; i < 15; i++) { await publish(api, uid, 'JVBERi0x'); tick(1); }
  const first = await api.listDocuments('c', {});
  const second = await api.listDocuments('c', { before: first.next });
  assert.deepEqual([first.documents.length, first.more, second.documents.length, second.more], [24, true, 6, false]);
  assert.equal(new Set([...first.documents, ...second.documents].map(d => d.id)).size, 30);
});

test('a 30 MB PDF fits, travels in parts and cannot be published with one missing', async () => {
  const { api } = shelf();
  const length = DOCUMENT_LIMITS.length;
  assert.equal(length, Math.ceil(30 * 1024 * 1024 / 3) * 4);
  const { documentId, chunkSize } = await api.createDocument('a', { ...info, length });
  const count = Math.ceil(length / chunkSize);
  const part = i => (i ? 'A' : 'JVBERi0x' + 'A'.repeat(chunkSize - 8)).padEnd(Math.min(chunkSize, length - i * chunkSize), 'A').slice(0, length - i * chunkSize);
  for (let i = 0; i < count - 1; i++) await api.uploadDocumentPart('a', { documentId, index: i, data: part(i) });
  await assert.rejects(api.publishDocument('a', { documentId }), { code: 'failed-precondition' });
  await api.uploadDocumentPart('a', { documentId, index: count - 1, data: part(count - 1) });
  await api.publishDocument('a', { documentId });
  const last = await api.getDocumentPart('b', { documentId, index: count - 1 });
  assert.deepEqual([last.chunks, last.data], [count, part(count - 1)]);
});

test('parts are stored as bytes; files stored as text before that still open', async () => {
  const { api, rows } = shelf();
  const documentId = await publish(api, 'a', 'JVBERi0x');
  const key = `documents/${documentId}/parts/0`;
  assert.deepEqual(rows.get(key).bytes, Buffer.from('%PDF-1'));
  rows.set(key, { data: 'JVBERi0x' });
  assert.equal((await api.getDocumentPart('b', { documentId, index: 0 })).data, 'JVBERi0x');
});

