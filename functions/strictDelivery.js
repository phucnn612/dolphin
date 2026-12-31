import { fail, publicDictionary, publicQuestions, validateAnswers } from './policy.js';
import { lockAnsweredMains, withheldChecks, veilCheck } from './checks.js';

export const monitored = exam => exam?.securityLevel == null
  ? !!exam?.isAntiCheat : !['off', 'normal'].includes(exam.securityLevel);

export function pageCount(attempt) {
  return attempt.exam.originalPaper?.pages.length ?? attempt.questions.length;
}

// Existing attempts used the teacher's group/page number. Keep their place on upgrade.
export function startIndex(attempt) {
  if (Number.isInteger(attempt.deliveryIndex)) return attempt.deliveryIndex;
  const flow = attempt.exam.examFlow;
  const size = flow?.mode === 'group' ? Number(flow.pageSize) || 5 : 1;
  return Math.min(pageCount(attempt) - 1, Math.max(0, Math.floor((attempt.page || 0) * size)));
}

export function canReturn(exam) {
  return !!exam.originalPaper || !['group', 'single'].includes(exam.examFlow?.mode) || exam.examFlow.allowBack !== false;
}

function positions(attempt) {
  const paper = attempt.exam.originalPaper;
  const index = attempt.deliveryIndex;
  if (!paper) return [index];
  // Scanned pages are indivisible. A continuation page can have no new questions.
  return paper.starts.flatMap((page, i) => page === index + 1 ? [i] : []);
}

export function examForStudent(attempt) {
  const { exam, questions, mathDictionary } = attempt;
  // Understanding checks stay veiled (shape only, no text or formulas) until their main question has an answer.
  const withheld = withheldChecks(questions, attempt.answers, attempt.finalMains);
  const view = (q, i) => (withheld.has(i) ? veilCheck(q) : q);
  if (!monitored(exam)) {
    const shown = questions.map(view);
    return { ...exam, questions: publicQuestions(shown), mathDictionary: publicDictionary(shown, mathDictionary) };
  }
  const index = attempt.deliveryIndex;
  const indices = positions(attempt);
  const selected = indices.map(i => view(questions[i], i));
  const paper = exam.originalPaper;
  return {
    ...exam,
    questionCount: questions.length,
    delivery: { index, indices, types: questions.map(q => q.type || 'single'),
      ...(questions.some(q => q.check) && { checks: questions.flatMap((q, i) => (q.check ? [i] : [])) }) },
    questions: publicQuestions(selected),
    mathDictionary: publicDictionary(selected, mathDictionary),
    ...(paper ? {
      originalPaper: { starts: paper.starts, pages: paper.pages.map((url,i) => i === index ? url : null) },
    } : {
      examFlow: { mode: 'single', allowBack: canReturn(exam) },
    }),
  };
}

/**
 * Unmonitored attempts receive the whole paper at the start, so veiled checks are filled in by
 * the save that answers their main question. `pending` lists the checks the page still shows veiled.
 */
export function revealedChecks(attempt, pending) {
  if (!Array.isArray(pending) || !pending.length) return {};
  const withheld = withheldChecks(attempt.questions, attempt.answers, attempt.finalMains);
  const ready = [...new Set(pending)]
    .filter(i => Number.isInteger(i) && attempt.questions[i]?.check && !withheld.has(i));
  if (!ready.length) return {};
  const shown = ready.map(i => attempt.questions[i]);
  const list = publicQuestions(shown);
  return { reveal: { questions: Object.fromEntries(ready.map((i, k) => [i, list[k]])), mathDictionary: publicDictionary(shown, attempt.mathDictionary) } };
}

// Only answers for the currently delivered content are writable. Earlier answers
// remain on the server and a delayed save cannot edit a page already left.
export function answersToSave(attempt, input) {
  const incoming = validateAnswers(attempt.questions, input.answers);
  // A main question is final once one of its understanding checks has an answer.
  if (!monitored(attempt.exam)) return withoutWithheld(attempt, lockAnsweredMains(attempt.questions, attempt.answers, incoming, attempt.finalMains));
  const answers = { ...attempt.answers };
  for (const i of positions(attempt)) {
    if (Object.hasOwn(incoming, i)) answers[i] = incoming[i];
  }
  return withoutWithheld(attempt, lockAnsweredMains(attempt.questions, attempt.answers, validateAnswers(attempt.questions, answers), attempt.finalMains));
}
// An answer to a check the student could not see yet is not kept.
function withoutWithheld(attempt, answers) {
  const result = { ...answers };
  for (const i of withheldChecks(attempt.questions, answers, attempt.finalMains)) delete result[i];
  return result;
}

export function nextIndex(attempt, target) {
  if (!Number.isInteger(target) || target < 0 || target >= pageCount(attempt))
    fail('invalid-argument', 'Trang đề không hợp lệ.');
  if (!canReturn(attempt.exam) && target !== attempt.deliveryIndex + 1)
    fail('failed-precondition', 'Đề này chỉ cho phép chuyển đến câu kế tiếp.');
  return target;
}
