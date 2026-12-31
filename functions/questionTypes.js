// Shape checks, answer checks, shuffling and scoring for every question type.
// Shared by the server (policy.js) and the browser (examSafety.js) so both apply the same rules.

export const QUESTION_TYPES = ['single', 'multiple', 'true_false', 'multi_true_false', 'essay', 'dropdown', 'short_answer'];
/** The only question fields a student may receive; everything else (answer keys, explanations) stays secret. */
export const PUBLIC_QUESTION_FIELDS = ['type', 'content', 'options', 'scoringMethod', 'choices', 'answerKind', 'units', 'points', 'creditSteps', 'sharedLines', 'allowExpression', 'check', 'pending'];
// With a fixed page layout, omit unredacted OCR and crops from the answer sheet.
export function sheetQuestions(questions, paper) {
  return questions.map((q,i) => {
    const num = Number.isSafeInteger(q.num) && q.num > 0 ? q.num : i+1;
    const content = 'Câu gốc ' + num + ' · trang ' + paper.starts[i];
    const options = (Array.isArray(q.options) ? q.options : []).map((value,j) => {
      if (q.type === 'true_false' && /^(đúng|sai|true|false|correct|incorrect|đ|s)$/i.test(value.trim())) return value.trim();
      if (q.type === 'dropdown') return 'Dòng ' + (j+1);
      return String.fromCharCode(65+j);
    });
    return { ...q, content, options };
  });
}

export const SHORT_ANSWER_MAX = 500;

const isIndex = (v, length) => v !== '' && v != null && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < length;
const strings = (list, min = 1, max = 100) => Array.isArray(list) && list.length >= min && list.length <= max && list.every(s => typeof s === 'string');
const normalizeText = (s, caseSensitive) => {
  const text = String(s).normalize('NFC').trim().replace(/\s+/g, ' ');
  return caseSensitive ? text : text.toLowerCase();
};

/**
 * A typed number: digits with an optional `.` or `,` decimal mark and exponent; spaces are ignored.
 * Integer fractions are supported with a nonzero denominator.
 * Thousands separators are not supported ("4,096" is 4.096). Anything else is NaN.
 */
export function parseNumber(value) {
  const text = String(value ?? '').replace(/\s+/g, '').replace(',', '.');
  const fraction = text.match(/^([+-]?\d+)\/([+-]?\d+)$/);
  if (fraction) {
    const a = Number(fraction[1]), b = Number(fraction[2]);
    return Number.isSafeInteger(a) && Number.isSafeInteger(b) && b !== 0 ? a / b : NaN;
  }
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
}

// No dynamic evaluation. Numeric expressions are opt-in and limited to a
// small grammar with bounded input, recursion and exponent size.
export function numericValue(value, allowExpression = false) {
  const number = parseNumber(value);
  if (Number.isFinite(number) || !allowExpression) return number;
  const s = String(value).trim().replace(/,/g,'.').replace(/−/g,'-').replace(/×/g,'*').replace(/÷/g,'/');
  if (!s || s.length > 160) return NaN;
  const tokens = s.match(/sqrt|pi|π|√|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[^\s]/gi);
  if (!tokens || tokens.length > 72) return NaN;
  let i = 0;
  const check = v => { if (!Number.isFinite(v)) throw Error(); return v; };
  function expression(min = 0) {
    const token = tokens[i++]?.toLowerCase();
    let v;
    if (token === '+' || token === '-') v = (token === '-' ? -1 : 1) * expression(3);
    else if (token === 'pi' || token === 'π') v = Math.PI;
    else if (token === '(' || token === 'sqrt' || token === '√') {
      if (token !== '(' && tokens[i++] !== '(') throw Error();
      v = expression();
      if (tokens[i++] !== ')') throw Error();
      if (token !== '(') v = Math.sqrt(v);
    } else v = Number(token);
    check(v);
    for (;;) {
      const op = tokens[i];
      const p = op==='+' || op==='-' ? 1 : op==='*' || op==='/' ? 2 : op==='^' ? 4 : 0;
      if (!p || p < min) return v;
      i++;
      const right = expression(op==='^' ? p : p+1);
      if (op==='^' && (Math.abs(right)>100 || (!v&&!right))) throw Error();
      v = check(op==='+'?v+right:op==='-'?v-right:op==='*'?v*right:op==='/'?v/right:v**right);
    }
  }
  try {
    const result = expression();
    return i === tokens.length ? result : NaN;
  } catch { return NaN; }
}

