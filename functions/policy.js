import { randomInt, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { PUBLIC_QUESTION_FIELDS, scorePlanError, questionProblem, answerShapeOk, scoreAnswers, shuffleQuestionOptions } from './questionTypes.js';
import { variantFor, variantsProblem, seededRandom } from './variants.js';
import { checksProblem, isCheck, pickChecks } from './checks.js';

export class ExamError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const fail = (code, message) => { throw new ExamError(code, message); };
export const id = value => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) fail('invalid-argument', 'Mã không hợp lệ.');
  return value;
};
export const millis = value => typeof value?.toMillis === 'function' ? value.toMillis()
  : typeof value === 'number' ? value : value ? new Date(value).getTime() : 0;
export const pick = (source, keys) => Object.fromEntries(keys.filter(k => source[k] !== undefined).map(k => [k, source[k]]));
export const publicQuestions = questions => questions.map(q => pick(q, PUBLIC_QUESTION_FIELDS));
export const publicDictionary = (questions, dictionary = {}) => {
  const text = JSON.stringify(publicQuestions(questions));
  return Object.fromEntries(Object.entries(dictionary).filter(([key]) => text.includes(key)));
};
export function examInfo(exam) {
  return { ...pick(exam, ['title', 'teacherId', 'teacherName', 'duration', 'startDate', 'endDate', 'securityLevel', 'isAntiCheat', 'allowMobile', 'attemptLimit', 'examFlow', 'accessType', 'reviewSettings']),
    questionCount: exam.questionCount ?? exam.questions?.length ?? 0, hasPassword: !!exam.hasPassword };
}
const VIOLATION_CODES = ['rightHold', 'longHold', 'captureKey', 'hidden', 'focus', 'fullscreen', 'screens', 'pointer', 'clipboard', 'print', 'drag', 'shortcut', 'pip', 'tamper'];
/** Student-reported violations [{ code, at, awayMs }]: invalid entries dropped, at most 200. */
export function sanitizeViolations(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 200).filter(v => v && VIOLATION_CODES.includes(v.code) && Number.isFinite(v.at))
    .map(v => ({ code: v.code, at: Math.round(v.at),
      awayMs: Number.isFinite(v.awayMs) && v.awayMs >= 0 ? Math.round(Math.min(v.awayMs, 86400000)) : null }));
}
/**
 * Recorded violations are never rewritten by a later request: new entries are appended, an
 * unknown away time may be filled in, and a reason may only change to "left the page".
 */
export function mergeViolations(stored = [], incoming) {
  const next = sanitizeViolations(incoming);
  const merged = stored.map((old, i) => {
    const update = next[i];
    if (!update || update.at !== old.at) return old;
    return { ...old, code: update.code === 'hidden' ? 'hidden' : old.code, awayMs: old.awayMs ?? update.awayMs };
  });
  return merged.concat(next.slice(stored.length)).slice(0, 200);
}
export function passwordHash(password) {
  if (!password) return null;
  if (typeof password !== 'string' || password.length > 256) fail('invalid-argument', 'Mật khẩu quá dài hoặc không hợp lệ.');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}
