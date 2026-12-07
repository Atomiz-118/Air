// Paste your Firebase web app config below (Firebase console > Project settings > Your apps).
// These values are public identifiers, not secrets. Access is controlled by database.rules.json.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, set, get, update, remove, onValue, onDisconnect,
  query, orderByChild, startAt, limitToFirst, serverTimestamp, forceWebSockets,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyBcKSkuXP-9QfML0sG3SMRrpoOiDvj4iYQ',
  authDomain: 'air-hoc.firebaseapp.com',
  databaseURL: 'https://air-hoc-default-rtdb.europe-west1.firebasedatabase.app',
  projectId: 'air-hoc',
  storageBucket: 'air-hoc.firebasestorage.app',
  messagingSenderId: '564459751234',
  appId: '1:564459751234:web:a9a70a6017cb73bf42eadb',
};

export const configured = !/YOUR_/.test(firebaseConfig.apiKey + firebaseConfig.databaseURL);
export let db = null;
let offset = 0;

// WebSockets avoid the slow long-polling fallback. Add ?ws=0 to the URL if your network blocks them.
export const wsForced = new URLSearchParams(location.search).get('ws') !== '0';

export async function connect() {
  if (wsForced) forceWebSockets();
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
