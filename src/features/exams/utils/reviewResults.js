import { scoreQuestion } from '../../../../functions/questionTypes.js';

// Grade totals can include partial credit. Filters count whole questions
// and retain paper positions so answers stay aligned after filtering.
export function reviewGroups(questions, answers = {}) {
  const all = questions.map((question, originalIndex) => ({
    ...question, originalIndex,
    reviewScore: question.check === undefined ? scoreQuestion(question, answers[originalIndex]) : null,
  }));
  return {
    all,
    correct: all.filter(q => q.reviewScore === 1),
    incorrect: all.filter(q => q.reviewScore !== null && q.reviewScore < 1),
  };
}
