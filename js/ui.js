const $ = (id) => document.getElementById(id);
let toastTimer = 0;

export const ui = {
  $,
  show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === name));
    document.body.dataset.screen = name;
  },
  toast(msg, ms = 3000) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  },
  conn(state) { // 'online' | 'offline' | 'setup' | 'connecting'
    $('conn').dataset.s = state;
    $('connText').textContent = { online: 'Firebase connected', offline: 'Firebase offline', setup: 'Firebase not set up', connecting: 'Connecting to Firebase…' }[state];
  },
  busy(on) { document.querySelectorAll('#lobby .btn').forEach((b) => { b.disabled = on; }); },
  resume(show) { $('resume').hidden = !show; },
  waiting({ title, hint, code }) {
    $('waitTitle').textContent = title; $('waitHint').textContent = hint || '';
    $('roomCode').textContent = code || ''; $('codeBox').hidden = !code;
    this.show('waiting');
  },
  ping(rtt, extra = '') {
    const el = $('ping');
    if (rtt == null) { el.hidden = true; return; }
    el.hidden = false; el.textContent = `${Math.round(rtt)} ms${extra ? ' ' + extra : ''}`;
    el.dataset.q = rtt < 80 ? 'good' : rtt < 150 ? 'ok' : 'bad';
  },
  names(opp) { $('oppName').textContent = opp; },
  players(me, opp) { $('mePill').dataset.on = me ? '1' : '0'; $('oppPill').dataset.on = opp ? '1' : '0'; },
  banner(text) { const b = $('banner'); b.hidden = !text; b.textContent = text || ''; },
  result({ won, me, opp, reason, rematchLabel }) {
    $('resTitle').textContent = won ? 'You win' : 'You lose';
    $('resTitle').dataset.won = won ? '1' : '0';
    $('resScore').textContent = `${me} : ${opp}`;
    $('resNote').textContent = reason === 'forfeit' ? (won ? 'Your opponent disconnected.' : 'You were disconnected.') : '';
    this.rematch(rematchLabel, false);
    $('result').classList.add('on');
  },
  rematch(label, disabled) { const b = $('rematchBtn'); b.textContent = label; b.disabled = !!disabled; },
  hideResult() { $('result').classList.remove('on'); },
};