/** Whether a stored short-answer question's unit settings are usable. */
function validUnits(q) {
  if (q.units === undefined || (Array.isArray(q.units) && !q.units.length)) return true;
  if (!strings(q.units, 1, 20) || q.units.some(u => !u.trim())) return false;
  return q.unitFactors === undefined || (Array.isArray(q.unitFactors) && q.unitFactors.length === q.units.length
    && q.unitFactors.every(f => typeof f === 'number' && Number.isFinite(f) && f > 0));
}
const hasUnits = q => Array.isArray(q.units) && q.units.length > 0;

export function scorePlanError(questions) {
  for (const q of questions) {
    if (q?.creditSteps !== undefined) {
      const s = q.creditSteps;
      if (q.type !== 'multi_true_false' || !Array.isArray(s) || s.length !== q.options?.length ||
          s.at(-1) !== 1 || s.some((x,i) => !Number.isFinite(x) || x < 0 || x > 1 || (i && x < s[i-1])))
        return 'Tỉ lệ điểm đúng sai phải tăng dần và kết thúc ở 100%.';
    }
  }
  // Understanding checks (q.check) are never scored and carry no points.
  if (questions.some(q => q?.check !== undefined && q.points !== undefined)) return 'Câu xác minh hiểu bài không tính điểm. Hãy bỏ điểm của câu xác minh.';
  if (!questions.some(q => q?.points !== undefined)) return '';
  const graded = questions.filter(q => q?.type !== 'essay' && q?.check === undefined);
  if (!graded.length || graded.some(q => !Number.isFinite(q?.points) || q.points <= 0 || q.points > 10) ||
      questions.some(q => q?.type === 'essay' && q.points !== undefined))
    return 'Mỗi câu chấm tự động cần có điểm lớn hơn 0. Tự luận được chấm riêng.';
  const sum = graded.reduce((total,q) => total + q.points,0);
  return Math.abs(sum - 10) > 1e-7 ? 'Tổng điểm đang là ' + Number(sum.toFixed(5)) + '/10. Hãy chia lại điểm.' : '';
}

/**
 * What with question `q`: null when it is usable, 'type', 'options' (what a student sees)
 * or 'answer' (the key, checked only when `requireAnswers`).
 */
