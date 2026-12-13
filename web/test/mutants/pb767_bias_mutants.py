#!/usr/bin/env python3
"""PB-767 mutant battery - every seam of the acquire score has a bite.

web/test/nodes/pb767_acquire_bias.mjs grades FUN_194c_0832 :7534-7541 on fixtures whose distances
straddle the discount:
  (a) -2: a submarine at cargo d2=4 keeps the slot against a boat at d2=2 (a -1-only rule and a
      no-bias rule both hand the slot to the boat); and with the boat in the first slot the boat
      keeps it, because the winner's score is the next bar
  (b) -1: a cruiser at cargo d2=5 keeps the slot against a cruiser at d2=4
  (c) no-bias control: a LAND viewer stays nearest-first
  (d) the score table's boundaries: -2 on kinds 5/6 only, -1 for every sea viewer, no discount for
      a land viewer, for a land candidate, or for a transport viewer
  (e) the range matrix is untouched and the discount cannot widen who engages
  (f) computeTargets (the path resolve() uses) picks the same piece as chooseTarget
  (g) a held target defends its slot with its RAW distance
  (h) the TIE keeps the incumbent whatever the id strings say (PB-767b), both pickers

Mutants:
  M-1-no-bias               acquireScore returns the raw distance            -> (a) red
  M-2-viewer-gate-dropped   every viewer discounts (drop `viewer > 6`)       -> (c) red
  M-3-target-gate-dropped   every candidate discounts (drop `target > 4`)    -> (d) red
  M-4-minus-two-as-one      the cargo case loses its extra point             -> (a) red
  M-5-room-pass-unscored    the room pass keeps the raw distance as its bar  -> (f) red
  M-6-id-tiebreak-restored  the id-string tie-break put back on the slot     -> (h) red
  M-5-room-pass-unscored    only chooseTarget carries the score               -> (f) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb767_bias_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb767_bias_mutants", env_prefix="PB767")

NODE = "pb767_acquire_bias.mjs"
RUNNER = "web/test/run-one-node.mjs"
COMBAT = "web/server/combat.mjs"

SCORE_LINE = "  if (viewer > 6 && target > 4) return viewer === 7 && target < 7 ? raw - 2 : raw - 1;"

MUTANTS = [
    (
        "M-1-no-bias", COMBAT,
        SCORE_LINE,
        "  if (false) return raw;  // MUTANT M-1",
        "(a)",
    ),
    (
        "M-2-viewer-gate-dropped", COMBAT,
        SCORE_LINE,
        "  if (target > 4) return viewer === 7 && target < 7 ? raw - 2 : raw - 1;  // MUTANT M-2",
        "(c)",
    ),
    (
        "M-3-target-gate-dropped", COMBAT,
        SCORE_LINE,
        "  if (viewer > 6) return viewer === 7 && target < 7 ? raw - 2 : raw - 1;  // MUTANT M-3",
        "(d)",
    ),
    (
        "M-4-minus-two-as-one", COMBAT,
        SCORE_LINE,
        "  if (viewer > 6 && target > 4) return raw - 1;  // MUTANT M-4",
        "(a)",
    ),
    (
        "M-5-room-pass-unscored", COMBAT,
        "        best = j;\n        bestDistance = score;",
        "        best = j;\n        bestDistance = distanceTo;  // MUTANT M-5",
        "(f)",
    ),
    (
        "M-6-id-tiebreak-restored", COMBAT,
        "    if (distanceTo < bestDistance) {\n      best = other;",
        "    if (distanceTo < bestDistance || (distanceTo === bestDistance && best && String(other.id) < String(best.id))) {  // MUTANT M-6\n      best = other;",
        "(h)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB767_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
