# Predictions, standings and fan chat

The browser uses the same match ID, signed-in identity and native socket as the scoreboard. Spectators can read chat and standings without an account. Writing requires a valid bearer token. The server always reads the user ID from the authenticated session.

## Match API

All paths below start at `/api/matches/:id`. The example match ID is `demo`.

| Method and suffix | Request or response | Access |
| --- | --- | --- |
| POST `/predictions` | `{"innings":1,"over":7,"bucket":"6-10"}` → 201 with `prediction` | Signed in |
| GET `/predictions` | Latest five personal `predictions`, including closed and void picks | Signed in |
| GET `/leaderboard` | `seq` and up to 100 `leaderboard` rows with rank, userId, name, points and predictions | Public |
| POST `/chat` | `{"text":"What a catch!"}` → 201 with `message` | Signed in |
| GET `/chat` | Latest 50 `messages` in ascending ID order and configured `moderation` mode | Public |

Invalid input returns 400. Missing authentication returns 401 for protected routes. Unknown matches return 404. Picks that are duplicates, late, too early or for a stale game return 409. Blocked messages return 422. Sending more than five accepted messages in ten seconds returns 429 with `Retry-After` in seconds. Chat accepts a single line up to 280 UTF-16 code units, trims whitespace and rejects invisible-only content. Text is rendered as plain React text.

## When a pick counts

The API numbers overs from one. While over 6 is playing, pick over 7. The window stays open until the first **delivery** of over 7. A wide or no-ball closes it even if the legal-ball count stays unchanged. A signed-in fan can pick only once. The server accepts just `0-5`, `6-10` or `11+`. The UI also sends an optional `X-Match-Game` header so a stale tab cannot submit to a later demo game.

The first over is available before the first delivery. During the last over of the first innings, fans can pick the first over of the chase. During the last over of the chase the next window opens on the result. Every new demo game gets its own prediction keys. The leaderboard accumulates points across all games of the same match ID.

A pick and a delivery take the same PostgreSQL match-row lock. Under READ COMMITTED the request re-reads the latest committed delivery after taking that lock. A unique constraint on `(matchId, game, innings, over, userId)` protects against double submissions. The database also constrains buckets and points.

The final delivery, updated score and prediction settlement commit together. The indexed over query sums all runs including extras. An exact pick earns 10 points, an adjacent bucket earns 3, and the other bucket earns 0. If a chase or all-out ends midway, the played over earns points on its actual runs. A predicted over that never starts is void. The server updates only unsettled rows, avoiding duplicate points on retries. Standings use total points and share ranks on ties. User ID provides a stable order within each tie.

## One socket per viewer

The original `/ws?matchId=demo&since=42` sends only ordered ball frames. The React app adds `&fans=1` to opt into two more frame types.

- `chat` carries a committed message for this match.
- `leaderboard` carries standings and the settlement sequence. Only balls advance the replay cursor.

The room sends the ball before starting the asynchronous ranking query. A reconnect merges recent chat by ID and refreshes standings and private picks. Over boundaries also refresh the signed-in fan's results. Older leaderboard snapshots cannot replace newer ones. A blocked or offline socket uses periodic REST recovery. Ball replay remains durable in PostgreSQL. The latest 50 messages form the chat recovery window.

## Moderation and rate limiting

The local classifier scores words and adjacent pairs against small synthetic examples. Normalisation and explicit abuse rules complement it. Ordinary cricket criticism, praise and Hinglish have regression tests. The model can still miss abuse or reject an innocent phrase.

The default is `KB_MODERATION=local`. For Gemini, set `KB_MODERATION=gemini` and `GEMINI_API_KEY` in the server environment. Use an existing project with billing disabled to meet the zero-spend goal. The request uses `gemini-3.1-flash-lite`. Only screened message text is sent, with common phone numbers, URLs and email addresses redacted on a best-effort basis. Keep personal information out of chat. The app sends no profile fields, session tokens or match history to the model. Account keys stay outside source control and the Vite client.

The server calls Gemini after local screening. It accepts only ALLOW or BLOCK and treats provider safety refusals as blocks. It uses a 1.8-second timeout, a local ceiling of eight starts per minute per process, and a 30-second cooldown after provider errors. Missing credentials, invalid replies, timeout, exhausted quota and cooldown all leave local screening active. The configured mode shown by the chat is not proof of an individual model call.

The server checks the rolling ten-second window under a per-user transaction advisory lock and uses the PostgreSQL clock. Parallel tabs share one allowance across matches. Moderation runs before this short transaction, so inference holds no lock. Only accepted messages consume slots. A failed moderation verdict never enters storage or fan-out.

## Operation and limits

The additive migration `202612240001_fans` creates Prediction and ChatMessage, each linked to the existing User and Match rows. The client database connections request UTC to avoid shifting timestamps when a PostgreSQL host uses a local time zone. Display times follow the browser locale.

Run `npm run db:prepare` for a local database, then `npm run check`. The tests use disposable PostgreSQL schemas and fake remote responses. The mixed test opens 50 opted-in viewers, a ball-only viewer and a separate match. It checks 350 deliveries alongside concurrent picks and messages. For a single synthetic remote moderation check, run `node --import tsx scripts/check-moderation.mjs` with the private server configuration. A fallback verdict fails this live check.

Fan event delivery assumes one API process. A second instance needs cross-instance fan events, for example Redis pub/sub, plus snapshot recovery. At higher traffic, benchmark contention on the match row and replace repeated ranking aggregation with a transactionally maintained standings table if necessary. No Redis or additional paid service is required for this release.
