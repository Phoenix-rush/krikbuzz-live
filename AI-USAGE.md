# AI assistance log

| Date (IST) | Tool | Assistance | Evidence and review |
| --- | --- | --- | --- |
| 21 Dec 2026 | ChatGPT / Codex | Drafted the first implementation from the Round 2 brief, including server, match shell, migrations, tests and handoff instructions. | 13 API and configuration tests passed against a PostgreSQL 17 test environment. A development proxy conflict was fixed. Chromium checks passed on the Vite dev server and compiled Express app. Participant review and local verification remain separate steps. |
| 21 Dec 2026 | Antigravity | Extracted Day 1 package, configured local Docker PostgreSQL 17, added targeted `overrides.@prisma/config.effect=3.22.1` to resolve 3 high-severity npm advisories without changing Prisma (`7.10.1`) or architecture, ran full verification, and prepared the GitHub commit. | `npm audit` reported 0 vulnerabilities across 394 packages; `npm run check` (typecheck, production build, and 13/13 Vitest tests), `npm run smoke`, PostgreSQL connectivity, and desktop/mobile browser checks for fixture switching and auth flows all passed. |

Add an entry for each substantial use of Antigravity or another assistant. Record what changed, one decision you kept or rejected, and how you actually checked it. Keep passwords, tokens and private prompts out of the log. Record automated checks separately from your personal walkthrough.
