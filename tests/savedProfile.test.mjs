import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The module only uses the storage helper, reached through the app's alias.
const helper = new URL('../src/shared/utils/runtimeSafety.js', import.meta.url).href;
const source = readFileSync(new URL('../src/features/auth/services/savedProfile.js', import.meta.url), 'utf8').replace("'@/shared/utils/runtimeSafety'", `'${helper}'`);
const { savedProfile, saveProfile, forgetProfile } = await import('data:text/javascript,' + encodeURIComponent(source));

test('a kept profile belongs to one account, holds no name or email, and is ignored when damaged', t => {
  const rows = new Map();
  globalThis.localStorage = { getItem: k => rows.get(k) ?? null, setItem: (k, v) => rows.set(k, v), removeItem: k => rows.delete(k) };
  t.after(() => { delete globalThis.localStorage; });
  assert.equal(savedProfile('a'), null);
  saveProfile({ uid: 'a', role: 'student', shortId: '1234', email: 'a@example.test', displayName: 'An' });
  assert.deepEqual(savedProfile('a'), { role: 'student', shortId: '1234' });
  assert.equal(savedProfile('b'), null);
  assert.doesNotMatch([...rows.values()].join(), /example|An/);
  forgetProfile();
  assert.equal(savedProfile('a'), null);
  for (const damaged of ['{', 'null', '{"uid":"a"}']) { rows.set('dolphin:profile', damaged); assert.equal(savedProfile('a'), null); }
  delete globalThis.localStorage;
  assert.equal(savedProfile('a'), null);
});
