// All tunables live here. NET_RATE, lag and loss can also be set from the URL: ?rate=25&lag=150&loss=5
export const CONFIG = {
  W: 400, H: 700, GOAL_W: 150, PUCK_R: 17, PADDLE_R: 30,
  WIN_SCORE: 7,
  STEP: 1 / 120,                 // fixed physics step (s)
  MAX_PUCK_SPEED: 1500,          // units/s, multiplied by the speed setting
  MAX_PADDLE_SPEED: 3200,
  FRICTION: 0.35,                // puck velocity decay per second (exponential)
  WALL_BOUNCE: 0.94,
  PADDLE_BOUNCE: 0.55,
  SPEEDS: { slow: 0.8, normal: 1, fast: 1.25 },
  AI: { easy: 340, medium: 520, hard: 760 },
  COUNTDOWN_FIRST: 3, COUNTDOWN_AFTER_GOAL: 2, GOAL_PAUSE: 1.3,
  // Networking
  NET_RATE: 20,                  // packets per second per client (target 15-25)
  HEARTBEAT_MS: 300,             // resend an unchanged state at most this often
  INTERP_DELAY_MS: 70,           // remote paddle render delay (about 1.5 packets)
  PUCK_BLEND: 12,                // guest puck correction speed (1/s)
  PUCK_SNAP_DIST: 70,            // snap instead of blend above this error
  LATENCY_COMP_S: 0.05,          // one-way latency guess for puck extrapolation
  HIT_LOCK_MS: 200,              // guest ignores corrections briefly after hitting the puck
  GRACE_MS: 20000,               // how long to wait for a disconnected opponent
  QUEUE_TTL_MS: 45000, QUEUE_REFRESH_MS: 15000,
};
