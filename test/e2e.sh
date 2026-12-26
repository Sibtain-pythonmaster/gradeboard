#!/usr/bin/env bash
# Full API run against the mock: start `node test/mock.mjs` and the server on :10055 first
# (see CLAUDE.md). Restart the server between runs: it remembers wrong-password strikes and
# per-username rate limits. Exits 1 if any check fails.
# ROUTE=browser: the server runs with GB_HTTP=0, so every sign-in goes through the browser.
BASE=${BASE:-http://localhost:10055}
MOCK=${MOCK:-http://localhost:9999}
ROUTE=${ROUTE:-http}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAILS=0
check() { if [ "$2" = y ]; then echo "  ok    $1"; else echo "  FAIL  $1"; FAILS=$((FAILS + 1)); fi; }
# js 'code' runs code with the stdin JSON parsed as j (single quotes only outside the code).
js() { node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{let j={};try{j=JSON.parse(s)}catch(e){};$1})"; }
# run '<request>': starts a refresh, waits for it in one process and prints the finished job's JSON;
# step labels and early results go to stderr.
run() { node -e '
const [base, body] = process.argv.slice(1), wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const j = await (await fetch(base + "/api/refresh", { method: "POST", headers: { "content-type": "application/json" }, body })).json();
  if (!j.job) return console.log(JSON.stringify(j));
  for (let i = 0; i < 400; i++) {
    const r = await (await fetch(base + "/api/job/" + j.job)).json();
    if (r.step) console.error(r.step);
    if (r.partial) console.error("EARLY " + (r.partial.stage || "grades"));
    if (r.done || r.error) return console.log(JSON.stringify(r));
    await wait(300);
  }
  console.log(JSON.stringify({ error: "poll timed out" }));
})().catch(e => console.log(JSON.stringify({ error: "test client: " + e.message })));
' "$BASE" "$1"; }
# What the fake sites counted so far: passwords sent, visits to Skyward's sign-in page.
stat() { curl -s "$MOCK/_stats" | js "process.stdout.write(String(j.$1))"; }

# PARTS picks sections (default: all), so test/all.sh can run them side by side.
want() { case " ${PARTS:-a b c d e} " in *" $1 "*) return 0;; *) return 1;; esac; }

if want a; then
echo "1. Sign in as Test.User"
P0=$(stat passwords); V0=$(stat signinPage)
R=$(run '{"username":"Test.User","password":"good","remember":true,"history":true}' 2>"$T/steps")
echo "  steps: $(awk '!seen[$0]++' "$T/steps" | tr '\n' '|')"
check "assignments sent early, before attendance, messages and Canvas" "$(grep -q 'EARLY details' "$T/steps" && echo y || echo n)"
echo "$R" | js 'if(j.error)return console.log("  error:",j.error);const d=j.data;console.log("  periods",d.periods.join(","));d.classes.forEach(c=>console.log("  ",c.name,"|",c.period,c.time,"|",c.teacher,"| missing",c.missing,"|",c.terms.map(t=>t.label+"="+t.pct+(t.asg.length?"("+t.asg.length+" asg, w="+t.cats.map(k=>k.weight).join("/")+")":"")).join(" ")))'
check "3 classes, assignments for the 2 graded ones, weights 60/40, token issued" "$(echo "$R" | js 'const c=(j.data||{}).classes||[];const a=c.filter(x=>x.terms.some(t=>t.asg.length&&t.cats.map(k=>k.weight).join("/")==="60/40"));process.stdout.write(!j.error&&j.token&&c.length===3&&a.length===2?"y":"n")')"
check "attendance read: 3 entries with headers, rowspan date filled down" "$(echo "$R" | js 'const a=(j.data||{}).att||{};const r=a.rows||[];process.stdout.write(r.length===3&&(a.heads||[]).includes("Code")&&/12\/01\/2026/.test((r[1]||[])[0]||"")?"y":"n")')"
check "messages read: 2 with From/Subject/Date" "$(echo "$R" | js 'const m=(j.data||{}).msgs||{};process.stdout.write((m.rows||[]).length===2&&(m.heads||[]).includes("Subject")?"y":"n")')"
check "history read: 2 school years, 4 and 1 courses" "$(echo "$R" | js 'const h=(j.data||{}).hist||{};const y=h.years||[];process.stdout.write(y.length===2&&y[0].year==="2025-2026"&&y[0].rows.length===4&&y[1].rows.length===1?"y":"n")')"
check "canvas read: 2 student courses, 4 assignments over 2 pages, 1 missing, quiz graded 18/20, score 93.2" "$(echo "$R" | js 'const v=(j.data||{}).canvas||{};const i=v.items||[];const q=i.find(x=>x.title==="Quiz 4.2")||{};process.stdout.write(!v.err&&(v.courses||[]).length===2&&v.courses[0].score===93.2&&i.length===4&&i.filter(x=>x.missing).length===1&&q.graded&&q.score===18&&q.pts===20&&(i.find(x=>x.title==="DBQ outline")||{}).done?"y":"n")')"
if [ "$ROUTE" = http ]; then
  check "signed in with plain requests: password sent once, Skyward's sign-in page never opened" "$([ $(($(stat passwords) - P0)) = 1 ] && [ "$(stat signinPage)" = "$V0" ] && echo y || echo n)"
