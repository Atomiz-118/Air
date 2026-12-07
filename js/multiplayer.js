import * as fb from './firebase.js';
import * as MM from './matchmaking.js';
import { CONFIG as C } from './config.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const genCode = () => Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const denied = (e) => /permission/i.test(e?.message || '');

/**
 * Database layout (rooms/{code}):
 *   meta      {host, guest, createdAt, speed, private, closed}
 *   presence  {host: bool, guest: bool}        onDisconnect flips these to false
 *   game      {status, match, s1, s2, winner, reason, r1, r2}   written by the host (r2 by the guest)
 *   h         host packet: puck, host paddle, phase     (host only, ~20/s while something moves)
 *   g         guest packet: guest paddle                (guest only)
 * Each client listens to its opponent's packet node only.
 */
export class Multiplayer {
  constructor(uid, cb) {
    this.uid = uid; this.cb = cb; this.sim = { lag: 0, loss: 0 };
    this.roomId = null; this.slot = 0; this.speed = 1; this.meta = null; this.presence = {};
    this._unsubs = []; this._reset();
  }
  _reset() {
    this._waiting = false; this._leaving = false; this._guestSeen = false; this._switching = false;
    this._qTimer = null; this._qUnsub = null;
  }
  get base() { return `rooms/${this.roomId}`; }
  get oppPresent() { return this.slot === 0 ? this.presence.guest === true : this.presence.host === true; }
  get mePresent() { return this.slot === 0 ? this.presence.host === true : this.presence.guest === true; }

  // ---- room lifecycle ---------------------------------------------------
  async createRoom({ isPrivate = true, speed = 1 } = {}) {
    for (let i = 0; i < 6; i++) {
      const code = genCode(), mref = fb.R(`rooms/${code}/meta`);
      if ((await fb.get(mref)).exists()) continue;
      try { await fb.set(mref, { host: this.uid, createdAt: Date.now(), speed, private: isPrivate, closed: false }); }
      catch { continue; } // rules refuse the write if the code was taken in the meantime
      this._attach(code, 0, true);
      return code;
    }
    throw new Error('Could not create a room. Please try again.');
  }

  async _tryJoin(code) {
    let snap;
    try { snap = await fb.get(fb.R(`rooms/${code}/meta`)); }
    catch (e) { return denied(e) ? 'full' : 'error'; }
    if (!snap.exists()) return 'missing';
    const m = snap.val();
    if (m.host === this.uid) return 'own';
    if (m.guest === this.uid) return 'ok';
    if (m.guest || m.closed) return 'full';
    try { await fb.set(fb.R(`rooms/${code}/meta/guest`), this.uid); return 'ok'; }
    catch { return 'full'; }
  }

  async joinRoom(raw) {
    const code = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Enter the 6-character room code.');
    const r = await this._tryJoin(code);
    if (r === 'missing') throw new Error('Room not found. Check the code and try again.');
    if (r === 'full') throw new Error('That room is already full.');
    if (r === 'own') throw new Error('That is your own room. Share the code with a friend.');
    if (r !== 'ok') throw new Error('Could not reach the server.');
    this._attach(code, 1, false);
  }

  // Join the oldest fresh waiting room, otherwise open one and wait.
  async quickMatch(speed = 1) {
    for (const c of await MM.fetchCandidates(this.uid)) {
      if ((await this._tryJoin(c.id)) === 'ok') { this._attach(c.id, 1, false); return { status: 'joined' }; }
    }
    const code = await this.createRoom({ isPrivate: false, speed });
    await MM.publish(code, this.uid);
    this._qTimer = setInterval(() => MM.refresh(code), C.QUEUE_REFRESH_MS);
    // If two players open rooms at the same moment, the newer queue entry joins the older one.
    this._qUnsub = MM.listen(async (arr) => {
      if (this._switching || this._guestSeen || !this.roomId) return;
      const mine = arr.find((e) => e.id === this.roomId);
      if (!mine) return;
      const older = arr.filter((e) => e.id !== mine.id && e.uid !== this.uid && (e.t < mine.t || (e.t === mine.t && e.id < mine.id)));
      for (const o of older) { this._switching = true; if (await this._switchTo(o.id)) return; }
      this._switching = false;
    });
    return { status: 'waiting', code };
  }

  async _switchTo(otherId) {
    const mine = this.roomId;
    try { await fb.set(fb.R(`rooms/${mine}/meta/closed`), true); } catch { return false; } // someone just joined me
    if ((await this._tryJoin(otherId)) !== 'ok') { fb.set(fb.R(`rooms/${mine}/meta/closed`), false).catch(() => {}); return false; }
    this._cleanupLocal();
    await fb.onDisconnect(fb.R(`rooms/${mine}`)).cancel().catch(() => {});
    await MM.unpublish(mine);
    await fb.remove(fb.R(`rooms/${mine}`)).catch(() => {});
    this._attach(otherId, 1, false);
    this.cb.onOpponentJoined?.();
    return true;
  }

