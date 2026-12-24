# Match commentary, questions and alerts

## Try the demo

Open the live match without signing in. Read the three latest lines or expand to 24. Ask “Who is the top scorer?” and compare the game and sequence below the reply to the scorecard. Ask “Who will win tomorrow?” to check the refusal. Open **Innings highlights** to see the latest completed innings.

For predictions, fan chat and alerts, create a fan account with **Fan account → Sign up**. Use two independent sessions to see a chat arrive. No shared production admin password is published. Use the project's local promotion command only with a disposable development account to test admin simulation.

## Data flow

```mermaid
flowchart TD
  G[Gemini] --> V[Validate phrase choices]
  V --> L[Cached language plan]
  L --> B[Append delivery]
  B --> D[(PostgreSQL)]
  D --> C[Committed event]
  C --> H[Primary WS hub]
  C --> R[Private Redis]
  R --> S[Second WS hub]
  C --> A[Recap and push jobs]
  D --> Q[Read game through seq]
  Q --> F[Compute answer choices]
  F --> T[Select verified answer]
  G --> T
```

A score snapshot fixes the game and last committed sequence. Only balls from that game at or below that sequence can answer a question. The database remains authoritative across process restarts and broker outages. The UI listens to the existing match channel, so the studio does not open another socket. New games keep increasing the sequence.

### Endpoints

All paths below follow `/api/matches/:id`. Existing authentication, chat, leaderboard, prediction, simulator and WebSocket contracts are unchanged.

| Request | Response and behaviour |
| --- | --- |
| POST `/ask` with `{"question":"Who is the top scorer?"}` | Returns `answer` plus seq, game, innings, engine, topic and supported. Public. A refusal is HTTP 200 with supported false. Invalid bodies return 400. A missing match returns 404. Limit of 30 questions per IP per minute. |
| GET `/score` and GET `/balls?since=42` | Each delivered ball includes commentary and commentarySource. These fields also travel on the ordinary ball frame at `/ws?matchId=demo&since=42`. |
| GET `/recap` | Returns `recaps` with at most two completed innings, newest first. Each contains a title, three highlights and source metadata. |
| GET `/alerts` | Browser application public key or null. The private key remains on the server. |
| POST `/alerts` | Signed-in fan sends endpoint and keys containing p256dh and auth from a browser PushSubscription. Returns 201 on success. |
| DELETE `/alerts` | Signed-in fan removes their endpoint with `{"endpoint":"…"}`. |

### How the AI works

- A language job asks Gemini to compose short cricket lines from outcome-specific openings and score transitions. It validates every pairing against that outcome, compiles the result into a small table and caches it in **MatchLanguage**. Every new **Ball** gets a line from its actual outcome, players and score before storage. A local grammar fills in immediately if the plan is unavailable. Older records receive a display line on read, preserving the original rows. This design reuses model work across fans and deliveries. It does not call an external model once per ball.
- Questions use a supported vocabulary and fixed computations. The top scorer defaults to the current innings. Add “in this match” for both sides of the current game. Ties include every leader. “Last over” means the latest completed over. Try “What is the target?”, “How many sixes?”, “Who took the most wickets?”, “Score kya hai?” and “Who is on strike?”. Player questions work with full names. Some phrasings, historical games, off-field facts and forecasts are unsupported. Gemini selects an index into server-computed answers. The server renders only its own numbers. Unsupported questions never reach the model.
- A committed innings end triggers a background job. Gemini ranks three distinct highlights from six verified facts. Invalid selections use a deterministic shortlist. **MatchRecap** is keyed by match, game and innings. The most recently completed demo innings is checked again on restart. Older missed jobs are not backfilled indefinitely.
- A provider timeout, invalid response or exhausted budget triggers local output. The UI identifies the source of the latest line, answer and recap. Supported question text may go to Gemini. The voice button uses the browser's speech service, sets editable text and waits for Send. Typed input remains available. No audio is uploaded by this app.
- New AI calls share per-process limits of 4 per minute and 64 in a rolling day by default. Override with `KB_AI_RPM` and `KB_AI_DAILY`. This in-memory limit resets on process restart. Chat moderation has a separate limiter. These limits do not measure a provider's quota or guarantee availability.