export function questionProblem(q, requireAnswers = true) {
  const type = q?.type || 'single';
  if (!q || typeof q !== 'object' || typeof q.content !== 'string' || !QUESTION_TYPES.includes(type)) return 'type';
  if (type === 'essay') return null;
  if (type === 'short_answer') {
    if ((q.answerKind ?? 'text') !== 'text' && q.answerKind !== 'number') return 'options';
    if (q.units !== undefined && !strings(q.units, 0, 20)) return 'options';
    if (!requireAnswers) return null;
    const numeric = q.answerKind === 'number';
    if (q.allowExpression !== undefined && typeof q.allowExpression !== 'boolean') return 'answer';
    const answersOk = strings(q.acceptedAnswers, 1, 20) && q.acceptedAnswers.every(a => a.trim() && a.length <= SHORT_ANSWER_MAX && (!numeric || Number.isFinite(numericValue(a,q.allowExpression))));
    const toleranceOk = q.tolerance === undefined || (typeof q.tolerance === 'number' && Number.isFinite(q.tolerance) && q.tolerance >= 0);
    const modeOk = q.toleranceMode === undefined || ['absolute', 'percent'].includes(q.toleranceMode);
    const caseOk = q.caseSensitive === undefined || typeof q.caseSensitive === 'boolean';
    const unitOk = validUnits(q) && (!hasUnits(q) || isIndex(q.correctUnit, q.units.length));
    return answersOk && toleranceOk && modeOk && caseOk && unitOk ? null : 'answer';
  }
  if (!strings(q.options, 1, 500)) return 'options';
  if (type === 'dropdown') {
    if (!strings(q.choices, 1, 50)) return 'options';
    if (q.scoringMethod !== undefined && !['partial', 'all'].includes(q.scoringMethod)) return 'options';
    if (!requireAnswers) return null;
    return Array.isArray(q.correctAnswer) && q.correctAnswer.length === q.options.length
      && q.correctAnswer.every(v => isIndex(v, q.choices.length)) ? null : 'answer';
  }
  if (!requireAnswers) return null;
  const ok = type === 'multi_true_false'
    ? Array.isArray(q.correctAnswer) && q.correctAnswer.length === q.options.length && q.correctAnswer.every(v => typeof v === 'boolean')
    : type === 'multiple' ? Array.isArray(q.correctAnswer) && q.correctAnswer.length > 0 && q.correctAnswer.every(v => isIndex(v, q.options.length))
      : isIndex(q.correctAnswer, q.options.length);
  return ok ? null : 'answer';
}

/** Whether a student's `answer` has the right shape for question `q` (null means unanswered). */
export function answerShapeOk(q, answer) {
  if (answer === null) return true;
  const type = q.type || 'single';
  const index = v => Number.isInteger(v) && v >= 0 && v < q.options.length;
  if (type === 'essay') return typeof answer === 'string' && answer.length <= 20000;
  if (type === 'short_answer') {
    if (typeof answer === 'string') return answer.length <= SHORT_ANSWER_MAX;
    if (!answer || typeof answer !== 'object' || Array.isArray(answer) || typeof answer.value !== 'string' || answer.value.length > SHORT_ANSWER_MAX) return false;
    return answer.unit == null || (Number.isInteger(answer.unit) && answer.unit >= 0 && answer.unit < (q.units?.length || 0));
  }
  if (type === 'dropdown') return Array.isArray(answer) && answer.length <= q.options.length
    && answer.every(v => v === null || (Number.isInteger(v) && v >= 0 && v < q.choices.length));
  if (type === 'multiple') return Array.isArray(answer) && answer.length <= q.options.length && answer.every(index);
  if (type === 'multi_true_false') return Array.isArray(answer) && answer.length <= q.options.length && answer.every(v => v === null || typeof v === 'boolean');
  return index(answer);
}

function shortAnswerCorrect(q, answer) {
  const { value, unit } = typeof answer === 'string' ? { value: answer, unit: null } : answer || {};
  if (typeof value !== 'string' || !value.trim()) return false;
  const units = hasUnits(q), correctUnit = Number(q.correctUnit);
  if (units && !Number.isInteger(unit)) return false;
  if (q.answerKind !== 'number') {
    if (units && unit !== correctUnit) return false;
    const typed = normalizeText(value, q.caseSensitive);
    return q.acceptedAnswers.some(a => normalizeText(a, q.caseSensitive) === typed);
  }
  const typed = numericValue(value,q.allowExpression);
  if (!Number.isFinite(typed)) return false;
  // With conversion factors any listed unit is accepted and compared in a common base; otherwise the unit must match.
  const convert = units && Array.isArray(q.unitFactors);
  if (units && !convert && unit !== correctUnit) return false;
  const actual = convert ? typed * q.unitFactors[unit] : typed;
  const scale = convert ? q.unitFactors[correctUnit] : 1;
  return q.acceptedAnswers.some(a => {
    const expected = numericValue(a,q.allowExpression) * scale;
    if (!Number.isFinite(expected) || !Number.isFinite(actual)) return false;
    const allowed = q.toleranceMode === 'percent' ? Math.abs(expected) * (q.tolerance || 0) / 100 : (q.tolerance || 0) * scale;
    return Math.abs(actual - expected) <= allowed + 1e-9 * Math.max(1, Math.abs(expected));
  });
}

