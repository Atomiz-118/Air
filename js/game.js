import { CONFIG as C } from './config.js';
import * as P from './physics.js';

export const PH = { COUNTDOWN: 0, PLAY: 1, GOAL: 2, OVER: 3 };
const r1 = (v) => Math.round(v * 10) / 10;

// Receive-time stamped samples, read back a little in the past so motion stays smooth under jitter.
class SampleBuffer {
  constructor() { this.a = []; }
  push(x, y) { this.a.push({ t: performance.now(), x, y }); if (this.a.length > 16) this.a.shift(); }
  at(t) {
    const a = this.a, n = a.length;
    if (!n) return null;
    if (t <= a[0].t) return a[0];
    for (let i = n - 1; i >= 0; i--) {
      if (a[i].t <= t) {
        const b = a[i + 1];
        if (!b) return a[i];
        const u = (t - a[i].t) / (b.t - a[i].t || 1);
        return { x: a[i].x + (b.x - a[i].x) * u, y: a[i].y + (b.y - a[i].y) * u };
      }
    }
    return a[0];
  }
}

/**
 * Canonical coordinates: player index 0 (host / solo player) is at the bottom, index 1 at the top.
 * role 'host' and 'solo' are authoritative; 'guest' predicts locally and follows the host's puck.
 */
export class Game {
  constructor({ role, speed = 1, ai = 'medium', cb = {} }) {
    this.role = role;
    this.me = role === 'guest' ? 1 : 0;
    this.opp = 1 - this.me;
    this.mul = speed; this.aiSpeed = C.AI[ai] || C.AI.medium; this.cb = cb;
    this.puck = P.createPuck();
    this.paddles = [P.createPaddle(0), P.createPaddle(1)];
    this.score = [0, 0];
    this.phase = PH.COUNTDOWN; this.timer = C.COUNTDOWN_FIRST;
    this.lastScorer = 0; this.winner = -1; this.paused = false;
    this.acc = 0; this.ev = { hit: 0, hitIdx: -1, wall: 0, goal: -1 };
    this.buf = new SampleBuffer(); this.remoteSeq = -1; this.snap = null; this.lockUntil = 0;
    this.interp = C.INTERP_DELAY_MS; this.comp = C.LATENCY_COMP_S; this.lockMs = C.HIT_LOCK_MS;
    this.hid = Date.now(); this.pendingHit = null; this.lastHid = -1; this.ignoreOpp = 0;
    this.resetPuck(0);
  }

  resetPuck(server) {
    const p = this.puck;
    p.x = C.W / 2; p.y = server === 0 ? C.H * 0.7 : C.H * 0.3; p.vx = p.vy = 0;
  }
  setTarget(x, y) { const p = this.paddles[this.me]; p.tx = x; p.ty = y; }
  setScore(a, b) {
    const pa = this.score[0], pb = this.score[1];
    this.score[0] = a; this.score[1] = b;
    return a > pa ? 0 : b > pb ? 1 : -1;
  }
  finish(winner) { this.phase = PH.OVER; this.winner = winner; }

