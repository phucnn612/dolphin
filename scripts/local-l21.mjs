#!/usr/bin/env node
// Start a self-contained local Dolphin for security level 2.1 testing:
// Firebase Emulator (Firestore + Auth), test accounts and exams, the exam API and the web app.
//
//   node scripts/local-l21.mjs            start emulators, seed, serve http://127.0.0.1:5173
//   node scripts/local-l21.mjs --reset    clear emulator data first
//   node scripts/local-l21.mjs --attach   use emulators that are already running
//   node scripts/local-l21.mjs --seed-only
//
// Stop with Ctrl+C: the web server and the emulators started here are shut down.
// Data lives only in the emulator; nothing connects to a real Firebase project.
import { spawn, execFileSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, useEmulators, resetEmulators, seedLocal, startWeb } from './local/environment.mjs';

const args = new Set(process.argv.slice(2));
const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7)) || 5173;
const projectId = useEmulators(process.env.GCLOUD_PROJECT || 'demo-dolphin-local');

const listening = (host, portNumber) => new Promise(done => {
  const socket = createConnection({ host, port: portNumber }, () => { socket.end(); done(true); });
  socket.on('error', () => done(false));
});
async function waitFor(portNumber, ms = 120000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await listening('127.0.0.1', portNumber)) return; await new Promise(r => setTimeout(r, 500)); }
  throw new Error('Emulator không mở cổng ' + portNumber + '. Kiểm tra Java 21+ và Firebase CLI.');
}

let emulators = null, web = null;
async function stop(code = 0) {
  await web?.close().catch(() => {});
  if (emulators?.pid) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(emulators.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-emulators.pid, 'SIGINT');
    } catch { /* already stopped */ }
  }
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

try {
  if (!args.has('--attach')) {
    if (await listening('127.0.0.1', 8080)) throw new Error('Cổng 8080 đang bận. Dùng --attach nếu emulator đã chạy.');
    emulators = spawn('firebase', ['emulators:start', '--project', projectId, '--only', 'firestore,auth'],
      { cwd: ROOT, shell: process.platform === 'win32', detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    emulators.stdout.on('data', d => { if (/error/i.test(d)) process.stderr.write(d); });
    emulators.on('exit', code => { if (!web) { console.error('Emulator dừng (mã ' + code + ').'); process.exit(1); } });
  }
  await waitFor(8080); await waitFor(9099);
  if (args.has('--reset')) await resetEmulators(projectId);
  const seeded = await seedLocal(projectId);
  if (args.has('--seed-only')) { console.log(JSON.stringify(seeded, null, 2)); await stop(0); }
  web = await startWeb({ projectId, port });
  const links = {
    project: projectId, emulatorPid: emulators?.pid ?? null, web: web.url,
    teacher: Object.fromEntries(Object.entries(seeded.exams).map(([key, id]) => [key, `${web.url}/teacher/exam/${id}/submissions?as=teacher`])),
    student1: Object.fromEntries(Object.entries(seeded.exams).map(([key, id]) => [key, `${web.url}/student/exam/${id}?as=student1`])),
    student2: Object.fromEntries(Object.entries(seeded.exams).map(([key, id]) => [key, `${web.url}/student/exam/${id}?as=student2`])),
    createExam: `${web.url}/teacher?as=teacher`,
  };
  mkdirSync(join(ROOT, '.firebase-emulators.local'), { recursive: true });
  writeFileSync(join(ROOT, '.firebase-emulators.local', 'l21-local.json'), JSON.stringify(links, null, 2));
  console.log('Dolphin local 2.2 đang chạy. Mở các liên kết sau (mỗi tab giữ tài khoản đã chọn):');
  console.log(JSON.stringify(links, null, 2));
  console.log('Tài khoản: teacher/student1/student2 @dolphin.test; mật khẩu trong scripts/local/fixtures.mjs. Ctrl+C để dừng.');
} catch (error) {
  console.error(error.message);
  await stop(1);
}
