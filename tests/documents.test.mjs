// Cutting a long rendered page into printable pages, and the bytes that travel to the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pageSlices } from '../src/features/documents/utils/pageSlices.js';

test('a page is cut after the last block that fits, never through a line', () => {
  const boundaries = [100, 200, 300, 400, 500];
  assert.deepEqual(pageSlices({ end: 500, first: 250, limit: 220, boundaries }), [[0, 200], [200, 400], [400, 500]]);
  assert.deepEqual(pageSlices({ end: 200, first: 250, limit: 220, boundaries: [100, 200] }), [[0, 200]]);
});

test('a block taller than a page is cut at the page edge and still ends', () => {
  assert.deepEqual(pageSlices({ end: 650, first: 300, limit: 200, boundaries: [650] }), [[0, 300], [300, 500], [500, 650]]);
});

// documentStore imports the browser API client, so its reader is loaded with that import cut off.
const source = (await readFile(new URL('../src/features/documents/services/documentStore.js', import.meta.url), 'utf8')).replace(/^import .*$/m, 'const getDocumentPart = null;');
const { documentParts } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const file = Uint8Array.from({ length: 25 }, (_, i) => i);
const server = (asked, broken = new Set()) => async ({ index }) => {
  asked.push(index);
  if (broken.delete(index)) throw new Error('mạng');
  return { data: Buffer.from(file.subarray(index * 6, index * 6 + 6)).toString('base64') };
};

test('only the parts that hold the wanted bytes are fetched, each once', async () => {
  const asked = [], parts = documentParts('d', 5, server(asked));
  assert.equal((await parts.ends()).length, 25);
  assert.deepEqual([...await parts.read(4, 14)], [...file.subarray(4, 14)]);
  assert.deepEqual([...await parts.read(24, 25)], [24]);
  assert.deepEqual([...asked].sort(), [0, 1, 2, 4]);
  assert.deepEqual(await parts.all(), file);
  assert.deepEqual([...asked].sort(), [0, 1, 2, 3, 4]);
});

test('a part that failed is fetched again when asked for again', async () => {
  const asked = [], parts = documentParts('d', 5, server(asked, new Set([2])));
  await assert.rejects(parts.read(12, 14), /mạng/);
  assert.deepEqual([...await parts.read(12, 14)], [12, 13]);
  assert.equal(asked.filter(i => i === 2).length, 2);
});

test('a file in R2 is read by byte ranges; one link serves many, and a refused one is replaced', async () => {
  const { rangeReader } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const size = 1200000, whole = Uint8Array.from({ length: size }, (_, i) => i % 251);
  let links = 0, clock = 0, refuse = false;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, { headers }) => {
    if (refuse) return new Response('', { status: 403 });
    const [from, to] = headers.Range.slice(6).split('-').map(Number);
    return new Response(whole.subarray(from, to + 1), { status: 206 });
  };
  try {
    const parts = documentParts('d', 3, rangeReader(size, async () => ({ url: 'u' + (++links), seconds: 300 }), () => clock));
    assert.equal((await parts.ends()).length, size);
    assert.equal(links, 1);
    refuse = true;
    await assert.rejects(parts.read(600000, 600010), /Không tải được/);
    refuse = false;
    assert.deepEqual([...await parts.read(600000, 600010)], [...whole.subarray(600000, 600010)]);
    assert.equal(links, 2);
    assert.deepEqual(await parts.all(), whole);
    const late = rangeReader(size, async () => ({ url: 'u' + (++links), seconds: 300 }), () => clock);
    await late({ documentId: 'd', index: 0 });
    clock = 240001;
    await late({ documentId: 'd', index: 0 });
    assert.equal(links, 4);
  } finally { globalThis.fetch = real; }
});
