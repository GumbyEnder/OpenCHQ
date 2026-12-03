#!/usr/bin/env python3
"""PB-543 mutant battery - the paradrop page leg must bite when the drop's own costs are gone.

tests/e2e/pb296b-paradrop.mjs grades, from the page:
  (1) the infantry LANDS on the chosen cell;
  (2) the drop costs config combat.paradropLoss (manual p.50's 25%);
  (3) the aircraft stays home and goes UNREADY for a mission's flight (air.strikeRounds).

The card (PM 12752) asks for one mutant that skips paradropLoss and must red the leg. M-2 is added
because check (3) is the other half of manual p.25 rule 2 and nothing else in this leg proves that
arm can fail - a leg that only reds on (2) would grade the plane's readiness as text.

M-1 loss-skipped     piece.strength keeps `before`                       -> check (2)
M-2 plane-stays-ready  the aircraft's inactiveUntil is never written      -> check (3)

"red as required" means rc != 0 AND the output carries the arm's own FAIL line.

Usage:  python3 web/test/mutants/pb543_paradrop_loss_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; without it the leg cannot mount a board.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb543_paradrop_loss_mutants", env_prefix="PB543")

LEG = "tests/e2e/pb296b-paradrop.mjs"
AIR = "web/server/air.mjs"

ARMS = {
    "loss": "the drop costs config's paradropLoss",
    "ready": "the aircraft goes unready for a mission's flight",
}

MUTANTS = [
    (
        "M-1-loss-skipped", AIR,
        "  piece.strength = Math.max(0, Number((before - loss).toFixed(2)));",
        "  piece.strength = before; // MUTANT M-1: the drop costs the infantry nothing",
        ARMS["loss"],
    ),
    (
        "M-2-plane-stays-ready", AIR,
        "  if (cost > 0) plane.inactiveUntil = (Number(match.round) || 0) + cost;",
        "  if (false) plane.inactiveUntil = (Number(match.round) || 0) + cost; // MUTANT M-2",
        ARMS["ready"],
    ),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb543-" + tag + "-"))
    proc = subprocess.run(
        ["node", LEG, "--out=" + str(out)], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_leg("clean")
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess"
                  % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg(name)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = ("PASS(red %s)" % arm) if (rc != 0 and found) else ("FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm))
        rows.append((name + " -> " + LEG, verdict, rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-56s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB543_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
