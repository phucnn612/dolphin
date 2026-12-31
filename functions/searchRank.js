// Finds related texts rather than exact ones: accents, typing slips, missing words and missing
// spaces are forgiven, and the closest text comes first.

/** Lower case without accents, so "on tap" finds "Ôn tập". */
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');
const wordsOf = text => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether `a` becomes `b` with at most `max` letters added, dropped, changed or swapped. */
function near(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let older = [], previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    older = previous;
    previous = row;
  }
  return previous[b.length] <= max;
}

function closeness(asked, word) {
  if (word === asked) return 1;
  if (word.startsWith(asked)) return 0.9; // still being typed
  if (asked.length < 4) return 0;         // short syllables are all alike: no guessing
  if (word.includes(asked)) return 0.7;
  return near(asked, word, asked.length < 8 ? 1 : 2) ? 0.6 : 0;
}

/** The items related to `search`, best first; equally good ones keep their order. */
export function rankBySearch(search, items, textOf) {
  const asked = [...new Set(wordsOf(search))].slice(0, 12);
  const joined = asked.join('');
  const rows = items.map(item => {
    const words = wordsOf(textOf(item));
    return {
      item,
      scores: asked.map(a => Math.max(0, ...words.map(word => closeness(a, word)))),
      whole: joined.length > 3 && words.join('').includes(joined), // "giaitich" for "Giải tích"
    };
  });
  // A word most titles have ("đề") says little; a word no title has says nothing.
  const weights = asked.map((_, i) => {
    const found = rows.filter(row => row.scores[i]).length;
    return found ? Math.log(1 + rows.length / found) : 0;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return rows
    .map(({ item, scores, whole }) => ({ item, score: (whole ? 1 : 0) + (total ? scores.reduce((sum, score, i) => sum + score * weights[i], 0) / total : 0) }))
    .filter(({ score }) => score >= 0.25)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}
