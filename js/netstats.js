// Round-trip time and jitter measured from the game packets themselves (no extra traffic).
// Every packet carries pt (my clock when sent) and echoes the opponent's last pt plus how long I held it (pe, pd),
// so no synchronized clocks are needed: rtt = now - pe - pd.
export class NetStats {
  constructor() { this.rtt = null; this.jitter = 0; this.lastPt = null; this.lastRecv = 0; this.lastEcho = null; }
  stamp(pk, now) {
    pk.pt = Math.round(now);
    if (this.lastPt !== null) { pk.pe = this.lastPt; pk.pd = Math.round(now - this.lastRecv); }
  }
  onPacket(pk, now) {
    if (pk.pt !== undefined) { this.lastPt = pk.pt; this.lastRecv = now; }
    if (pk.pe === undefined || pk.pe === this.lastEcho) return;
    this.lastEcho = pk.pe;
    const s = now - pk.pe - (pk.pd || 0);
    if (!(s >= 0 && s < 5000)) return;
    if (this.rtt === null) this.rtt = s;
    else { this.jitter += (Math.abs(s - this.rtt) - this.jitter) * 0.2; this.rtt += (s - this.rtt) * 0.2; }
  }
}
