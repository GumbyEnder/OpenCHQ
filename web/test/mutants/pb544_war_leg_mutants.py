#!/usr/bin/env python3
"""PB-544 mutant battery - the 1986 war leg must bite at each arm, and at that arm only.

tests/e2e/pb544-paradrop-1986.mjs grades three arms from the page:
  arm 1  a 1986 cold-war room refuses Air > Paradrop with "Only during war" and moves nothing;
  arm 2  the mandatory counter is run out at the bot's pace, and Begin Hostilities is refused at
         > 0 and accepted at 0;
  arm 3  after the war, the drop lands, pays the exe's S - trunc(S/5) (PB-542; config
         combat.paradropLoss only sizes the divisor) and tires the plane.

The card (PB-544 AC4) asks for two mutants and names the arms they must red:
  M-1  the cold war stops refusing an air mission  -> arm 1 ONLY
  M-2  the drop stops costing the infantry strength -> arm 3 ONLY

"only" is the load-bearing half: the leg buys a separate peace pair and war pair so a mutant that
lets the drop fire at peace cannot cascade into arm 3, and the battery enforces that by failing a row
that reds any other arm.

"red as required" means rc != 0 AND the arm's own FAIL line in the output.

Usage:  python3 web/test/mutants/pb544_war_leg_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; without it the leg cannot mount a board.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb544_war_leg_mutants", env_prefix="PB544")

LEG = "tests/e2e/pb544-paradrop-1986.mjs"
AIR = "web/server/air.mjs"

PEACE_GATE = '  if (match && !match.over && peaceActive(match)) return { error: "Only during war" };'
LOSS_LINE = "  piece.strength = before - loss;"

MUTANTS = [
    (
        "M-1-peace-gate-removed", AIR, PEACE_GATE,
        '  if (false && match && !match.over && peaceActive(match)) return { error: "Only during war" }; // MUTANT M-1: the cold war no longer refuses an air mission',
        "arm 1:", ("arm 2:", "arm 3:"),
    ),
    (
        "M-2-loss-skipped", AIR, LOSS_LINE,
        "  piece.strength = before; // MUTANT M-2: the drop costs the infantry nothing",
        "arm 3: the drop costs", ("arm 1:", "arm 2:"),
    ),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb544-" + tag + "-"))
    proc = subprocess.run(
        ["node", LEG, "--out=" + str(out)], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def arm_fail_lines(out):
    return [line for line in out.splitlines() if line.startswith("FAIL arm ")]


def main():
    rows = []
    logs = []

    rc, out = run_leg("clean")
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
        for line in arm_fail_lines(out):
            print("  " + line)
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))

    for name, rel, old, new, arm, others in MUTANTS:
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
        fails = arm_fail_lines(out)
        hit = any(arm in line for line in fails)
        bleed = [line for line in fails if any(other in line for other in others)]
        if rc != 0 and hit and not bleed:
            verdict = "PASS(red %s only)" % arm
        elif rc == 0:
            verdict = "FAIL(green)"
        elif not hit:
            verdict = "FAIL(red without the arm: %s)" % arm
        else:
            verdict = "FAIL(bled into another arm: %s)" % bleed[0]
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
    print("\nPB544_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
