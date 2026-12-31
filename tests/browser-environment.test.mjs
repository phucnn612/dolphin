// 2.1.8 – what the page can check about its browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserBrand, browserEnvironment, readinessChecks } from '../src/features/exams/utils/browserEnvironment.js';
import { sanitizeEnv } from '../functions/integrity.js';

const STRICT = { monitored: true, screens: true, fullscreen: true, focus: true };
test('brands come from client hints with a user-agent fallback', () => {
  assert.deepEqual(browserBrand({ userAgentData: { brands: [{ brand: 'Not.A/Brand', version: '99' }, { brand: 'Chromium', version: '142' }, { brand: 'Microsoft Edge', version: '142' }] } }),
    { brand: 'Microsoft Edge', major: 142, chromium: true });
  assert.equal(browserBrand({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0' }).brand, 'Firefox');
  assert.equal(browserBrand({ userAgent: 'Mozilla/5.0 (iPhone) Version/18.0 Mobile/15E148 Safari/604.1' }).brand, 'Safari');
  assert.equal(browserBrand({}).brand, 'unknown');
});

test('the environment holds only coarse capabilities and survives the API filter unchanged', async () => {
  const win = { isSecureContext: true, getScreenDetails() {}, document: { fullscreenEnabled: true }, matchMedia: () => ({ matches: false }),
    navigator: { webdriver: true, keyboard: { lock() {} }, userAgent: 'x', userAgentData: { mobile: false, brands: [{ brand: 'Google Chrome', version: '141' }] } } };
  const env = await browserEnvironment(win);
  assert.deepEqual(env, { brand: 'Google Chrome', major: 141, mobile: false, touch: false, automation: true, managed: null, fullscreen: true, screenApi: true, keyboardLock: true, broadcastChannel: false,
    forcedColors: false, documentPip: false, mutationObserver: false });
  assert.deepEqual(sanitizeEnv(env), { ...env, managed: null });
  const managed = await browserEnvironment({ ...win, navigator: { ...win.navigator, managed: { getAnnotatedAssetId: async () => 'A-1' } } });
  assert.equal(managed.managed, true);
});

test('required checks mirror the exam profile; automation is information only', () => {
  const env = { brand: 'Firefox', major: 140, screenApi: false, fullscreen: true, keyboardLock: false, automation: true };
  const checks = readinessChecks(env, { profile: STRICT, framed: true });
  assert.deepEqual(checks.filter(c => c.required && !c.ok).map(c => c.id), ['frame', 'screens']);
  assert.equal(checks.find(c => c.id === 'automation').required, false);
  assert.deepEqual(readinessChecks(env, { profile: { monitored: false } }), []);
  const phone = readinessChecks({ ...env, brand: 'Safari' }, { profile: { monitored: true, screens: false, fullscreen: false } });
  assert.ok(!phone.some(c => c.id === 'screens' || c.id === 'fullscreen'));
});

test('optional browser features are reported individually without preventing entry', async () => {
  const env = await browserEnvironment({ BroadcastChannel: class {}, MutationObserver: class {}, documentPictureInPicture: {} });
  const checks = readinessChecks(env, { profile: STRICT });
  assert.deepEqual(checks.filter(c => ['tabs', 'observer', 'pip', 'keyboard'].includes(c.id)).map(c => [c.id, c.ok, c.required]),
    [['keyboard', false, false], ['tabs', true, false], ['observer', true, false], ['pip', true, false]]);
  assert.equal(sanitizeEnv(env).broadcastChannel, true);
});
