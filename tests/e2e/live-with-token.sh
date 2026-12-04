#!/usr/bin/env bash
# PB-425: the ONE runner for a live leg. It hands the leg the host's test token and records the
# ranked board around the run, so "the total did not move" is a measurement in every log and not a
# claim made afterwards.
#
#   tests/e2e/live-with-token.sh --url=https://host [--label=NAME] [--expect=<sha>] [--wait=SECONDS] \
#        -- node-leg.mjs [leg args...]
#
# PB-435: the BEFORE read is taken only once the host is READY. A Railway deploy restarts the
# service; a board read taken inside that window answers a proxy error or a body with no total, and
# the old runner then printed "total=undefined" as if that were the old state (frodo's run.log,
# room 11623). So before the BEFORE read the runner polls, for up to 120 s by default (--wait=N
# shortens it, for the arm only), until BOTH hold:
#   * /api/version answers 200 and names a commit, and that commit is --expect when one is given
#     (a short sha is accepted: it must be a prefix of the served commit);
#   * /api/leaderboard answers 200 with a numeric total.
# If the deadline passes it prints E_BUILD_NOT_READY with the last answer it saw, exits 4, and never
# starts the leg - a red inside the leg would otherwise be blamed on the product, not on the deploy.
#
# Token, in this order:
#   1. OPENCHQ_TEST_TOKEN in the environment (CI, or a shell that already exported it);
#   2. OPENCHQ_TEST_TOKEN_FILE, a mode-600 file holding `OPENCHQ_TEST_TOKEN=...` or the bare value
#      (default: ~/.config/openchq/test-token).
# No token = exit 3 BEFORE the leg starts. That is deliberate: a live leg with no token would either
# fail late or, worse, register an ordinary account on the live board (PB-422's cleanup, by hand).
#
# PB-506: ONE HOST PER RUN, and the runner is the one that names it. It exports CHQ_BASE=$URL (the
# host it measured and read a board from) and refuses, before the token check and before the leg, if
# the leg's own argv carries a --url naming a different server (E_BASE_MISMATCH, exit 65). A leg that
# graded another host would leave a BOARD delta for a server it never touched.
#
# Exit codes: the leg's own rc when it runs; 3 for a missing token; 4 when the host never became
# ready; 64 for a bad invocation; 65 for a leg pointed at a different host than the runner measured.
set -u

URL=""
LABEL=""
EXPECT=""
WAIT=120
while [ $# -gt 0 ]; do
  case "$1" in
    --url=*) URL=${1#*=}; shift ;;
    --label=*) LABEL=${1#*=}; shift ;;
    --expect=*) EXPECT=${1#*=}; shift ;;
    --wait=*) WAIT=${1#*=}; shift ;;
    --) shift; break ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) break ;;
  esac
done
[ -n "$URL" ] || { echo "live-with-token: no --url=<base>" >&2; exit 64; }
[ $# -gt 0 ] || { echo "live-with-token: no leg given (use -- <leg.mjs> [args])" >&2; exit 64; }
case "$WAIT" in ''|*[!0-9]*) echo "live-with-token: --wait=SECONDS must be a whole number" >&2; exit 64 ;; esac

