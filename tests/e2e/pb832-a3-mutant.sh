#!/usr/bin/env bash
# PB-832 rider: give (a3) teeth.
#
# The seatView mutant in the card's AC drops `result` on the JOIN as well as on the reconnect, so
# both sides of the reload comparison lose the line equally and (a3)'s byte-identity passes
# vacuously — it reds (a2) instead. This arm mutates the RECONNECT path only: the page stops taking
# `result` out of the welcome frame's hydration (app.js, the `delta.result === undefined` merge), so
# the live delta still carries the end line and only the post-reload frame loses it.
#
# What it asserts, in this order:
#   1. the mutant is applied and the tree is otherwise the one that passes (git diff names exactly
#      one file, and it is restored on exit whatever happens);
#   2. the leg exits non-zero;
#   3. the FAIL set is (a3) on both viewports — the byte-identity arm — and (a1)/(a2) stay PASS. An
#      arm that reds everything, or reds (a2) again, has not given (a3) teeth and this exits 1.
#
# Usage: bash tests/e2e/pb832-a3-mutant.sh [--out=<dir>]
# Exit:  0 the rider holds, 1 the rider is dead (say why), 2 the tree could not be mutated/restored.
set -u
cd "$(dirname "$0")/../.." || exit 2
OUT=""
for arg in "$@"; do
  case "$arg" in --out=*) OUT="${arg#--out=}" ;; esac
done
OUT="${OUT:-/mnt/nas/host-ops/openchq/pb832/a3-mutant}"
LOG="$OUT/leg.log"
FILE=web/public/app.js
ORIG='    result: delta.result === undefined ? room.result : delta.result,'
MUT='    result: delta.result === undefined ? null : delta.result, // PB-832 MUTANT: the welcome frame stops hydrating the result'

mkdir -p "$OUT" || exit 2
cleanup() { git checkout -- "$FILE" >/dev/null 2>&1; }
trap cleanup EXIT INT TERM

if ! grep -qxF "$ORIG" "$FILE"; then
  echo "A3-MUTANT SKIP: the anchor line is not in $FILE — the hydrate path moved" >&2
  exit 2
fi
python3 - "$FILE" "$ORIG" "$MUT" <<'PY' || exit 2
import sys
path, orig, mut = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
assert text.count(orig + "\n") == 1, "anchor not unique"
open(path, "w").write(text.replace(orig + "\n", mut + "\n"))
PY
CHANGED=$(git diff --name-only | tr '\n' ' ')
[ "$CHANGED" = "$FILE " ] || { echo "A3-MUTANT SKIP: diff names '$CHANGED', not exactly $FILE" >&2; exit 2; }

node tests/e2e/pb199-endgame.mjs --out="$OUT/evidence" > "$LOG" 2>&1
RC=$?
A3=$(grep -c '^FAIL (a3) the result line survives the reload byte-for-byte' "$LOG")
AB=$(grep -cE '^FAIL \((a1|a2)\)' "$LOG")
echo "A3-MUTANT leg rc=$RC  a3_fails=$A3  other_fail_a1a2=$AB  log=$LOG"
grep '^FAIL' "$LOG" | head -6

cleanup
if [ -n "$(git diff --name-only)" ]; then echo "A3-MUTANT SKIP: the tree was not restored" >&2; exit 2; fi
if [ "$RC" -eq 0 ]; then echo "A3-MUTANT DEAD: the leg passed with the reconnect result dropped — (a3) has no teeth" >&2; exit 1; fi
if [ "$A3" -ne 2 ]; then echo "A3-MUTANT DEAD: expected 2 (a3) fails (one per viewport), saw $A3" >&2; exit 1; fi
if [ "$AB" -ne 0 ]; then echo "A3-MUTANT DEAD: (a1)/(a2) failed too ($AB) — this is the seatView mutant's shape, not the reconnect one" >&2; exit 1; fi
echo "A3-MUTANT OK: dropping only the reconnect result reds (a3) on both viewports and leaves (a1)/(a2) green"
exit 0
