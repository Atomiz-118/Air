// Paste your Firebase web app config below (Firebase console > Project settings > Your apps).
// These values are public identifiers, not secrets. Access is controlled by database.rules.json.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, set, get, update, remove, onValue, onDisconnect,
  query, orderByChild, startAt, limitToFirst, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export const firebaseConfig = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT.firebaseapp.com',
  databaseURL: 'https://YOUR_PROJECT-default-rtdb.firebaseio.com',
  projectId: 'YOUR_PROJECT',
  appId: 'YOUR_APP_ID',
};

export const configured = !/YOUR_/.test(firebaseConfig.apiKey + firebaseConfig.databaseURL);
export let db = null;
let offset = 0;

export async function connect() {
  const app = initializeApp(firebaseConfig);
  db = getDatabase(app);
  const auth = getAuth(app);
  onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  return auth.currentUser.uid;
}

export const serverNow = () => Date.now() + offset;
export const R = (path) => ref(db, path);
export { set, get, update, remove, onValue, onDisconnect, query, orderByChild, startAt, limitToFirst, serverTimestamp };
