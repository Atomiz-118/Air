import { CONFIG as C } from './config.js';
import { Direct } from './p2p.js';
import { Game, PH } from './game.js';
import { Renderer } from './renderer.js';
import { Controls } from './controls.js';
import { NetStats } from './netstats.js';
import { sfx } from './audio.js';
import { ui } from './ui.js';

const $ = ui.$;
const params = new URLSearchParams(location.search);
const pnum = (k, lo, hi) => { const v = parseFloat(params.get(k)); return v >= lo && v <= hi ? v : null; };
C.NET_RATE = pnum('rate', 5, 60) ?? C.NET_RATE;                       // ?rate=25  packets per second
const sim = { lag: pnum('lag', 0, 2000) ?? 0, loss: pnum('loss', 0, 90) ?? 0 }; // ?lag=150&loss=5  test conditions

const adaptive = params.get('adapt') !== '0';   // ?adapt=0 turns automatic tuning off
const debug = params.has('debug');             // ?debug=1 shows the tuned values next to the ping
const opts = { speed: 'normal', ai: 'medium' };
let mp = null, renderer = null, controls = null, game = null, pendingResume = null;
let mode = 'lobby'; // lobby | waiting | mp | solo
let flip = false, matchId = 0, matchOver = false, lastCount = -1;
let resultTimer = null, graceTimer = null, netDown = false, oppDown = false;
let nodeSeen = false, nodeExists = false;
let stats = null, lastAdapt = 0;
let hseq = Date.now(), gseq = Date.now(), lastKey = '', lastSentAt = 0;

// ---- helpers ---------------------------------------------------------------
const resetNode = () => { nodeSeen = false; nodeExists = false; };
function ensureRenderer() {
  if (renderer) return;
  renderer = new Renderer($('cv'));
  controls = new Controls($('cv'), renderer);
  new ResizeObserver(() => { if (mode === 'mp' || mode === 'solo') renderer.resize(); }).observe($('stage'));
}
function refreshBanner() {
  ui.banner(netDown ? 'Connection lost. Reconnecting…' : oppDown && !matchOver ? 'Opponent connection lost. Waiting for them to return…' : null);
}

// ---- match lifecycle -------------------------------------------------------
function begin(role) {
  endGame(); ensureRenderer();
  mode = role === 'solo' ? 'solo' : 'mp';
  matchOver = false; lastCount = -1; lastKey = ''; oppDown = false;
  stats = role === 'solo' ? null : new NetStats(); ui.ping(null);
  const speed = role === 'solo' ? C.SPEEDS[opts.speed] : mp.speed;
  game = new Game({
    role, speed, ai: opts.ai,
    cb: {
      onHit: (s, x, y) => { sfx.hit(s); renderer.hitFx(x, y, s, flip); },
      onWall: (s) => sfx.wall(s),
      onLocalHit: () => netTick(true),
      onGoal: (i) => { onGoal(i); if (mode === 'mp') mp.gameUpdate({ s1: game.score[0], s2: game.score[1] }); },
      onOver: (w) => {
        if (mode === 'mp') mp.gameUpdate({ status: 'over', winner: w, s1: game.score[0], s2: game.score[1] });
        queueResult(w);
      },
    },
  });
  flip = role === 'guest';
  controls.attach(game, flip);
  ui.hideResult(); ui.show('game');
  ui.names(role === 'solo' ? 'Computer' : 'Opponent'); ui.players(true, true);
  refreshBanner(); renderer.resize();
}
function endGame() {
  clearTimeout(resultTimer); resultTimer = null; clearGrace();
  game = null; controls?.detach();
}
function onGoal(scorer) { sfx.goal(scorer === game.me); renderer.goalFx(scorer === game.me, scorer, flip); }
function queueResult(w, reason) {
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => { resultTimer = null; showResult(w, reason); }, 1400);
}
function showResult(w, reason) {
  if (!game) return;
  matchOver = true; refreshBanner();
  const won = w === game.me;
  won ? sfx.win() : sfx.lose();
  ui.result({ won, me: game.score[game.me], opp: game.score[game.opp], reason, rematchLabel: mode === 'solo' ? 'Play again' : 'Rematch' });
  if (mode === 'mp' && !mp.oppPresent) ui.rematch('Opponent left', true);
}
async function leaveToLobby() {
  const m = mode;
  endGame(); ui.hideResult(); ui.banner(null); mode = 'lobby'; ui.show('lobby');
  if (mp && m !== 'solo') await mp.leave();
  matchId = 0; resetNode(); netDown = false;
}

