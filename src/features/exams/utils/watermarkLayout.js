import { WATERMARK } from '../../../../functions/monitorConfig.js';

// FNV-1a: a stable pseudo-random number per (attempt, period, mark), no Math.random.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) / 4294967296;
}

/**
 * Mark positions in percent of the viewport: one per grid cell, offset within its cell so the
 * marks cover the whole paper but never sit in the same place for long.
 */
export function watermarkLayout(width, height, seed, period) {
  const cols = Math.max(2, Math.min(5, Math.round(width / WATERMARK.cellWidth)));
  const rows = Math.max(3, Math.min(7, Math.round(height / WATERMARK.cellHeight)));
  const marks = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const dx = hash(seed + ':' + period + ':x' + i) - 0.5, dy = hash(seed + ':' + period + ':y' + i) - 0.5;
      // Alternate rows are shifted half a cell so text lines never align into a clean band.
      marks.push({ left: ((c + 0.5 + (r % 2) * 0.35 + dx * 0.5) / cols) * 100, top: ((r + 0.5 + dy * 0.5) / rows) * 100 });
    }
  }
  return marks.map(m => ({ left: Math.max(4, Math.min(96, m.left)), top: Math.max(3, Math.min(97, m.top)) }));
}
