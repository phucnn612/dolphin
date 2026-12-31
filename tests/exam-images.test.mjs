import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamImages } from '../src/shared/utils/examImages.js';

function setup(more = {}) {
  const calls = { links: [], download: [], single: [] };
  const images = createExamImages({
    wait: 1,
    links: async input => { calls.links.push(input); return Object.fromEntries(input.imageIds.filter(i => !i.startsWith('old')).map(i => [i, 'link:' + i])); },
    download: async url => { calls.download.push(url); return 'data:' + url; },
    single: async input => { calls.single.push(input); return 'single:' + input.imageId; },
    ...more,
  });
  return { images, calls };
}

test('a picture is read once, shown at once afterwards, and asked for together with its neighbours', async () => {
  const { images, calls } = setup();
  assert.equal(images.peek('a'), null);
  assert.deepEqual(await Promise.all(['a', 'b', 'a'].map(i => images.load(i))), ['data:link:a', 'data:link:b', 'data:link:a']);
  await images.load('a');
  assert.equal(images.peek('a'), 'data:link:a');
  assert.deepEqual([calls.links, calls.download.length], [[{ imageIds: ['a', 'b'] }], 2]);
});

test('old pictures and blocked links come through the server; a failure can be tried again', async () => {
  const { images, calls } = setup({ download: async () => { throw new Error('blocked'); } });
  assert.deepEqual(await Promise.all([images.load('old1', 'w'), images.load('a', 'w')]), ['single:old1', 'single:a']);
  assert.deepEqual(calls.single[0], { imageId: 'old1', pageId: 'w' });
  let fail = true;
  const retry = setup({ links: async () => { if (fail) throw new Error('offline'); return { a: 'x' }; } }).images;
  await assert.rejects(retry.load('a'), /offline/);
  fail = false;
  assert.equal(await retry.load('a'), 'data:x');
});

test('pictures of one exam window are separate and can be forgotten', async () => {
  const { images } = setup();
  await Promise.all([images.load('a', 'w1'), images.load('a')]);
  assert.equal(images.peek('a', 'w2'), null);
  images.forget('w1');
  assert.deepEqual([images.peek('a', 'w1'), images.peek('a')], [null, 'data:link:a']);
  const late = images.load('b');
  images.forget();
  await late;
  assert.deepEqual([images.peek('a'), images.peek('b')], [null, null]);
});

test('reading ahead stops when asked, and memory stays bounded', async () => {
  const { images, calls } = setup({ download: async url => { calls.download.push(url); return 'x'.repeat(9e6); } });
  images.ahead(Array.from({ length: 30 }, (_, i) => 'p' + i));
  await new Promise(done => setTimeout(done, 300));
  assert.equal(calls.download.length, 8, 'no further than about 40 MB');
  await Promise.all(Array.from({ length: 6 }, (_, i) => images.load('q' + i)));
  const held = [...Array(30).keys()].filter(i => images.peek('p' + i)).length + [...Array(6).keys()].filter(i => images.peek('q' + i)).length;
  assert.ok(held <= 7 && images.peek('q5'), 'the oldest go first');
  const other = setup();
  other.images.ahead(['a', 'b', 'c', 'd', 'e'])();
  await new Promise(done => setTimeout(done, 50));
  assert.equal(other.calls.download.length, 4);
});
