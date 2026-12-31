import { createRequire } from 'node:module';
import { useEmulators, resetEmulators, seedLocal, startWeb } from '../../scripts/local/environment.mjs';
import { ACCOUNTS } from '../../scripts/local/fixtures.mjs';

export async function localExamBrowser() {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw new Error('Run inside firebase emulators:exec; refuses production.');
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] || 'playwright');
  const projectId = useEmulators(process.env.GCLOUD_PROJECT || 'demo-dolphin-local');
  if (projectId !== 'demo-dolphin-local') throw new Error('Only the dedicated demo emulator may be reset.');
  await resetEmulators(projectId);
  const { exams } = await seedLocal(projectId);
  const { getFirestore } = await import('firebase-admin/firestore');
  const db = getFirestore();
  const uid = key => ACCOUNTS.find(a => a.key === key).uid;
  const activeAttempt = async (key, examId) => {
    const snap = await db.collection('attempts').where('studentId', '==', uid(key)).where('examId', '==', examId).where('status', '==', 'active').get();
    return snap.docs[0] && { id: snap.docs[0].id, ...snap.docs[0].data() };
  };
  const until = async (fn, label, ms = 20000) => {
    const end = Date.now() + ms;
    for (;;) { const value = await fn(); if (value) return value; if (Date.now() > end) throw new Error('Timed out: ' + label); await new Promise(r => setTimeout(r, 250)); }
  };

  const web = await startWeb({ projectId, port: 5174, cacheDir: 'node_modules/.vite-l21-e2e' });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const errors = [], dialogs = [];
  // Counts exam-guard listeners so we can prove they are all removed after the attempt.
  const instrument = () => {
    const watched = new Set(['contextmenu', 'beforeprint', 'copy', 'paste', 'dragstart', 'selectstart', 'auxclick', 'freeze', 'pointerleave', 'pagehide']);
    const live = new Map();
    const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, options) {
      if (watched.has(type) && fn) live.set(fn, (live.get(fn) || 0) + 1);
      return add.call(this, type, fn, options);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, options) {
      if (watched.has(type) && live.has(fn)) { const n = live.get(fn) - 1; if (n) live.set(fn, n); else live.delete(fn); }
      return remove.call(this, type, fn, options);
    };
    window.__guardListeners = () => [...live.values()].reduce((a, b) => a + b, 0);
    window.getScreenDetails = async () => Object.assign(new EventTarget(), { screens: [{}] });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = o => (o.name === 'window-management' ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' })) : query(o));
  };
  async function contextFor(key) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    await context.addInitScript(instrument);
    context.on('page', page => {
      page.on('pageerror', e => errors.push(key + ': ' + e.message));
      page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    });
    return context;
  }
  const lobby = async (page, examId, key, screens = true) => {
    await page.goto(`${web.url}/student/exam/${examId}?as=${key}`);
    if (screens) await page.getByRole('button', { name: 'Kiểm tra màn hình', exact: true }).click();
  };
  const start = page => page.getByRole('button', { name: /^(Bắt đầu thi|Tiếp tục làm bài)$/ }).click();
  const resume = page => page.getByRole('button', { name: 'TIẾP TỤC LÀM BÀI', exact: true }).click();
  const submit = async page => {
    await page.locator('header').getByRole('button', { name: 'Nộp bài', exact: true }).click();
    await page.getByRole('button', { name: 'Nộp bài', exact: true }).last().click();
    await page.waitForURL(/\/student$/, { timeout: 30000 });
    return dialogs.at(-1);
  };
  return { exams, web, browser, contextFor, errors, lobby, start, resume, submit, activeAttempt, until, db };
}
