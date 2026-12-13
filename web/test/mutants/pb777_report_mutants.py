#!/usr/bin/env python3
"""PB-777 mutant battery - the report gates read the exe's counter and settle byte, not a move state.

web/test/nodes/pb777_report_gate.mjs grades the port of the gate at `194c:0284`/:7525 and the order
bit at `15f4:0322`:
  (c1) a submarine that steps AND fires reports when its record is quiet
  (c2) a wedged, ordered submarine is under way for (b) and still gated for (a)
  (c3) the settle byte silences regardless of the counter
  (c4) a boat that fires two passes running reports ONCE
  (b1)/(b2) the ORDER bit is order-cell vs position-cell
  (e) the counter lives six rounds, the settle ten visits (five port rounds)

Mutants (PB-777 card §4 (d)):
  M-1-gate-on-movedRound          the port's move flag put back in the gate -> (c1) red
  M-2-wedged-counts-as-still      underWay() always false                     -> (b1) red
  M-3-clear-the-counter-each-pass the wrong model of the byte (a per-pass mark) -> (e) red
  M-4-drop-the-settle-term        the gate reads only the counter            -> (c3) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb777_report_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb777_report_mutants", env_prefix="PB777")

NODE = "pb777_report_gate.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    # (a'') retired `movedRound`; a cut that puts the port's own movement flag back into the sub
    # arm silences a boat that stepped and fired in the same round, which is the exe's own case.
    (
        "M-1-gate-on-movedRound", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0\n"
        "        && firedIn(sub.id)",
        "      (sub) => reportReady(sub, turn) && Number(sub.movedRound) !== turn && firedIn(sub.id)"
        "  // MUTANT M-1",
        "(c1) a submarine that stepped and fired produced",
    ),
    # (b): the ORDER bit is order-cell vs position-cell, so a blocked order stays under way.
    (
        "M-2-wedged-counts-as-still", "web/server/combat.mjs",
        "  return Array.isArray(piece.path) && piece.path.length > 0;",
        "  return false;  // MUTANT M-2",
        "(c2) a boat with an order on file is not under way",
    ),
    # The amendment's own police: the byte is NOT a per-pass mark, so a cut that clears it each pass
    # must go red. The clearing is written into the same place the stamp lives.
    (
        "M-3-clear-the-counter-each-pass", "web/server/view.mjs",
        "    if (activityOf(unit, match.round) !== 0) {\n      stampSettle(unit, match.round);",
        "    if (activityOf(unit, match.round) !== 0) {\n      unit.actRound = -1; // MUTANT M-3\n"
        "      stampSettle(unit, match.round);",
        "(e) the counter stayed non-zero for",
    ),
    # And the second term must be read: without it a settled contact re-announces on the counter alone.
    (
        "M-4-drop-the-settle-term", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0\n"
        "        && firedIn(sub.id)",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && firedIn(sub.id)"
        "  // MUTANT M-4",
        "(c3) a settled boat with a quiet counter announced itself",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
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
        print("\nlog " + str(LOG))
    print("\nPB777_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
