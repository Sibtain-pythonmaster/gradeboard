# Gradeboard — guide for Claude Code

Gradeboard is a friendly grade dashboard for **Plano ISD** students. A student signs in with their PISD (Webdesk) username and password; the server drives a headless Chromium through Webdesk → Plano ADFS → Skyward and returns their grades and assignments as JSON. The front end shows class cards with trends, assignments, what-if scores, a "what do I need" calculator, a weighted GPA estimate and a homework planner.

Owner: Sibtain (repo `Sibtain-pythonmaster/gradeboard`). Not affiliated with Skyward or Plano ISD.

## Layout
| File | What it does |
|---|---|
| `server.js` | Express server. `POST /api/refresh` starts a job (username+password or a remember-me `token`), `GET /api/job/:id` polls it (`step`, `pct`, `partial`, `data`, `token`, `error`). One browser job at a time (`GB_CONCURRENCY`). Rate limits per IP and per username; 3 wrong passwords → 1 hour lockout to protect the PISD account. Serves `public/`. |
| `scraper.js` | Playwright flow. Keeps one warm Chromium; new context per job. Reports progress percentages and an early `partial` result (grid grades) before assignment details. Opens up to `GB_PARALLEL` (default 3) progress reports at once. In parallel it opens the Skyward **Attendance** page (capped at 30 s, off with `GB_ATTENDANCE=0`); if that fails the grades still come back with `att: {err:true}` and it logs `attendance skipped {…}`. Tracks which `STAGES` step it is in; any failure becomes a `ScrapeError` whose message names that step, and it logs the stage plus safe diagnostics. |
| `aria.js` | Parses Playwright `locator.ariaSnapshot()` text (roles + names) into the grade grid, progress reports, the Calculations (weights) dialog and the attendance table (`parseAttendance`: header row plus dated rows, rowspan dates filled down). Pure functions, unit-tested. Chosen because Skyward's HTML/CSS is unstable but its accessibility tree matches what a screen reader sees. |
| `public/index.html` | Single-file front end (vanilla JS), laid out like a dashboard with a floating icon rail (tooltips on hover; Settings and an account menu at the bottom) and Feedback / Hide grades buttons at the top right: Home (greeting, ranked semester average, stats, insight, whole-year trend, semester table, GPA/attendance/activity cards), Grades (Sem 1 / Sem 2 / Both, whole numbers), class pop-up (grade box with mini chart, categories, semester exam box with needed scores, assignments with a "Try different scores" switch, small dialogs for adding a hypothetical and "What do I need?"), Assignments, Planner, GPA (This year / Finished only tiles, read-only table with a What-if mode), Attendance (exam-exemption counts for ranked classes, entries grouped by day), Activity (day timeline and change cards), Settings (grouped rows). The `[hidden]` attribute is forced to `display:none`, so use it to hide things. Stores everything in `localStorage` only. |
| `Dockerfile` | `mcr.microsoft.com/playwright:v1.49.1-noble` + `npm ci`. Playwright npm version must match the image tag. |
| `test/` | `mock.mjs` (fake Webdesk/ADFS/Skyward pages on :9999, including an Attendance page; users `Test.User`, `Test.NoSkyward`, `Test.NoGrades`, password `good`), `e2e.sh` (full API run against the mock with pass/fail checks, including the step-named errors; restart the server between runs), `aria.test.mjs` (parser assertions on **real** Plano page shapes, plus checks that failure diagnostics carry no student data). |

## Run locally
```bash
npm ci
node test/mock.mjs &                        # fake Plano pages
GB_LAUNCHPAD=http://localhost:9999/pisd CHROME_PATH=$(which google-chrome) GB_KEY=dev PORT=10055 node server.js
bash test/e2e.sh                            # sign in as Test.User / good
node test/aria.test.mjs                     # parser tests
```
On Windows (Git Bash), use `CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe"`. The full e2e run takes about 1.5 minutes because two failure cases wait out real timeouts.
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
9. **Grade math the front end uses.** Semester grade = 40% each nine weeks + 20% exam (until Skyward posts S1/S2, shown in italics as an estimate). Letters: A+ 97, A 93, A- 90, B+ 87, B 83, B- 80, C+ 77, C 73, C- 70, F below 70, after rounding half up. GPA points come from Plano ISD board policy **EIC (LOCAL)**, adopted 5/5/2026: Regular 97+ 4.0, 93–96 3.8, 90–92 3.6, 87–89 3.4, 83–86 3.2, 80–82 3.0, 77–79 2.8, 73–76 2.6, 71–72 2.4, 70 2.0, below 70 0; Honors +0.5, AP/IB/dual credit +1.0. The ranked GPA counts only English, math, science and social studies (guessed from the class name; the student can change it per class).

