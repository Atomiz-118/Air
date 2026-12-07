# Neon Air Hockey

Real-time 2-player online air hockey. Plain HTML, CSS and ES-module JavaScript, rendered on a Canvas.
Multiplayer runs on Firebase Realtime Database with Anonymous Auth. The site is fully static, so it hosts on GitHub Pages with no server.

Modes: Quick match, private rooms (6-character code or link), rematch, and practice against an AI (easy, medium, hard).
First to 7 goals wins.

## 1. Firebase setup (5 minutes)

1. Create a project at <https://console.firebase.google.com>.
2. **Build > Authentication > Sign-in method**: enable **Anonymous**.
3. **Build > Realtime Database > Create database** (any region, start in locked mode).
4. **Project settings > Your apps > Web app (`</>`)**: register an app and copy the config object into `js/firebase.js`
   (`apiKey`, `authDomain`, `databaseURL`, `projectId`, `appId`). These are public identifiers, not secrets.
5. **Authentication > Settings > Authorized domains**: add `YOUR-USERNAME.github.io`.
6. Publish the security rules, either way:
   - Console: Realtime Database > **Rules**, paste the contents of `database.rules.json`, **Publish**.
   - CLI: `npm i -g firebase-tools && firebase login && firebase use --add && firebase deploy --only database`.
7. Optional hardening: in Google Cloud Console > APIs & Services > Credentials, restrict the browser API key to
   your `https://YOUR-USERNAME.github.io/*` referrer. Never put Admin SDK credentials in this repo.

## 2. Deploy to GitHub Pages

1. Create a repository and push this folder to its root (`index.html` at the top level).
2. **Settings > Pages > Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder `/ (root)`.
3. Open `https://YOUR-USERNAME.github.io/REPO-NAME/`. All asset paths are relative, so project sub-paths work.

Run locally with any static server (ES modules need http, not file://): `python3 -m http.server 8000`, then open `http://localhost:8000`.
Add `localhost` to Firebase authorized domains (it is there by default).

## Direct match (WebRTC, no Firebase and no VPN)

The lobby has a **Direct match** button. The two browsers connect straight to each other over a WebRTC data channel, so movement
never goes through a Firebase server. That usually gives a much lower ping, and it works where Firebase's servers are blocked.
Firebase itself is loaded lazily, so practice and Direct match keep working when it is unreachable.

Without a signaling server the two players swap two short codes by hand (Telegram, WhatsApp, anything):

1. Host: **I create the game** > *Create invite code* > send the code to the friend.
2. Friend: **I join a game** > paste the invite > *Create reply code* > send the reply back.
3. Host: paste the reply > *Connect*. The match starts by itself.

Notes:
- Movement uses an unordered, no-retransmit channel (an old position is worthless); score and rematch use a reliable channel.
- Connecting needs a STUN server to learn each side's public address. `js/p2p.js` lists three (Google, Cloudflare, Twilio);
  edit the `ICE` array if none of them is reachable from your network. On the same Wi-Fi it works even without STUN.
- Some networks cannot form a direct link (strict NAT, many mobile-data carriers, some VPNs). The game then says it could not connect.
  The only fix for that is a relay (TURN) server, which needs a server to run.
- There is no reconnect in Direct mode: if the link drops, start a new game.
- The ping pill and the automatic tuning work the same in both modes.

## 3. How the networking works

- **Authority**: the room creator is the host and simulates the puck, collisions, goals and score. The guest never decides a goal.
- **Local control**: each player's paddle moves instantly on their own screen. Only a paddle position is sent.
- **Guest puck**: the guest also simulates the puck locally for instant hit feedback, then eases it toward the host's puck
  (extrapolated by velocity). It snaps if the error gets large, and corrections are paused briefly after the guest's own hit.
- **Remote paddle**: rendered about 70 ms in the past from a small buffer and interpolated, which hides jitter.
- **Rates**: rendering uses `requestAnimationFrame`; physics uses a fixed 1/120 s step; networking runs on its own timer
  at `NET_RATE` (default 20/s). Packets are sent only when something changed, with a 300 ms heartbeat.
  Each packet has a sequence number; older ones are dropped.
- **Layout** (`rooms/{code}`): `meta` (host, guest, speed), `presence`, `game` (status, score, rematch flags, written by the host),
  `h` (host packet), `g` (guest packet). Each client listens only to its opponent's packet node plus `meta`, `presence` and `game`.
- **Matchmaking** (Firebase mode): Quick match reads a small `queue` once, joins the oldest waiting room, or opens one and waits. A seat is claimed with a
  rule-guarded write to `meta/guest`, so a room can never hold more than two players. If two players open rooms at the same moment,
  the newer one joins the older one.
- **Disconnects**: `onDisconnect` flips presence to false. The match pauses for 20 s (`GRACE_MS`) while the opponent is away; if they
  return it continues, otherwise the remaining player wins by forfeit. Reloading the page offers **Resume match**.
- **Cleanup**: a waiting room is deleted by `onDisconnect`; leaving a match deletes the room when the opponent is already gone.
  If both players crash mid-match, a tiny room node can remain. Delete old `rooms` children occasionally (or add a scheduled cleanup later).

Timing adapts to the measured connection: round-trip time and jitter come from the game packets themselves (no extra traffic) and set the smoothing delay, the puck look-ahead and the correction lock every 0.5 s. Use `?adapt=0` to switch that off and use the fixed values from `js/config.js`. Firebase is forced onto WebSockets (no slow long-polling fallback); if your network blocks them, add `?ws=0`.

Tuning lives in `js/config.js`. Known limits: the host's tab must stay in the foreground (browsers pause background tabs),
and Realtime Database rules cannot rate-limit writes, so a determined cheater could still spam their own room.

## 4. Testing

Open two separate sessions (a normal window plus a private window, or two different browsers) so each gets its own anonymous user.

| Check | How |
| --- | --- |
| Join and sync | A: Create private room. B: enter the code. Both paddles and the puck should move together. |
| Quick match | Press Quick match in both windows. They pair up; a third window waits alone. |
| Capacity | A third window entering the same code gets "That room is already full." |
| Control isolation | Each window moves only its own (blue, bottom) paddle. Rules also block writing the other player's node. |
| Single goal | Score a goal: the counter goes up by exactly 1 on both screens, then a countdown. |
| Disconnect | Close B's tab: A sees a banner, then wins by forfeit after 20 s. Reload B within 20 s and press Resume match. |
| Offline | Browser dev tools > Network > Offline for 5 s, then back online: the banner clears and play continues. |
| Ping | During an online match the pill at the top shows the live round-trip time (green under 80 ms, yellow under 150 ms, red above). Add `?debug=1` to also see jitter, smoothing delay and correction lock. |
| Latency | Add URL params to either window: `?lag=150` (inbound delay ms), `?loss=5` (inbound packet loss %), `?rate=30` (send rate). |
| Write volume | Firebase console > Realtime Database > Usage. Expect roughly 20 small writes per second per player while the puck moves, near zero while idle. |
| Memory | Dev tools > Performance monitor while playing several rematches: heap and listener counts should stay flat. |

## 5. Project layout

```
index.html  firebase.json  database.rules.json  README.md
css/    style.css  game.css  responsive.css
js/     app.js  config.js  firebase.js  multiplayer.js  matchmaking.js
        game.js  physics.js  renderer.js  controls.js  audio.js  ui.js
assets/ images/favicon.svg  sounds/ (sound effects are synthesized, so it is empty)
```
