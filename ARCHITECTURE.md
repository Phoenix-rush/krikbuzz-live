# Krikbuzz architecture

## Current build

```mermaid
flowchart TD
  A[React + PWA Service Worker] -->|Initial state, REST & /ask| B{HTTP / WS}
  A <-->|/ws?matchId=demo&since=seq&fans=1| W[Primary WS hub]
  A <-->|/ws read-only hub| W2[Replica WS hub]
  B -->|Public| C[Health, clock, fixtures, score, balls, ask, recap, alerts, leaderboard & chat]
  B -->|Credentials| D[Validate input and hash password]
  B -->|Bearer| E[Verify token and load current user]
  E -->|Fan or admin| F[Account, over predictions, fan chat & wicket push opt-in]
  E -->|Admin only| G[Admin overview and manual simulate]
  S[Demo simulator loop] -->|Conditional lock + compiled line + tx| H[(PostgreSQL)]
  F -->|Predict tx, push sub & moderated chat| H
  S -->|notifyCommitted + studio jobs| W
  S -->|Web Push VAPID & recap job| GAI[Gemini API / local fallback]
  W <-->|Optional Redis Pub/Sub| R[(Redis)]
  R <--> W2
  W -->|500 ms reconcile & replay| H
  W2 -->|Replay miss fallback| H
  C --> H
  D --> H
  E --> H
  G --> H
```

The primary Node service serves static PWA assets (`/sw.js`, `/offline.html`, `/manifest.webmanifest`), JSON API routes, background AI/push jobs (`server/studio.ts`), and `/ws` WebSocket upgrades on the same origin. An optional second read-only hub (`server/replica.ts`, configured with `REDIS_URL`) shares committed `ball` and `chat` events over Redis Pub/Sub while keeping PostgreSQL authoritative for sequence replay, Q&A computation, and snapshots. During development Vite proxies `/api/` and `/ws` (`ws: true`). Clients initialize from REST snapshots (`score`, `predictions`, `leaderboard`, `chat`, `recap`, `alerts`), stay synced over `/ws?matchId=demo&since=seq&fans=1`, save read-only public score snapshots via `/sw.js`, and recover via HTTP `/balls` and `/api/ready` checks when disconnected. See [docs/REALTIME.md](docs/REALTIME.md), [docs/FANS.md](docs/FANS.md), and [docs/STUDIO.md](docs/STUDIO.md).

| Table | Identity | Invariants |
| --- | --- | --- |
| User | UUID | Normalized email is unique. Only the hash is persisted. The database defaults role to fan. |
| Match | Text ID | The migration creates `demo` once. `oversPerSide > 0`. Holds `seq`, `lastBallAt`, and the latest JSON `score` snapshot. |
| Ball | `(matchId, seq)` | Positive `seq`, `game`, `innings` (`1` or `2`), and `over`. Stores the immutable delivery `payload` JSON and timestamp. |
| Prediction | UUID (`(matchId, game, innings, over, userId)`) | Unique per user per over; locked inside the same `Match` lock check before the over's first ball; settled once at over completion (`10`/`3`/`0` points) or voided if unplayed. |
| ChatMessage | Serial `Int` ID | Match-scoped fan message (`<= 280` chars); inserted only after moderation passes (`local` or `gemini`), with rejected messages never persisted. |
| MatchRecap | `(matchId, game, innings)` | Stores completed-innings summary (`title`, 3 verified `highlights`, `seq`, `engine`) keyed cleanly to prevent duplicate work on restart. |
| MatchLanguage | Text ID (`commentary-v1`) | Cached validated `Outcome -> pairing[]` grammar sheet (`payload`) refreshed on startup and every 15 minutes (`< 12h` reuse). |
| WicketSubscription | UUID (`endpoint` unique) | Links a user and match to an allowlisted HTTPS Web Push endpoint (`p256dh`, `auth`), capped at 6 devices per user and auto-pruned on 404/410. |

The two fictional rosters live in `shared/squads.ts` so both the live scoreboard and Playing XI panels share player order cleanly while keeping statistics derived solely from persisted `Ball` and `Match.score` records.

## Decisions and limits