  _attach(roomId, slot, waiting) {
    this._cleanupLocal(); this._reset();
    this.roomId = roomId; this.slot = slot; this._waiting = waiting; this.presence = {}; this.meta = null;
    const b = this.base, on = (p, fn) => this._unsubs.push(fb.onValue(fb.R(p), fn));
    on('.info/connected', (s) => { const up = s.val() === true; this.cb.onNet?.(up); if (up) this._assertPresence(); });
    on(`${b}/meta`, (s) => this._onMeta(s));
    on(`${b}/presence`, (s) => { this.presence = s.val() || {}; this.cb.onPresence?.(this.presence); });
    on(`${b}/game`, (s) => this.cb.onGame?.(s.val()));
    on(`${b}/${slot === 0 ? 'g' : 'h'}`, (s) => { const v = s.val(); if (v) this._deliver(v); });
    try { localStorage.setItem('ah_room', roomId); } catch {}
  }

  async _assertPresence() {
    if (!this.roomId || this._leaving) return;
    const b = this.base, me = fb.R(`${b}/presence/${this.slot === 0 ? 'host' : 'guest'}`);
    try {
      // A waiting host's room vanishes if they drop; once matched, only presence flips to false.
      if (this._waiting) await fb.onDisconnect(fb.R(b)).remove(); else await fb.onDisconnect(me).set(false);
      await fb.set(me, true);
    } catch (e) { console.warn('presence', e); }
  }

  _onMeta(snap) {
    const m = snap.val();
    if (!m) {
      if (this.roomId && !this._leaving) { this._leaving = true; this._cleanupLocal(); this.roomId = null; this.cb.onClosed?.(); }
      return;
    }
    this.meta = m; this.speed = m.speed || 1;
    if (this.slot === 0 && m.guest && !this._guestSeen) {
      this._guestSeen = true; this._waiting = false;
      clearInterval(this._qTimer); this._qUnsub?.(); this._qUnsub = null;
      MM.unpublish(this.roomId);
      fb.onDisconnect(fb.R(this.base)).cancel().catch(() => {}).then(() => this._assertPresence());
      this.cb.onOpponentJoined?.();
    }
  }

  _deliver(v) {
    const { lag, loss } = this.sim;
    if (loss && Math.random() * 100 < loss) return;
    if (lag) setTimeout(() => this.cb.onOppPacket?.(v), lag); else this.cb.onOppPacket?.(v);
  }

  _cleanupLocal() {
    this._unsubs.forEach((u) => { try { u(); } catch {} });
    this._unsubs = [];
    clearInterval(this._qTimer); this._qTimer = null;
    this._qUnsub?.(); this._qUnsub = null;
  }

  async leave() {
    if (!this.roomId) return;
    const id = this.roomId, b = this.base, slotKey = this.slot === 0 ? 'host' : 'guest';
    const removeRoom = !this.oppPresent || this._waiting;
    this._leaving = true; this._cleanupLocal(); this.roomId = null;
    try { localStorage.removeItem('ah_room'); } catch {}
    try {
      await fb.onDisconnect(fb.R(`rooms/${id}`)).cancel();
      if (removeRoom) { await MM.unpublish(id); await fb.remove(fb.R(`rooms/${id}`)); }
      else await fb.set(fb.R(`${b}/presence/${slotKey}`), false);
    } catch (e) { console.warn('leave', e); }
  }

  // Look for a room this browser was in before a reload.
  async peekResume() {
    let id = null;
    try { id = localStorage.getItem('ah_room'); } catch {}
    if (!id) return null;
    try {
      const m = (await fb.get(fb.R(`rooms/${id}/meta`))).val();
      const slot = m ? (m.host === this.uid ? 0 : m.guest === this.uid ? 1 : -1) : -1;
      if (slot >= 0) return { id, slot, waiting: slot === 0 && !m.guest };
    } catch {}
    try { localStorage.removeItem('ah_room'); } catch {}
    return null;
  }
  resume(r) { this._attach(r.id, r.slot, r.waiting); }
  forget() { try { localStorage.removeItem('ah_room'); } catch {} }

  // ---- traffic ------------------------------------------------------------
  sendHost(p) { fb.set(fb.R(`${this.base}/h`), p).catch(() => {}); }
  sendGuest(p) { fb.set(fb.R(`${this.base}/g`), p).catch(() => {}); }
  hostStart(match) {
    return fb.set(fb.R(`${this.base}/game`), { status: 'playing', match, s1: 0, s2: 0, r1: false, r2: false }).catch(console.warn);
  }
  gameUpdate(o) { fb.update(fb.R(`${this.base}/game`), o).catch(() => {}); }
  setRematch() { fb.set(fb.R(`${this.base}/game/${this.slot === 0 ? 'r1' : 'r2'}`), true).catch(() => {}); }
}
