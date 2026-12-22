# Krikbuzz architecture

## Current build

```mermaid
flowchart TD
  A[React web client] -->|Poll score and replay| B{Request}
  B -->|Public| C[Health, fixtures, score and balls]
  B -->|Credentials| D[Validate input and hash password]
  B -->|Bearer| E[Verify token and load current user]
  E -->|Fan or admin| F[Account]
  E -->|Admin only| G[Admin overview and manual simulate]
  S[Demo simulator loop] -->|Conditional lock + tx| H[(PostgreSQL)]
  C --> H
  D --> H
  E --> H
  G --> H
```

One Node service serves static assets and JSON. During development Vite proxies `/api/` and `/ws`. The same origin will later carry `/ws` for WebSocket live delivery; currently the client polls `GET /api/matches/:id/score` every second and supports cursor replay via `GET /api/matches/:id/balls?since=seq`.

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
- **Client polling & UI isolation:** `LiveScore` polls `/api/matches/demo/score` once per second, suppresses re-renders when `seq` has not advanced, animates only newly observed `4`/`6`/`W`/`Nb`/`Wd` deliveries (never on initial mount or reload, respecting `prefers-reduced-motion`), and exposes offline/stalled retry states.
- **Auth & rate limiting:** PostgreSQL resolves simultaneous signups via the unique index on `User.email`. Passwords use async Node `scrypt`. Signed `HS256` JWTs last two hours; protected routes re-read the user row on each request so role changes apply immediately. The in-memory rate limiter is per-process.
- **Pending milestones:** WebSocket (`/ws`) push delivery, over predictions, fan chat, and AI commentary/Q&A remain future work and are not implemented in this build.

## Next design decisions to validate

1. Keep the external match ID demo and a monotonic delivery sequence across looping games. Use a separate game ID, innings and over for prediction identity. Count wides and no-balls as events, with no increase to the legal ball counter.
2. Use one transaction for a delivery and its scoreboard update. Serialize competing writers on the match row. Publish after commit. A durable outbox or gap repair must handle a process failure between commit and publish.
3. For reconnect, start buffering new events, then read the committed high-water sequence. Replay all events after the cursor up to that boundary in order. Drain newer buffered events once each. Detect gaps and repair them from the database. Bound slow-client queues.
4. Lock predictions against the same match state that records the first delivery of an over, including an illegal first delivery. Settle each over once. Test the boundary race with concurrent requests.
5. Generate commentary asynchronously and attach it to a delivery ID. Answer numeric questions from database aggregates. Validate facts before showing an answer, and decline unsupported requests. Never use model output to derive the score.
6. At scale, measure fan-out bandwidth, open sockets, event-loop delay and slow-client backlogs before identifying the first bottleneck. Test a shared publish channel between replicas while keeping a single authoritative writer. The database remains the replay source.

These are plans. The first build contains no WebSocket server, ball generator, model calls or performance measurements.