// ---- disconnect handling ---------------------------------------------------
function startGrace() {
  if (graceTimer || !game) return;
  if (game.role === 'host') game.paused = true;
  graceTimer = setTimeout(expireGrace, C.GRACE_MS);
}
function clearGrace() { clearTimeout(graceTimer); graceTimer = null; if (game) game.paused = false; }
function expireGrace() {
  graceTimer = null;
  if (!game || matchOver) return;
  if (game.role === 'host') {
    game.paused = false; game.finish(0);
    mp.gameUpdate({ status: 'over', winner: 0, reason: 'forfeit', s1: game.score[0], s2: game.score[1] });
    queueResult(0, 'forfeit');
  } else { ui.toast('The host left the match.'); leaveToLobby(); }
}

// ---- multiplayer events ------------------------------------------------------
function tryHostStart() {
  if (mp?.slot === 0 && mp.roomId && nodeSeen && !nodeExists && mp.presence.host && mp.presence.guest) {
    nodeExists = true; mp.hostStart(1);
  }
}
function onGame(g) {
  nodeSeen = true; nodeExists = !!g;
  tryHostStart();
  if (!g) return;
  if (g.status === 'playing' && g.match !== matchId) { matchId = g.match; begin(mp.slot === 0 ? 'host' : 'guest'); }
  if (!game) return;
  const sc = game.setScore(g.s1 || 0, g.s2 || 0);
  if (sc >= 0 && game.role === 'guest') onGoal(sc);
  if (g.status !== 'over') return;
  if (!matchOver && !resultTimer) { game.finish(g.winner); queueResult(g.winner, g.reason); }
  if (!matchOver) return;
  const mine = mp.slot === 0 ? g.r1 : g.r2, theirs = mp.slot === 0 ? g.r2 : g.r1;
  if (!mp.oppPresent) ui.rematch('Opponent left', true);
  else if (mine) ui.rematch('Waiting for opponent…', true);
  else ui.rematch(theirs ? 'Accept rematch' : 'Rematch', false);
  if (mp.slot === 0 && g.r1 && g.r2) mp.hostStart(g.match + 1);
}
function onPresence() {
  tryHostStart();
  if (mode !== 'mp' || !game) return;
  oppDown = !mp.oppPresent;
  ui.players(!netDown, mp.oppPresent); refreshBanner();
  if (matchOver) { if (oppDown) ui.rematch('Opponent left', true); return; }
  oppDown ? startGrace() : clearGrace();
}
const handlers = {
  onNet(up) { netDown = !up; if (mp === fbMp) ui.conn(up ? 'online' : 'offline'); if (mode === 'mp') { ui.players(up, mp.oppPresent); refreshBanner(); } },
  onPresence,
  onGame,
  onOppPacket(p) { stats?.onPacket(p, performance.now()); if (game?.onOpponentPacket(p)) netTick(true); },
  onOpponentJoined() { if (mode === 'waiting') $('waitHint').textContent = 'Opponent found. Starting the match…'; },
  onClosed() {
    if (mode === 'lobby') return;
    ui.toast('The room was closed.'); endGame(); ui.hideResult(); ui.banner(null); mode = 'lobby'; matchId = 0; resetNode(); ui.show('lobby');
  },
};

// ---- loops ---------------------------------------------------------------------
let last = performance.now();
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min((t - last) / 1000 || 0, 0.1); last = t;
  if (!game || !renderer) return;
  game.update(dt);
  renderer.draw(game, flip, dt);
  if (game.phase === PH.COUNTDOWN) {
    const n = Math.ceil(game.timer);
    if (n !== lastCount && n > 0) { lastCount = n; sfx.beep(n === 1); }
  } else lastCount = -1;
}
// Networking runs on its own timer, independent of rendering. Only changed state is sent (plus a slow heartbeat).
function netTick(force = false) {
  if (mode !== 'mp' || !game || !mp.roomId) return;
  const now = performance.now(), hb = now - lastSentAt > C.HEARTBEAT_MS;
  adaptTick(now);
  if (game.role === 'host') {
    const p = game.hostPacket(), key = `${p.x}|${p.y}|${p.ax}|${p.ay}|${p.ph}|${p.cd}`;
    if (key === lastKey && !hb && !force) return;
    p.s = ++hseq; p.t = Date.now(); stats.stamp(p, now); lastKey = key; lastSentAt = now; mp.sendHost(p);
  } else {
    const s = game.localSample(), hit = game.takeHit(), key = `${s.x}|${s.y}`;
    if (key === lastKey && !hb && !hit) return;
    lastKey = key; lastSentAt = now;
    const pkt = { s: ++gseq, t: Date.now(), x: s.x, y: s.y, ...hit };
    stats.stamp(pkt, now); mp.sendGuest(pkt);
  }
}

