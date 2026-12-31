// 2.2.2 – response headers for Vercel. Checks the configuration only; the effect of each header
// is the browser's (verify on the deployed site with the browser's network panel).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const headersFor = path => {
  const out = {};
  for (const rule of config.headers) {
    if (new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$').test(path)) for (const h of rule.headers) out[h.key] = h.value;
  }
  return out;
};

test('the exam page cannot be framed, cached or given camera, microphone or screen capture', () => {
  const exam = headersFor('/student/exam/abc');
  assert.match(exam['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(exam['X-Frame-Options'], 'DENY');
  assert.equal(exam['Cache-Control'], 'no-store');
  assert.match(exam['Permissions-Policy'], /display-capture=\(\)/);
  assert.match(exam['Permissions-Policy'], /camera=\(\)/);
});

test('no page can be shown inside another site', () => {
  for (const path of ['/', '/teacher', '/student', '/documents', '/friends', '/student/exam/abc']) {
    assert.match(headersFor(path)['Content-Security-Policy'], /frame-ancestors 'none'/, path);
    assert.equal(headersFor(path)['X-Frame-Options'], 'DENY', path);
  }
});

test('features the app uses stay allowed: fullscreen, screen check, clipboard for exam codes', () => {
  const page = headersFor('/student');
  for (const feature of ['fullscreen=(self)', 'window-management=(self)', 'clipboard-read=(self)', 'clipboard-write=(self)']) assert.ok(page['Permissions-Policy'].includes(feature), feature);
  // No script-src: Firebase Auth popups, KaTeX styles, OCR and PDF workers keep working.
  assert.doesNotMatch(page['Content-Security-Policy'], /script-src|style-src|default-src/);
  assert.equal(headersFor('/api/exam/saveAnswers')['Cache-Control'], 'no-store');
  assert.equal(headersFor('/assets/index-abc.js')['Cache-Control'], 'public, max-age=31536000, immutable');
});

test('each route gets exactly one CSP rule, independent of header merge order', () => {
  for (const path of ['/student', '/student/exam/abc', '/api/exam/startAttempt', '/teacher']) {
    const matches = config.headers.filter(rule => new RegExp('^' + rule.source + '$').test(path))
      .flatMap(rule => rule.headers).filter(h => h.key === 'Content-Security-Policy');
    assert.equal(matches.length, 1, path);
  }
});
