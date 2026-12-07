// Quick Match queue: one small node per waiting room, ordered by time. Rooms are joined by a
// rule-enforced write to meta/guest, so two players can never claim the same seat.
import * as fb from './firebase.js';
import { CONFIG as C } from './config.js';

const freshQuery = (limit = 8) =>
  fb.query(fb.R('queue'), fb.orderByChild('t'), fb.startAt(fb.serverNow() - C.QUEUE_TTL_MS), fb.limitToFirst(limit));

export async function fetchCandidates(uid) {
  const snap = await fb.get(freshQuery());
  const out = [];
  snap.forEach((c) => { const v = c.val(); if (v && v.uid !== uid) out.push({ id: c.key, t: v.t }); });
  return out;
}

// One listener while waiting; returns the unsubscribe function.
export function listen(cb) {
  return fb.onValue(freshQuery(), (snap) => {
    const arr = [];
    snap.forEach((c) => { arr.push({ id: c.key, ...c.val() }); });
    cb(arr);
  });
}

export function publish(roomId, uid) {
  const r = fb.R(`queue/${roomId}`);
  fb.onDisconnect(r).remove();
  return fb.set(r, { uid, t: fb.serverTimestamp() });
}
export const refresh = (roomId) => fb.set(fb.R(`queue/${roomId}/t`), fb.serverTimestamp()).catch(() => {});
export const unpublish = (roomId) => fb.remove(fb.R(`queue/${roomId}`)).catch(() => {});