function adaptTick(now) {
  if (!stats || stats.rtt === null || now - lastAdapt < 500) return;
  lastAdapt = now;
  if (adaptive) game.tune(stats.rtt, stats.jitter);
  ui.ping(stats.rtt, debug ? `j${stats.jitter | 0} i${game.interp | 0} l${game.lockMs | 0}` : '');
}

// ---- online backends -------------------------------------------------------
// Firebase loads lazily, so Direct mode and practice work even where Firebase's servers are unreachable.
let fb = null, fbMp = null, fbPromise = null, direct = null;
const friendly = (e) => /Failed to fetch|dynamically imported|NetworkError|network|timed out/i.test(String(e?.message || e))
  ? 'Firebase is not reachable from this network (it may need a VPN). Direct match and practice still work.'
  : (e?.message || 'Could not connect to Firebase.');

function loadFirebase() {
  fbPromise ||= (async () => {
    fb = await import('./firebase.js');
    const { Multiplayer } = await import('./multiplayer.js');
    if (!fb.configured) throw new Error('Firebase is not set up. Add your config in js/firebase.js.');
    const uid = await fb.connect();
    fbMp = new Multiplayer(uid, handlers); fbMp.sim = sim;
    let up = false, everUp = false;
    fb.onValue(fb.R('.info/connected'), (s) => { up = s.val() === true; everUp ||= up; ui.conn(up ? 'online' : everUp ? 'offline' : 'connecting'); });
    setTimeout(() => { if (!up) ui.toast('The realtime connection is slow or blocked. Try adding ?ws=0 to the address, or use Direct match.', 8000); }, 8000);
    return fbMp;
  })();
  fbPromise.catch(() => { fbPromise = null; ui.conn('offline'); });
  return fbPromise;
}
async function useFirebase() {
  try {
    mp = await Promise.race([loadFirebase(), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 12000))]);
  } catch (e) { throw new Error(friendly(e)); }
}

// ---- lobby actions -----------------------------------------------------------
async function guarded(fn) {
  ui.busy(true);
  try { await fn(); } catch (e) { console.error(e); ui.toast(e.message || 'Something went wrong.', 5000); ui.show('lobby'); mode = 'lobby'; }
  finally { ui.busy(false); }
}
const quick = () => guarded(async () => {
  await useFirebase(); resetNode(); const r = await mp.quickMatch(1); mode = 'waiting';
  ui.waiting(r.status === 'joined'
    ? { title: 'Opponent found', hint: 'Starting the match…' }
    : { title: 'Looking for an opponent', hint: 'The match starts as soon as someone joins.' });
});
const create = () => guarded(async () => {
  await useFirebase(); resetNode(); const code = await mp.createRoom({ isPrivate: true, speed: C.SPEEDS[opts.speed] }); mode = 'waiting';
  ui.waiting({ title: 'Waiting for a friend', hint: 'Share the code or the link. The match starts when they join.', code });
});
const join = () => guarded(async () => {
  await useFirebase(); resetNode(); await mp.joinRoom($('codeInput').value); mode = 'waiting';
  ui.waiting({ title: 'Joining room', hint: 'Starting the match…' });
});
const practice = () => { resetNode(); begin('solo'); };
async function doResume() {
  if (!pendingResume || !fbMp) return;
  resetNode(); mp = fbMp; mode = 'waiting'; ui.resume(false);
  ui.waiting({ title: 'Reconnecting', hint: 'Rejoining your match…', code: pendingResume.waiting ? pendingResume.id : '' });
  mp.resume(pendingResume); pendingResume = null;
}

