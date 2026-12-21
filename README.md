# Krikbuzz Live

A mobile-first cricket match centre. This first build serves a fictional T20 fixture, both playing XIs, public match access, fan accounts and server-enforced roles. The pre-match view is intentional. No deliveries have been generated yet.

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
| POST /api/auth/signup | Public | Send email, password and name. Returns 201 with token and user |
| POST /api/auth/login | Public | Send email and password. Returns 200 with token and user |
| GET /api/auth/me | Bearer | Current public user fields |
| GET /api/matches | Public | Object containing a matches array with id demo |
| GET /api/admin/overview | Admin | Counts of matches and users |
| POST /api/matches/:id/simulate | Admin | Guard only. Returns 401 for anonymous requests, 403 for fans and 501 for admins until the engine lands |

Send JSON and an `Authorization: Bearer <token>` header for protected calls. Authentication responses expose id, name, email and role. Unexpected signup fields are rejected. Account creation conflicts return 409.

## Production-shaped local check

Run `npm run build` then `npm start`. The server serves the compiled web app and API at [one origin](http://127.0.0.1:4000). In a second terminal run `npm run smoke`. To test a deployed host, pass its HTTPS origin using `npm run smoke -- https://your-host.example`. The script checks the web shell, health, readiness, demo fixture and rejected unauthenticated simulation.

For a future deployment, use a long-running Node process, a durable PostgreSQL database and HTTPS. Install the build dependencies with `npm ci`, run `npm run build`, run `npm run db:migrate` with direct database access once per release, and start with `npm start`. Set a fresh random JWT_SECRET of at least 43 characters on the host. Configure TRUST_PROXY_HOPS only for a verified proxy path. Confirm that the service accepts WebSocket upgrades before selecting the final host.

## Feature status

| Area | Current state |
| --- | --- |
| M1 | Fan signup, login, bearer identity, server-side admin permissions, tests |
| M2 | Demo fixture only. Ball persistence and scoring pending |
| M3–M6 | WebSockets, predictions, fan chat and AI pending |
| M7 | Responsive fixture and account interface, keyboard navigation, loading, empty and retry states. Further screens pending |
| Engineering | Prisma migration, automated API tests, build, smoke test and CI definition present |
| Extras | Pending. No measured load result or public deployment claimed |

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the design. Record meaningful AI assistance, decisions and checks in [AI-USAGE.md](AI-USAGE.md).
