#!/usr/bin/env python3
"""PB-794 mutant battery - the army pass as a purchase LOOP charged against the shared counter.

web/test/nodes/pb794_army_pass_budget.mjs grades `ai_turn_process @ 107e:3bd0` (3230-3424): the loop
buys until `param_1` slots are spent, each purchase is one of the pass's three actions, and the
routine's own per-iteration cash floor (:33-34) ends the buying when the bank drops under it.

Mutants:
  M-1-no-charge        a purchase no longer charges `spent`        -> (a) red (spent > cap)
  M-2-single-purchase  the loop breaks after the first buy         -> (a) red (one aircraft)
  M-3-floor-dropped    the per-iteration floor is gone             -> (c) red (2 aircraft at 55b)
  M-4-cap-dropped      the shared counter no longer stops the loop -> (d) red (9 aircraft at 200b)

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb794_army_pass_budget_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb794_army_pass_budget_mutants", env_prefix="PB794")

NODE = "pb794_army_pass_budget.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

# PB-817 moved the kind pick into a two-arm block (air, else the concealed year's kind-0 fallback),
# so this anchor is that block plus the charge it is graded on.
CHARGE = """      if (seatAirBuyGate(match, side).buy) {
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (!armyInfantryBuy(match, side, events, level, focus)) {
        break;
      }
      spent += 1;
"""

MUTANTS = [
    # :186-189: every purchase is one slot of `param_1`; 0bd6:1218 adds the return to `local_c`.
    (
        "M-1-no-charge", BOT,
        CHARGE,
        """      if (seatAirBuyGate(match, side).buy) { // MUTANT M-1: the buy is free
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (!armyInfantryBuy(match, side, events, level, focus)) {
        break;
      }
""",
        "(a) the pass spent",
    ),
    # :23-190: the do-loop repeats until `param_1` buys or nothing is picked.
    (
        "M-2-single-purchase", BOT,
        CHARGE,
        """      if (seatAirBuyGate(match, side).buy) {
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (!armyInfantryBuy(match, side, events, level, focus)) {
        break;
      }
      spent += 1;
      break; // MUTANT M-2: one purchase per pass, PB-791's shape
""",
        "(a) one pass bought 1 aircraft",
    ),
    # :33-34: `uVar2 = cash / 0x28` against the era's floor, re-read every iteration.
    (
        "M-3-floor-dropped", BOT,
        """      const loopBillions = botCashBillions(match, side);
      if (loopBillions !== null && loopBillions < botCashFloor(match, side)) break;
""",
        """      // MUTANT M-3: the per-iteration floor is gone
""",
        # PB-807 moved the floor edges to 49/50b (the node recut); this arm follows the node.
        "(c) at a 49b bank",
    ),
    # :30-31/:187: `local_c < 3` is what bounds the pass; the loop's argument is `3 - local_c`.
    (
        "M-4-cap-dropped", BOT,
        "      if (spent >= budget) break;",
        "      if (spent >= 99) break; // MUTANT M-4: the shared counter no longer bounds the loop",
        "(a) the pass spent",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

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
    print("\nPB794_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
