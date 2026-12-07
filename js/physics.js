import { CONFIG as C } from './config.js';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const createPuck = () => ({ x: C.W / 2, y: C.H / 2, vx: 0, vy: 0, r: C.PUCK_R });
export const createPaddle = (slot) => {
  const y = slot === 0 ? C.H - 100 : 100;
  return { x: C.W / 2, y, vx: 0, vy: 0, r: C.PADDLE_R, tx: C.W / 2, ty: y };
};

// Paddles never leave their own half, so they cannot cross the center line.
export function clampPaddle(p, slot) {
  p.x = clamp(p.x, p.r, C.W - p.r);
  p.y = slot === 0 ? clamp(p.y, C.H / 2 + p.r, C.H - p.r) : clamp(p.y, p.r, C.H / 2 - p.r);
}

// Locally controlled paddle: chase the pointer target with a speed cap.
export function movePaddleToward(p, slot, dt, maxSpeed = C.MAX_PADDLE_SPEED) {
  let dx = p.tx - p.x, dy = p.ty - p.y;
  const d = Math.hypot(dx, dy), max = maxSpeed * dt;
  if (d > max) { dx *= max / d; dy *= max / d; }
  const ox = p.x, oy = p.y;
  p.x += dx; p.y += dy;
  clampPaddle(p, slot);
  p.vx = (p.x - ox) / dt; p.vy = (p.y - oy) / dt;
}

// Remotely controlled paddle: place it, derive its velocity, cap it.
export function placePaddle(p, slot, x, y, dt) {
  const ox = p.x, oy = p.y;
  p.x = x; p.y = y;
  clampPaddle(p, slot);
  let vx = (p.x - ox) / dt, vy = (p.y - oy) / dt;
  const sp = Math.hypot(vx, vy), m = C.MAX_PADDLE_SPEED;
  if (sp > m) { vx *= m / sp; vy *= m / sp; }
  p.vx = vx; p.vy = vy;
}

function wallCollide(s, ev) {
  const r = s.r, W = C.W, H = C.H, e = C.WALL_BOUNCE;
  const gl = (W - C.GOAL_W) / 2, gr = gl + C.GOAL_W;
  if (s.x < r) { s.x = r; if (s.vx < 0) { ev.wall = Math.max(ev.wall, -s.vx); s.vx = -s.vx * e; } }
  else if (s.x > W - r) { s.x = W - r; if (s.vx > 0) { ev.wall = Math.max(ev.wall, s.vx); s.vx = -s.vx * e; } }
  if (s.x > gl && s.x < gr) return; // inside a goal mouth
  if (s.y < r) { s.y = r; if (s.vy < 0) { ev.wall = Math.max(ev.wall, -s.vy); s.vy = -s.vy * e; } }
  else if (s.y > H - r) { s.y = H - r; if (s.vy > 0) { ev.wall = Math.max(ev.wall, s.vy); s.vy = -s.vy * e; } }
}

// If a paddle pins the puck against a wall, slide it along the wall instead of leaving it overlapped.
function unpin(s, p) {
  const min = s.r + p.r, dx = s.x - p.x, dy = s.y - p.y;
  if (dx * dx + dy * dy >= min * min - 0.01) return;
  if (s.x <= s.r + 0.01 || s.x >= C.W - s.r - 0.01) {
    s.y = p.y + (s.y >= p.y ? 1 : -1) * Math.sqrt(Math.max(0, min * min - dx * dx));
  } else {
    s.x = p.x + (s.x >= p.x ? 1 : -1) * Math.sqrt(Math.max(0, min * min - dy * dy));
  }
}

// One fixed step. ev collects events: hit/wall strengths, goal = index of the scoring player (or -1).
export function stepPuck(s, paddles, dt, mul, ev, skip = -1) {
  const f = Math.exp(-C.FRICTION * dt);
  s.vx *= f; s.vy *= f;
  s.x += s.vx * dt; s.y += s.vy * dt;
  wallCollide(s, ev);
  for (let i = 0; i < 2; i++) {
    if (i === skip) continue;
    const p = paddles[i], dx = s.x - p.x, dy = s.y - p.y, min = s.r + p.r, d2 = dx * dx + dy * dy;
    if (d2 >= min * min) continue;
    const d = Math.sqrt(d2);
    const nx = d < 1e-4 ? 0 : dx / d, ny = d < 1e-4 ? (i === 0 ? -1 : 1) : dy / d;
    s.x = p.x + nx * min; s.y = p.y + ny * min;
    const vn = (s.vx - p.vx) * nx + (s.vy - p.vy) * ny;
    if (vn < 0) {
      const j = -(1 + C.PADDLE_BOUNCE) * vn * mul;
      s.vx += j * nx; s.vy += j * ny;
      if (-vn > ev.hit) { ev.hit = -vn; ev.hitIdx = i; }
    }
    wallCollide(s, ev);
    unpin(s, p);
  }
  const max = C.MAX_PUCK_SPEED * mul, sp = Math.hypot(s.vx, s.vy);
  if (sp > max) { s.vx *= max / sp; s.vy *= max / sp; }
  if (s.y < -s.r) ev.goal = 0;            // top goal: player 1 (bottom) scores
  else if (s.y > C.H + s.r) ev.goal = 1;  // bottom goal: player 2 scores
}