  // ---- network helpers -------------------------------------------------
  localSample() { const p = this.paddles[this.me]; return { x: r1(p.x), y: r1(p.y) }; }
  hostPacket() {
    const p = this.puck, a = this.paddles[0];
    return { x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), ax: r1(a.x), ay: r1(a.y), ph: this.phase, cd: r1(Math.max(0, this.timer)) };
  }
  // Adapt timing to the measured connection: a bigger smoothing buffer when jittery, a larger
  // look-ahead and correction lock when the round trip is long.
  tune(rtt, jitter) {
    const interval = 1000 / C.NET_RATE;
    const wantInterp = P.clamp(interval * 1.1 + jitter * 2, 30, 150);
    this.interp += (wantInterp - this.interp) * 0.15;
    this.comp = P.clamp(rtt / 2000, 0.01, 0.25);
    this.lockMs = P.clamp(rtt + interval + 60, 150, 600);
  }

  takeHit() { const h = this.pendingHit; this.pendingHit = null; return h; }

  // Host: the guest reports its own paddle hits so the shot takes effect right away instead of
  // waiting for the delayed paddle position. The report is checked against the real puck and paddle.
  applyGuestHit(pk) {
    const p = this.puck, g = this.paddles[1];
    if (this.phase !== PH.PLAY) return false;
    const dx = pk.hx - p.x, dy = pk.hy - p.y;
    if (dx * dx + dy * dy > 170 * 170) return false;
    const gx = pk.hx - pk.x, gy = pk.hy - pk.y, reach = p.r + g.r + 45;
    if (gx * gx + gy * gy > reach * reach) return false;
    const max = C.MAX_PUCK_SPEED * this.mul, sp = Math.hypot(pk.hvx, pk.hvy), k = sp > max ? max / sp : 1;
    p.vx = pk.hvx * k; p.vy = pk.hvy * k;
    p.x = P.clamp(pk.hx + p.vx * this.comp, p.r, C.W - p.r); p.y = pk.hy + p.vy * this.comp;
    this.ignoreOpp = 0.15; // the delayed guest paddle must not hit the puck a second time
    this.cb.onHit?.(sp, p.x, p.y);
    return true;
  }

  onOpponentPacket(pk) {
    if (pk.s <= this.remoteSeq) return false; // outdated or duplicate
    this.remoteSeq = pk.s;
    if (this.role === 'host') {
      this.buf.push(pk.x, pk.y);
      if (pk.hid > this.lastHid) { this.lastHid = pk.hid; return this.applyGuestHit(pk); }
      return false;
    }
    this.buf.push(pk.ax, pk.ay);
    const prev = this.phase;
    this.phase = pk.ph; this.timer = pk.cd ?? 0;
    this.snap = { x: pk.x, y: pk.y, vx: pk.vx, vy: pk.vy, rt: performance.now() };
    if (pk.ph !== PH.PLAY || prev !== PH.PLAY) { const p = this.puck; p.x = pk.x; p.y = pk.y; p.vx = pk.vx; p.vy = pk.vy; }
    return false;
  }

  // ---- simulation --------------------------------------------------------
  update(dt) {
    if (this.paused) return;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= C.STEP) { this.step(C.STEP); this.acc -= C.STEP; }
  }

  step(dt) {
    P.movePaddleToward(this.paddles[this.me], this.me, dt);
    if (this.role === 'solo') this.runAI(dt);
    else {
      const s = this.buf.at(performance.now() - this.interp);
      if (s) P.placePaddle(this.paddles[this.opp], this.opp, s.x, s.y, dt);
    }
    if (this.role === 'guest') this.stepGuest(dt); else this.stepAuth(dt);
  }

  stepAuth(dt) {
    if (this.phase === PH.COUNTDOWN) {
      this.timer -= dt;
      if (this.timer <= 0) { this.phase = PH.PLAY; this.timer = 0; }
    } else if (this.phase === PH.PLAY) {
      const ev = this.ev; ev.hit = 0; ev.hitIdx = -1; ev.wall = 0; ev.goal = -1;
      const skip = this.ignoreOpp > 0 ? 1 : -1; this.ignoreOpp -= dt;
      P.stepPuck(this.puck, this.paddles, dt, this.mul, ev, skip);
      this.emit(ev);
      if (ev.goal >= 0) this.scored(ev.goal);
    } else if (this.phase === PH.GOAL) {
      this.timer -= dt;
      if (this.timer <= 0) { this.resetPuck(1 - this.lastScorer); this.phase = PH.COUNTDOWN; this.timer = C.COUNTDOWN_AFTER_GOAL; }
    }
  }

  scored(i) {
    this.score[i]++; this.lastScorer = i;
    const p = this.puck; p.vx = p.vy = 0;
    this.cb.onGoal?.(i);
    if (this.score[i] >= C.WIN_SCORE) { this.finish(i); this.cb.onOver?.(i); }
    else { this.phase = PH.GOAL; this.timer = C.GOAL_PAUSE; }
  }

  // Guest: simulate the puck locally for instant feedback, then ease it toward the host's state.
  stepGuest(dt) {
    if (this.phase !== PH.PLAY || !this.snap) return;
    const p = this.puck, ev = this.ev;
    ev.hit = 0; ev.hitIdx = -1; ev.wall = 0; ev.goal = -1;
    P.stepPuck(p, this.paddles, dt, this.mul, ev);
    this.emit(ev);
    if (ev.goal >= 0) { p.vx = p.vy = 0; p.y = ev.goal === 0 ? -p.r : C.H + p.r; } // the host decides goals
    const now = performance.now();
    if (ev.hitIdx === this.me && ev.hit > 30) {
      this.lockUntil = now + this.lockMs;
      this.pendingHit = { hx: r1(p.x), hy: r1(p.y), hvx: r1(p.vx), hvy: r1(p.vy), hid: ++this.hid };
      this.cb.onLocalHit?.();
    }
    const sn = this.snap, age = Math.min((now - sn.rt) / 1000 + this.comp, 0.25);
    const tx = P.clamp(sn.x + sn.vx * age, p.r, C.W - p.r), ty = sn.y + sn.vy * age;
    const dx = tx - p.x, dy = ty - p.y, locked = now < this.lockUntil;
    const lim = C.PUCK_SNAP_DIST * (locked ? 2.5 : 1);
    if (dx * dx + dy * dy > lim * lim) { p.x = tx; p.y = ty; p.vx = sn.vx; p.vy = sn.vy; }
    else {
      const k = (1 - Math.exp(-C.PUCK_BLEND * dt)) * (locked ? 0.12 : 1);
      p.x += dx * k; p.y += dy * k; p.vx += (sn.vx - p.vx) * k; p.vy += (sn.vy - p.vy) * k;
    }
  }

  emit(ev) {
    if (ev.hit > 30) this.cb.onHit?.(ev.hit, this.puck.x, this.puck.y);
    if (ev.wall > 80) this.cb.onWall?.(ev.wall);
  }

  runAI(dt) {
    const ai = this.paddles[1], pk = this.puck, W = C.W, H = C.H;
    let tx = W / 2 + (pk.x - W / 2) * 0.5, ty = 90;
    if (this.phase === PH.PLAY) {
      if (pk.y < H / 2 + 10) {
        if (pk.y > ai.y + 4) { // puck in front: line up behind it, then strike
          const aligned = Math.abs(ai.x - pk.x) < 22;
          tx = pk.x; ty = aligned ? pk.y + 40 : Math.max(ai.r, pk.y - 55);
        } else {              // puck behind the paddle: go around it
          tx = P.clamp(pk.x + (pk.x > W / 2 ? -85 : 85), 40, W - 40); ty = ai.y;
          if (Math.abs(ai.x - tx) < 14) ty = pk.y - 45;
        }
      } else if (pk.vy < -60) {
        tx = P.clamp(pk.x + pk.vx * Math.max(0, pk.y - 90) / -pk.vy, 40, W - 40);
      }
    }
    ai.tx = tx; ai.ty = ty;
    P.movePaddleToward(ai, 1, dt, this.aiSpeed);
  }
}
