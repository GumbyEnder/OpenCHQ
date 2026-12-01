#!/usr/bin/env python3
"""PB-442 mutant battery - every arm of the carrier stand-off has a bite.

web/test/nodes/pb442_carrier_range.mjs grades two geometries on the 1942 board:
  A. one empty cell (dist^2=4): the carrier fires AND the cruiser returns fire, because the recovered
     0x1956 matrix gives the cruiser threshold 10 and the carrier 17 (COMBAT.md s3);
  B. four cells (dist^2=16): only the carrier fires - the manual's "carriers have a longer range than
     cruisers" stand-off - and the cruiser's strength alone falls.

Three mutants:
  M-1 cruiser-return-fire-at-four  removes BOTH gates that stop a cruiser answering at 4 cells -
                                   the cell prefilter (rangeOf) and the matrix threshold - so the
                                   arm is proved to be enforced twice          -> (b) red
  M-2 carrier-silent               a carrier never fires                       -> (a) red
  M-3 carrier-range-equal          config seaRangeCells drops the carrier to 3 -> ladder red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; every mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb442_carrier_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb442_carrier_mutants", env_prefix="PB442")

NODE = "pb442_carrier_range.mjs"
RUNNER = "web/test/run-one-node.mjs"

# name, [(file, old, new), ...], arm sentence the red must carry
MUTANTS = [
    (
        "M-1-cruiser-return-fire-at-four",
        [
            ("web/server/combat.mjs",
             "  if (piece.domain === \"sea\") return seaRangeFor(piece.kind, combat);",
             "  if (piece.domain === \"sea\") return 4;  // MUTANT M-1a: every sea hull gets the carrier's cells"),
            ("web/server/combat.mjs",
             "  return Math.max(0, Number(row[targetClass]) || 0);",
             "  return Math.max(16, Number(row[targetClass]) || 0);  // MUTANT M-1b: every pair engages at dist^2=16"),
        ],
        "(b)",
    ),
    (
        "M-2-carrier-silent",
        [
            ("web/server/combat.mjs",
             "      const hit = { attacker, target, ...damageFor(attacker, target, combat) };",
             "      if (attacker.kind === \"carrier\") continue;  // MUTANT M-2\n"
             "      const hit = { attacker, target, ...damageFor(attacker, target, combat) };"),
        ],
        "(a)",
    ),
    (
        "M-3-carrier-range-equal",
        [
            ("config/game.json",
             '"value": { "submarine": 2, "cruiser": 3, "carrier": 4 },',
             '"value": { "submarine": 2, "cruiser": 3, "carrier": 3 },'),
        ],
        "ladder:",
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

    for name, edits, arm in MUTANTS:
        originals = {}
        refused = False
        for rel, old, new in edits:
            target = WT / rel
            if target not in originals:
                originals[target] = target.read_bytes()
            text = target.read_bytes().decode("utf-8")
            if text.count(old) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
                refused = True
                break
            target.write_bytes(text.replace(old, new).encode("utf-8"))
        if refused:
            for target, original in originals.items():
                target.write_bytes(original)
            return 1
        try:
            rc, out = run_node()
        finally:
            for target, original in originals.items():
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
    print("\nPB442_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
