// Understanding checks: short follow-up questions a teacher writes and approves for a main
// question (the nearest earlier question that is not itself a check), e.g. the next step,
// the formula used, an intermediate result, a short explanation or why another option is wrong.
//
// Checks never count toward the score, add extra time instead of using the student's, and once
// a check is answered its main question's answer is final, so a check cannot hint at the answer.
import { CHECKS } from './monitorConfig.js';
import { scoreQuestion } from './questionTypes.js';

export const isCheck = q => typeof q?.check === 'string';

/** Index of the main question that check `i` belongs to, or -1. */
export function mainOf(questions, i) {
  for (let k = i - 1; k >= 0; k--) if (!isCheck(questions[k])) return k;
  return -1;
}

/** Problems with the checks of an exam, '' when publishable. `enabled`: the teacher turned checks on. */
export function checksProblem(questions, enabled, perMain = 0) {
  if (!Number.isInteger(perMain) || perMain < 0 || perMain > CHECKS.maxDelivered) return 'Số câu xác minh cho mỗi câu chính không hợp lệ.';
  let run = 0;
  for (const [i, q] of questions.entries()) {
    if (q?.check === undefined) { run = 0; continue; }
    const label = 'Câu ' + (i + 1) + ' (câu xác minh): ';
    if (!CHECKS.kinds.includes(q.check)) return label + 'loại câu xác minh không hợp lệ.';
    if (!CHECKS.types.includes(q.type || 'single')) return label + 'chỉ hỗ trợ trắc nghiệm, trả lời ngắn và tự luận ngắn.';
    if (mainOf(questions, i) < 0) return label + 'cần đặt ngay sau câu chính.';
    if (q.points !== undefined) return label + 'câu xác minh không tính điểm, hãy bỏ điểm của câu này.';
    if (q.checkApproved !== undefined && typeof q.checkApproved !== 'boolean') return label + 'trạng thái duyệt không hợp lệ.';
    if (enabled && q.checkApproved !== true) return label + 'giáo viên chưa duyệt nội dung.';
    if (q.check === 'equivalent' && q.params === undefined) return label + 'câu tương đương cần khai báo tham số để có dữ kiện khác câu chính.';
    if (q.check === 'equivalent' && q.params?.inherit) return label + 'hãy tắt dùng chung dữ kiện cho câu tương đương.';
    // With random selection a main question may have a larger approved pool; at most maxDelivered reach a student.
    if (++run > (perMain ? CHECKS.maxPool : CHECKS.maxDelivered))
      return label + (perMain ? 'mỗi câu chính có tối đa ' + CHECKS.maxPool + ' câu trong ngân hàng xác minh.' : 'mỗi câu chính có tối đa ' + CHECKS.maxDelivered + ' câu xác minh.');
  }
  return '';
}

/**
 * Answers to keep: a main question whose check already has an answer on the server keeps its
 * stored answer, whatever a later request says.
 */
export function lockAnsweredMains(questions, stored = {}, next, finalized = []) {
  const result = { ...next };
  for (const main of lockedMains(questions, stored, finalized)) {
    if (Object.hasOwn(stored, main)) result[main] = stored[main];
    else delete result[main];
  }
  return result;
}

// A check can be edited down to an empty string. Its previously confirmed
// main remains final, including on a later device or during a page retry.
export function finalization(attempt, answers = attempt.answers) {
  if (!attempt.questions.some(isCheck)) return {};
  const previous = lockedMains(attempt.questions, attempt.answers, attempt.finalMains);
  return { finalMains: [...lockedMains(attempt.questions, answers, previous)] };
}

/** No answer yet: nothing, blank text, a blank short answer or an empty selection. */
export function emptyAnswer(answer) {
  if (answer == null || answer === '') return true;
  if (typeof answer === 'string') return !answer.trim();
  if (Array.isArray(answer)) return !answer.some(v => v !== null && v !== undefined);
  if (typeof answer === 'object') return !String(answer.value ?? '').trim();
  return false;
}

/** Main questions whose answer is final: one of their checks has an answer. */
export function lockedMains(questions, answers = {}, finalized = []) {
  const locked = new Set(finalized);
  questions.forEach((q, i) => {
    if (q?.check && !emptyAnswer(answers[i])) { const main = mainOfFlag(questions, i); if (main >= 0) locked.add(main); }
  });
  return locked;
}
// In a strict delivery the other slots carry check: true rather than the kind.
function mainOfFlag(questions, i) {
  for (let k = i - 1; k >= 0; k--) if (!questions[k]?.check) return k;
  return -1;
}

/** For the teacher: each check's outcome, numbered as published. Never part of the score. */
export function checkResults(questions, answers = {}) {
  const items = [];
  questions.forEach((q, i) => {
    if (!isCheck(q)) return;
    const main = questions[mainOf(questions, i)];
    const answer = answers[i];
    const empty = emptyAnswer(answer);
    const points = empty ? null : scoreQuestion(q, answer);
    items.push({
      q: (q.sourceId ?? i) + 1, main: (main?.sourceId ?? mainOf(questions, i)) + 1, kind: q.check,
      result: empty ? 'unanswered' : points === null ? 'pending' : points >= 1 ? 'correct' : 'wrong',
    });
  });
  const count = result => items.filter(item => item.result === result).length;
  return { asked: items.length, correct: count('correct'), wrong: count('wrong'), pending: count('pending'), unanswered: count('unanswered'), items };
}

/**
 * Checks a student may not see yet: their main question has no answer and was never finalized.
 * The server sends their shape only (veilCheck), so a check cannot be read before the main is answered.
 */
export function withheldChecks(questions, answers = {}, finalized = []) {
  const final = new Set(finalized), out = new Set();
  questions.forEach((q, i) => {
    if (!isCheck(q)) return;
    const main = mainOf(questions, i);
    if (main >= 0 && emptyAnswer(answers[main]) && !final.has(main)) out.add(i);
  });
  return out;
}
export function veilCheck(q) {
  return { ...q, content: '', pending: true,
    ...(Array.isArray(q.options) && { options: q.options.map(() => '') }),
    ...(Array.isArray(q.units) && { units: q.units.map(() => '') }) };
}

/**
 * The checks one attempt receives: all approved checks, or `perMain` of each main question's pool
 * chosen with the attempt's seed, so the choice never changes on reload. Order is kept.
 */
export function pickChecks(questions, perMain, random) {
  if (!perMain) return questions;
  const keep = new Set();
  for (let i = 0; i < questions.length; i++) {
    if (isCheck(questions[i])) continue;
    const pool = [];
    for (let k = i + 1; k < questions.length && isCheck(questions[k]); k++) pool.push(k);
    for (let n = pool.length; n > 1; n--) { const j = Math.floor(random() * n); [pool[n - 1], pool[j]] = [pool[j], pool[n - 1]]; }
    for (const k of pool.slice(0, perMain)) keep.add(k);
  }
  return questions.filter((q, i) => !isCheck(q) || keep.has(i));
}

/** How many questions a student receives: every main, plus the checks delivered for each. */
export function deliveredCount(questions, enabled, perMain = 0) {
  let count = 0, run = 0;
  for (const q of questions) {
    if (!isCheck(q)) { count++; run = 0; continue; }
    if (enabled && (!perMain || run < perMain)) { count++; run++; }
  }
  return count;
}
