#!/usr/bin/env python3
"""PB-791 mutant battery - the AI's aircraft arm: era gate, ratio boundary, latch, cash, wiring.

web/test/nodes/pb791_ai_aircraft_buy.mjs grades the arm `ai_turn_process @ 107e:3bd0` reaches at
3379-3384: era 0 excluded, own planes under a fifth of the own surface force, the 0xe488 latch, the
price byte, and one purchase that spends a pass action.

Mutants:
  M-1-era-gate-dropped        era 0 (1918) no longer refused             -> (a) red
  M-2-ratio-off-by-one        `share <= air` widened by one              -> (b) red
  M-3-latch-dropped           0xe488 no longer consulted                 -> (d) red
  M-4-cash-gate-dropped       the price byte no longer gates the buy     -> (c) red
  M-5-wiring-cut              ordersFor never calls the arm              -> (e) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb791_ai_aircraft_buy_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb791_ai_aircraft_buy_mutants", env_prefix="PB791")

NODE = "pb791_ai_aircraft_buy.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MUTANTS = [
    # 3379: the whole arm sits inside `0x19e != 0`, so era 0 can never buy one.
    (
        "M-1-era-gate-dropped", BOT,
        '  if (era === "1918") return { buy: false, why: "era 0 (1918): the arm is inside `0x19e != 0` (:3379)" };',
        "  // MUTANT M-1: the era gate is gone",
        "(a) 1918 bought an aircraft",
    ),
    # 3370: the comparison is `share <= air` -> refuse, so air == share is NOT under a fifth.
    (
        "M-2-ratio-off-by-one", BOT,
        "  if (share <= air) {",
        "  if (share - 1 <= air) { // MUTANT M-2",
        "(b) 4 planes against 29 surface records refused",
    ),
    # 0xe488: era 4 starts clear and must earn the latch (:516, :821, :1008).
    (
        "M-3-latch-dropped", BOT,
        "  if (!seatHoldsContact(match, side, mine)) {",
        "  if (false) { // MUTANT M-3",
        "(d) 9999 bought with 20 own records",
    ),
    # 3381: `uVar2 < 0x14 -> return`, i.e. the price byte must be affordable.
    (
        "M-4-cash-gate-dropped", BOT,
        "  if (!Number.isFinite(price) || !Number.isFinite(cash) || cash < price) {",
        "  if (!Number.isFinite(price) || !Number.isFinite(cash) || cash < -1) { // MUTANT M-4",
        "(c) cash 19999 bought a plane",
    ),
    # 1216-1218: 0bd6 hands the army pass its share of the counter, and the arm spends it.
    (
        "M-5-wiring-cut", BOT,
        # PB-794 moved this call site into a loop; the anchor is the arm's own break.
        "      if (!armyAirBuy(match, side, events, level, focus)) break;",
        "      if (false && !armyAirBuy(match, side, events, level, focus)) break; // MUTANT M-5",
        "(e) the pass did not take the arm",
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
    print("\nPB791_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
