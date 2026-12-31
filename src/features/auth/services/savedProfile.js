import { storageOperation } from '@/shared/utils/runtimeSafety';

// The signed-in person's role and personal code as last read, so that a page opens without waiting for
// the database. Only for display: the server and the database rules decide what anyone may do.
const KEY = 'dolphin:profile';

export function savedProfile(uid) {
  try {
    const { uid: owner, role, shortId } = JSON.parse(storageOperation('getItem', KEY).value);
    return owner === uid && typeof role === 'string' && typeof shortId === 'string' ? { role, shortId } : null;
  } catch { return null; }
}

export function saveProfile({ uid, role, shortId }) {
  storageOperation('setItem', KEY, JSON.stringify({ uid, role, shortId }));
}

export const forgetProfile = () => storageOperation('removeItem', KEY);
