// Run only in an isolated demo-dolphin-local Firestore/Auth Emulator pair.
// The shared launcher mocks the permission and the one-screen result, never OS capture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSISTANT_ENABLED } from '../src/features/assistant/AssistantContext.js';
import { localExamBrowser } from './helpers/localExamBrowser.mjs';
import { EXAMS, ACCOUNTS } from '../scripts/local/fixtures.mjs';

const { exams, web, browser, contextFor, errors, lobby, start, resume, submit, activeAttempt, until, db } = await localExamBrowser();
const button = (page, name) => page.getByRole('button', { name, exact: true });
const jump = async (page, n) => {
  await button(page, String(n).padStart(2, '0')).click();
  await page.locator('#q-' + n).waitFor();
};
const readMark = page => page.locator('.exam-watermark span').first().textContent();
const role = async (actor, path) => {
  const context = await contextFor(actor);
  context.setDefaultTimeout(12000);
  const page = await context.newPage();
  if (path) await page.goto(web.url + path + '?as=' + actor);
  return page;
};
const test = async (label, run) => {
  if (process.env.DOLPHIN_CASE && !process.env.DOLPHIN_CASE.split(',').includes(label)) return;
  console.log('RUN', label);
  try {
    await run();
    console.log('PASS:', label);
  } catch (error) {
    failed.push(label);
    console.error('FAIL', label, error.stack);
    for (const context of browser.contexts()) for (const page of context.pages()) {
      const info = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
      console.error(page.url().split('?')[0], info.slice(0, 190), info.slice(-220));
    }
  } finally {
    for (const context of browser.contexts()) await context.close();
  }
};
const failed = [];

