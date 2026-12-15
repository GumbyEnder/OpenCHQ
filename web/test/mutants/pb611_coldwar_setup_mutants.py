#!/usr/bin/env python3
"""PB-611 mutant battery - the cold-war pass must survive with its purchase in it.

web/test/nodes/pb611_coldwar_setup_buy.mjs grades, on real rooms:
  (a) 2023 solo -> Solo to Two-Player: the computer bought its army in the cold war and red's own
      seat frame carries it (the board and the frame agree);
  (b) a plain two-human 2023 launch: each seat's own setup buy rides its own frame;
  (c) every era (1942, 1986, 2023, 9999): red's frame carries red's pieces after the handover;
  (d) the cold war still issues no ORDER: no red piece carries a path, botActions holds no order.

M-1 t035-gate-whole-pass  the peace gate goes back around the WHOLE bot pass (the shipped shape):
                          a setup buy is skipped too, so 2023's board keeps 0 red pieces and
                          (a) reds. This is the exact regression PB-611 repairs.
M-2 no-setup-buy-at-deal  the deal-time buy is removed, so a FRESH 2023 room with the clock held
                          carries 0 red pieces until someone presses play; (e) reds. This is the
                          served d598510 shape the PM's live arms (1)/(2) measured.

"red as required" means rc != 0 AND the output carries the arm's own FAIL line.
The clean tree must be green first, or the mutant proves nothing.

Usage:  python3 web/test/mutants/pb611_coldwar_setup_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb611_coldwar_setup_mutants", env_prefix="PB611")

LEG = "web/test/nodes/pb611_coldwar_setup_buy.mjs"
NODE = "pb611_coldwar_setup_buy.mjs"
LOBBY = "web/server/lobby.mjs"

MUTANTS = [
    (
        "M-1-t035-gate-whole-pass", LOBBY,
        "          issued = botOrders(room.match, side, { setup: peaceActive(room.match), trace: passTrace }) || [];",
        "          if (!peaceActive(room.match)) issued = botOrders(room.match, side) || []; // MUTANT M-1",
        "(a)",
    ),
    (
        "M-2-no-setup-buy-at-deal", LOBBY,
        "    setupBuyAtDeal(room, other);",
        "    // setupBuyAtDeal(room, other); // MUTANT M-2",
        "(e) fresh 2023 room",
    ),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb611-" + tag + "-"))
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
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
    print("\nPB611_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
