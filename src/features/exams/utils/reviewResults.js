import { scoreQuestion } from '../../../../functions/questionTypes.js';
import { isAnswered } from './isAnswered.js';

// Grade totals can include partial credit. Filters count whole questions
// and retain paper positions so answers stay aligned after filtering.
export function reviewGroups(questions, answers = {}) {
  const all = questions.map((question, originalIndex) => ({
    ...question, originalIndex,
    reviewScore: question.check === undefined ? scoreQuestion(question, answers[originalIndex]) : null,
    skipped: !isAnswered(answers[originalIndex], question.type || 'single'),
  }));
  const incorrect = all.filter(q => q.reviewScore !== null && q.reviewScore < 1);
  return {
    all,
    correct: all.filter(q => q.reviewScore === 1),
    incorrect, // everything without full credit, answered or not
    wrong: incorrect.filter(q => !q.skipped),
    skipped: incorrect.filter(q => q.skipped),
  };
}
