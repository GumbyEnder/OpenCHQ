#!/usr/bin/env bash
# PB-837 storepath mutant rider, v2 - REBUILT after rider 1 measured the card's prescribed
# mutant DEAD (card 16983 ruling 2; rider 1 logs: leg-red.log == leg-green.log, both
# PB199_PAGE_OK 39/0/39). Two faults, both measured:
#   1. pb199's reload is a page.reload() against the LIVE process - the reconnect re-attaches
#      the in-memory room and never round-trips the store, so no store mutation can red it;
#   2. history.packMatch is the FILM-row packer and finalStateOf (history.mjs:461-467) re-adds
#      over/winner/winReason after every call; the ROOM-row writer is rooms.packMatch
#      (rooms.mjs:141), whose `...rest` spread carries the three fields into the row.
# v2 runs the RESTART leg (tests/e2e/pb837-storepath-leg.mjs: resign -> SIGTERM drain writes
# every room row -> restart same port+dataDir -> reload) against three trees:
#   A: the card's prescription verbatim - history.packMatch drops the three end fields.
#      Expected DEAD by measurement (film packer; the drain never used it for room rows).
#   B: the true store writer - rooms.packMatch strips over/winner/winReason from the row.
#      The restarted room must come back WITHOUT its end: the leg must go RED.
#   GREEN: the restored tree. The leg must pass.
# The tree is restored byte-identically; md5 of both files is printed before and after.
#
# Usage: bash tests/e2e/pb837-storepath-mutant.sh [--out=<dir>]
# Exit:  0 the instrument holds (green + arm B red), 1 dead/unproven, 2 mutation/restore fault.
set -u
cd "$(dirname "$0")/../.." || exit 2
OUT=""
for arg in "$@"; do
  case "$arg" in --out=*) OUT="${arg#--out=}" ;; esac
done
OUT="${OUT:-/mnt/nas/host-ops/openchq/pb837/storepath-mutant}"
mkdir -p "$OUT" || exit 2
HIST=web/server/history.mjs
ROOMS=web/server/rooms.mjs
LEG=tests/e2e/pb837-storepath-leg.mjs
cp "$HIST" "$OUT/history.mjs.orig" || exit 2
cp "$ROOMS" "$OUT/rooms.mjs.orig" || exit 2
BEFORE_H=$(md5sum "$HIST" | cut -d' ' -f1)
BEFORE_R=$(md5sum "$ROOMS" | cut -d' ' -f1)
echo "md5 before: history=$BEFORE_H rooms=$BEFORE_R"

restore() {
  cp "$OUT/history.mjs.orig" "$HIST"
  cp "$OUT/rooms.mjs.orig" "$ROOMS"
}
trap restore EXIT INT TERM

run_leg() {
  local name="$1"
  node "$LEG" --out="$OUT/$name" > "$OUT/$name.log" 2>&1
  local rc=$?
  echo "--- $name (exit $rc): $(tail -1 "$OUT/$name.log")"
  return $rc
}

# Arm A: the card's prescription. The 3-line block is unique (finalStateOf uses `state.` + `;`).
mutate_A() {
python3 - "$HIST" <<'EOF'
import sys
p = sys.argv[1]
t = open(p).read()
old = """    over: match.over === true,
    winner: match.winner ?? null,
    winReason: match.winReason ?? null,
"""
n = t.count(old)
assert n == 1, "anchor A count=%d" % n
open(p, "w").write(t.replace(old, "    // PB-837 MUTANT arm A: the three end fields are dropped (card 16983 ruling 2).\n"))
EOF
}

# Arm B: the true room-row writer. The destructure line is unique to packMatch.
mutate_B() {
python3 - "$ROOMS" <<'EOF'
import sys
p = sys.argv[1]
t = open(p).read()
old = "  const { sites, ...rest } = match;"
n = t.count(old)
assert n == 1, "anchor B count=%d" % n
new = ("  // PB-837 MUTANT arm B: the room-row writer drops the three end fields from the row.\n"
       "  const { sites, over: _pb837over, winner: _pb837winner, winReason: _pb837winreason, ...rest } = match;")
open(p, "w").write(t.replace(old, new))
EOF
}

rc=0
mutate_A || { echo "PB837_RIDER_FAILED anchor A"; exit 2; }
run_leg leg-red-A; A_RC=$?
restore
mutate_B || { echo "PB837_RIDER_FAILED anchor B"; exit 2; }
run_leg leg-red-B; B_RC=$?
restore
run_leg leg-green; G_RC=$?

AFTER_H=$(md5sum "$HIST" | cut -d' ' -f1)
AFTER_R=$(md5sum "$ROOMS" | cut -d' ' -f1)
echo "md5 after:  history=$AFTER_H rooms=$AFTER_R"
if [ "$BEFORE_H" != "$AFTER_H" ] || [ "$BEFORE_R" != "$AFTER_R" ]; then
  echo "PB837_RIDER_FAILED tree not restored byte-identical"
  exit 2
fi
echo "TREE_RESTORED_IDENTICAL"

echo "A_rc=$A_RC B_rc=$B_RC G_rc=$G_RC"
if [ "$G_RC" -ne 0 ]; then
  echo "PB837_RIDER_FAILED green leg red - the restored tree does not pass"
  rc=1
elif [ "$A_RC" -eq 0 ] && [ "$B_RC" -eq 0 ]; then
  echo "PB837_RIDER_FAILED both mutants dead - the instrument has no teeth"
  rc=1
elif [ "$B_RC" -eq 0 ]; then
  echo "PB837_RIDER_FAILED arm B dead - the storepath end state is unproven"
  rc=1
elif [ "$A_RC" -ne 0 ]; then
  echo "PB837_RIDER_OK card mutant ALIVE + arm B red + green green"
else
  echo "PB837_RIDER_OK card mutant DEAD by measurement (PB-832 precedent) + arm B red + green green"
fi
exit $rc