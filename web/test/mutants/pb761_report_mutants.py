#!/usr/bin/env python3
"""PB-761 mutant battery - every seam of the engagement trigger has a bite.

web/test/nodes/pb761_report.mjs grades the producer on real 1942 boards:
  (a) carrier as ATTACKER (7123) reports once, on its own cell, and stamps 10
  (b) carrier as TARGET (7126) reports once
  (c) in range with NO exchange is silent - the proximity reading is gone
  (d) a stationary submarine that fires reports (7116)
  (e) a submarine that MOVED this pass stays silent (7116's `bVar2 & 7`)
  (f/g) the acquisition report (7525) re-announces on the tenth visit, not before
  (h) a moving viewer never re-announces
  (i) the settle counter gives one report per ten visits, not one per exchange
  (j) the counter survives a save/reload
  (k) no damage or cadence delta

Mutants:
  M-1-proximity-restored        any enemy submarine in range re-raises the carrier line -> (c) red
  M-2-sub-moving-allowed        a moving boat announces itself                     -> (e) red
  M-3-no-settle-counter         every exchange reports again                       -> (i) red
  M-4-acquirer-movement-ignored a viewer under way still re-announces              -> (h) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb761_report_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb761_report_mutants", env_prefix="PB761")

NODE = "pb761_report.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-proximity-restored", "web/server/log.mjs",
        "      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side))",
        '      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side) || match.pieces.some((u) => u && u.side !== side && u.kind === "submarine"))  // MUTANT M-1',
        "(c)",
    ),
    (
        "M-2-sub-moving-allowed", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && Number(sub.movedRound) !== turn && firedIn(sub.id)",
        "      (sub) => reportReady(sub, turn) && firedIn(sub.id)  // MUTANT M-2",
        "(e)",
    ),
    (
        "M-3-no-settle-counter", "web/server/log.mjs",
        "      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side))",
        "      (carrier) => (firedIn(carrier.id) || hitIn(carrier.id, side))  // MUTANT M-3",
        "(i)",
    ),
    (
        "M-4-acquirer-movement-ignored", "web/server/log.mjs",
        "  const watchers = (match.pieces || []).filter((unit) => unit && unit.side === side && Number(unit.movedRound) !== turn);",
        "  const watchers = (match.pieces || []).filter((unit) => unit && unit.side === side);  // MUTANT M-4",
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
    print("\nPB761_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
