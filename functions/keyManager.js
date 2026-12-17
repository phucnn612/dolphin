import { fail, id, gradeExam, validateQuestions } from './policy.js';

const stale = () => fail('failed-precondition', 'Đáp án hoặc bài nộp đã thay đổi. Hãy tải lại trước khi chấm.');
const keyOf = q => q.type === 'short_answer' ? q.acceptedAnswers : q.correctAnswer;
const indices = values => values.map((_, i) => i);

// Positions at publication are immutable private IDs within this exam.
// Never infer old permutations from similar text or duplicated choices.
export function identify(questions) {
  return questions.map((q, i) => {
    const row = { ...q, sourceId: i };
    delete row.choiceIds;
    delete row.optionIds;
    if (q.options?.length) row.optionIds = indices(q.options);
    if (q.type === 'dropdown') row.choiceIds = indices(q.choices);
    return row;
  });
}

export function alignKeys(rows, source) {
  if (rows.length !== source.length || new Set(rows.map(q => q.sourceId)).size !== source.length) stale();
  return rows.map(q => {
    const original = source[q.sourceId];
    if (!original || original.sourceId !== q.sourceId || original.type !== q.type) stale();
    if (q.type === 'essay') return q;
    if (q.type === 'short_answer') return { ...q, acceptedAnswers: original.acceptedAnswers };
    const order = q.optionIds;
    if (!order || order.length !== original.options.length || order.some((k,i) => q.options[i] !== original.options[k])) stale();
    const key = original.correctAnswer;
    let correctAnswer;
    if (q.type === 'multiple') correctAnswer = key.map(i => order.indexOf(+i));
    else if (q.type === 'multi_true_false') correctAnswer = order.map(i => key[i]);
    else if (q.type === 'dropdown') correctAnswer = order.map(i => q.choiceIds.indexOf(+key[i]));
    else correctAnswer = order.indexOf(+key);
    return { ...q, correctAnswer };
  });
}

export function keyManager(db, ref, now) {
  return async (uid, { examId, action, version, edit, submissions = [] }) => db.runTransaction(async tx => {
    const main = ref('examSecrets', examId);
    const secret = (await tx.get(main)).data();
    if (!secret || secret.teacherId !== uid) fail('permission-denied', 'Bạn không phụ trách đề thi này.');
    const current = secret.keyVersion || 0;
    const source = secret.questions;
    if (!source.every((q,i) => q.sourceId === i)) fail('failed-precondition', 'Đề cũ chưa có mã phương án ổn định. Không thể ánh xạ an toàn.');
    const history = main.collection('keyHistory');
    if (action === 'open') {
      const recent = await tx.get(history.orderBy('version', 'desc').limit(30));
      return { version: current, history: recent.docs.map(d => d.data()),
        keys: source.map(q => ({ type: q.type || 'single', key: keyOf(q) ?? null })) };
    }
    if (current !== version) stale();
    const questions = source.slice();
    if (edit) {
      const { index, key } = edit;
      const q = source[index];
      if (!Number.isInteger(index) || !q || q.type === 'essay') fail('invalid-argument', 'Chọn câu tự chấm hợp lệ.');
      const field = q.type === 'short_answer' ? 'acceptedAnswers' : 'correctAnswer';
      const numeric = v => Number.isInteger(v) && v >= 0;
      if (q.type === 'multi_true_false' ? !Array.isArray(key) || !key.every(v=>typeof v==='boolean')
        : q.type === 'short_answer' ? !Array.isArray(key)
        : ['multiple','dropdown'].includes(q.type) ? !Array.isArray(key) || !key.every(numeric) || (q.type==='multiple' && new Set(key).size!==key.length)
        : !numeric(key)) fail('invalid-argument', 'Định dạng đáp án không hợp lệ.');
      questions[index] = { ...q, [field]: key };
      validateQuestions(questions);
    }
    if (action === 'save') {
      if (!edit || JSON.stringify(edit.key) === JSON.stringify(keyOf(source[edit.index]))) stale();
      const record = { index: edit.index, before: keyOf(source[edit.index]), after: edit.key, version: current+1, at: now(), uid };
      tx.set(history.doc(String(current+1)),record);
      tx.update(main,{questions, keyVersion: current+1});
      return { version: current+1 };
    }
    if (!['preview','apply'].includes(action) || (action==='apply' && edit) || !Array.isArray(submissions) || submissions.length>5)
      fail('invalid-argument', 'Yêu cầu chấm không hợp lệ.');
    const items = await Promise.all(submissions.map(async value => {
      const key=id(value), r=ref('submissions',key), s=ref('submissionSecrets',key), a=ref('attempts',key);
      const [sub, paper, attempt] = await Promise.all([tx.get(r),tx.get(s),tx.get(a)]).then(snaps=>snaps.map(s=>s.data()));
      if (sub?.examId !== examId || sub.teacherId !== uid || paper?.teacherId !== uid) stale();
      const rows=alignKeys(paper.questions,questions);
      const {score,correct}=gradeExam(rows,paper.answers);
      return {r,s,a,attempt,rows,report:{id:key,previous:sub.score,score,correctCount:correct}};
    }));
    if (action==='apply') for (const {r,s,a,rows,report,attempt} of items) {
      const grades={score:report.score,correctCount:report.correctCount};
      tx.update(r,{...grades,keyVersion:current});
      tx.update(s,{questions:rows,keyVersion:current});
      if (attempt?.status==='submitted' && attempt.examId===examId && attempt.result?.submissionId===r.id)
        tx.update(a,{result:{...attempt.result,...grades}});
    }
    return {results:items.map(i=>i.report)};
  });
}
