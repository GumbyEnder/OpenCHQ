#!/usr/bin/env python3
"""PB-761 mutant battery - every seam of the engagement trigger has a bite.

web/test/nodes/pb761_report.mjs grades the producer on real 1942 boards:
  (a) carrier as ATTACKER (7123) reports once, on its own cell, and stamps 10
  (b) carrier as TARGET (7126) reports once
  (c) in range with NO exchange is silent - the proximity reading is gone
  (d) a stationary submarine that fires reports (7116)
  (e) a submarine that MOVED this pass stays silent (7116's `bVar2 & 7`)
  (f/g) the acquisition report (7525) re-announces on the tenth visit, not before
  (h) a fully MOVING viewer still re-announces a still, quiet-expired contact (PB-770)
  (i) the settle counter gives one report per ten visits, not one per exchange
  (j) the counter survives a save/reload
  (k) no damage or cadence delta
  (l) a MOVING acquired submarine stays silent, and speaks the round it stops

Mutants:
  M-1-proximity-restored        any enemy submarine in range re-raises the carrier line -> (c) red
  M-2-sub-moving-allowed        a moving boat announces itself                     -> (e) red
  M-3-no-settle-counter         every exchange reports again                       -> (i) red
  M-4-viewer-still-gate-restored the PB-761 narrowing put back: a moving viewer is
                                silent again                                        -> (h) red
  M-5-acquired-still-gate-dropped RETIRED at PB-887: the movedRound gate it dropped was
                                retired by PB-777 and no live single-site mutation reddens (l)
                                alone - see the retirement note at the MUTANTS list.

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
    # PB-887 re-anchor: PB-777 replaced the movedRound term with the activity/settle counter pair.
    # The old mutant dropped the state gate and kept reportReady+firedIn; the live equivalent drops
    # both counter gates and keeps the same two - structurally identical. In arm (e)'s fixture both
    # counters hold the silence (the fixture plants activity; the sight-memory pass re-stamps
    # settleQuiet while the boat is active), so dropping one alone flips nothing. Measured red at
    # (e): "a boat whose activity counter is non-zero announced itself".
    (
        "M-2-sub-moving-allowed", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0\n        && firedIn(sub.id)",
        "      (sub) => reportReady(sub, turn)\n        && firedIn(sub.id)  // MUTANT M-2: the acted-upon counters no longer gate",
        "(e)",
    ),
    (
        "M-3-no-settle-counter", "web/server/log.mjs",
        "      (carrier) => reportReady(carrier, turn) && (firedIn(carrier.id) || hitIn(carrier.id, side))",
        "      (carrier) => (firedIn(carrier.id) || hitIn(carrier.id, side))  // MUTANT M-3",
        "(i)",
    ),
    (
        "M-4-viewer-still-gate-restored", "web/server/log.mjs",
        "  const watchers = (match.pieces || []).filter((unit) => unit && unit.side === side);",
        "  const watchers = (match.pieces || []).filter((unit) => unit && unit.side === side && Number(unit.movedRound) !== turn);  // MUTANT M-4",
        "(h)",
    ),
    # PB-887: M-5-acquired-still-gate-dropped is RETIRED, not re-anchored. Its anchor - the acquire
    # block's `if (Number(target.movedRound) === turn) continue;` - was retired by PB-777 (the exe's
    # counter is activity, not move state; frodo 15770), and no live single-site mutation reddens
    # arm (l) alone: the acquire block's activityOf/settleOf/reportReady gates are each redundant
    # through the round-11 ten-visit clock (dropping any one leaves the re-announcement at round
    # 11, because each gate holds what the others do not), and dropping all three reddens arm (f)
    # first - the wrong arm - since fail() aborts at the first failure. Arm (l) itself is unchanged
    # and still graded by the node; the rule this mutant broke no longer exists in the port.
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
