#!/usr/bin/env python3
"""PB-452a mutant battery - every seam of the two submarine crisis lines has a bite.

web/test/nodes/pb452a_carrier.mjs grades the producer on a real 1942 board:
  (a) a red sub two cells from a blue carrier ticks into "Our carrier engaged", once, tagged
      "engaged", on the CARRIER's cell, with "Enemy sub spotted" in the same round;
  (b) the warning is per detection: round 2 adds none, a sub leaving and returning raises it again;
  (c) a sub beside a blue CRUISER raises nothing;
  (d) the level gate: painted at 3, hidden at 2/1/0, and the strip names it at 3;
  (e) the sighting wording "Enemy sub spotted", no place clause, once per spotting, with the old
      "an enemy is in sight ..." sentence kept for a surface hull.

Five mutants:
  M-1 sub-wording-reverted   a sub reads like any enemy sighting            -> (e) red
  M-2 carrier-untagged       the carrier line loses its warning tag         -> (d) red
  M-3 no-detection-memory    every round warns again                        -> (b) red
  M-4 cruiser-is-carrier     a cruiser in the carrier slot also warns       -> (c) red
  M-5 cell-from-the-sub      the line's cell is the hidden sub's cell       -> (a) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb452a_carrier_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb452a_carrier_mutants", env_prefix="PB452A")

NODE = "pb452a_carrier.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-sub-wording-reverted", "web/server/log.mjs",
        '    if (String((group[0] && group[0].kind) || "") === "submarine") return "Enemy sub spotted";',
        "    // MUTANT M-1: a submarine reads like any other enemy sighting",
        "(e)",
    ),
    # PB-887 re-anchor: the emitter's stamp gained the match first argument (log.mjs:1225
    # `stampReport(match, carrier, turn)`), so the old anchor's tail was stale. Intent, named arm
    # and mutation unchanged: drop the warning tag so every level paints it.
    (
        "M-2-carrier-untagged", "web/server/log.mjs",
        '        tag: "engaged",\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      for (const carrier of engaged) stampReport(match, carrier, turn);',
        '        // MUTANT M-2: no warning tag, so every level paints it\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      for (const carrier of engaged) stampReport(match, carrier, turn);',
        "(d)",
    ),
    (
        "M-3-no-settle-counter", "web/server/log.mjs",
        "      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side))",
        "      (carrier) => (firedIn(carrier.id) || hitIn(carrier.id, side))  // MUTANT M-3: no settle counter",
        "(b)",
    ),
    (
        "M-4-cruiser-is-carrier", "web/server/log.mjs",
        'unit.kind === "carrier");',
        'unit.kind === "carrier" || unit.kind === "cruiser");  // MUTANT M-4',
        "(c)",
    ),
    # PB-887 re-anchor: same stampReport signature drift as M-2. Intent, named arm and mutation
    # unchanged: the line's cell comes from the submarine, not the carrier.
    (
        "M-5-cell-from-the-sub", "web/server/log.mjs",
        '        tag: "engaged",\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      for (const carrier of engaged) stampReport(match, carrier, turn);',
        '        tag: "engaged",\n        x: (match.pieces.find((u) => u.side !== side && u.kind === "submarine") || first).x,  // MUTANT M-5\n        y: Number(first.y),\n      });\n      for (const carrier of engaged) stampReport(match, carrier, turn);',
        "(a)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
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
    print("\nPB452A_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