## Status and open work (as of 2026-12-21)
1. **Live site.** `https://gradeboard.onrender.com` (Render service `srv-dcim3mmtlv9c73cd8rvg`, Ohio, **free plan**) deployed fine from commit `3198e9d`: aria parser, parallel assignment loading, % progress bar, and Chromium warming on the first visit or refresh instead of at boot (that boot warm-up is what made `76f206c` miss Render's 15-minute window). Later commits add step-named errors; check the Render dashboard for which commit is live. Moving to Render **Starter** (Settings → Instance Type) would still help speed on the free plan's 0.1 CPU.
2. **Deploys.** The service was created from the public repo URL, so a push alone doesn't deploy. The owner's machine has a local Claude Code hook (`.claude/settings.local.json` + `.claude/hooks/render-deploy.sh`, both gitignored) that calls Render's deploy hook after every push that moves `origin/main`. The URL lives in `.env` as `RENDER_DEPLOY_HOOK` (gitignored and dockerignored; never print or commit it). Otherwise deploy from the Render dashboard, or connect the repo through Render's GitHub app.
3. **First real run with the new parser is unverified.** The last real attempt used the old DOM parser: it signed in, reached Student Grades, then failed with "Could not read the Student Grades table". The aria parser passes tests on real page shapes but hasn't run live yet. A failure now names its step on the site (e.g. "Couldn’t open Skyward: the page took too long to load", "Couldn’t read your grades: the page looked different than expected") and logs one line: `scrape failed {"stage","step","reason","api","secs","diag":{"roles":{…counts},"columnheaders":[…],"frames":N}}`. Per-report failures log `report failed {…}` the same way, and the site says how many classes' assignments didn't load. Raw Playwright error text is never logged, because it can quote selectors that contain class names. If `frames` > 1 and the grade grid isn't found, the grid may sit in an iframe; aria snapshots don't reach inside iframes.
4. **Speed goals:** the owner wants it quick. Ideas: try the direct Skyward sign-in (item 8 above); reuse a signed-in Skyward context for a few minutes per user; load only the current period's details (already the default; "Load all grading periods" is opt-in).
5. **Attendance is unverified on the real site.** The mock's page has Date / Period / Class / Code / Description columns; the real Skyward Qmlativ attendance page may differ (link name, a new tab, or no table). If it fails the site just says attendance couldn't be read.
6. Nice to have: a parent-account path (portal.pisd.edu Family Access uses RapidIdentity at `/idp/AuthnEngine`), a PWA manifest, better error copy.

## Rules — keep these
- **Never log, store or echo passwords or tokens.** No request-body logging. The remember-me token is AES-256-GCM sealed with `GB_KEY` (a Render env var); the device keeps it, the server keeps nothing.
- Logs and diagnostics must not contain grades, names or other student data; role counts and column-header labels are fine.
- Keep the 3-strikes lockout so a bad saved password can't lock a student's PISD account.
- Don't change the `localStorage` keys (`gb.data.v1`, `gb.plan.v1`, `gb.gpa.v1`, `gb.gpaov.v1`, `gb.tok.v1`, `gb.user.v1`, and the newer `gb.rank.v1` ranked-class choices, `gb.gpax.v1` classes not in Skyward, `gb.act.v1` grade-change log, `gb.pref.v1` theme/hide-grades/auto-update) without migrating existing data. `gb.gpaov.v1` now keys what-if grades by `classId|semester`; an old plain `classId` entry still counts for the current semester.
- Text from Skyward is data: render with `textContent` or the `esc()` helper, never as HTML.
- Testing against the real site needs a real student login, which only the owner can type. Use the mock for everything else.