// Search for the student's own sample question strings in the site's local stores.
// Never send the contents of any browser storage to a remote service or the log.
async function assertNoPaper(page, markers) {
  const hits = await page.evaluate(async samples => {
    const found = [];
    const check = (name, value) => {
      if (samples.some(sample => JSON.stringify(value)?.includes(JSON.stringify(sample).slice(1, -1)))) found.push(name);
    };
    check('localStorage', { ...localStorage });
    check('sessionStorage', { ...sessionStorage });
    const result = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    for (const info of await indexedDB.databases()) {
      const db = await result(indexedDB.open(info.name));
      try {
        for (const name of db.objectStoreNames) check('IndexedDB', await result(db.transaction(name).objectStore(name).getAll()));
      } finally { db.close(); }
    }
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const response of await cache.matchAll()) check('Cache Storage', await response.text());
    }
    return found;
  }, markers);
  assert.deepEqual(hits, []);
}
const assertBlack = async (page, target) => {
  const cover = page.locator('.exam-cover');
  await cover.waitFor();
  assert.equal(await cover.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(0, 0, 0)');
  assert.equal(await target.isVisible(), false);
  const size = await cover.boundingBox();
  assert.ok(size.width >= page.viewportSize().width && size.height >= page.viewportSize().height);
};
try {
  assert.ok(Object.keys(exams).length >= 8);
  await test('teacher', async () => {
    const page = await role('teacher', '/teacher');
    await page.getByRole('heading', { name: 'Tạo đề thi' }).first().waitFor();
    const input = EXAMS.find(e => e.key === 'practice22').input;
    const draftKey = 'dolphin-exam-draft-' + ACCOUNTS[0].uid;
    // Restore a small draft, then use the teacher's actual editing and autosave controls.
    const questions = [input.questions[0], input.questions[1], input.questions[7]];
    await page.evaluate(([key, questions]) => {
      localStorage.setItem(key, JSON.stringify({ examTitle: 'Giải tích · 2.2', questions, questionTab: 'manual', personalVariants: true }));
    }, [draftKey, questions]);
    await page.reload();
    await button(page, 'Khôi phục').click();
    await page.getByText('Cấu hình', { exact: true }).click();
    await page.getByRole('switch', { name: 'Câu hỏi xác minh hiểu bài' }).click();
    await page.locator('#checks-per-main').selectOption('1');
    await button(page, 'Sửa').nth(1).click();
    const kind = page.getByLabel('Loại câu xác minh');
    const inherited = page.getByLabel(/Dùng cùng dữ kiện/);
    assert.equal(await inherited.isChecked(), true);
    await kind.selectOption('equivalent');
    assert.equal(await kind.inputValue(), 'equivalent');
    assert.equal(await inherited.isChecked(), false);
    assert.equal(await inherited.isDisabled(), true);
    await kind.selectOption('intermediate');
    await inherited.check();
    await button(page, 'Xong').click();
    await button(page, 'Sửa').nth(2).click();
    const truth = page.getByLabel(/Điều kiện đúng của từng ý/);
    await truth.fill('a % 2 == 0\na > 7\na^2 > 0\na < 0');
    await truth.blur();
    await button(page, 'Xem 3 biến thể mẫu').click();
    await button(page, 'Xong').click();
    await page.waitForFunction(async key => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('dolphin-exam-drafts');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const draft = await new Promise(resolve => {
        const get = db.transaction('work').objectStore('work').get(key);
        get.onsuccess = () => resolve(get.result);
      });
      db.close();
      return draft?.checksPerMain === 1 && draft.verifyUnderstanding &&
        draft.questions[1].params.inherit && draft.questions[2].params.truth[1] === 'a > 7';
    }, draftKey, { timeout: 8000 });
  });

  await test('trace', async () => {
    const t = await role('teacher', '/teacher/exam/' + exams.practice22 + '/submissions');
    await t.getByRole('heading', { name: 'Bài nộp' }).waitFor();
    const p = await role('student1');
    await lobby(p, exams.practice22, 'student1');
    await p.getByText(/Kiểm tra trình duyệt/).first().click();
    for (const item of ['BroadcastChannel','Keyboard Lock','Document PiP','MutationObserver']) {
      await p.getByText(item, { exact: false }).first().waitFor({ state: 'attached' });
    }
    await start(p);
    await p.locator('#answer-0').waitFor();
    const current = await activeAttempt('student1', exams.practice22);
    assert.equal(current.questions.length, 10);
    assert.equal(current.deadline - current.startedAt, 23 * 60000);
    const code = (await readMark(p)).split(' · ')[1];
    assert.match(code, /^[A-F0-9]{12}$/);
    await t.getByText(/Nhật ký giám sát/).first().waitFor();
    const summary = t.locator('summary').filter({ hasText: 'Nhật ký giám sát' });
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
    const search = t.getByLabel('Tra mã watermark');
    await search.fill('000000000000');
    await t.getByText(/Không tìm thấy mã/).waitFor();
    await search.fill(code.toLowerCase());
    await t.getByText('Khớp 1 lượt').waitFor();
    await t.getByText(/Vị trí gần nhất Câu 1 /).waitFor();
    assert.equal(await t.getByText(/Cảnh báo gần đây/).count(), 0);
    await jump(p, 2);
    await p.getByText(/Hãy trả lời câu 1 trước/).waitFor();
    await jump(p, 1);
    await p.locator('#answer-0').fill(current.questions[0].acceptedAnswers[0]);
    await jump(p, 2);
    await p.locator('#answer-1').waitFor();
    assert.equal(current.questions[1].variant.values.a, current.questions[0].variant.values.a);
    await p.locator('#answer-1').fill(current.questions[1].acceptedAnswers[0]);
    await jump(p, 1);
    await p.getByText(/đã chốt/).first().waitFor();
    await jump(p, 3);
    await p.locator('#answer-2').fill(current.questions[2].acceptedAnswers[0]);
    await jump(p, 4);
    await p.locator('#answer-3').waitFor();
    assert.notEqual(current.questions[2].variant.values.a, current.questions[3].variant.values.a);
    await submit(p);
    await t.getByText('Đã nộp', { exact: true }).first().waitFor();
    const report = (await db.collection('integrityReports').doc(current.id).get()).data();
    assert.equal(report.traceCode, code);
    assert.equal(report.checks.asked, 3);
    const [file] = await Promise.all([t.waitForEvent('download'), button(t, 'Xuất nhật ký (CSV)').click()]);
    assert.ok(readFileSync(await file.path(), 'utf8').includes(code));
    // Cover the history boundary with synthetic summaries in the isolated emulator.
    await search.fill('');
    const summaries = db.collection('exams').doc(exams.practice22).collection('alerts');
    const batch = db.batch();
    const now = Date.now();
    for (let i = 0; i < 200; i++) {
      batch.set(summaries.doc('sample-' + i), { status: 'submitted', studentName: 'Mẫu ' + i,
        receivedAt: new Date(now + 1000 + i), updatedAt: new Date(now + 1000 + i) });
    }
    batch.set(summaries.doc('quiet'), { status: 'active', studentName: 'Lượt đang làm cũ',
      receivedAt: new Date(now - 5000), updatedAt: new Date(now), lastSeen: now });
    await batch.commit();
    await t.getByText('Lượt đang làm cũ', { exact: true }).waitFor();
    const list = t.getByRole('list', { name: 'Lượt thi theo mức xem xét' });
    await list.getByText('Mã watermark ' + code, { exact: false }).waitFor({ state: 'detached' });
    await search.fill(code.slice(0, 6) + '-' + code.slice(6));
    await t.getByText('Khớp 1 lượt').waitFor();
    await list.getByText('Mã watermark ' + code, { exact: false }).waitFor();
  });


  await test('shield', async () => {
    const page = await role('student1');
    // The assistant is switched off for now: its own steps run only when it is back.
    let other, ai, separate, input;
    if (ASSISTANT_ENABLED) {
      other = await page.context().newPage();
      await other.goto(web.url + '/student?as=student1');
      ai = other.getByRole('button', { name: 'Mở trợ lý Dolphin AI' }).first();
      await ai.waitFor();
      await ai.click();
      await other.getByLabel('Tin nhắn cho Dolphin AI').waitFor();
      separate = await role('student1', '/student');
      await button(separate, 'Mở trợ lý Dolphin AI').first().click();
      input = separate.getByLabel('Tin nhắn cho Dolphin AI');
      await input.fill('Hướng dẫn vào lớp');
      await page.bringToFront();
    }
    await lobby(page, exams.advanced, 'student1');
    await start(page);
    const math = page.locator('#q-1 .katex').first();
    await math.waitFor();
    if (ASSISTANT_ENABLED) {
      await ai.waitFor({ state: 'hidden' });
      await other.getByLabel('Tin nhắn cho Dolphin AI').waitFor({ state: 'hidden' });
      // A separate browser context has no local marker. The real API checks the same account.
      const denied = separate.waitForResponse(r => r.url().endsWith('/api/import/askAssistant'));
      await input.press('Enter');
      assert.equal((await denied).status(), 400);
      await separate.getByText(/Chức năng AI của Dolphin tạm tắt/).waitFor();
    }
    // Ordinary extension-style changes outside the exam must not cause a lock.
    await page.evaluate(() => {
      const helper = document.createElement('aside');
      document.body.append(helper);
      helper.style.color = 'white';
      document.documentElement.classList.add('contrast-test');
      helper.remove();
    });
    await page.mouse.move(400, 310);
    await page.mouse.down({ button: 'right' });
    await assertBlack(page, math);
    await page.keyboard.down('Meta');
    await page.mouse.up({ button: 'right' });
    await assertBlack(page, math);
    await page.keyboard.up('Meta');
    await math.waitFor();
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await math.isVisible(), false);
    await page.emulateMedia({ media: 'screen' });
    await math.waitFor();
    await page.mouse.down({ button: 'right' });
    await page.getByRole('alertdialog').waitFor();
    await page.mouse.up({ button: 'right' });
    await assertBlack(page, math);
    await page.context().setOffline(true);
    await resume(page);
    await page.getByText(/Chưa xác nhận được phiên thi/).first().waitFor();
    await assertBlack(page, math);
    await page.context().setOffline(false);
    await resume(page);
    await math.waitFor();
    await submit(page);
    if (ASSISTANT_ENABLED) {
      await ai.waitFor();
      await other.getByLabel('Tin nhắn cho Dolphin AI').waitFor();
      await input.fill('Hướng dẫn vào lớp');
      await input.press('Enter');
      // The emulator never contacts Gemini. Only the offline provider message remains.
      await separate.getByText(/Trợ lý AI hiện chưa sẵn sàng/).waitFor();
    }
  });

  await test('reload', async () => {
    const p = await role('student2');
    await lobby(p, exams.calculus, 'student2');
    await start(p);
    await p.locator('#q-1 .option-badge', { hasText: 'C' }).click();
    const before = await until(async () => {
      const a = await activeAttempt('student2', exams.calculus);
      return a?.answers?.[0] === 2 && a;
    }, 'save before reload');
    const mark = (await readMark(p)).split(' · ')[1];
    await assertNoPaper(p, [before.questions[0].content, before.questions[19].content, 'Tính tích phân kép']);
    const started = Date.now();
    await p.reload();
    await button(p, 'Kiểm tra màn hình').click();
    await start(p);
    await p.locator('#q-1 .option-badge.bg-blue-600').waitFor();
    assert.ok(Date.now() - started < 45000);
    assert.equal((await readMark(p)).split(' · ')[1], mark);
    const after = await activeAttempt('student2', exams.calculus);
    assert.equal(after.id, before.id);
    assert.equal(after.deadline, before.deadline);
    assert.equal(after.sessionVersion, before.sessionVersion);
    const [copy] = await Promise.all([p.waitForEvent('popup'), p.evaluate(() => { window.open(location.href, '_blank'); })]);
    await button(copy, 'Kiểm tra màn hình').click();
    await start(copy);
    await copy.getByText(/đang mở ở cửa sổ hoặc thiết bị khác/).first().waitFor();
    assert.equal((await activeAttempt('student2', exams.calculus)).sessionVersion, before.sessionVersion);
  });

  await test('paper', async () => {
    const p = await role('student2');
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await lobby(p, exams.paper, 'student2');
    await start(p);
    const image = p.getByAltText('Đề thi trang 1');
    await image.waitFor();
    const code = (await readMark(p)).split(' · ')[1];
    // Keep the actual pointer inside both windows throughout a resize.
    await p.mouse.move(265, 205);
    await p.setViewportSize({ width: 850, height: 560 });
    await p.mouse.move(275, 205);
    await p.evaluate(() => { document.body.style.zoom = '125%'; });
    await p.locator('.exam-watermark[data-reduced]').waitFor();
    assert.ok(await p.locator('.exam-watermark span').evaluateAll(spans => spans.some(span => {
      const rect = span.getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    })));
    await p.mouse.move(340, 240);
    await p.mouse.down({ button: 'right' });
    await assertBlack(p, image);
    await p.mouse.up({ button: 'right' });
    await button(p, 'Trang đề sau').click();
    await p.getByAltText('Đề thi trang 2').waitFor();
    assert.ok((await readMark(p)).includes(code + ' · Trang 2'));
  });

  await test('check-offline', async () => {
    const page = await role('student2');
    await lobby(page, exams.checks, 'student2', false);
    await start(page);
    await page.locator('#q-2').getByText(/Hãy trả lời câu 1 trước/).waitFor();
    assert.equal(await page.locator('#q-2 .option-badge').count(), 0);
    await page.context().setOffline(true);
    await page.locator('#q-1 .option-badge').first().click();
    await page.getByText(/Chưa đồng bộ được câu trả lời/).waitFor();
    await page.context().setOffline(false);
    await page.locator('#q-2 .option-badge').first().click();
    await page.locator('#q-1').getByText(/đã chốt/).waitFor();
    await submit(page);
  });

  await test('long', async () => {
    const p = await role('student1');
    const requests = {};
    p.on('request', req => {
      const method = new URL(req.url()).pathname.match(/^\/api\/exam\/(\w+)/)?.[1];
      if (method) requests[method] = (requests[method] || 0) + 1;
    });
    await lobby(p, exams.long, 'student1');
    const metrics = () => p.evaluate(() => ({
      guard: window.__guardListeners(), heapBytes: performance.memory?.usedJSHeapSize ?? null,
      mounted: document.querySelectorAll('.strict-exam-content [id^="q-"]').length,
    }));
    const baseline = await metrics();
    const observed = { attempts: 0, summaries: 0 };
    const stops = [
      db.collection('attempts').where('examId', '==', exams.long).onSnapshot(s => { observed.attempts += s.docChanges().length; }),
      db.collection('exams').doc(exams.long).collection('alerts').onSnapshot(s => { observed.summaries += s.docChanges().length; }),
    ];
    try {
      const begin = Date.now();
      await start(p);
      await p.locator('#q-1 .katex').first().waitFor();
      const initial = await metrics();
      const firstMs = Date.now() - begin;
      const current = await activeAttempt('student1', exams.long);
      assert.equal(current.questions.length, 160);
      await p.locator('#q-1 .option-badge').first().click();
      for (const n of [2, 9, 80, 99, 120, 160, 1]) {
        await jump(p, n);
        assert.equal((await metrics()).mounted, 1);
      }
      await p.locator('#q-1 .option-badge.bg-blue-600').waitFor();
      await assertNoPaper(p, [0, 79, 159].map(i => current.questions[i].content));
      const afterTurns = await metrics();
      assert.equal(afterTurns.guard, initial.guard);
      await submit(p);
      await p.locator('.strict-exam-content').waitFor({ state: 'detached' });
      await until(() => observed.summaries >= 2, 'server summary updates');
      const end = await metrics();
      assert.equal(end.mounted, 0);
      assert.equal(end.guard, baseline.guard);
      assert.equal(requests.startAttempt, 1);
      assert.equal(requests.submitAttempt, 1);
      console.log('metrics', JSON.stringify({ firstMs, baseline, initial, afterTurns, end, requests, observed }));
    } finally { stops.forEach(stop => stop()); }
  });

  await test('ordinary', async () => {
    for (const key of ['level1', 'off']) {
      const p = await role('student2');
      await lobby(p, exams[key], 'student2', false);
      await start(p);
      await p.locator('#q-1').waitFor();
      await p.evaluate(() => window.dispatchEvent(new Event('blur')));
      assert.equal(await p.locator('.exam-watermark,.exam-cover,[role="alertdialog"]').count(), 0);
      const current = await activeAttempt('student2', exams[key]);
      assert.equal(current.timeline, undefined);
      assert.equal((await db.collection('exams').doc(exams[key]).collection('alerts').get()).empty, true);
      await submit(p);
      await p.close();
    }
  });

  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  console.log('L2.2 end-to-end: all selected checks passed');
} finally {
  await browser.close();
  await web.close();
  await db.terminate();
}
process.exit(0);
