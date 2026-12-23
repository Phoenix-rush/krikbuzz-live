# Krikbuzz architecture

## Current build

```mermaid
flowchart TD
  A[React web client] -->|Initial score & HTTP backup| B{HTTP / WS}
  A <-->|/ws?matchId=demo&since=seq| W[Realtime WS hub]
  B -->|Public| C[Health, clock, fixtures, score & balls]
  B -->|Credentials| D[Validate input and hash password]
  B -->|Bearer| E[Verify token and load current user]
  E -->|Fan or admin| F[Account]
  E -->|Admin only| G[Admin overview and manual simulate]
  S[Demo simulator loop] -->|Conditional lock + tx| H[(PostgreSQL)]
  S -->|notifyCommitted| W
  W -->|500 ms reconcile & replay| H
  C --> H
  D --> H
  E --> H
  G --> H
```

One Node service serves static assets, JSON routes, and `/ws` WebSocket upgrades on the same origin. During development Vite proxies `/api/` and `/ws` (`ws: true`). Clients initialize from `GET /api/matches/:id/score`, then stay synced over `/ws?matchId=demo&since=seq` with zero periodic score polling while healthy, falling back to `GET /api/matches/:id/balls?since=seq` between retries if upgrades fail. See [docs/REALTIME.md](docs/REALTIME.md) for the full delivery and recovery contract.

| Table | Identity | Invariants |
| --- | --- | --- |
| User | UUID | Normalized email is unique. Only the hash is persisted. The database defaults role to fan. |
| Match | Text ID | The migration creates `demo` once. `oversPerSide > 0`. Holds `seq`, `lastBallAt`, and the latest JSON `score` snapshot. |
| Ball | `(matchId, seq)` | Positive `seq`, `game`, `innings` (`1` or `2`), and `over`. Stores the immutable delivery `payload` JSON and timestamp. |

The two fictional rosters live in `shared/squads.ts` so both the live scoreboard and Playing XI panels share player order cleanly while keeping statistics derived solely from persisted `Ball` and `Match.score` records.

## Decisions and limits

- **Transactional delivery log and snapshots:** `appendBall` runs in a PostgreSQL `ReadCommitted` transaction. A conditional `updateMany` on `Match` (`seq + 1` and `lastBallAt` cadence gate for automatic ticks) serializes competing writers on the same match row, inserts the `Ball` row, and updates `Match.score` with the new JSON snapshot atomically. Any insert failure rolls back `Match.seq`, `lastBallAt`, and `score`.
- **Event `seq` vs. legal balls:** Every delivery event (including wides and no-balls) increments `seq` monotonically across innings and looping games. Only legal deliveries advance `legalBalls` and `overs`. Simulated rules cover single-run `Wd`/`Nb`, bowled wickets (`W`), `freeHit` carryover (suppressing bowled wickets), home batting first, and standing ties.
- **Snapshot consistency and streaming catch-up:** `readScore` reads `Match.seq`/`Match.score` and bounds `Ball` queries with `seq <= m.seq` so a concurrent write cannot leak into an older snapshot. `replay` streams batches of 500 contiguous rows from `since` through the snapshot upper bound so long matches do not load full history into memory.
- **WebSocket live delivery and recovery (`server/committed.ts`, `server/realtime.ts`):** After `appendBall` commits a non-null event, `notifyCommitted` pushes the serialized frame to the active match `Room` (128-entry recent cache). A 500 ms room reconciliation check detects missed notifications or out-of-process commits. Each connected peer uses one serialized writer (`pump`) sending strictly `cursor + 1`, streaming 500-row batches from PostgreSQL on cache misses, pinging every 15 seconds, and pausing slow sockets above 256 KiB queued buffer.
- **Client realtime state machine (`web/useLiveMatch.ts`, `web/LiveScore.tsx`):** `useLiveMatch` opens one subscription per mounted match, verifies every incoming `BallEvent` locally with `advance()`, uses reconnect snapshots strictly as a replay boundary without jumping the cursor, preserves the last score when offline, suppresses animations on historical catch-up deliveries, and enforces a 6.5-second watchdog plus HTTP `/balls` backup after repeated failures.
- **Auth & rate limiting:** PostgreSQL resolves simultaneous signups via the unique index on `User.email`. Passwords use async Node `scrypt`. Signed `HS256` JWTs last two hours; protected routes re-read the user row on each request so role changes apply immediately. The in-memory rate limiter is per-process.
- **Pending milestones:** Over predictions, fan chat, AI commentary/Q&A, and multi-replica Redis pub/sub remain future work and are not implemented in this build.

## Next design decisions to validate

1. Lock predictions against the same match state that records the first delivery of an over, including an illegal first delivery. Settle each over once. Test the boundary race with concurrent requests.
2. Generate commentary asynchronously and attach it to a delivery ID. Answer numeric questions from database aggregates. Validate facts before showing an answer, and decline unsupported requests. Never use model output to derive the score.
3. For multi-replica scaling, add a shared publish channel (such as Redis pub/sub) while keeping a single authoritative simulator writer and PostgreSQL as the replay source. Measure socket capacity and backpressure under multi-instance load before deploying replicas.

These are plans for upcoming milestones. The current Day 3 build contains no prediction locking, fan chat, AI model calls, or multi-replica Redis pub/sub.
