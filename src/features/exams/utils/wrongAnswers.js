import { describeShortAnswer, formatShortAnswer } from './questionEditing.js';

const letter = i => String.fromCharCode(65 + i);
const UNPICKED = 'Chưa chọn';
const truth = v => (v === true ? 'Đúng' : v === false ? 'Sai' : UNPICKED);

/** "Câu sai - Tên đề - Họ tên - 31-12-2026": the name of the Word file and of the printed PDF. */
export function wrongAnswersFileName({ examTitle, studentName }, date = new Date()) {
  const two = n => String(n).padStart(2, '0');
  // Characters no file system accepts become spaces; very long titles are cut.
  const clean = value => String(value ?? '').replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return ['Câu sai', clean(examTitle), clean(studentName), `${two(date.getDate())}-${two(date.getMonth() + 1)}-${date.getFullYear()}`]
    .filter(Boolean).join(' - ');
}

/**
 * What the export shows for each question without full credit: the question, its choices,
 * what the student picked and the key. `questions` come from reviewGroups().incorrect.
 * Text fields are question content (rich HTML or plain, with $LaTeX$ and [IMG: …]).
 */
export function wrongAnswerItems(questions, answers = {}, mathDict = {}) {
  const text = value => String(value ?? '').replace(/\[!m:\$(mathml_\d+)\$\]/g, (token, id) => (mathDict?.[id] ? `$${mathDict[id]}$` : token));
  return questions.map(q => {
    const type = q.type || 'single';
    const answer = answers[q.originalIndex];
    const item = {
      number: q.originalIndex + 1,
      status: q.skipped ? UNPICKED : q.reviewScore > 0 ? 'Đúng một phần' : 'Sai',
      content: text(q.content), lines: [], explanation: text(q.explanation),
    };
    if (type === 'short_answer') {
      item.picked = formatShortAnswer(answer, q.units) || UNPICKED;
      item.key = describeShortAnswer(q);
    } else if (type === 'dropdown') {
      // Matching: the whole answer bank is listed, and each row names its pick by letter.
      const choice = k => (Number.isInteger(k) && q.choices[k] !== undefined ? `${letter(k)}. ${text(q.choices[k])}` : null);
      item.choices = q.choices.map((c, k) => ({ label: `${letter(k)}.`, text: text(c) }));
      item.lines = q.options.map((row, i) => ({
        label: `${i + 1}.`, text: text(row),
        picked: choice(answer?.[i]) ?? UNPICKED, key: choice(Number(q.correctAnswer[i])) ?? '—',
      }));
    } else if (type === 'multi_true_false') {
      item.lines = q.options.map((option, i) => ({
        label: `${letter(i).toLowerCase()})`, text: text(option), picked: truth(answer?.[i]), key: truth(q.correctAnswer[i]),
      }));
    } else {
      const list = value => [value].flat().filter(v => v !== null && v !== undefined && v !== '')
        .map(Number).sort((a, b) => a - b).map(letter).join(', ');
      item.lines = q.options.map((option, i) => ({ label: `${letter(i)}.`, text: text(option) }));
      item.picked = list(answer) || UNPICKED;
      item.key = list(q.correctAnswer);
    }
    return item;
  });
}
