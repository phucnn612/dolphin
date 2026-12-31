// Vercel serverless route: POST /api/import/<method> — Dolphin chat and document extraction.
// Same login + App Check checks as api/exam/[method].js; the Gemini key stays on the server.
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getAppCheck } from 'firebase-admin/app-check';
import { getFirestore } from 'firebase-admin/firestore';
import { createImportService } from '../../functions/importService.js';
import { createImportHttpHandler } from '../../functions/importApi.js';
import { ApiError } from '../../functions/httpApi.js';
import { createGeminiModel } from '../../functions/geminiModel.js';

// A ~3 MB file arrives as ~4 MB of base64 (Vercel's request limit is 4.5 MB); the 60 s budget
// for a long scan is set in vercel.json.
let handle = null;

function setup() {
  if (handle) return handle;
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (raw) initializeApp({ credential: cert(JSON.parse(raw)) });
    else if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-dolphin-access' });
    else throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
  }
  const requireAppCheck = process.env.APP_CHECK_REQUIRED !== 'false';
  // Verify identity and exam status before initializing the provider. Demo runs stay local.
  let provider;
  const model = () => {
    if (process.env.FIRESTORE_EMULATOR_HOST) throw new Error('External AI disabled in the emulator');
    return provider ??= createGeminiModel();
  };
  handle = createImportHttpHandler({
    service: createImportService(getFirestore(), {
      generate: input => model().generate(input),
      chat: contents => model().chat(contents),
    }),
    async verifyUser(authorization = '') {
      const token = /^Bearer (.+)$/.exec(authorization)?.[1];
      if (!token) throw new ApiError(401, 'unauthenticated', 'Vui lòng đăng nhập.');
      try { return (await getAuth().verifyIdToken(token)).uid; } catch {
        throw new ApiError(401, 'unauthenticated', 'Phiên đăng nhập đã hết hạn. Hãy tải lại trang.');
      }
    },
    async verifyAppCheck(token) {
      if (!requireAppCheck) return;
      if (!token) throw new ApiError(401, 'unauthenticated', 'Ứng dụng chưa được xác minh. Hãy tải lại trang.');
      try { await getAppCheck().verifyToken(token); } catch {
        throw new ApiError(401, 'unauthenticated', 'Ứng dụng chưa được xác minh. Hãy tải lại trang.');
      }
    },
    log: (message, meta) => console.warn(message, meta),
  });
  return handle;
}

export default async function importRoute(req, res) {
  let result;
  try {
    result = await setup()({ method: req.method, name: req.query.method, headers: req.headers, body: req.body });
  } catch (error) {
    console.error('Import API setup failed:', error.message);
    result = { status: 500, body: { error: { code: 'internal', message: 'Dịch vụ AI chưa được cấu hình trên máy chủ.' } } };
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
}
