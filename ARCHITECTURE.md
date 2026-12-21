# Krikbuzz architecture

## Current build

```mermaid
flowchart TD
  A[React web client] --> B{Request}
  B -->|Public| C[Health and fixtures]
  B -->|Credentials| D[Validate input and hash password]
  B -->|Bearer| E[Verify token and load current user]
  E -->|Fan or admin| F[Account]
  E -->|Admin only| G[Admin overview]
  C --> H[(PostgreSQL)]
  D --> H
  E --> H
  G --> H
```

One Node service serves static assets and JSON. During development Vite proxies /api. The same origin will later carry /ws. The server can accept a match connection without requiring signup.

| Table | Identity | Invariants |
| --- | --- | --- |
| User | UUID | Normalized email is unique. Only the hash is persisted. The database defaults role to fan. |
| Match | Text ID | The migration creates demo exactly once. Overs per side must be positive. |

The two fictional squads are currently display data. Move them to a shared canonical roster with stable player IDs before calculating player statistics. Ball history and player totals must come from persisted events.

## Decisions and limits

- PostgreSQL resolves simultaneous signups through the unique index. Both requests may pass input validation. Exactly one insert can win.
- Password verification uses asynchronous Node scrypt with a random salt and a versioned format. CPU and memory pressure still need monitoring. The current limiter counts requests per IP on one process. Multiple API replicas will need shared limits.
- A signed token identifies a user for two hours. The server reads the current account on protected actions so access changes apply immediately. This costs one indexed read. Public score viewing needs no identity lookup.
- A browser reload restores the token from session storage. Sign-out clears the tab's local token. An already copied token can still work until expiry, so the next hardening step would be server-side session revocation. Script injection is also a risk for browser-readable tokens.
- A protected admin overview is functional. The simulation route deliberately returns 501 to an authorized admin until there is a real delivery engine.

## Next design decisions to validate

1. Keep the external match ID demo and a monotonic delivery sequence across looping games. Use a separate game ID, innings and over for prediction identity. Count wides and no-balls as events, with no increase to the legal ball counter.
2. Use one transaction for a delivery and its scoreboard update. Serialize competing writers on the match row. Publish after commit. A durable outbox or gap repair must handle a process failure between commit and publish.
3. For reconnect, start buffering new events, then read the committed high-water sequence. Replay all events after the cursor up to that boundary in order. Drain newer buffered events once each. Detect gaps and repair them from the database. Bound slow-client queues.
4. Lock predictions against the same match state that records the first delivery of an over, including an illegal first delivery. Settle each over once. Test the boundary race with concurrent requests.
5. Generate commentary asynchronously and attach it to a delivery ID. Answer numeric questions from database aggregates. Validate facts before showing an answer, and decline unsupported requests. Never use model output to derive the score.
6. At scale, measure fan-out bandwidth, open sockets, event-loop delay and slow-client backlogs before identifying the first bottleneck. Test a shared publish channel between replicas while keeping a single authoritative writer. The database remains the replay source.

These are plans. The first build contains no WebSocket server, ball generator, model calls or performance measurements.
