# Live delivery and recovery

The scoreboard is public. Open the application once, fetch `GET /api/matches/demo/score` and keep the returned `seq` together with the state. Connect to `/ws?matchId=demo&since=<seq>` on the same host. Use WSS for a secure page. Each text frame is the stored JSON ball object, with a top-level `type` of `ball` and rising integer `seq`. Signed-in roles remain enforced on the HTTP write routes.

The default cursor is zero if omitted. A supplied cursor must be a nonnegative safe integer. Malformed parameters or an incorrect path cause HTTP 400 before the upgrade. An unknown match, a future cursor or a client data frame closes the read-only stream with code 1008. Ping and pong are protocol control frames.

## Event order

1. The existing PostgreSQL transaction appends the delivery and updates the match snapshot. The simulator and the admin endpoint both go through `appendBall`. A rollback or a skipped timer tick publishes nothing.
2. After commit, the in-process listener serializes the ball once for that room. A shared 128-entry cache covers the fast path. A recovery check reads one sequence per active room every 500 ms and fetches a missing tail if necessary. It can recover a lost notification or a commit by a different process. No recovery checks run against an empty room.
3. The room registers a viewer before reading the database head. Its target can grow while the query or replay is pending. Each socket has one writer that sends only `cursor + 1`. On a cache miss the writer streams the existing ordered database replay through a fixed upper bound in batches of up to 500. It rechecks the target after finishing. Later notifications can never interleave a second writer.
4. If a connection is lost after a send, the browser reconnects with the last sequence it successfully applied. The browser ignores repeats. A gap leaves the cursor unchanged and triggers recovery. This provides ordered, idempotent application of events across reconnects. TCP send completion alone cannot prove a browser applied a ball.

For example, a client at 42 reconnects when the head is 45. If 46 commits during replay, it receives 43, 44, 45, 46. The cursor continues through innings and game boundaries.

## Browser behaviour

The React hook initializes from a snapshot, then uses the shared pure scoring function on every verified ball. It checks the computed delivery against the server payload. A reconnect snapshot supplies the replay boundary only. It does not advance the existing cursor. The user keeps the last score during an outage. History applied during recovery does not trigger boundary or wicket animations.

Healthy connections make no recurring score requests. Offline detection, manual retry, a 6.5 s delivery watchdog for the always-live demo and jittered backoff handle interruptions. After repeated connection failures the browser can fetch ordered HTTP history between retries. A full page reload takes a fresh snapshot. The hook scopes callbacks to the active connection and clears timers and listeners when unmounted.

The server pings every 15 seconds. It terminates unresponsive sockets. A socket with more than 256 KiB queued pauses independently until it drains below 128 KiB. A sustained five-second stall forces a reconnect. A client requesting a long history pays for the full ordered replay. Normal clients start near the head.

## Operations and trade-offs

Start with a single continuously running Node process and persistent PostgreSQL. Keep the service and database close together. The local event listener and cache are process-local. Database reconciliation is a safety net. Redis pub/sub and two-instance validation remain separate work. Fan-out cost, open connections, and egress grow with viewers. Watch send buffers, event loop lag, disconnects, DB pool wait and replay duration. Keep generation and moderation off the delivery path.

## Verify on an instance you control

Run `npm run check:ws -- http://127.0.0.1:4000 20` from the repo. Replace the origin with your own HTTPS origin for deployment checks. Accepted sample size is 5 to 120 balls. The check connects 50 viewers and one separate reconnect probe. It starts timing after all sockets open, disconnects the probe after a live ball, misses at least three deliveries on purpose, then checks replay and subsequent live order. Every measured ball must match the persisted HTTP history for all viewers.

`GET /api/clock` returns the database epoch in milliseconds. The script samples it before and after the run to bound the client clock offset. The interval starts at `Ball.createdAt`, which is taken inside the write transaction before commit, and ends at the client message callback. The threshold uses the slowest delivery with clock uncertainty included. Timing includes database write work. This measures wire delivery to a Node client, not the browser's render time. Unstable clocks make the test inconclusive and cause failure. Record origin, sample count, p95, p99, maximum, clock uncertainty and reconnect results. Run the same check against the real public URL before submitting.