else
  check "signed in through the browser: password sent once" "$([ $(($(stat passwords) - P0)) = 1 ] && [ "$(stat signinPage)" != "$V0" ] && echo y || echo n)"
fi
TOK=$(echo "$R" | js 'process.stdout.write(j.token||"")')

echo "2. Refresh with the remember-me token"
R=$(run "{\"token\":\"$TOK\",\"canvas\":false}" 2>/dev/null)
check "token refresh with Canvas off: 3 classes, no history or Canvas read" "$(echo "$R" | js 'const d=j.data||{};process.stdout.write(!j.error&&(d.classes||[]).length===3&&!d.hist&&!d.canvas&&d.msgs?"y":"n")')"

fi
if want b; then
echo "2b. Posted grades shown as buttons that open a Grade Details pop-up"
R=$(run '{"username":"Test.Buttons","password":"good"}' 2>/dev/null)
check "button cells: assignments read through the pop-up's Progress Report link" "$(echo "$R" | js 'const c=(j.data||{}).classes||[];process.stdout.write(!j.error&&c.filter(x=>x.terms.some(t=>t.asg.length)).length===2?"y":"n")')"

echo "2c. Grade buttons whose pop-up has no report (the server must not crash)"
R=$(run '{"username":"Test.DeadButtons","password":"good"}' 2>/dev/null)
check "dead buttons: grades and attendance still come back, assignments marked as failed" "$(echo "$R" | js 'const d=j.data||{};const c=d.classes||[];process.stdout.write(!j.error&&c.length===3&&c.some(x=>x.terms.some(t=>t.err))&&(d.att||{}).rows&&d.att.rows.length===3?"y":"n")')"
check "server still up after the dead buttons" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/" | grep -q 200 && echo y || echo n)"

echo "2d. Grade buttons that show the report on the grades page itself (no tab, no pop-up)"
R=$(run '{"username":"Test.Inline","password":"good"}' 2>/dev/null)
check "same-page report: assignments for both graded classes, weights 60/40, teacher not the Close link, attendance kept" "$(echo "$R" | js 'const d=j.data||{};const c=d.classes||[];const a=c.filter(x=>x.terms.some(t=>t.asg.length&&t.cats.map(k=>k.weight).join("/")==="60/40"));process.stdout.write(!j.error&&a.length===2&&!c.some(x=>x.terms.some(t=>t.err))&&c.filter(x=>/Teacher/.test(x.teacher||"")).length===2&&(d.att||{}).rows&&d.att.rows.length===3?"y":"n")')"

fi
if want c; then
echo "2e. A student whose Canvas sign-in doesn't go through (Canvas's own password page)"
R=$(run '{"username":"Test.NoCanvas","password":"good"}' 2>/dev/null)
check "no Canvas: grades still come back, Canvas marked as not read" "$(echo "$R" | js 'const d=j.data||{};process.stdout.write(!j.error&&(d.classes||[]).length===3&&d.canvas&&d.canvas.err===true?"y":"n")')"

echo "2f. A page on the way back that needs a script: the browser finishes the sign-in"
P0=$(stat passwords)
R=$(run '{"username":"Test.JsHop","password":"good","canvas":false}' 2>/dev/null)
check "browser took over: grades come back and the password was sent only once" "$([ "$(echo "$R" | js 'process.stdout.write(!j.error&&((j.data||{}).classes||[]).length===3?"y":"n")')" = y ] && [ $(($(stat passwords) - P0)) = 1 ] && echo y || echo n)"

echo "5. Wrong password"
P0=$(stat passwords)
R=$(run '{"username":"Test.User","password":"nope"}' 2>/dev/null)
echo "$R" | js 'console.log("  error:",j.error)'
check "wrong password is reported as such" "$(echo "$R" | js 'process.stdout.write(j.error==="Wrong PISD username or password."?"y":"n")')"
check "a wrong password is sent only once" "$([ $(($(stat passwords) - P0)) = 1 ] && echo y || echo n)"
fi
if want d; then
echo "3. Skyward missing from the app list (waits out a 45 s timeout)"
R=$(run '{"username":"Test.NoSkyward","password":"good"}' 2>/dev/null)
echo "$R" | js 'console.log("  error:",j.error)'
check "error names the Skyward step" "$(echo "$R" | js 'process.stdout.write(/^Couldn’t open Skyward: /.test(j.error||"")?"y":"n")')"

fi
if want e; then
echo "4. Student Grades page without a grade table (about 30 s)"
R=$(run '{"username":"Test.NoGrades","password":"good"}' 2>/dev/null)
echo "$R" | js 'console.log("  error:",j.error)'
check "error names the grade-reading step" "$(echo "$R" | js 'process.stdout.write(/^Couldn’t read your grades: the page looked different/.test(j.error||"")?"y":"n")')"
fi

[ "$FAILS" = 0 ] && echo "All checks passed." || { echo "$FAILS check(s) failed."; exit 1; }