/** Points (0–1) earned on question `q`, or null when it is not auto-graded (essay). */
export function scoreQuestion(q, ans) {
  const type = q.type || 'single';
  if (type === 'essay') return null;
  if (type === 'multiple') {
    const canonical = a => [...new Set(a.map(Number))].sort((x, y) => x - y).join(',');
    return Array.isArray(ans) && canonical(q.correctAnswer) === canonical(ans) ? 1 : 0;
  }
  if (type === 'multi_true_false') {
    const count = q.correctAnswer.filter((v, j) => Array.isArray(ans) && ans[j] === v).length;
    if (q.creditSteps) return count ? q.creditSteps[count - 1] : 0;
    const ratio = count / q.options.length;
    return q.scoringMethod === 'gdpt_2018' ? (ratio === 1 ? 1 : ratio >= .75 ? .5 : ratio >= .5 ? .25 : ratio >= .25 ? .1 : 0) : ratio;
  }
  if (type === 'dropdown') {
    const ratio = q.correctAnswer.filter((v, j) => Array.isArray(ans) && ans[j] != null && Number(ans[j]) === Number(v)).length / q.options.length;
    return q.scoringMethod === 'all' ? (ratio === 1 ? 1 : 0) : ratio;
  }
  if (type === 'short_answer') return shortAnswerCorrect(q, ans) ? 1 : 0;
  return ans != null && ans !== '' && Number(ans) === Number(q.correctAnswer) ? 1 : 0;
}

const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

/** Score out of 10 for already-validated questions. */
export function scoreAnswers(questions, answers = {}) {
  let correct = 0, gradable = 0, earned = 0;
  const weighted = questions.some(q => q.points !== undefined && q.check === undefined);
  questions.forEach((q, i) => {
    if (q.check !== undefined) return; // understanding checks are reported separately
    const points = scoreQuestion(q, answers[i]);
    if (points === null) return;
    gradable++;
    // Partial credit is rounded to 2 decimals, question by question. Full credit is not, so a
    // paper answered completely still adds up to 10 when points are thirds.
    const partial = points > 0 && points < 1;
    correct += partial ? round2(points) : points;
    const share = points * (q.points ?? 0);
    earned += partial ? round2(share) : share;
  });
  return { score: gradable ? round2(weighted ? earned : correct / gradable * 10) : 0, correct: round2(correct), gradable };
}

/** A copy of `q` with options (and dropdown choices) reordered; the answer key follows them. `shuffle` returns a permuted copy. */
export function shuffleQuestionOptions(q, shuffle) {
  if (!q.options?.length) return q;
  const order = shuffle(q.options.map((_, i) => i));
  if (q.type === 'dropdown') {
    const choiceOrder = shuffle(q.choices.map((_, i) => i));
    return { ...q, ...(q.optionIds && {optionIds: order.map(i => q.optionIds[i])}),
      ...(q.choiceIds && {choiceIds: choiceOrder.map(i => q.choiceIds[i])}),
      options: order.map(i => q.options[i]), choices: choiceOrder.map(i => q.choices[i]),
      correctAnswer: order.map(i => choiceOrder.indexOf(Number(q.correctAnswer[i]))) };
  }
  const correctAnswer = q.type === 'multi_true_false' ? order.map(i => q.correctAnswer[i])
    : q.type === 'multiple' ? q.correctAnswer.map(i => order.indexOf(Number(i))) : order.indexOf(Number(q.correctAnswer));
  return { ...q, ...(q.optionIds && {optionIds: order.map(i => q.optionIds[i])}), options: order.map(i => q.options[i]), correctAnswer };
}
