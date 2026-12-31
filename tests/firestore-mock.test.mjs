// The UI tests' Firestore stand-in must export every name the app imports, or pages fail to
// load in basic-ui and file-import with "does not provide an export named …".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIRESTORE_MOCK } from './helpers/firestoreMock.mjs';

const src = fileURLToPath(new URL('../src', import.meta.url));
function importedNames(dir, names = new Set()) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) { importedNames(path, names); continue; }
    if (!/\.(jsx?|mjs)$/.test(entry)) continue;
    const text = readFileSync(path, 'utf8');
    const lists = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]firebase\/firestore['"]/g),
      ...text.matchAll(/\{([^}]*)\}[^;=]*=\s*await[^;]*import\(\s*["']firebase\/firestore["']\s*\)/g)];
    for (const [, list] of lists) for (const name of list.split(',')) if (name.trim()) names.add(name.trim().split(/\s+as\s+/)[0]);
  }
  return names;
}

test('the UI test Firestore mock covers every name the app imports', async () => {
  const mock = await import('data:text/javascript,' + encodeURIComponent(FIRESTORE_MOCK));
  const used = [...importedNames(src)];
  assert.ok(used.includes('getFirestore') && used.includes('collection'), 'scan found the app imports');
  assert.deepEqual(used.filter(name => !(name in mock)), []);
  for (const name of ['db', 'auth', 'app', 'appCheck']) assert.ok(name in mock, name);
  assert.equal((await mock.getCountFromServer()).data().count, 0);
  assert.equal(mock.Timestamp.fromMillis(5000).toMillis(), 5000);
  assert.equal((await mock.getDocs()).docs.length, 0);
});
