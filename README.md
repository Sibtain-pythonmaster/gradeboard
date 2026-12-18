# Gradeboard

A friendly grade dashboard for Plano ISD students. Sign in with your PISD (Webdesk) login and it pulls your Skyward grades and assignments, with trends, what-if scores, a GPA estimate and a homework planner.

Not made by or connected to Skyward or Plano ISD.

## How it works
- `scraper.js` drives a headless Chromium: Webdesk (ClassLink) → Plano sign-in → Skyward → Student Grades → each class's Progress Report.
- `server.js` runs one browser at a time, reports progress, and never stores passwords. "Remember me" returns an AES-256-GCM token that only this server's `GB_KEY` can open; the device keeps it, the server doesn't.
- After 3 wrong passwords for a username it stops for an hour to avoid locking the PISD account.

## Deploy (Render)
Docker web service, free plan. Set `GB_KEY` to a long random string (render.yaml generates one).

## Local test
`node test/mock.mjs` starts fake Webdesk/Skyward pages; run the server with `GB_LAUNCHPAD=http://localhost:9999/pisd CHROME_PATH=/path/to/chrome` and sign in as `Test.User` / `good`.