// ---- direct (WebRTC) mode ---------------------------------------------------
const dirStatus = (t) => { $('dirStatus').textContent = t; };
function setTab(t) {
  document.querySelectorAll('#dirTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  $('dirHost').hidden = t !== 'host'; $('dirJoin').hidden = t !== 'join';
}
function openDirect() {
  direct?.close(); resetNode();
  direct = new Direct(handlers); direct.sim = sim; direct.onStatus = dirStatus; mp = direct; mode = 'waiting';
  ['dhInvite', 'dhReply', 'djInvite', 'djReply'].forEach((id) => { $(id).value = ''; });
  dirStatus(''); setTab('host'); ui.show('direct');
}
async function dirStep(fn) {
  try { await fn(); } catch (e) { console.error(e); dirStatus(e.message || 'Something went wrong.'); }
}
async function copyField(id) {
  const el = $(id); if (!el.value) return;
  try { await navigator.clipboard.writeText(el.value); ui.toast('Copied.'); } catch { el.select(); ui.toast('Press Ctrl+C to copy.'); }
}
function wireDirect() {
  $('directBtn').onclick = openDirect;
  $('dirBack').onclick = leaveToLobby;
  $('dirTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.t); });
  $('dhCreate').onclick = () => dirStep(async () => {
    dirStatus('Gathering network info… (a few seconds)');
    $('dhInvite').value = await direct.createInvite(C.SPEEDS[opts.speed]);
    dirStatus('Send this invite code to your friend, then paste their reply below.');
  });
  $('dhConnect').onclick = () => dirStep(() => direct.acceptReply($('dhReply').value));
  $('djCreate').onclick = () => dirStep(async () => {
    dirStatus('Reading the invite… (a few seconds)');
    $('djReply').value = await direct.createReply($('djInvite').value);
    dirStatus('Send this reply code back to the host. The match starts by itself.');
  });
  $('dhCopy').onclick = () => copyField('dhInvite');
  $('djCopy').onclick = () => copyField('djReply');
}

function wire() {
  document.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
  document.querySelectorAll('#lobby .seg').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); opts[seg.dataset.key] = b.dataset.v;
  }));
  $('quickBtn').onclick = quick; $('createBtn').onclick = create; $('practiceBtn').onclick = practice;
  $('joinForm').onsubmit = (e) => { e.preventDefault(); join(); };
  $('codeInput').oninput = (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  $('resumeBtn').onclick = doResume;
  $('dropBtn').onclick = () => { pendingResume = null; ui.resume(false); fbMp?.forget(); };
  $('cancelBtn').onclick = leaveToLobby;
  $('lobbyBtn').onclick = leaveToLobby;
  $('leaveBtn').onclick = () => {
    if (mode === 'mp' && !matchOver && !confirm('Leave the match? Your opponent wins by forfeit.')) return;
    leaveToLobby();
  };
  $('rematchBtn').onclick = () => {
    if (mode === 'solo') { begin('solo'); return; }
    mp.setRematch(); ui.rematch('Waiting for opponent…', true);
  };
  $('muteBtn').onclick = () => { $('muteBtn').dataset.off = sfx.toggle() ? '1' : '0'; };
  $('muteBtn').dataset.off = sfx.muted ? '1' : '0';
  $('copyBtn').onclick = async () => {
    try { await navigator.clipboard.writeText($('roomCode').textContent); ui.toast('Code copied.'); } catch { ui.toast('Copy failed. Select the code manually.'); }
  };
  $('shareBtn').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${$('roomCode').textContent}`;
    try { if (navigator.share) await navigator.share({ title: 'Neon Air Hockey', text: 'Join my air hockey match', url }); else { await navigator.clipboard.writeText(url); ui.toast('Link copied.'); } } catch {}
  };
}

// ---- boot ----------------------------------------------------------------------
function boot() {
  wire(); wireDirect(); ui.show('lobby'); ui.conn('connecting');
  requestAnimationFrame(frame); setInterval(() => netTick(), 1000 / C.NET_RATE);
  loadFirebase().then(async (m) => {
    pendingResume = await m.peekResume(); if (pendingResume) ui.resume(true);
    const room = params.get('room');
    if (room) { $('codeInput').value = room.toUpperCase().slice(0, 6); join(); }
  }).catch((e) => {
    console.warn(e); ui.conn('offline');
    ui.toast(friendly(e), 8000);
  });
}
boot();
