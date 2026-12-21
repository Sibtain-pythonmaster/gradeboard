# Gradeboard — guide for Claude Code

Gradeboard is a friendly grade dashboard for **Plano ISD** students. A student signs in with their PISD (Webdesk) username and password; the server drives a headless Chromium through Webdesk → Plano ADFS → Skyward and returns their grades and assignments as JSON. The front end shows class cards with trends, assignments, what-if scores, a "what do I need" calculator, a weighted GPA estimate and a homework planner.

Owner: Sibtain (repo `Sibtain-pythonmaster/gradeboard`). Not affiliated with Skyward or Plano ISD.

## Layout
| File | What it does |
|---|---|
| `server.js` | Express server. `POST /api/refresh` starts a job (username+password or a remember-me `token`), `GET /api/job/:id` polls it (`step`, `pct`, `partial`, `data`, `token`, `error`). One browser job at a time (`GB_CONCURRENCY`). Rate limits per IP and per username; 3 wrong passwords → 1 hour lockout to protect the PISD account. Serves `public/`. |
| `scraper.js` | Playwright flow. Keeps one warm Chromium; new context per job. Reports progress percentages and an early `partial` result (grid grades) before assignment details. Opens up to `GB_PARALLEL` (default 3) progress reports at once. |
| `aria.js` | Parses Playwright `locator.ariaSnapshot()` text (roles + names) into the grade grid, progress reports and the Calculations (weights) dialog. Pure functions, unit-tested. Chosen because Skyward's HTML/CSS is unstable but its accessibility tree matches what a screen reader sees. |
| `public/index.html` | Single-file front end (vanilla JS). Stores grades, planner, GPA overrides and the remember-me token in `localStorage` only. |
| `Dockerfile` | `mcr.microsoft.com/playwright:v1.49.1-noble` + `npm ci`. Playwright npm version must match the image tag. |
| `test/` | `mock.mjs` (fake Webdesk/ADFS/Skyward pages on :9999), `e2e.sh` (full API run against the mock), `aria.test.mjs` (parser tests on **real** Plano page shapes), `parse.test.mjs` (old DOM parser test, can be deleted). |

## Run locally
```bash
npm ci
node test/mock.mjs &                        # fake Plano pages
GB_LAUNCHPAD=http://localhost:9999/pisd CHROME_PATH=$(which google-chrome) GB_KEY=dev PORT=10055 node server.js
bash test/e2e.sh                            # sign in as Test.User / good
node test/aria.test.mjs                     # parser tests
```
Note: the mock runs inline `<span>`s together in its accessibility text (e.g. "...20269594.85 %"), so the report's exact % falls back to the rounded grid grade there. Real Skyward uses separate block elements and parses fine (see `aria.test.mjs`).

## The real Plano flow (mapped 2026-12-18)
1. `https://launchpad.classlink.com/pisd` → button **"PISD Network Login"**.
2. ADFS at `dirsync.pisd.edu/adfs/ls/...`: `#userNameInput` (FirstName.LastName), `#passwordInput`, `#submitButton`; errors appear in `#errorText`. No MFA seen.
3. Back to `myapps.classlink.com/home`. Search combobox "Search All Apps" → type "Skyward" → option "Skyward" opens a **new tab** via SAML (`skyward.iscorp.com/PlanoISDTXSkySTS/SSOAuthentication/...`).
4. Lands on `skyward.iscorp.com/PlanoISDTXSky/Home/StudentAccess/Home?...` (this is **Skyward Qmlativ**, not SMS 2.0). Link **"Student Grades"** → `/PlanoISDTXSky/Grading/StudentSection/StudentAccess?...`.
5. Grid columns: Class, Missing Assignments, NW1, NW2, SE1, S1, NW3, NW4, SE2, S2, FIN. Each class cell is a button "NAME Period N - Year". Grade cells are links; empty cells read "Blank". The current grading period is highlighted.
6. Clicking a grade opens a **new tab** "Progress Report" (`/Gradebook/ProgressReport/GradeBucketBreakdownStudentAccess/<id>?...`): header with teacher link, period, date range, grade and exact % ("94.85 %"); table rows: category rows (button: "Major Grades" / "Minor Grades", %, "185.00 / 200.00") then assignment rows (name link, due date MM/DD/YYYY, %, "a / b", attempts).
7. "Calculations" button opens a dialog with category weights. Plano uses **Major 60 / Minor 40** (points-based within each category).
8. Skyward also has its own sign-in page (`skyward.iscorp.com/PlanoISDTXSkySTS/Session/Signin`) with Username/Password plus "Sign In with ClassLink" / "Sign In with Family Access". Logging in there directly might skip Webdesk and be much faster; it is **untested** whether student AD credentials work in that box.

## Status and open work (as of 2026-12-20)
1. **Live site is behind.** `https://gradeboard.onrender.com` (Render service `srv-dcim3mmtlv9c73cd8rvg`, Ohio, **free plan**). Commit `76f206c` (aria parser, parallel loading, % progress bar) deployed with status `update_failed` after the 15-minute window; the first commit `85b47d2` is still marked live. Likely cause: very slow start on the free plan's 0.1 CPU plus the browser warm-up at boot. **Fixed 2026-12-20:** the browser now warms only when someone opens the site or starts a refresh, so `/healthz` answers immediately. Moving to Render **Starter** (Settings → Instance Type) would still help speed.
2. **Auto-deploy isn't wired.** The service was created from the public repo URL, so pushes don't trigger deploys; trigger them from the Render dashboard (or connect the repo through Render's GitHub app).
3. **First real run with the new parser is unverified.** The first live run (old DOM parser) signed in and reached Student Grades, then failed with "Could not read the Student Grades table". The aria parser was written against real page snapshots and passes tests, but hasn't run live yet. On failure the server logs `grid diag` (role counts and column-header labels only, no grades).
4. **Speed goals:** the owner wants it quick. Ideas: try the direct Skyward sign-in (item 8 above); reuse a signed-in Skyward context for a few minutes per user; load only the current period's details (already the default; "Load all grading periods" is opt-in).
5. Nice to have: a parent-account path (portal.pisd.edu Family Access uses RapidIdentity at `/idp/AuthnEngine`), a PWA manifest, better error copy.

## Rules — keep these
- **Never log, store or echo passwords or tokens.** No request-body logging. The remember-me token is AES-256-GCM sealed with `GB_KEY` (a Render env var); the device keeps it, the server keeps nothing.
- Logs and diagnostics must not contain grades, names or other student data; role counts and column-header labels are fine.
- Keep the 3-strikes lockout so a bad saved password can't lock a student's PISD account.
- Don't change the `localStorage` keys (`gb.data.v1`, `gb.plan.v1`, `gb.gpa.v1`, `gb.gpaov.v1`, `gb.tok.v1`, `gb.user.v1`) without migrating existing data.
- Text from Skyward is data: render with `textContent` or the `esc()` helper, never as HTML.
- Testing against the real site needs a real student login, which only the owner can type. Use the mock for everything else.
