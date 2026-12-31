// End-to-end checks for security level 2.1 against the Firebase Emulator, the real exam API and
// the real web app (Playwright, Edge). Never touches a real project.
//   firebase emulators:exec --project demo-dolphin-local --only firestore,auth "node tests/l21-e2e.browser.mjs <playwright package>"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localExamBrowser } from './helpers/localExamBrowser.mjs';

const { exams, web, browser, contextFor, errors, lobby, start, resume, submit, activeAttempt, until, db } = await localExamBrowser();

try {
  // ── Teacher opens the live report first ──
  const teacherContext = await contextFor('teacher');
  const teacher = await teacherContext.newPage();
  await teacher.goto(`${web.url}/teacher/exam/${exams.calculus}/submissions?as=teacher`);
  await teacher.getByRole('heading', { name: 'Bài nộp' }).waitFor({ timeout: 30000 });

  // ── Cấp 2, Giải tích 2: lobby browser check, formulas, watermark, right clicks, Vietnamese typing ──
  const one = await contextFor('student1');
  const page = await one.newPage();
  page.setDefaultTimeout(20000);
  await lobby(page, exams.calculus, 'student1');
  await page.getByText(/Kiểm tra trình duyệt: \d+\/\d+ đạt/).waitFor();
  await page.getByText(/điều khiển tự động/).first().waitFor({ state: 'attached' });
  const baseline = await page.evaluate(() => window.__guardListeners());
  await start(page);
  await page.locator('#q-1 .katex').first().waitFor();
  assert.match(await page.locator('.exam-watermark span').first().textContent(), /^9001 · [A-F0-9]{12} · Câu 1 · \d{2}:\d{2}$/);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.exam-watermark span')).position), 'absolute');
  await page.locator('#q-1 .option-badge', { hasText: 'C' }).click();
  await until(async () => (await activeAttempt('student1', exams.calculus))?.answers?.[0] === 2, 'first answer saved');
  console.log('PASS: Cấp 2 lobby check, formulas and watermark with student code, attempt, question and time');

  await page.mouse.move(400, 300);
  await page.mouse.down({ button: 'right' });
  assert.equal(await page.locator('#q-1').isVisible(), false, 'a right press hides the paper at once');
  await page.mouse.up({ button: 'right' });
  await page.locator('#q-1').waitFor();
  assert.equal(await page.getByRole('alertdialog').count(), 0, 'a short right click does not lock');
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(1150);
  await page.getByRole('alertdialog').waitFor();
  await page.mouse.up({ button: 'right' });
  await resume(page);
  await page.locator('#q-1').waitFor();
  console.log('PASS: short right click shields only; a 1 s hold locks and resumes after the server check');

  // Jump to the essay and type Vietnamese, including a real IME composition.
  await page.getByRole('button', { name: '20', exact: true }).click();
  const essay = page.getByPlaceholder('Nhập câu trả lời của bạn...');
  await essay.click();
  await page.keyboard.type('Đổi thứ tự: y chạy từ x đến 1, ');
  const cdp = await one.newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ươ', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: 'ương' });
  await page.keyboard.type(' và x từ 0 đến y.');
  assert.equal(await essay.inputValue(), 'Đổi thứ tự: y chạy từ x đến 1, ương và x từ 0 đến y.');
  assert.equal(await page.getByRole('alertdialog').count(), 0, 'typing Vietnamese never locks');
  await until(async () => /ương/.test((await activeAttempt('student1', exams.calculus))?.answers?.[19] || ''), 'essay saved');
  assert.match(await page.locator('.exam-watermark span').first().textContent(), /· Câu 20 ·/);
  await page.getByRole('button', { name: '01', exact: true }).click();
  await page.locator('#q-1 .option-badge', { hasText: 'C' }).waitFor();
  assert.ok(await page.locator('#q-1 .option-badge.bg-blue-600').count() === 1, 'answer kept after page turns');
  console.log('PASS: Vietnamese text and IME composition, question navigation keeps answers');

  // ── A second window on the same attempt is refused; the first keeps writing ──
  const second = await one.newPage();
  await lobby(second, exams.calculus, 'student1');
  await start(second);
  await second.getByText(/đang mở ở cửa sổ hoặc thiết bị khác/).first().waitFor();
  await page.getByRole('button', { name: '02', exact: true }).click();
  await page.locator('#answer-1').fill('4');
  await until(async () => (await activeAttempt('student1', exams.calculus))?.answers?.[1]?.value === '4', 'first window still saves');
  await second.close();
  console.log('PASS: one writer per attempt across windows');

  // ── Losing the network keeps answers locally and resends them after reconnecting ──
  await one.setOffline(true);
  await page.locator('#answer-1').fill('4,0');
  await page.getByText(/Chưa đồng bộ được câu trả lời/).waitFor();
  await one.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(async () => (await activeAttempt('student1', exams.calculus))?.answers?.[1]?.value === '4,0', 'answer resent after reconnect');
  console.log('PASS: offline answers are resent after reconnecting');

  // ── The teacher sees the event live, marks it reviewed and exports a safe CSV ──
  await teacher.getByText('Nguyễn Văn An').first().waitFor({ timeout: 30000 });
  await teacher.getByText(/Nhật ký giám sát/).click();
  await teacher.getByRole('table', { name: 'Nhật ký theo thời gian' }).getByText('Giữ chuột phải từ 1 giây').first().waitFor();
  await teacher.getByRole('button', { name: /Đánh dấu đã xem xét/ }).first().click();
  await teacher.getByText('Đã xem xét').first().waitFor();
  const [download] = await Promise.all([teacher.waitForEvent('download'), teacher.getByRole('button', { name: 'Xuất nhật ký (CSV)' }).click()]);
  const csv = readFileSync(await download.path(), 'utf8');
  assert.ok(csv.startsWith('\uFEFF') && csv.includes('Nguyễn Văn An') && csv.includes('Giữ chuột phải từ 1 giây'));
  assert.ok(csv.split('\r\n').slice(1).every(line => !/(^|,)"?[=+@]/.test(line)));
  console.log('PASS: live alert, review mark and CSV export for the responsible teacher');

  const result = await submit(page);
  assert.match(result, /Nộp bài thành công/);
  assert.equal(await page.evaluate(() => window.__guardListeners()), baseline, 'every exam listener was removed');
  await teacher.reload();
  await teacher.getByText(/Mức xem xét:/).first().waitFor({ timeout: 30000 });
  await teacher.getByText(/Nhật ký giám sát/).click();
  await teacher.getByRole('button', { name: 'Xem chi tiết theo câu' }).first().click();
  await teacher.getByText('Câu 20', { exact: true }).first().waitFor();
  const report = (await db.collection('integrityReports').where('examId', '==', exams.calculus).get()).docs[0].data();
  assert.ok(report.behavior.questions.find(q => q.q === 20).changes >= 1);
  assert.ok(report.log.some(r => r.kind === 'violation' && r.code === 'rightHold'));
  console.log('PASS: submission report with per-question behaviour; listeners released after the exam');
  await page.close();

  // ── Personal variants: two students, different data, each graded with their own key ──
  const two = await contextFor('student2');
  const pageB = await two.newPage();
  const pageA = await one.newPage();
  for (const [p, actor] of [[pageA, 'student1'], [pageB, 'student2']]) {
    await lobby(p, exams.variants, actor);
    await start(p);
    try { await p.locator('#q-1').waitFor(); }
    catch (error) {
      console.error('Demo variant did not open', actor, (await p.locator('body').innerText()).slice(-350), errors);
      throw error;
    }
  }
  for (const p of [pageA, pageB]) assert.doesNotMatch(await p.locator('.exam-paper').innerText(), /\[\[|params|answer/);
  const [attemptA, attemptB] = [await activeAttempt('student1', exams.variants), await activeAttempt('student2', exams.variants)];
  assert.notDeepEqual(attemptA.questions.map(q => q.variant?.values), attemptB.questions.map(q => q.variant?.values));
  const shownA = await pageA.locator('#q-1').innerText();
  // Save and exit releases the window at once; reopening must show the same data.
  await pageA.getByRole('button', { name: 'Quay lại', exact: true }).click();
  await pageA.getByRole('button', { name: 'Lưu và thoát', exact: true }).click();
  await pageA.waitForURL(/\/student$/);
  await lobby(pageA, exams.variants, 'student1'); await start(pageA);
  await pageA.locator('#q-1').waitFor();
  assert.equal(await pageA.locator('#q-1').innerText(), shownA, 'reopening keeps the same variant');
  for (const [i, q] of attemptA.questions.entries()) {
    if (q.type === 'short_answer') await pageA.locator('#answer-' + i).fill(q.acceptedAnswers[0]);
    else await pageA.locator(`#q-${i + 1} .option-badge`, { hasText: String.fromCharCode(65 + q.correctAnswer) }).click();
    if (i < attemptA.questions.length - 1) { await pageA.getByRole('button', { name: 'Tiếp', exact: true }).click(); await pageA.locator(`#q-${i + 2}`).waitFor(); }
  }
  assert.match(await submit(pageA), /Điểm: 10\/10/);
  await pageB.close();
  console.log('PASS: server-drawn variants differ per student, persist on reopen and grade with each key');

  await teacher.goto(web.url + '/teacher/exam/' + exams.variants + '/submissions?as=teacher');
  await teacher.getByText('Sửa đáp án và chấm lại theo mã đề').click();
  await teacher.getByRole('button', { name: 'Tải đáp án gốc và lịch sử' }).click();
  const originalKey = teacher.getByLabel('Câu gốc', { exact: true });
  await originalKey.selectOption('0');
  await teacher.getByText(/Đáp án được tính theo công thức/).waitFor();
  assert.equal(await teacher.getByLabel('Đáp án mới').count(), 0);
  await originalKey.selectOption('1');
  await teacher.getByLabel('Đáp án mới').waitFor();
  console.log('PASS: teacher key editor distinguishes computed answers from editable choices');

  // ── Original paper: one protected page image at a time, watermark names the page ──
  const paper = await two.newPage();
  await lobby(paper, exams.paper, 'student2'); await start(paper);
  const image = paper.getByAltText('Đề thi trang 1');
  await image.waitFor();
  assert.match(await image.getAttribute('src'), /^data:image\/png;base64,/);
  assert.match(await paper.locator('.exam-watermark span').first().textContent(), /· Trang 1 ·/);
  await paper.mouse.move(500, 400); await paper.mouse.down({ button: 'right' });
  assert.equal(await image.isVisible(), false, 'the page image is hidden with the rest of the paper');
  await paper.mouse.up({ button: 'right' });
  await paper.getByRole('button', { name: 'Trang đề sau' }).click();
  await paper.getByAltText('Đề thi trang 2').waitFor();
  assert.equal(await paper.getByAltText('Đề thi trang 1').count(), 0);
  assert.match(await paper.locator('.exam-watermark span').first().textContent(), /· Trang 2 ·/);
  await paper.close();
  console.log('PASS: original paper pages, image shielding and page watermark');

  // ── Understanding checks without monitoring: label, extra time, locked main, no score effect ──
  const checks = await two.newPage();
  await lobby(checks, exams.checks, 'student2', false); await start(checks);
  await checks.locator('#q-2').getByText('Xác minh hiểu bài · không tính điểm').waitFor();
  assert.equal(await checks.locator('.exam-watermark').count(), 0, 'no watermark without monitoring');
  const attemptC = await until(() => activeAttempt('student2', exams.checks), 'checks attempt');
  assert.equal(attemptC.deadline - attemptC.startedAt, 20 * 60000 + 4 * 60000);
  const mainChoice = attemptC.questions[0].correctAnswer;
  await checks.locator('#q-1 .option-badge', { hasText: String.fromCharCode(65 + mainChoice) }).click();
  await checks.locator('#q-2 .option-badge', { hasText: 'A' }).click();
  await checks.locator('#q-1').getByText(/đã chốt/).waitFor();
  await checks.locator('#q-1 .option-badge', { hasText: String.fromCharCode(65 + ((mainChoice + 1) % 4)) }).click();
  assert.equal(await checks.locator('#q-1 .option-badge.bg-blue-600').innerText(), String.fromCharCode(65 + mainChoice));
  await checks.locator('#answer-2').fill('8');
  await checks.locator('#q-5 textarea').fill('Hằng số triệt tiêu');
  await until(async () => (await activeAttempt('student2', exams.checks))?.finalMains?.includes(2), 'main finalized');
  await checks.locator('#q-5 textarea').fill('');
  await until(async () => !(await activeAttempt('student2', exams.checks))?.answers?.[4], 'explanation cleared');
  await checks.locator('#q-3').getByText(/đã chốt/).waitFor();
  await checks.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await checks.getByRole('alertdialog').count(), 0, 'no monitoring when security is off');
  await checks.locator('header').getByRole('button', { name: 'Nộp bài', exact: true }).click();
  await checks.getByRole('button', { name: 'Nộp bài', exact: true }).last().click();
  await checks.waitForURL(/\/student$/, { timeout: 30000 });
  const checkReport = (await db.collection('integrityReports').doc(attemptC.id ?? attemptC.attemptId).get()).data()
    || (await db.collection('integrityReports').where('examId', '==', exams.checks).get()).docs[0].data();
  assert.equal(checkReport.checks.asked, 4);
  await checks.goto(web.url + '/student/review/' + attemptC.id + '?as=student2');
  const correctButton = checks.getByRole('button', { name: /^Câu đúng \(2\)$/i });
  await correctButton.waitFor();
  await checks.getByRole('button', { name: /^Câu sai \(2\)$/i }).waitFor();
  const verification = checks.getByText('Xác minh · không tính điểm', { exact: true });
  assert.equal(await verification.count(), 4);
  await correctButton.click();
  assert.equal(await verification.count(), 0);
  console.log('PASS: cleared explanation keeps main locked, review counts only graded questions');
  console.log('PASS: understanding checks are labelled, add time, lock the main answer and are reported apart from the score');

  // ── Cấp 1 regression: fullscreen at start only, nothing monitored ──
  const level1 = await one.newPage();
  await lobby(level1, exams.level1, 'student1', false);
  assert.equal(await level1.getByText(/Kiểm tra trình duyệt/).count(), 0);
  await start(level1);
  await level1.locator('#q-1').waitFor();
  await level1.evaluate(() => document.exitFullscreen());
  await level1.evaluate(() => window.dispatchEvent(new Event('blur')));
  await level1.waitForTimeout(500);
  assert.equal(await level1.getByRole('alertdialog').count(), 0);
  const level1Attempt = await activeAttempt('student1', exams.level1);
  assert.equal(level1Attempt.timeline, undefined); assert.equal(level1Attempt.activePage, undefined);
  console.log('PASS: Cấp 1 and security off keep their earlier behaviour');

  assert.deepEqual(errors, []);
  console.log('L2.1 end-to-end: all checks passed');
} finally {
  await browser.close();
  await web.close();
}
process.exit(0);
