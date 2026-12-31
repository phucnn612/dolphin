// Turns the people someone typed or picked from friends ({ name, shortId }) into real accounts.
// The name and the 4-digit ID must point at exactly one user.
import { fail, id, pick } from './policy.js';

export function rosterResolver(db) {
  return async (entries = [], max = 500, noun = 'học sinh') => {
    if (!Array.isArray(entries) || entries.length > max) fail('invalid-argument', `Danh sách ${noun} không hợp lệ.`);
    const result = [];
    for (const entry of entries) {
      const matches = entry?.uid ? await db.collection('users').doc(id(entry.uid)).get()
        : await db.collection('users').where('shortId', '==', String(entry?.shortId)).get();
      const users = entry?.uid ? (matches.exists ? [matches] : []) : matches.docs;
      const filtered = users.filter(s => String(s.data().displayName || '').trim().toLowerCase() === String(entry?.name || '').trim().toLowerCase());
      if (filtered.length !== 1) fail('failed-precondition', `Không xác định được duy nhất ${noun} ${entry?.name}. Hãy kiểm tra mã và tên tài khoản.`);
      result.push({ ...pick(entry, ['name', 'shortId']), uid: filtered[0].id });
    }
    return result;
  };
}
