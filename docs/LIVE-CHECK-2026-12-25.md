# Public match verification · 2026-12-25 IST

Measured at 2026-12-25T11:12:07.452Z against [https://16.4.142.9](https://16.4.142.9). TLS expiry was 2026-12-29T21:31:52.000Z.

## Live delivery

Across 50 clients and 30 deliveries, 1500 observations had no gaps, duplicates, inversions or REST mismatches. The sample covered #90204 through #90233.
Median delivery was 75.5 ms. The 95th percentile was 185.5 ms. The maximum including clock uncertainty was 704 ms.
A separate client missed 3 deliveries deliberately and resumed through #90233.

## Match features

- The public health and readiness endpoints passed. The simulator advanced and anonymous simulation was rejected.
- Recent lines matched stored scores. Delivery #90198 used gemini commentary.
- The score answer matched #90198 using gemini. The top scorer query used local. The service declined an unsupported forecast.
- The latest 2 innings recap(s) had three distinct highlights each. Engines observed were local, local.
- The leaderboard responded. Chat reported gemini moderation. The push public key, manifest icons, worker and offline shell were available.

These checks cover a single sample. They do not measure browser permissions, real microphone input or actual delivery to a push device.

## Reproduction

Run `npm run smoke -- https://16.4.142.9`, `node scripts/check-live.mjs https://16.4.142.9` and `npm run check:ws -- https://16.4.142.9 30`. Compare the seq from POST `/api/matches/demo/ask` for “What is the score?” with the first stored ball after that sequence minus one.
