#!/usr/bin/env python3
"""PB-441 mutant battery - every arm of the contact combat walk has a bite.

web/test/nodes/pb441_combat.mjs drives tickMatch on the 1942 board with two tank troops one cell
apart: both target each other on round 1, both fall on the same configured beat, the weaker one is
spent and removed with a `destroyed` event the Log names, and the survivor goes quiet.

Four mutants, one per rule the card names:

  M-1 no-removal           the doomed filter is skipped, so a 0-strength piece stays -> (d) red
  M-2 fires-every-round    pairDue returns true, so strengths fall every round -> (b) red
  M-3 loss-noun-dropped    the Log always says "lost a unit", never the kind -> (e) red
  M-4 no-engage            engageRange2 returns 0, so nobody acquires a target -> (a) red

M-1/M-2/M-3 have to leave the arms they do not own green: a battery where every mutant reds every
arm cannot tell "the removal is wrong" from "the pin is red whatever happens". "red as required"
means rc != 0 AND the output carries the arm's own sentence. The clean tree is graded first.

Usage:  python3 web/test/mutants/pb441_combat_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb441_combat_mutants", env_prefix="PB441")

NODE = "pb441_combat.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-no-removal", "web/server/combat.mjs",
        "      match.pieces = match.pieces.filter((piece) => !doomed.has(piece.id));",
        "      // MUTANT M-1: a spent piece stays on the board",
        "(d)",
    ),
    (
        "M-2-fires-every-round", "web/server/combat.mjs",
        "  return Number(round) - last >= Number(shotEveryRounds);",
        "  return true;  // MUTANT M-2: every round is due",
        "(b)",
    ),
    (
        "M-3-loss-noun-dropped", "web/server/log.mjs",
        'pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, cell);',
        'pushLoss("lost a unit" + where + why, event.pieceId, cell);  // MUTANT M-3: the kind is gone',
        "(e)",
    ),
    (
        "M-4-no-engage", "web/server/combat.mjs",
        "  return Math.max(0, Number(row[targetClass]) || 0);",
        "  return 0;  // MUTANT M-4: no pair ever engages",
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
    print("\nPB441_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
