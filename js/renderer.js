import { CONFIG as C } from './config.js';
import { PH } from './game.js';

const TAU = Math.PI * 2;
export const COLORS = { me: '#2ee6ff', opp: '#ff3d6e', puck: '#ffe9a8' };

function rr(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function sprite(draw) {
  const c = document.createElement('canvas'); c.width = c.height = 160;
  draw(c.getContext('2d')); return c;
}
function halo(g, col, a) {
  const gr = g.createRadialGradient(80, 80, 26, 80, 80, 80);
  gr.addColorStop(0, col + a); gr.addColorStop(1, col + '00');
  g.fillStyle = gr; g.fillRect(0, 0, 160, 160);
}
const paddleSprite = (col) => sprite((g) => {
  halo(g, col, '66');
  let gr = g.createRadialGradient(70, 68, 4, 80, 80, 40);
  gr.addColorStop(0, '#2b3560'); gr.addColorStop(1, '#0a0f22');
  g.fillStyle = gr; g.beginPath(); g.arc(80, 80, 40, 0, TAU); g.fill();
  g.lineWidth = 7; g.strokeStyle = col; g.beginPath(); g.arc(80, 80, 37, 0, TAU); g.stroke();
  gr = g.createRadialGradient(74, 74, 2, 80, 80, 17);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.4, col); gr.addColorStop(1, col + 'aa');
  g.fillStyle = gr; g.beginPath(); g.arc(80, 80, 17, 0, TAU); g.fill();
});
const puckSprite = () => sprite((g) => {
  halo(g, '#ffc94d', '77');
  g.fillStyle = '#10142a'; g.beginPath(); g.arc(80, 80, 40, 0, TAU); g.fill();
  g.lineWidth = 8; g.strokeStyle = COLORS.puck; g.beginPath(); g.arc(80, 80, 36, 0, TAU); g.stroke();
  g.fillStyle = COLORS.puck; g.globalAlpha = 0.9; g.beginPath(); g.arc(80, 80, 12, 0, TAU); g.fill();
});
const shadowSprite = () => sprite((g) => {
  const gr = g.createRadialGradient(80, 80, 20, 80, 80, 62);
  gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 160, 160);
});

