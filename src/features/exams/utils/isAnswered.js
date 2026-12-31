/** Whether a question has been answered (any type) */
export function isAnswered(answer, type) {
  if (type === 'essay') return typeof answer === 'string' && answer.trim() !== '';
  if (type === 'short_answer') return typeof answer?.value === 'string' && answer.value.trim() !== '';
  if (type === 'multiple') return Array.isArray(answer) && answer.length > 0;
  if (type === 'multi_true_false' || type === 'dropdown') return Array.isArray(answer) && answer.some(v => v !== null && v !== undefined);
  return answer !== undefined && answer !== null;
}
