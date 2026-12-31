// Cutting a long rendered page into printable pages, and the bytes that travel to the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSlices } from '../src/features/documents/utils/pageSlices.js';

test('a page is cut after the last block that fits, never through a line', () => {
  const boundaries = [100, 200, 300, 400, 500];
  assert.deepEqual(pageSlices({ end: 500, first: 250, limit: 220, boundaries }), [[0, 200], [200, 400], [400, 500]]);
  assert.deepEqual(pageSlices({ end: 200, first: 250, limit: 220, boundaries: [100, 200] }), [[0, 200]]);
});

test('a block taller than a page is cut at the page edge and still ends', () => {
  assert.deepEqual(pageSlices({ end: 650, first: 300, limit: 200, boundaries: [650] }), [[0, 300], [300, 500], [500, 650]]);
});
