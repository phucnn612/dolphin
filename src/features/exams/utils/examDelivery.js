import { validateQuestions } from './examSafety.js';

// Keep the existing answer grid and absolute indices. Only the current page has
// question content. Slots for all other questions contain the type alone.
export function openDelivery(exam, strict) {
  const { delivery, questions, originalPaper } = exam;
  if (!strict) {
    validateQuestions(questions, false);
    return exam;
  }
  const invalid = () => { throw new Error('Không nhận được trang đề bảo mật. Hãy tải lại trang.'); };
  if (!delivery || !Array.isArray(delivery.types) || delivery.types.length !== exam.questionCount ||
      !Array.isArray(delivery.indices) || delivery.indices.length !== questions?.length ||
      !Number.isInteger(delivery.index) || delivery.index < 0) invalid();
  const { index, indices, types } = delivery;
  if (originalPaper) {
    if (!originalPaper.pages[index] || originalPaper.pages.some((url, i) => i !== index && url)) invalid();
  } else if (indices.length !== 1 || indices[0] !== index) invalid();
  if (questions.length) validateQuestions(questions, false);
  const slots = types.map(type => ({ type }));
  // Positions of understanding checks, so locked main questions can be shown as such.
  if (delivery.checks !== undefined) {
    if (!Array.isArray(delivery.checks) || !delivery.checks.every(i => Number.isInteger(i) && slots[i])) invalid();
    for (const i of delivery.checks) slots[i].check = true;
  }
  for (const [offset, i] of indices.entries()) {
    if (!Number.isInteger(i) || !slots[i] || (originalPaper && originalPaper.starts[i] !== index + 1)) invalid();
    slots[i] = questions[offset];
  }
  return { ...exam, questions: slots };
}

export function restoredAnswers(exam, server, local) {
  if (!local) return server;
  if (!exam.delivery) return local;
  const merged = { ...server };
  for (const i of exam.delivery.indices) if (Object.hasOwn(local, i)) merged[i] = local[i];
  return merged;
}

/** Checks the page still shows veiled (unmonitored attempts receive them with a later save). */
export const pendingChecks = exam => (exam?.questions || []).flatMap((q, i) => (q?.pending ? [i] : []));

/** Fill in checks the server opened; only slots still veiled change, so a late reply is harmless. */
export function applyReveal(exam, reveal) {
  if (!exam || !reveal?.questions) return exam;
  let changed = false;
  const questions = exam.questions.map((q, i) => {
    const next = reveal.questions[i];
    if (!q?.pending || !next || next.pending || typeof next.content !== 'string') return q;
    changed = true;
    return next;
  });
  return changed ? { ...exam, questions, mathDictionary: { ...(exam.mathDictionary || {}), ...(reveal.mathDictionary || {}) } } : exam;
}
