// 2.1.5 – watermark placement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { watermarkLayout } from '../src/features/exams/utils/watermarkLayout.js';

test('marks cover the whole paper on phones and wide screens and stay inside the viewport', () => {
  for (const [w, h] of [[360, 740], [768, 1024], [1366, 768], [2560, 1440]]) {
    const marks = watermarkLayout(w, h, 'HS-1 · abc|Câu 1', 0);
    assert.ok(marks.length >= 6 && marks.length <= 35, w + 'x' + h);
    assert.ok(marks.every(m => m.left >= 4 && m.left <= 96 && m.top >= 3 && m.top <= 97));
    // Every vertical band of the screen has a mark.
    for (let band = 0; band < 3; band++) assert.ok(marks.some(m => m.top >= band * 33 && m.top < (band + 1) * 33 + 1), 'band ' + band);
  }
});

test('positions are stable within a period, move with time and differ per attempt and question', () => {
  const a = watermarkLayout(1366, 768, 'A|Câu 1', 3);
  assert.deepEqual(a, watermarkLayout(1366, 768, 'A|Câu 1', 3));
  const moved = watermarkLayout(1366, 768, 'A|Câu 1', 4);
  assert.ok(a.some((m, i) => Math.abs(m.left - moved[i].left) > 1 || Math.abs(m.top - moved[i].top) > 1));
  assert.notDeepEqual(a, watermarkLayout(1366, 768, 'B|Câu 1', 3));
  assert.notDeepEqual(a, watermarkLayout(1366, 768, 'A|Câu 2', 3));
});
