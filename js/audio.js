// Procedural sound effects (Web Audio), so no audio files are needed.
let ac = null, master = null, muted = false;
try { muted = localStorage.getItem('ah_mute') === '1'; } catch {}

function ctx() {
  if (!ac) {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return null;
    ac = new A(); master = ac.createGain(); master.gain.value = muted ? 0 : 0.5; master.connect(ac.destination);
  }
  if (ac.state === 'suspended') ac.resume();
  return ac;
}
function tone(f, d, type = 'sine', vol = 0.25, slide = 0, delay = 0) {
  const a = ctx();
  if (!a || muted) return;
  const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.03);
}
const seq = (notes, type, vol, step) => notes.forEach((f, i) => tone(f, 0.2, type, vol, 0, i * step));

export const sfx = {
  unlock: ctx,
  hit(s) { const v = Math.min(1, s / 900); tone(200 + v * 280, 0.09, 'triangle', 0.15 + v * 0.25, -100); },
  wall(s) { tone(130, 0.06, 'sine', Math.min(0.22, s / 2600)); },
  goal(mine) { mine ? seq([523, 659, 784], 'square', 0.1, 0.08) : seq([392, 311, 233], 'sawtooth', 0.08, 0.09); },
  beep(go) { tone(go ? 880 : 520, 0.12, 'square', 0.1); },
  win() { seq([523, 659, 784, 1047], 'square', 0.1, 0.11); },
  lose() { seq([330, 262, 196], 'triangle', 0.18, 0.16); },
  toggle() {
    muted = !muted; if (master) master.gain.value = muted ? 0 : 0.5;
    try { localStorage.setItem('ah_mute', muted ? '1' : '0'); } catch {}
    return muted;
  },
  get muted() { return muted; },
};
