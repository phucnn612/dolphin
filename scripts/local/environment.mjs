// Local test environment for Dolphin: Firebase Emulator data, the exam API and the web app.
// Refuses to run against anything but the emulators and a "demo-" project.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ACCOUNTS, LOCAL_PASSWORD, EXAMS } from './fixtures.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const FIRESTORE_HOST = '127.0.0.1:8080';
export const AUTH_HOST = '127.0.0.1:9099';

/** Point every Firebase client in this process at the emulators; never at production. */
export function useEmulators(projectId = process.env.GCLOUD_PROJECT || 'demo-dolphin-local') {
  if (!/^demo-[a-z0-9-]+$/.test(projectId)) throw new Error('Chỉ chạy với project demo-* của Firebase Emulator, không dùng project thật.');
  for (const key of ['FIREBASE_SERVICE_ACCOUNT', 'GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_CONFIG']) delete process.env[key];
  Object.assign(process.env, {
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || FIRESTORE_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || AUTH_HOST,
    GCLOUD_PROJECT: projectId, APP_CHECK_REQUIRED: 'false',
  });
  return projectId;
}

async function admin(projectId) {
  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (!getApps().length) initializeApp({ projectId });
  return { auth: getAuth(), db: getFirestore() };
}

/** Delete every document and account in the emulators (local data only). */
export async function resetEmulators(projectId) {
  const firestore = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' });
  const auth = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${projectId}/accounts`, { method: 'DELETE' });
  if (!firestore.ok || !auth.ok) throw new Error('Không xóa được dữ liệu emulator.');
}

/** Accounts and exams; existing exams with the same title are reused, so seeding can repeat. */
export async function seedLocal(projectId) {
  const { auth, db } = await admin(projectId);
  const { createExamService } = await import(pathToFileURL(join(ROOT, 'functions/examService.js')));
  const service = createExamService(db);
  for (const account of ACCOUNTS) {
    const user = { email: account.email, password: LOCAL_PASSWORD, displayName: account.displayName };
    try { await auth.createUser({ uid: account.uid, ...user }); }
    catch (error) { if (error.code !== 'auth/uid-already-exists') throw error; await auth.updateUser(account.uid, user); }
    await db.collection('users').doc(account.uid).set({ uid: account.uid, email: account.email, displayName: account.displayName, shortId: account.shortId, role: account.role, createdAt: new Date() });
  }
  const teacher = ACCOUNTS[0].uid, exams = {};
  for (const exam of EXAMS) {
    const existing = await db.collection('exams').where('teacherId', '==', teacher).where('title', '==', exam.input.title).limit(1).get();
    if (!existing.empty) { exams[exam.key] = existing.docs[0].id; continue; }
    const input = { ...exam.input };
    if (exam.paper) {
      const pages = [];
      for (const data of exam.paper.pages) pages.push((await service.storeExamImage(teacher, { data })).url);
      input.originalPaper = { pages, starts: exam.paper.starts };
    }
    exams[exam.key] = (await service.publishExam(teacher, input)).examId;
  }
  return { exams, accounts: ACCOUNTS.map(({ key, email, displayName }) => ({ key, email, displayName })) };
}

const firebaseModule = projectId => `
import { initializeApp } from 'firebase/app';
import { initializeAuth, connectAuthEmulator, signInWithEmailAndPassword, inMemoryPersistence } from 'firebase/auth';
export const app = initializeApp({ projectId: ${JSON.stringify(projectId)}, apiKey: 'demo-local-only', appId: '1:9000:web:local', authDomain: '127.0.0.1' });
export const appCheck = null;
export const auth = initializeAuth(app, { persistence: inMemoryPersistence });
connectAuthEmulator(auth, 'http://${AUTH_HOST}', { disableWarnings: true });
// Local accounts only. Choose with ?as=teacher|student1|student2; kept for this tab.
const accounts = ${JSON.stringify(Object.fromEntries(ACCOUNTS.map(a => [a.key, a.email])))};
const asked = new URLSearchParams(location.search).get('as');
const who = accounts[asked] ? asked : sessionStorage.getItem('dolphin-local-as') || (location.pathname.startsWith('/teacher') ? 'teacher' : 'student1');
sessionStorage.setItem('dolphin-local-as', who);
await signInWithEmailAndPassword(auth, accounts[who], ${JSON.stringify(LOCAL_PASSWORD)});
`;
const firestoreModule = `
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { app } from './firebase';
export const db = getFirestore(app);
connectFirestoreEmulator(db, '127.0.0.1', ${FIRESTORE_HOST.split(':')[1]});
`;

/** Vite with the app's Firebase config replaced by the emulators and the exam API in-process. */
export async function startWeb({ projectId, port = 5173, cacheDir = join(ROOT, 'node_modules/.vite-local') } = {}) {
  const { createServer } = await import('vite');
  const { default: route } = await import(pathToFileURL(join(ROOT, 'api/exam/[method].js')));
  const { default: aiRoute } = await import(pathToFileURL(join(ROOT, 'api/import/[method].js')));
  const plugin = {
    name: 'dolphin-local-emulators', enforce: 'pre',
    load(id) {
      const file = id.replaceAll('\\', '/').split('?')[0];
      if (file.endsWith('/src/shared/config/firebase.js')) return firebaseModule(projectId);
      if (file.endsWith('/src/shared/config/firestore.js')) return firestoreModule;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith('/api/')) return next();
        const match = req.url.match(/^\/api\/(exam|import)\/(\w+)(?:\?.*)?$/);
        const method = match?.[2];
        if (!method || req.method !== 'POST') { res.statusCode = 404; res.end(); return; }
        try {
          const chunks = [];
          for await (const part of req) chunks.push(part);
          req.body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
          req.query = { method };
          res.status = code => { res.statusCode = code; return res; };
          res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
          await (match[1] === 'import' ? aiRoute : route)(req, res);
        } catch (error) { console.error('[local-api]', error.message); res.statusCode = 500; res.end(); }
      });
    },
  };
  const vite = await createServer({ root: ROOT, envDir: false, cacheDir, logLevel: 'warn', plugins: [plugin],
    server: { host: '127.0.0.1', port, strictPort: true, open: false } });
  await vite.listen();
  return { url: vite.resolvedUrls.local[0].replace(/\/$/, ''), close: () => vite.close() };
}
