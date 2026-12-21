#!/usr/bin/env python3
"""PB-446 mutant battery - every arm of the fog walk has a bite.

web/test/nodes/pb446_fog.mjs grades the seat frame on a real 1942 board: an enemy outside
rules.sightCells is ABSENT from the payload (and its id is nowhere in it), the boundary is <= 8
Chebyshev with X wrapping and no Y wrap, the frame flips on the step that closes, the enemy drops out
again when the scout leaves, and a still submarine stays hidden inside the radius.

Three mutants:
  M-1 boundary-exclusive   insideSight (rules.mjs) uses < instead of <=    -> (b) red
  M-2 always-sighted       seenReason answers "sight" without asking    -> (a) red
  M-3 sub-rule-dropped     the still-submarine exception is removed     -> (e) red

PB-883 re-anchored all three to the live text: the sight boundary now sits in insideSight
(rules.mjs) as a squared-distance comparison where the old withinSight one-liner used to be,
seenReason's sight answer is the liveSight call where the old inline `sighted` test used to be,
and the still-submarine exception is the two-line guard inline in liveSight. Row names, mutant
intents and named arms are unchanged.

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb446_fog_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb446_fog_mutants", env_prefix="PB446")

NODE = "pb446_fog.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-boundary-exclusive", "web/server/rules.mjs",
        "  return distance2(from, to) <= r2;",
        "  return distance2(from, to) < r2;  // MUTANT M-1: the boundary cell is blind",
        "(b)",
    ),
    (
        "M-2-always-sighted", "web/server/view.mjs",
        '  if (liveSight(match, side, unit, ownPieces, hidden, peace)) return "sight";',
        '  return "sight";  // MUTANT M-2: every enemy is visible',
        "(a)",
    ),
    (
        "M-3-sub-rule-dropped", "web/server/view.mjs",
        '  if (unit.kind === "submarine" && !movedThisRound(unit, match) && !unit.fighting\n'
        '    && !inOwnDock(match, side, unit)) return false;',
        '  if (unit.kind === "submarine" && false /* MUTANT M-3: a still boat is on the surface */\n'
        '    && !inOwnDock(match, side, unit)) return false;',
        "(e)",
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
    print("\nPB446_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