# PB-506: one host per run. The readiness read, the BOARD delta and the leg must describe the same
# server; a leg argv that names another one is refused here, before the token check and before any
# request, so a mismatched leg cannot grade a host this runner never measured.
for legArg in "$@"; do
  case "$legArg" in
    --url=*)
      LEG_URL=${legArg#*=}
      if [ "${LEG_URL%/}" != "${URL%/}" ]; then
        echo "live-with-token: E_BASE_MISMATCH leg --url=$LEG_URL but the runner measured $URL; refusing before the leg starts" >&2
        exit 65
      fi ;;
  esac
done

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
# PB-506: the leg's base comes from the host this runner measured, in the environment, so a leg that
# reads only the environment (or both) still grades the run's host. The argv --url below is the belt
# to that braces; base.mjs refuses if the two ever disagree.
export CHQ_BASE="$URL"

# One probe = both readiness facts, as JSON. Never prints a reading unless the reading exists: a
# missing total is null here and is refused below, so "undefined" can never reach a BOARD line.
probe() {
  node -e '
    const base = process.argv[1], expect = process.argv[2];
    (async () => {
      const out = { version: null, short: null, source: null, total: null, versionStatus: null, boardStatus: null };
      try {
        const r = await fetch(base + "/api/version");
        if (r.ok) {
          const b = await r.json();
          if (b && typeof b.commit === "string" && b.commit) {
            out.version = b.commit;
            out.short = typeof b.short === "string" && b.short ? b.short : b.commit.slice(0, 7);
            out.source = typeof b.source === "string" && b.source ? b.source : "unknown";
          }
        } else { out.versionStatus = String(r.status); }
      } catch { out.versionStatus = "network"; }
      try {
        const r = await fetch(base + "/api/leaderboard");
        if (r.ok) {
          const b = await r.json();
          if (b && typeof b.total === "number") { out.total = b.total; } else { out.boardStatus = "no numeric total"; }
        } else { out.boardStatus = String(r.status); }
      } catch { out.boardStatus = "network"; }
      const shaOk = out.version !== null && (expect === "" || out.version === expect || out.version.startsWith(expect));
      const ok = shaOk && out.total !== null;
      process.stdout.write(JSON.stringify(Object.assign({ ok }, out)));
      process.exit(ok ? 0 : 1);
    })();
  ' "$URL" "$EXPECT"
}

WAIT_START=$(date +%s)
DEADLINE=$((WAIT_START + WAIT))
READY=0
TRIES=0
LAST=""
while :; do
  TRIES=$((TRIES + 1))
  if LAST=$(probe); then READY=1; break; fi
  [ "$(date +%s)" -ge "$DEADLINE" ] && break
  sleep 2
done
if [ "$READY" != 1 ]; then
  echo "live-with-token: E_BUILD_NOT_READY $URL did not serve 200 at /api/version${EXPECT:+ as commit $EXPECT} with a numeric total at /api/leaderboard within ${WAIT}s (tries=$TRIES last=$LAST)" >&2
  exit 4
fi

field() {
  node -e 'const b = JSON.parse(process.argv[1]); const v = b[process.argv[2]]; process.stdout.write(v === null || v === undefined ? "" : String(v))' "$LAST" "$1"
}

# PB-558: the pin the runner measured is the pin its legs grade with. Five legs read CHQ_EXPECT and
# compare with startsWith, so a short or full form both clear a correct build; pb506-leg-url-arms.mjs
# sets CHQ_EXPECT="" on purpose for the unset path, so an EMPTY --expect is not exported and the legs'
# honest "expect (none)" label stays true.
[ -n "$EXPECT" ] && export CHQ_EXPECT="$EXPECT"

BEFORE=$(field total)
echo "HARNESS live-with-token ready after $(( $(date +%s) - WAIT_START ))s tries=$TRIES: /api/version $(field short) commit=$(field version) source=$(field source) total=$BEFORE"

board_total() {
  node -e 'fetch(process.argv[1]).then((r) => r.json()).then((b) => {
    if (b && typeof b.total === "number") { process.stdout.write(String(b.total)); process.exit(0); }
    process.stdout.write("unreadable"); process.exit(0);
  }).catch(() => { process.stdout.write("unreadable"); process.exit(0); })' "${URL%/}/api/leaderboard"
}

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
# A numeric total is the harness's own claim; anything else is said out loud rather than printed as
# if it were one.
case "$AFTER" in ''|*[!0-9]*) echo "BOARD ${LABEL:-leg} WARNING the board did not answer after the leg (after=$AFTER); the 0 -> 0 claim cannot be made from this log" >&2 ;; esac
exit "$RC"
