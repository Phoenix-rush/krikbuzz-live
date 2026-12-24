# Krikbuzz architecture

## Current build

```mermaid
flowchart TD
  A[React web client] -->|Initial state & HTTP backup| B{HTTP / WS}
  A <-->|/ws?matchId=demo&since=seq&fans=1| W[Realtime WS hub]
  B -->|Public| C[Health, clock, fixtures, score, balls, leaderboard & chat]
  B -->|Credentials| D[Validate input and hash password]
  B -->|Bearer| E[Verify token and load current user]
  E -->|Fan or admin| F[Account, over predictions & fan chat]
  E -->|Admin only| G[Admin overview and manual simulate]
  S[Demo simulator loop] -->|Conditional lock + tx| H[(PostgreSQL)]
  F -->|Predict tx & moderated chat| H
  S -->|notifyCommitted + fan events| W
  F -->|chat & leaderboard events| W
  W -->|500 ms reconcile & replay| H
  C --> H
  D --> H
  E --> H
  G --> H
```

One Node service serves static assets, JSON routes, and `/ws` WebSocket upgrades on the same origin. During development Vite proxies `/api/` and `/ws` (`ws: true`). Clients initialize from `GET /api/matches/:id/score`, `predictions`, `leaderboard`, and `chat`, then stay synced over `/ws?matchId=demo&since=seq&fans=1` with zero periodic polling while healthy, falling back to `GET /api/matches/:id/balls?since=seq` plus snapshot re-syncs (`/chat` merged by message ID and `/leaderboard`) on reconnect. See [docs/REALTIME.md](docs/REALTIME.md) for the delivery contract and [docs/FANS.md](docs/FANS.md) for the prediction/chat contract.

| Table | Identity | Invariants |
| --- | --- | --- |
| User | UUID | Normalized email is unique. Only the hash is persisted. The database defaults role to fan. |
| Match | Text ID | The migration creates `demo` once. `oversPerSide > 0`. Holds `seq`, `lastBallAt`, and the latest JSON `score` snapshot. |
| Ball | `(matchId, seq)` | Positive `seq`, `game`, `innings` (`1` or `2`), and `over`. Stores the immutable delivery `payload` JSON and timestamp. |
| Prediction | UUID (`(matchId, game, innings, over, userId)`) | Unique per user per over; locked inside the same `Match` lock check before the over's first ball; settled once at over completion (`10`/`3`/`0` points) or voided if unplayed. |
| ChatMessage | Serial `Int` ID | Match-scoped fan message (`<= 280` chars); inserted only after moderation passes (`local` or `gemini`), with rejected messages never persisted. |

The two fictional rosters live in `shared/squads.ts` so both the live scoreboard and Playing XI panels share player order cleanly while keeping statistics derived solely from persisted `Ball` and `Match.score` records.

## Decisions and limits

- **Transactional delivery log and snapshots:** `appendBall` runs in a PostgreSQL `ReadCommitted` transaction. A conditional `updateMany` on `Match` (`seq + 1` and `lastBallAt` cadence gate for automatic ticks) serializes competing writers on the same match row, inserts the `Ball` row, and updates `Match.score` with the new JSON snapshot atomically. Any insert failure rolls back `Match.seq`, `lastBallAt`, and `score`.
- **Event `seq` vs. legal balls:** Every delivery event (including wides and no-balls) increments `seq` monotonically across innings and looping games. Only legal deliveries advance `legalBalls` and `overs`. Simulated rules cover single-run `Wd`/`Nb`, bowled wickets (`W`), `freeHit` carryover (suppressing bowled wickets), home batting first, and standing ties.
- **Snapshot consistency and streaming catch-up:** `readScore` reads `Match.seq`/`Match.score` and bounds `Ball` queries with `seq <= m.seq` so a concurrent write cannot leak into an older snapshot. `replay` streams batches of 500 contiguous rows from `since` through the snapshot upper bound so long matches do not load full history into memory.
- **WebSocket live delivery and recovery (`server/committed.ts`, `server/realtime.ts`):** After `appendBall` commits a non-null event, `notifyCommitted` pushes the serialized frame to the active match `Room` (128-entry recent cache). A 500 ms room reconciliation check detects missed notifications or out-of-process commits. Each connected peer uses one serialized writer (`pump`) sending strictly `cursor + 1`, streaming 500-row batches from PostgreSQL on cache misses, pinging every 15 seconds, and pausing slow sockets above 256 KiB queued buffer.
- **Client realtime state machine (`web/useLiveMatch.ts`, `web/LiveScore.tsx`, `web/FanZone.tsx`):** `useLiveMatch` opens one subscription per mounted match, verifies every incoming `BallEvent` locally with `advance()`, uses reconnect snapshots strictly as a replay boundary without jumping the cursor, preserves the last score when offline, suppresses animations on historical catch-up deliveries, enforces a 6.5-second watchdog plus HTTP `/balls` backup after repeated failures, and shares `fans=1` chat/leaderboard frames (`web/fanChannel.ts`) cleanly on the same socket.
- **Auth, predictions & moderation:** PostgreSQL resolves simultaneous signups via the unique index on `User.email`. Passwords use async Node `scrypt`. Signed `HS256` JWTs last two hours; protected routes re-read the user row on each request so role changes apply immediately. Predictions acquire the match row lock before the target over's first delivery (`nextWindow` inside `lockPick`) and settle transactionally inside `appendBall` when the over ends or the innings finishes early. Fan chat enforces a PostgreSQL per-user advisory-locked 5-in-10s rate limit (`pg_advisory_xact_lock` + `clock_timestamp()`) and screens messages locally (`localBlock`) before optionally calling `gemini-3.1-flash-lite` (1.8 s timeout, 8/min ceiling, 30 s error cooldown) with local fallback during outages. Auth endpoints additionally apply an in-memory per-process rate limiter.
- **Pending milestones:** AI commentary/Q&A and multi-replica Redis pub/sub remain future work and are not implemented in this build.

## Next design decisions to validate

1. Over predictions (`Prediction`) lock against the same `Match` row that records the first delivery of an over (including an illegal first delivery) and settle once per over inside the delivery transaction. Concurrent lock/submit races are tested in `tests/fans.test.ts`.
2. Generate AI commentary asynchronously and attach it to a delivery ID. Answer numeric questions from database aggregates. Validate facts before showing an answer, and decline unsupported requests. Never use model output to derive the score (pending M6).
3. For multi-replica scaling, add a shared publish channel (such as Redis pub/sub) while keeping a single authoritative simulator writer and PostgreSQL as the replay source. Measure socket capacity and backpressure under multi-instance load before deploying replicas.

The current Day 4 build implements persistent over predictions, live leaderboard settlement, and moderated fan chat; AI commentary/Q&A and multi-replica Redis pub/sub remain future work.

## Prediction and chat data flow

[Fan features](docs/FANS.md) describes the prediction transaction, data model, fan events, rate limit and moderation fallback.
