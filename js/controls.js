import { CONFIG as C } from './config.js';

const TOUCH_LIFT = 52; // touch: paddle sits above the finger so it stays visible

export class Controls {
  constructor(canvas, renderer) {
    this.cv = canvas; this.r = renderer; this.game = null; this.flip = false; this.down = false;
    const c = canvas;
    c.addEventListener('pointerdown', (e) => { this.down = true; try { c.setPointerCapture(e.pointerId); } catch {} this.apply(e); e.preventDefault(); });
    c.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || this.down) this.apply(e); });
    const up = () => { this.down = false; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  attach(game, flip) { this.game = game; this.flip = flip; this.down = false; }
  detach() { this.game = null; }
  apply(e) {
    if (!this.game) return;
    const p = this.r.toLogical(e.clientX, e.clientY); // view space: you are always at the bottom
    if (e.pointerType === 'touch') p.y -= TOUCH_LIFT;
    this.game.setTarget(this.flip ? C.W - p.x : p.x, this.flip ? C.H - p.y : p.y);
  }
}