### Setup and checks

Use Node 24, PostgreSQL and the existing local setup. Run `npm ci`, `npm run db:prepare`, then `npm run check` in the repo root. The migration adds the three new tables. Tests create isolated schemas in the configured development database. Never point the test suite at a production database.

1. Configure the server in the ignored `.env` using `.env.example`. Reuse the existing private `GEMINI_API_KEY`. Set `KB_AI=gemini` and `KB_MODERATION=gemini` for model-backed use. Set both modes to `local` for offline development. After building, `node scripts/check-studio.mjs` makes up to three synthetic model calls. It fails when the model is missing or the response falls back. Regular CI needs no API key.
2. For Web Push, run `node scripts/setup-alerts.mjs https://your-host.example/` with the actual public origin. Keep VAPID_SUBJECT, VAPID_PRIVATE_KEY and VAPID_PUBLIC_KEY together in the server environment and retain them across releases. Use a supported browser over HTTPS or localhost with the built app. Sign in and click **Wicket alerts** to opt in. Toggle again to opt out. Permission belongs to the device. Each wicket triggers a background send, and expired endpoints are removed on 404 or 410. Delivery is best effort and depends on the push service, device and permission. No notification is sent by replaying a ball.
3. Run `npm start` after building. Open the production build once online, wait for a delivery, then reload the root offline. The service worker saves a read-only public score, recent outcomes and local display time. No chat, credentials or authenticated API responses enter the worker cache. Reconnecting reopens the live match. The Vite dev server skips worker registration.
4. For Redis integration, run `docker compose -p krikbuzz-scale -f compose.redis.yaml up -d --wait`. Set `TEST_REDIS_URL=redis://127.0.0.1:6392` before `npm run check` to include the two-hub test. GitHub Actions supplies its own test broker. For a separate process test set `REDIS_URL` to the same local URL in two terminals and run `npm start` and `node dist/server/replica.js` respectively. Run `node scripts/check-pair.mjs` from a third terminal. It compares four deliveries on ports 4000 and 4001 and confirms the replica received Redis events. Stop these processes and run `docker compose -p krikbuzz-scale -f compose.redis.yaml stop` when done.

### Limits and trade-offs

The second process only serves WebSocket upgrades and internal readiness checks. Keep its port and Redis private. The primary handles all API requests, simulation, language refresh and push. A proxy can split only the exact /ws path between the two hubs. On broker loss the replica disconnects clients and rejects upgrades until connected again. Clients recover balls by sequence from PostgreSQL. Chat and standings refresh from their snapshots after reconnect. Redis Pub/Sub is transient. A second process on one machine increases fan-out capacity but leaves a single host failure domain.

For a much larger audience, measure socket memory, outgoing bytes per delivery, slow-client disconnects, reconnect bursts and database replay backlog. Keep the per-room cache bounded. Add independent hubs behind a load balancer, distribute read load, and move push and recap work to a durable job queue with idempotent consumers if delivery guarantees become necessary.

### Protecting model calls during unattended play

Every innings can finish in about four minutes in the accelerated demo. The server computes three highlights even when the model is unavailable. The default rolling limit of 64 attempted requests per process now reserves up to 32 for questions, 28 for selecting recap facts and 4 for reusable commentary plans. Recap attempts are spaced roughly 51 minutes apart at this limit. In between, the app publishes a three-item local recap immediately. The engine field identifies the source.

A smaller configured daily limit is split proportionally. Questions get half rounded up, the remaining automatic budget reserves one eighth rounded up for language plans and the rest goes to recaps. A zero limit disables these calls. All three categories share the existing per-minute and concurrency ceilings and provider cooldown. Failures count as attempts. The limits reset on process restart. The separate moderation client, diagnostic processes and provider account quotas are outside this counter. An available local slot does not guarantee provider capacity.

Run the five fake-clock tests with `npx vitest run tests/ai-budget.test.ts`. They use a stubbed provider and consume no live quota.
