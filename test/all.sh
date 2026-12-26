#!/usr/bin/env bash
# Every test in about a minute: the parser tests, then test/e2e.sh on both sign-in routes (plain
# requests and browser), split into parts that run side by side. Each part gets its own fake site
# and server, so nothing has to be started first. Needs CHROME_PATH where Playwright has no browser.
cd "$(dirname "$0")/.." || exit 1
T=$(mktemp -d); PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null; rm -rf "$T"' EXIT
node test/aria.test.mjs > "$T/aria" 2>&1 && echo "ok    parser tests" || { cat "$T/aria"; echo "FAIL  parser tests"; exit 1; }
N=0; BAD=0
part() {  # part <route> <parts>
  local n=$N m=$((9900 + N)) p=$((10900 + N)); N=$((N + 1))
  MOCK_PORT=$m node test/mock.mjs > "$T/mock$n" 2>&1 & PIDS+=($!)
  GB_HTTP=$([ "$1" = http ] && echo 1 || echo 0) GB_LAUNCHPAD=http://localhost:$m/pisd GB_KEY=dev PORT=$p node server.js > "$T/server$n" 2>&1 & PIDS+=($!)
  ( curl -s -o /dev/null --retry 60 --retry-delay 1 --retry-connrefused "http://localhost:$p/healthz"; BASE=http://localhost:$p MOCK=http://localhost:$m ROUTE=$1 PARTS="$2" bash test/e2e.sh; c=$?; echo "$SECONDS" > "$T/secs$n"; exit $c ) > "$T/out$n" 2>&1 &
  RUN+=("$!:$n:$1 route, parts $2")
}
RUN=()
# Seven at most, started one after another: more browsers starting at once starve each other. Parts d
# and e mostly wait out timeouts.
part http "a b c"; sleep 1.5; part browser a; sleep 1.5; part browser "b c"; sleep 1.5
for x in d e; do for r in http browser; do part $r "$x"; sleep 1.5; done; done
for r in "${RUN[@]}"; do
  IFS=: read -r pid n name <<< "$r"
  if wait "$pid"; then echo "ok    $name ($(grep -c '^  ok' "$T/out$n") checks, done at $(cat "$T/secs$n") s)"; else BAD=1; echo "FAIL  $name"; cat "$T/out$n"; grep -v '^trace' "$T/server$n" | tail -8; fi
done
[ $BAD = 0 ] && echo "All tests passed." || exit 1