export class Renderer {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1; this.s = 1; this.ox = 0; this.oy = 0; this.cw = 0; this.ch = 0; this.land = false;
    this.parts = Array.from({ length: 72 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, l: 0, m: 1, c: '#fff', s: 2 }));
    this.pi = 0; this.flash = 0; this.flashC = '#fff'; this.shake = 0;
    this.spr = { me: paddleSprite(COLORS.me), opp: paddleSprite(COLORS.opp), puck: puckSprite(), shadow: shadowSprite() };
    this.table = null;
    this.resize();
  }

  // Wide windows draw the table sideways so it fills the screen; touch/mouse input is mapped back in toLogical.
  resize() {
    const box = this.cv.parentElement.getBoundingClientRect();
    const w = Math.max(160, Math.floor(box.width)), h = Math.max(160, Math.floor(box.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.dpr = dpr; this.cw = w; this.ch = h;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.land = w > h * 1.1;
    const lw = this.land ? C.H : C.W, lh = this.land ? C.W : C.H, m = Math.min(w, h) * 0.03 + 6;
    this.s = Math.min((w - 2 * m) / lw, (h - 2 * m) / lh);
    this.ox = (w - lw * this.s) / 2; this.oy = (h - lh * this.s) / 2;
    this.buildTable();
  }

  place(g) {
    g.translate(this.ox, this.oy); g.scale(this.s, this.s);
    if (this.land) g.transform(0, 1, -1, 0, C.H, 0); // rotate 90 degrees: you on the left
  }

  toLogical(cx, cy) {
    const r = this.cv.getBoundingClientRect();
    const u = (cx - r.left - this.ox) / this.s, v = (cy - r.top - this.oy) / this.s;
    return this.land ? { x: v, y: C.H - u } : { x: u, y: v };
  }

  buildTable() {
    const c = document.createElement('canvas'); c.width = this.cv.width; c.height = this.cv.height;
    const g = c.getContext('2d'), W = C.W, H = C.H, gl = (W - C.GOAL_W) / 2;
    g.scale(this.dpr, this.dpr);
    const bg = g.createLinearGradient(0, 0, 0, this.ch);
    bg.addColorStop(0, '#05060f'); bg.addColorStop(1, '#090d20');
    g.fillStyle = bg; g.fillRect(0, 0, this.cw, this.ch);
    this.place(g);
    // surface
    const sf = g.createLinearGradient(0, 0, 0, H);
    sf.addColorStop(0, '#0c1230'); sf.addColorStop(0.5, '#0a1028'); sf.addColorStop(1, '#0c1230');
    rr(g, 0, 0, W, H, 28); g.fillStyle = sf; g.fill();
    g.save(); rr(g, 0, 0, W, H, 28); g.clip();
    g.fillStyle = 'rgba(255,61,110,.07)'; g.fillRect(0, 0, W, H / 2);
    g.fillStyle = 'rgba(46,230,255,.07)'; g.fillRect(0, H / 2, W, H / 2);
    g.fillStyle = 'rgba(160,180,255,.10)';
    for (let y = 20; y < H; y += 20) for (let x = 20; x < W; x += 20) g.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
    g.restore();
    // markings
    g.lineWidth = 2.5; g.strokeStyle = 'rgba(190,205,255,.45)';
    g.beginPath(); g.moveTo(10, H / 2); g.lineTo(W - 10, H / 2); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 62, 0, TAU); g.stroke();
    g.fillStyle = 'rgba(190,205,255,.5)'; g.beginPath(); g.arc(W / 2, H / 2, 5, 0, TAU); g.fill();
    g.lineWidth = 2; g.strokeStyle = 'rgba(255,61,110,.35)';
    g.beginPath(); g.arc(W / 2, 0, 88, 0, Math.PI); g.stroke();
    g.strokeStyle = 'rgba(46,230,255,.35)';
    g.beginPath(); g.arc(W / 2, H, 88, Math.PI, TAU); g.stroke();
    // rim, tinted per side
    g.lineWidth = 5; g.shadowBlur = 16;
    for (const [col, y0] of [[COLORS.opp, 0], [COLORS.me, H / 2]]) {
      g.save(); g.beginPath(); g.rect(-20, y0, W + 40, H / 2); g.clip();
      g.strokeStyle = col; g.shadowColor = col; rr(g, 0, 0, W, H, 28); g.stroke(); g.restore();
    }
    // goal mouths
    g.shadowBlur = 22; g.lineWidth = 9; g.lineCap = 'round';
    g.strokeStyle = COLORS.opp; g.shadowColor = COLORS.opp; g.beginPath(); g.moveTo(gl, 1); g.lineTo(gl + C.GOAL_W, 1); g.stroke();
    g.strokeStyle = COLORS.me; g.shadowColor = COLORS.me; g.beginPath(); g.moveTo(gl, H - 1); g.lineTo(gl + C.GOAL_W, H - 1); g.stroke();
    this.table = c;
  }

  spawn(x, y, col, n, spd, life = 0.5, size = 3) {
    for (let i = 0; i < n; i++) {
      const p = this.parts[this.pi++ % this.parts.length], a = Math.random() * TAU, s = spd * (0.35 + Math.random() * 0.65);
      p.x = x; p.y = y; p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s;
      p.l = p.m = life * (0.6 + Math.random() * 0.6); p.c = col; p.s = size;
    }
  }
  hitFx(x, y, strength, flip) {
    this.spawn(flip ? C.W - x : x, flip ? C.H - y : y, COLORS.puck, Math.min(8, 2 + (strength / 250) | 0), 120 + strength * 0.15, 0.35, 2.5);
  }
  goalFx(scorerIsMe, scorer, flip) {
    const top = (scorer === 0) !== flip, col = scorerIsMe ? COLORS.me : COLORS.opp;
    this.spawn(C.W / 2, top ? 6 : C.H - 6, col, 40, 360, 0.9, 3.5);
    this.flash = 1; this.flashC = col; this.shake = 14;
  }

  text(str, x, y, size, col, alpha) {
    const g = this.ctx;
    g.save(); g.translate(x, y); if (this.land) g.rotate(-Math.PI / 2);
    g.font = `700 ${size}px "Chakra Petch", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.globalAlpha = alpha; g.fillStyle = col; g.fillText(str, 0, 0); g.restore();
  }

  draw(game, flip, dt) {
    const g = this.ctx, d = this.dpr, W = C.W, H = C.H;
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.table, 0, 0);
    g.setTransform(d, 0, 0, d, 0, 0);
    let sx = 0, sy = 0;
    if (this.shake > 0.2) { sx = (Math.random() - 0.5) * this.shake; sy = (Math.random() - 0.5) * this.shake; this.shake *= Math.exp(-9 * dt); } else this.shake = 0;
    g.translate(sx, sy); this.place(g);

    this.text(String(game.score[game.opp]), W / 2, H * 0.25, 150, COLORS.opp, 0.13);
    this.text(String(game.score[game.me]), W / 2, H * 0.75, 150, COLORS.me, 0.13);

    const pk = game.puck, R = pk.r;
    if (pk.y > -R && pk.y < H + R) {
      const x = flip ? W - pk.x : pk.x, y = flip ? H - pk.y : pk.y;
      g.drawImage(this.spr.shadow, x - R * 2 + 3, y - R * 2 + 6, R * 4, R * 4);
      g.drawImage(this.spr.puck, x - R * 2, y - R * 2, R * 4, R * 4);
    }
    for (let i = 0; i < 2; i++) {
      const p = game.paddles[i], x = flip ? W - p.x : p.x, y = flip ? H - p.y : p.y, r = p.r;
      g.drawImage(this.spr.shadow, x - r * 2 + 4, y - r * 2 + 8, r * 4, r * 4);
      g.drawImage(i === game.me ? this.spr.me : this.spr.opp, x - r * 2, y - r * 2, r * 4, r * 4);
    }
    for (const p of this.parts) {
      if (p.l <= 0) continue;
      p.l -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96;
      g.globalAlpha = Math.max(0, p.l / p.m); g.fillStyle = p.c; g.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
    }
    g.globalAlpha = 1;

    if (game.phase === PH.COUNTDOWN) {
      const n = Math.ceil(game.timer);
      this.text(n > 0 ? String(n) : 'Go!', W / 2, H / 2, 120, '#ffffff', 0.9);
    } else if (game.phase === PH.GOAL) {
      this.text('Goal!', W / 2, H / 2, 92, game.lastScorer === game.me ? COLORS.me : COLORS.opp, 0.95);
    }
    if (this.flash > 0.01) {
      g.setTransform(d, 0, 0, d, 0, 0);
      g.globalAlpha = this.flash * 0.3; g.fillStyle = this.flashC; g.fillRect(0, 0, this.cw, this.ch); g.globalAlpha = 1;
      this.flash *= Math.exp(-5 * dt);
    }
  }
}
