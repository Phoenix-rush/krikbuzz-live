# Krikbuzz Live

A mobile-first cricket match centre. The current build runs a continuous fictional T20 demo fixture with a PostgreSQL-backed transactional delivery log, WebSocket live delivery (`/ws`) with optional Redis Pub/Sub multi-hub fan-out and HTTP backup replay, grounded AI ball commentary, Ask the Match (text + browser voice), 3-highlight innings recaps, opt-in Web Push wicket alerts, an offline PWA saved scorecard, over predictions with automatic settlement and a live leaderboard, moderated fan chat, fan accounts, and server-enforced roles. See [docs/REALTIME.md](docs/REALTIME.md) for streaming and recovery, [docs/FANS.md](docs/FANS.md) for predictions and chat, and [docs/STUDIO.md](docs/STUDIO.md) for match intelligence, offline PWA, Web Push, and two-instance scaling.

## Run locally

Use Node.js 24, npm and Docker Compose v2. Run from the folder containing this README. Start Docker Desktop if needed.

```sh
npm ci
npm run local
npm run check
npm run dev
```

Open [the web client](http://127.0.0.1:5173). The API listens on port 4000. Vite proxies requests during development. Press Ctrl+C to stop development servers. Run `npm run db:down` to stop the local database while preserving data. On the next run, use `npm run db:up` and `npm run dev`.

- `npm run local` writes a private .env once, starts PostgreSQL 17 on loopback port 54329, generates Prisma Client and applies committed migrations. Existing .env files are left alone.
- Keep .env with its matching database volume. If credentials disagree, restore the original local values or point at a new development database. Do not reset a volume containing useful data.
- `npm run check` generates the client, type-checks, builds and runs integration tests. Tests create and remove a unique schema with their own users. Set TEST_DATABASE_URL to choose a separate local test database. Use a role with CREATE SCHEMA on the test database. Keep tests away from production.
- If the local port is occupied, check which project owns it before changing anything. Set PORT in .env to change the API port. The app and Vite proxy read that value at startup.

### Without Docker

Use a dedicated local PostgreSQL 17 database. Run `npm ci` and `npm run setup`. Replace DATABASE_URL in the generated .env with its connection string. Set DIRECT_URL for migrations if a connection pooler is in use. Then run `npm run db:prepare`, `npm run check`, and `npm run dev`. No hosted service or AI key is needed for this milestone.

## Try it

1. Open the page signed out. Switch between the two teams and check the eleven players on each side.
2. Select **Fan account** and **Sign up**. Use a fresh test email you control and a unique password of 8–128 characters. Refresh the tab, sign out and sign back in.
3. To exercise admin access locally, create a second account you control. Run `npm run admin:promote -- <its-email>` from a trusted terminal on the intended development database. Replace the entire placeholder. Reload the page to see the new role. The promotion script requires database access and grants privileges by email, so verify account ownership first.
4. The public demo needs no test login. No admin credential is shipped. Before judging, document the final fan test flow and any expressly designated isolated demo login. Never put a production password or signing key in the repository.

## Routes today

| Method and path | Access | Result |
| --- | --- | --- |
| GET /api/health | Public | 200 with exactly `{"status":"ok"}` |
| GET /api/ready | Public | 200 if the database answers, otherwise 503 |
| GET /api/clock | Public | `{epochMs}` from PostgreSQL `clock_timestamp()` for latency calibration |
| GET /ws?matchId=demo&since=seq[&fans=1] | Public | Read-only WebSocket stream sending JSON `type: "ball"` frames in `seq` order, plus `type: "chat"` and `type: "leaderboard"` frames when `fans=1` |
| POST /api/auth/signup | Public | Send email, password and name. Returns 201 with token and user |
| POST /api/auth/login | Public | Send email and password. Returns 200 with token and user |
| GET /api/auth/me | Bearer | Current public user fields |
| GET /api/matches | Public | Object containing a matches array with id demo |
| GET /api/matches/:id/score | Public | Current `seq`, JSON scoreboard `state`, `lastBallAt`, and latest 24 deliveries (with `commentary` and `commentarySource`) |
| GET /api/matches/:id/balls?since=seq | Public | Ordered `balls` array containing every delivery after `since` (with `commentary` and `commentarySource`) |
| POST /api/matches/:id/ask | Public | Grounded Q&A (`question`, 1–240 chars, 30/min per IP) returning `{answer, seq, game, innings, engine, topic, supported}` (`supported: false` refusal on speculation) |
| GET /api/matches/:id/recap | Public | Up to 2 completed innings `recaps` (`{title, highlights[3], engine, seq}`) newest first |
| GET /api/matches/:id/alerts | Public | Returns `{publicKey}` VAPID key when Web Push is configured, or `null` |
| POST /api/matches/:id/alerts | Bearer | Registers `{endpoint, keys: {p256dh, auth}}` push subscription (allowlisted push hosts, max 6 devices/user) -> 201 |
| DELETE /api/matches/:id/alerts | Bearer | Unregisters caller's push subscription for `{endpoint}` -> 200 |
| GET /api/matches/:id/predictions | Bearer | Caller's latest five personal predictions (`predictions`) including pending, settled, and void entries |
| POST /api/matches/:id/predictions | Bearer | Lock a run-bucket prediction (`0-5`, `6-10`, `11+`) before the target over's first ball |
| GET /api/matches/:id/leaderboard | Public | `seq` and up to 100 ranked fan standings (`rank`, `userId`, `name`, `points`, `predictions`) |
| GET /api/matches/:id/chat | Public | Latest 50 chat messages in ascending ID order and active `moderation` mode (`gemini` or `local`) |
| POST /api/matches/:id/chat | Bearer | Moderated fan chat post (1–280 chars, 5-in-10s advisory-locked limit with `429 Retry-After`, `422` rejection on blocked speech) |
| GET /api/admin/overview | Admin | Counts of matches and users |
| POST /api/matches/:id/simulate | Admin | Appends and persists one simulated delivery (`401` anonymous, `403` fan, `200` admin) |

Send JSON and an `Authorization: Bearer <token>` header for protected calls. Authentication responses expose id, name, email and role. Unexpected signup fields are rejected. Account creation conflicts return 409.

## Simulated cricket rules (Day 2 subset)

- **Monotonic sequence vs. legal balls:** Every delivery event (including wides and no-balls) increments the match-wide monotonic `seq` across innings and looping games. Only legal deliveries advance `legalBalls` and the `overs` counter.
- **Outcomes and extras:** Supports `0`, `1`, `2`, `3`, `4`, `6`, `W`, `Wd`, and `Nb`. Wides and no-balls add a single extra run (`1`) and do not consume a legal ball; no-balls also arm a `freeHit` on the next delivery.
- **Wickets and free hits:** All wickets are bowled (`W`). On a free hit, a bowled outcome (`W`) resolves as `0` runs while still consuming the legal ball and clearing the free hit.
- **Innings and match flow:** The home side (`Ranchi Rockets`) bats first against fictional rosters (`shared/squads.ts`). An innings ends at 10 wickets, `oversPerSide` overs, or a completed chase. Ties stand as `Match tied`, and the next delivery after a completed game starts `game + 1` while `seq` continues monotonically.

## Production-shaped local check

Run `npm run build` then `npm start`. The server serves the compiled web app, API, and `/ws` endpoint at [one origin](http://127.0.0.1:4000). In a second terminal run `npm run smoke`, `node scripts/check-live.mjs`, and `npm run check:ws -- http://127.0.0.1:4000 30`. To test a deployed host you control, pass its HTTPS origin (`npm run smoke -- https://your-host.example`, `npm run check:ws -- https://your-host.example 30`). The scripts check the web shell, health, readiness, demo fixture, rejected unauthenticated simulation, advancing live deliveries, contiguous REST replay, 50-client WebSocket fan-out, and reconnect catch-up.

Measured local loopback sample (`http://127.0.0.1:4000`, 50 viewers × 30 balls = 1,500 observations, plus 1 reconnect probe missing 3 deliveries): `p50: 11.5 ms`, `p95: 13.5 ms`, `p99: 14.5 ms`, `max: 14.5 ms`, `clockUncertainty: 1.5 ms`, `conservativeMax: 16 ms`, with `0` gaps, `0` duplicates, `0` out-of-order deliveries, and `0` REST mismatches. Local loopback results do not represent public internet latency.

For a future deployment, use a long-running Node process, a durable PostgreSQL database and HTTPS (or use the included `Dockerfile`). Install the build dependencies with `npm ci`, run `npm run build`, run `npm run db:migrate` with direct database access once per release, and start with `npm start`. Set a fresh random JWT_SECRET of at least 43 characters on the host. Configure TRUST_PROXY_HOPS only for a verified proxy path. Confirm that the service accepts WebSocket upgrades on `/ws` and keeps proxy idle timeouts above the 15-second heartbeat before selecting the final host.

## Feature status

| Area | Current state |
| --- | --- |
| M1 | Fan signup, login, bearer identity, server-side admin permissions, tests |
| M2 | Transactional delivery log (`Ball`), persistent JSON scoreboard snapshots, looping `demo` simulator, REST catch-up (`?since=seq`), admin simulation |
| M3 | Native `/ws` WebSocket delivery, post-commit room broadcast, 500 ms DB reconciliation, ordered replay, client `useLiveMatch` hook with HTTP backup, 50-client load & reconnect test |
| M4–M5 | Transactional over predictions (`Prediction`) locked before the first ball, over-end settlement (`+10` exact / `+3` adjacent), live leaderboard, and moderated fan chat (`ChatMessage`, deterministic classifier or optional Gemini with local fallback, 5-in-10s rate limit) broadcast on `/ws?...&fans=1` |
| M6 | Grounded delivery commentary via cached Gemini grammar (`MatchLanguage`), Ask the Match Q&A (`/ask` topic chips, player/match aggregates, speculation refusal, browser voice input), and 3-highlight completed innings recaps (`MatchRecap`) |
| M7 | Responsive live scoreboard with delivery animations, 6-ball current over tracker, recent deliveries drawer, Playing XI status, Match Studio (commentary, Ask, highlights, alerts), FanZone (predictions, standings, chat), keyboard navigation, offline PWA scorecard (`/sw.js`, `/offline.html`), and reconnecting states |
| Engineering | Additive Prisma migrations (4 migrations), 80 automated tests across 9 files (including 16 `studio.test.ts` cases with real Redis and 5 `ai-budget.test.ts` rolling-quota tests), Docker image (`dist/server/replica.js`, `sw.js`), production build, `check-studio.mjs`, `check-pair.mjs`, `public-review.mjs`, smoke/live/WS/mixed checks, and Redis-backed CI workflow |
| Extras / G1–G2 | Dual-hub Redis Pub/Sub (`compose.redis.yaml`, `server/bridge.ts`, `server/replica.ts`) deployed and verified on ports 4000/4001, 3-highlight innings summaries (`G2`), opt-in VAPID Web Push wicket alerts, voice Q&A, offline PWA scorecard, and partitioned daily AI budget (`32` Q&A / `28` paced recap / `4` plan calls) |

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the design. Record meaningful AI assistance, decisions and checks in [AI-USAGE.md](AI-USAGE.md).

## Fan features

See [Predictions, standings and chat](docs/FANS.md) for the API, scoring rules, local setup, Gemini configuration and tests.

## Match centre

[AI features, alerts, offline mode and two-instance checks](docs/STUDIO.md) includes setup, endpoint contracts and limitations. Use the latest migrations. Run npm ci, npm run db:prepare and npm run check on a local database before starting.