- **Transactional delivery log and snapshots:** `appendBall` runs in a PostgreSQL `ReadCommitted` transaction. A conditional `updateMany` on `Match` (`seq + 1` and `lastBallAt` cadence gate for automatic ticks) serializes competing writers on the same match row, inserts the `Ball` row, and updates `Match.score` with the new JSON snapshot atomically. Any insert failure rolls back `Match.seq`, `lastBallAt`, and `score`.
- **Event `seq` vs. legal balls:** Every delivery event (including wides and no-balls) increments `seq` monotonically across innings and looping games. Only legal deliveries advance `legalBalls` and `overs`. Simulated rules cover single-run `Wd`/`Nb`, bowled wickets (`W`), `freeHit` carryover (suppressing bowled wickets), home batting first, and standing ties.
- **Snapshot consistency and streaming catch-up:** `readScore` reads `Match.seq`/`Match.score` and bounds `Ball` queries with `seq <= m.seq` so a concurrent write cannot leak into an older snapshot. `replay` streams batches of 500 contiguous rows from `since` through the snapshot upper bound so long matches do not load full history into memory.
- **WebSocket live delivery and recovery (`server/committed.ts`, `server/realtime.ts`):** After `appendBall` commits a non-null event, `notifyCommitted` pushes the serialized frame to the active match `Room` (128-entry recent cache). A 500 ms room reconciliation check detects missed notifications or out-of-process commits. Each connected peer uses one serialized writer (`pump`) sending strictly `cursor + 1`, streaming 500-row batches from PostgreSQL on cache misses, pinging every 15 seconds, and pausing slow sockets above 256 KiB queued buffer.
- **Client realtime state machine (`web/useLiveMatch.ts`, `web/LiveScore.tsx`, `web/FanZone.tsx`):** `useLiveMatch` opens one subscription per mounted match, verifies every incoming `BallEvent` locally with `advance()`, uses reconnect snapshots strictly as a replay boundary without jumping the cursor, preserves the last score when offline, suppresses animations on historical catch-up deliveries, enforces a 6.5-second watchdog plus HTTP `/balls` backup after repeated failures, and shares `fans=1` chat/leaderboard frames (`web/fanChannel.ts`) cleanly on the same socket.
- **Auth, predictions & moderation:** PostgreSQL resolves simultaneous signups via the unique index on `User.email`. Passwords use async Node `scrypt`. Signed `HS256` JWTs last two hours; protected routes re-read the user row on each request so role changes apply immediately. Predictions acquire the match row lock before the target over's first delivery (`nextWindow` inside `lockPick`) and settle transactionally inside `appendBall` when the over ends or the innings finishes early. Fan chat enforces a PostgreSQL per-user advisory-locked 5-in-10s rate limit (`pg_advisory_xact_lock` + `clock_timestamp()`) and screens messages locally (`localBlock`) before optionally calling `gemini-3.1-flash-lite` (1.8 s timeout, 8/min ceiling, 30 s error cooldown) with local fallback during outages. Auth endpoints additionally apply an in-memory per-process rate limiter.
- **Match Studio intelligence & hallucination guard (`server/commentary.ts`, `server/match-ai.ts`, `server/gemini.ts`):** Delivery commentary compiles lines strictly from outcome-validated `clauses` + `endings` cached in `MatchLanguage`, never making per-ball LLM API calls. `POST /ask` derives candidate facts from `Ball` records up to the snapshot `seq`, declines ungrounded or speculative topics (`supported: false`), and asks Gemini only to select an index among server-computed answers (falling back locally if throttled or offline). `saveRecap` generates 3-highlight innings recaps in `MatchRecap` once per completed innings. `makeGenerator` partitions the default 64-call daily budget into 32 interactive question calls, 28 paced recap calls (~51 min apart), and 4 language plan refreshes while preserving the shared per-minute ceiling (`4/min`) so unattended innings recaps cannot exhaust fan Q&A quota.
- **PWA offline & Web Push (`web/public/sw.js`, `web/public/offline.js`, `server/wickets.ts`):** The production service worker caches only static offline assets and read-only `/saved-score` cards (`kb-score-v1`, skipping `/api/` and private data) and polls `/api/ready` to return live automatically. Signed-in fans can opt into VAPID Web Push alerts for live wicket events; notifications never fire during historical replay.
- **Multi-hub Redis distribution (`server/bridge.ts`, `server/replica.ts`):** When `REDIS_URL` is configured, committed `ball` and `chat` events publish over Redis (`krikbuzz:v1`, echo-guarded via `sender` UUID and `WeakSet`) to read-only WS hubs (`dist/server/replica.js`) which recompute local room leaderboard updates on over ends, refuse `/ws` upgrades (`503`) if Redis disconnects, and leave PostgreSQL as the single replay authority.

## Future scaling beyond single host

For multi-host horizontal scaling beyond the two-process single-VM layout, deploy multiple stateless API/WS nodes behind an L7 sticky/WS-capable load balancer, offload background recap and push fan-out to a durable idempotent job queue, add read replicas for aggregate `/ask` queries, and replace per-process auth rate limiting with a shared store.

## Prediction and chat data flow

[Fan features](docs/FANS.md) describes the prediction transaction, data model, fan events, rate limit and moderation fallback.

## Match intelligence and delivery

See [data flow and trade-offs](docs/STUDIO.md) for commentary, grounded answers, recaps, optional Redis distribution and background notifications.
