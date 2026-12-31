import { getToken } from 'firebase/app-check';
import { appCheck } from '@/shared/config/firebase';

/** What this site's own API asks of every call: who is signed in, and proof that it comes from the app. */
export async function apiHeaders(user) {
  // Together: either one may need its own trip to Google when it has expired.
  const [login, proof] = await Promise.all([user.getIdToken(), appCheck && getToken(appCheck, false)]);
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${login}`, ...(proof && { 'X-Firebase-AppCheck': proof.token }) };
}
