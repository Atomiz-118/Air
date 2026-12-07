// Direct mode: a WebRTC data channel straight between the two players, with no Firebase and no server.
// Without a signaling server the two players swap two short codes by hand (for example in Telegram).
// It exposes the same methods the app uses on the Firebase backend (Multiplayer), so the game code is shared.
const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

const b64 = {
  enc: (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

export async function pack(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'function') return 'ah1.' + b64.enc(await pipe(raw, new CompressionStream('deflate-raw')));
  return 'ah0.' + b64.enc(raw);
}
export async function unpack(code) {
  const c = String(code || '').replace(/\s+/g, ''), tag = c.slice(0, 4);
  try {
    let bytes = b64.dec(c.slice(4));
    if (tag === 'ah1.') {
      if (typeof DecompressionStream !== 'function') throw new Error('Your browser is too old to read this code. Update it and try again.');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    } else if (tag !== 'ah0.') throw new Error('bad');
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new Error(/too old/.test(e.message) ? e.message : 'That code is not valid. Copy the whole code and try again.');
  }
}

function gathered(pc, ms = 5000) {
  return new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const done = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', done); res(); } };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(res, ms); // use whatever candidates exist if a STUN server is unreachable
  });
}

export class Direct {
  constructor(cb) {
    this.cb = cb; this.sim = { lag: 0, loss: 0 }; this.onStatus = null;
    this.roomId = null; this.slot = 0; this.speed = 1; this.presence = {}; this.game = null;
    this.pc = null; this.cu = null; this.cr = null; this.opened = false; this._up = false; this._timer = null;
  }
  get oppPresent() { return this.slot === 0 ? this.presence.guest === true : this.presence.host === true; }
  get mePresent() { return true; }
  _status(t) { this.onStatus?.(t); }

  _make() {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ICE }));
    // u: unreliable and unordered for movement (an old position is worthless); r: reliable for score and rematch
    this.cu = pc.createDataChannel('u', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    this.cr = pc.createDataChannel('r', { negotiated: true, id: 1 });
    this.cu.onmessage = (e) => this._onU(e.data);
    this.cr.onmessage = (e) => this._onR(e.data);
    const check = () => this._check();
    for (const ch of [this.cu, this.cr]) { ch.onopen = check; ch.onclose = check; }
    pc.onconnectionstatechange = check; pc.oniceconnectionstatechange = check;
  }

  _arm() {
    clearTimeout(this._timer);
    this._status('Connecting…');
    this._timer = setTimeout(() => {
      if (!this.opened) this._status('Could not connect. Direct links often fail on mobile data; try home Wi-Fi on both sides.');
    }, 25000);
  }

  // Host: step 1 (invite) and step 3 (accept the friend's reply).
  async createInvite(speed) {
    this.close(); this.slot = 0; this.speed = speed; this._make();
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await gathered(this.pc);
    return pack({ t: 'offer', s: this.pc.localDescription.sdp, sp: speed });
  }
  async acceptReply(code) {
    const o = await unpack(code);
    if (o.t !== 'answer' || !this.pc) throw new Error('That is not a reply code. Paste the code your friend created.');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: o.s });
    this._arm();
  }
  // Guest: step 2 (read the invite, make a reply).
  async createReply(code) {
    const o = await unpack(code);
    if (o.t !== 'offer') throw new Error('That is not an invite code. Paste the code the host sent you.');
    this.close(); this.slot = 1; this.speed = o.sp || 1; this._make();
    await this.pc.setRemoteDescription({ type: 'offer', sdp: o.s });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await gathered(this.pc);
    this._arm();
    return pack({ t: 'answer', s: this.pc.localDescription.sdp });
  }

  _pres(up) { return this.slot === 0 ? { host: true, guest: up } : { host: up, guest: true }; }
  _check() {
    const pc = this.pc; if (!pc) return;
    const st = pc.connectionState || pc.iceConnectionState;
    const up = this.cu?.readyState === 'open' && this.cr?.readyState === 'open' && (st === 'connected' || st === 'completed');
    if (st === 'failed' && !this.opened) this._status('Could not connect. Direct links often fail on mobile data; try home Wi-Fi on both sides.');
    if (up === this._up) return;
    this._up = up; this.presence = this._pres(up);
    if (up && !this.opened) {
      this.opened = true; this.roomId = 'direct'; clearTimeout(this._timer);
      this._status('Connected. Starting the match…');
      this.cb.onNet?.(true); this.cb.onGame?.(this.game); this.cb.onOpponentJoined?.();
    }
    if (this.opened) this.cb.onPresence?.(this.presence);
  }

  _onU(data) {
    let v; try { v = JSON.parse(data); } catch { return; }
    const { lag, loss } = this.sim;
    if (loss && Math.random() * 100 < loss) return;
    if (lag) setTimeout(() => this.cb.onOppPacket?.(v), lag); else this.cb.onOppPacket?.(v);
  }
  _onR(data) {
    let v; try { v = JSON.parse(data); } catch { return; }
    if (v.k === 'game' && this.slot === 1) { this.game = v.d; this.cb.onGame?.(this.game); }
    else if (v.k === 'rem' && this.slot === 0) this.gameUpdate({ r2: true });
    else if (v.k === 'bye') { this._up = false; this.presence = this._pres(false); this.cb.onPresence?.(this.presence); }
  }
  _r(m) { if (this.cr?.readyState === 'open') try { this.cr.send(JSON.stringify(m)); } catch {} }
  _u(m) { if (this.cu?.readyState === 'open' && this.cu.bufferedAmount < 16384) try { this.cu.send(JSON.stringify(m)); } catch {} }

  // ---- same surface as the Firebase backend ----
  sendHost(p) { this._u(p); }
  sendGuest(p) { this._u(p); }
  hostStart(match) {
    this.game = { status: 'playing', match, s1: 0, s2: 0, r1: false, r2: false };
    this._r({ k: 'game', d: this.game }); this.cb.onGame?.(this.game);
  }
  gameUpdate(o) {
    this.game = { ...(this.game || {}), ...o };
    this._r({ k: 'game', d: this.game }); this.cb.onGame?.(this.game);
  }
  setRematch() { if (this.slot === 0) this.gameUpdate({ r1: true }); else this._r({ k: 'rem' }); }
  async leave() { this._r({ k: 'bye' }); this.roomId = null; setTimeout(() => this.close(), 150); }
  close() {
    clearTimeout(this._timer);
    try { this.cu?.close(); this.cr?.close(); this.pc?.close(); } catch {}
    this.pc = this.cu = this.cr = null; this.opened = false; this._up = false; this.presence = {};
  }
}
