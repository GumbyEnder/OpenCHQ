#!/usr/bin/env bash
# PB-425: the ONE runner for a live leg. It hands the leg the host's test token and records the
# ranked board around the run, so "the total did not move" is a measurement in every log and not a
# claim made afterwards.
#
#   tests/e2e/live-with-token.sh --url=https://host [--label=NAME] -- node-leg.mjs [leg args...]
#
# Token, in this order:
#   1. OPENCHQ_TEST_TOKEN in the environment (CI, or a shell that already exported it);
#   2. OPENCHQ_TEST_TOKEN_FILE, a mode-600 file holding `OPENCHQ_TEST_TOKEN=...` or the bare value
#      (default: ~/.config/openchq/test-token).
# No token = exit 3 BEFORE the leg starts. That is deliberate: a live leg with no token would either
# fail late or, worse, register an ordinary account on the live board (PB-422's cleanup, by hand).
#
# Exit codes: the leg's own rc when it runs; 3 for a missing token; 64 for a bad invocation.
set -u

URL=""
LABEL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --url=*) URL=${1#*=}; shift ;;
    --label=*) LABEL=${1#*=}; shift ;;
    --) shift; break ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) break ;;
  esac
done
[ -n "$URL" ] || { echo "live-with-token: no --url=<base>" >&2; exit 64; }
[ $# -gt 0 ] || { echo "live-with-token: no leg given (use -- <leg.mjs> [args])" >&2; exit 64; }

if [ -z "${OPENCHQ_TEST_TOKEN:-}" ]; then
  FILE=${OPENCHQ_TEST_TOKEN_FILE:-$HOME/.config/openchq/test-token}
  if [ -r "$FILE" ]; then
    raw=$(tr -d '\r' < "$FILE")
    case "$raw" in
      *OPENCHQ_TEST_TOKEN=*)
        OPENCHQ_TEST_TOKEN=${raw#*OPENCHQ_TEST_TOKEN=}
        OPENCHQ_TEST_TOKEN=${OPENCHQ_TEST_TOKEN%%$'\n'*} ;;
      *) OPENCHQ_TEST_TOKEN=$(printf '%s' "$raw" | tr -d '[:space:]') ;;
    esac
  fi
fi
if [ -z "${OPENCHQ_TEST_TOKEN:-}" ]; then
  echo "live-with-token: no OPENCHQ_TEST_TOKEN and no readable OPENCHQ_TEST_TOKEN_FILE (${OPENCHQ_TEST_TOKEN_FILE:-$HOME/.config/openchq/test-token})" >&2
  echo "live-with-token: refusing to run a live leg that would register an unmarked, ranked account" >&2
  exit 3
fi
export OPENCHQ_TEST_TOKEN

board_total() {
  node -e 'fetch(process.argv[1]).then((r) => r.json()).then((b) => {
    if (b && typeof b.total === "number") { process.stdout.write(String(b.total)); process.exit(0); }
    process.stdout.write("?"); process.exit(0);
  }).catch(() => { process.stdout.write("?"); process.exit(0); })' "${URL%/}/api/leaderboard"
}

BEFORE=$(board_total)
START=$(date +%s)
# Hand the leg the base. A leg that takes --url but defaults to its own throwaway server would
# otherwise silently ignore the host we just measured, and the board delta would be meaningless.
ARGS=("$@")
HAS_URL=0
for a in "${ARGS[@]:1}"; do case "$a" in --url=*) HAS_URL=1 ;; esac; done
if [ "$HAS_URL" = 0 ]; then ARGS+=("--url=$URL"); fi
OPENCHQ_TEST_TOKEN="$OPENCHQ_TEST_TOKEN" "${ARGS[@]}"
RC=$?
END=$(date +%s)
AFTER=$(board_total)

echo "BOARD ${LABEL:-leg} base=$URL total $BEFORE -> $AFTER"
echo "LEG ${LABEL:-leg} rc=$RC seconds=$((END - START))"
exit "$RC"