export function checkPassword(password, stored) {
  if (!stored) return true;
  if (typeof password !== 'string' || password.length > 256) return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = scryptSync(String(password || ''), salt, 32);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
export function validateQuestions(questions) {
  if (!Array.isArray(questions) || !questions.length || questions.length > 500) fail('invalid-argument', 'Danh sách câu hỏi không hợp lệ.');
  const planError = scorePlanError(questions);
  if (planError) fail('invalid-argument', planError);
  questions.forEach(q => {
    const problem = questionProblem(q);
    if (problem === 'type') fail('invalid-argument', 'Câu hỏi không hợp lệ.');
    if (problem) fail('invalid-argument', 'Phương án hoặc đáp án không hợp lệ.');
  });
}
/** Understanding checks follow a main question, carry no points and, when enabled, are approved. */
export function validateChecks(questions, enabled, perMain = 0) {
  const problem = checksProblem(questions, enabled, perMain);
  if (problem) fail('invalid-argument', problem);
}
/** Parameterised questions must generate valid, distinct data before publication. */
export function validateVariants(questions) {
  questions.forEach((q, i) => {
    const problem = variantsProblem(q, 'publish:' + i);
    if (problem) fail('invalid-argument', 'Câu ' + (i + 1) + ': ' + problem);
  });
}
function shuffle(values, random = randomInt) {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) { const j = random(i + 1); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
}
// Only approved page URLs and the 1-based question map can reach attempts.
export function validatePaper({ originalPaper, questions, shuffleQuestions, shuffleOptions, examFlow }) {
  if (originalPaper == null) {
    if (questions.some(q => q.sheetOnly)) fail('invalid-argument', 'Phiếu trả lời cần có ảnh đề.');
    return null;
  }
  const { pages, starts } = originalPaper;
  if (shuffleQuestions || shuffleOptions || examFlow?.mode !== 'all')
    fail('invalid-argument', 'Đề nguyên bản phải giữ nguyên thứ tự câu và phương án.');
  if (!Array.isArray(pages) || !pages.length || pages.length > 200 ||
      !pages.every(url => typeof url === 'string' && url.length <= 512 && (/^https:\/\/i\.ibb\.co\/[\w-]+\/[\w.%-]+$/i.test(url) || /^https:\/\/dolphin\.invalid\/media\/[A-Za-z0-9]{20}$/.test(url))) ||
      !Array.isArray(starts) || starts.length !== questions.length ||
      !starts.every(page => Number.isInteger(page) && page > 0 && page <= pages.length))
    fail('invalid-argument', 'Ảnh trang hoặc vị trí câu trên đề nguyên bản không hợp lệ.');
  return {pages,starts};
}

/**
 * The attempt's own copy: parameterised questions instantiated (drawn from `seed` when the
 * teacher enabled personal variants), understanding checks kept only when enabled, then the
 * existing question and option shuffles. Stored on the attempt, so resuming never redraws.
 */
export function attemptQuestions(exam, questions, random = randomInt, seed = '') {
  const enabled = structuredClone(questions).filter(q => !q.check || exam.verifyUnderstanding === true);
  // The server picks each attempt's checks from the approved pool, with the attempt's own seed.
  const picked = pickChecks(enabled, exam.verifyUnderstanding === true ? exam.checksPerMain || 0 : 0, seededRandom(seed + ':checks'));
  let mainValues = {};
  let result = picked.map(q => {
    const copy = variantFor(q, { personal: exam.personalVariants === true, seed: seed + ':' + (q.sourceId ?? ''),
      avoid: q.check === 'equivalent' ? mainValues : undefined,
      fixed: q.check && q.params?.inherit === true ? mainValues : {} });
    // A check that inherits uses the data its main question received.
    if (!q.check) mainValues = copy.variant?.values || {};
    return copy;
  });
  if (exam.shuffleQuestions) {
    // Shuffle contiguous units within each section. Pinned units split a
    // section into runs so even unequal group lengths cannot move a pin.
    const ordered = [];
    let units = [], section;
    const flush = () => {
      for (const unit of shuffle(units,random)) ordered.push(...unit);
      units = [];
    };
    for (let i=0;i<result.length;) {
      const q=result[i], start=i++;
      if (q.section !== section) { flush(); section=q.section; }
      while (q.group && i<result.length && result[i].section===section && result[i].group===q.group && result[i].groupBatch===q.groupBatch) i++;
      // A main question and its understanding checks move together.
      while (i<result.length && isCheck(result[i])) i++;
      const unit=result.slice(start,i);
      if (unit.some(x=>x.fixedQuestion)) { flush(); ordered.push(...unit); }
      else units.push(unit);
    }
    flush();
    result=ordered;
  }
  if (exam.shuffleOptions) result = result.map(q => q.fixedOptions ? q : shuffleQuestionOptions(q, values => shuffle(values, random)));
  return result;
}
export function validateAnswers(questions, answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers) || JSON.stringify(answers).length > 400000) fail('invalid-argument', 'Câu trả lời không hợp lệ.');
  for (const [key, answer] of Object.entries(answers)) {
    if (!/^\d+$/.test(key) || Number(key) >= questions.length) fail('invalid-argument', 'Mã câu hỏi không hợp lệ.');
    if (!answerShapeOk(questions[Number(key)], answer)) fail('invalid-argument', 'Kiểu câu trả lời không hợp lệ.');
  }
  return answers;
}
export function gradeExam(questions, answers = {}) {
  validateQuestions(questions);
  return scoreAnswers(questions, answers);
}
export function reviewAllowed(exam, uid, now) {
  if (exam.teacherId === uid) return true;
  const settings = exam.reviewSettings || { mode: 'always' };
  return settings.mode === 'always' || (settings.mode === 'after_time' && millis(settings.time) > 0 && now >= millis(settings.time));
}
export function authorizeStart(exam, secrets, uid, input, now) {
  if (exam.archived) fail('not-found', 'Đề thi đã được gỡ.');
  if (millis(exam.startDate) > now || (millis(exam.endDate) && millis(exam.endDate) <= now)) fail('failed-precondition', 'Đề thi chưa mở hoặc đã kết thúc.');
  if (exam.accessType === 'restricted' && !(exam.allowedUsers || []).some(u => u.uid === uid)) {
    fail('permission-denied', 'Bạn không có quyền tham gia đề thi này.');
  }
  if (!checkPassword(input.password, secrets.passwordHash)) fail('permission-denied', 'Mật khẩu đề thi không chính xác.');
}
