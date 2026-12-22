#!/usr/bin/env python3
"""PB-481 mutant battery - the AI pass's cash floor stands on six seams.

web/test/nodes/pb481_bot_cash_floor.mjs grades the floor row at decompiled.c :3256-3266 (inside
`ai_turn_process` @ 107e:3bd0) through the production door, bot.ordersFor. The node was RE-CUT by
PB-797: the floor ends BUYING, its only return being `return local_4` (:3266), so

  (i)  a seat under the floor buys NOTHING, still files orders, and cancels none of the paths the
       seat already had;
  (ii) the floor per era row (1918=10 all game; 9999=10 before round 30 then 20 while the other
       capital is unfound, 30 once found; every other era 30), the `< floor` boundary, and the
       per-seat gate on the exported capitalVisible;
  (iii) a 1918 bot-vs-bot leg still progresses and ENDS with one seat broke;
  (iv) units already under orders keep moving while their seat is broke.

Six mutants:
  M-1 floor-1918-is-30       the era-0 row falls through to the default            -> (ii) red
  M-2 concealed-early-30     the pre-round-30 concealed floor becomes 30           -> (ii) red
  M-3 concealed-late-10      the from-round-30 concealed floor becomes 10          -> (ii) red
  M-4 concealed-visible-10   the per-seat capitalVisible gate is forced closed     -> (ii) red
  M-5 default-floor-10       the default row becomes 10                            -> (ii) red
  M-6 buy-gate-dropped       the floor no longer gates the pass's own buy          -> (ii) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb481_bot_cash_floor_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb481_bot_cash_floor_mutants", env_prefix="PB481")

NODE = "pb481_bot_cash_floor.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MUTANTS = [
    (
        "M-1-floor-1918-is-30", BOT,
        '  if (era === "1918") return BOT_CASH_FLOOR_1918;',
        '  if (era === "1918") return BOT_CASH_FLOOR;  // MUTANT M-1',
        "pb481: (ii)",
    ),
    (
        "M-2-concealed-early-30", BOT,
        "const BOT_CASH_FLOOR_HIDDEN = 10;   // era 4 while the other capital is unfound, before round 30",
        "const BOT_CASH_FLOOR_HIDDEN = 30;   // MUTANT M-2: era 4 while the other capital is unfound, before round 30",
        "pb481: (ii)",
    ),
    (
        "M-3-concealed-late-10", BOT,
        "const BOT_CASH_FLOOR_HIDDEN_LATE = 20; // 0x14, the same row from round 30 (`0x1e < 0x1476`)",
        "const BOT_CASH_FLOOR_HIDDEN_LATE = 10; // MUTANT M-3: the same row from round 30",
        "pb481: (ii)",
    ),
    (
        "M-4-concealed-visible-10", BOT,
        "    if (!capitalVisible(match, side, opposite(side), own)) {",
        "    if (true) {  // MUTANT M-4: the per-seat capitalVisible gate is forced closed",
        "pb481: (ii)",
    ),
    (
        "M-5-default-floor-10", BOT,
        "const BOT_CASH_FLOOR = 30;          // 0x1e, every era that is not 1918 or a concealed-not-found",
        "const BOT_CASH_FLOOR = 10;          // MUTANT M-5: every era that is not 1918 or a concealed-not-found",
        "pb481: (ii)",
    ),
    # PB-797: the floor is a BUY gate. Drop it at the pass's own buy and a floored seat buys again.
    # PB-887 re-anchor: PB-807 moved the live-round buy into the buyAtVisit closure (:2672); the
    # old anchor's `spent < budget && !buysFloored()` text now exists only on the setup pass
    # (:2622, setupOnly-gated), which the (ii) fixture never runs. The floor term drops the same
    # way at the live site. Measured red at (ii): "29.999b bought nothing: expected 0, got 1".
    (
        "M-6-buy-gate-dropped", BOT,
        "    if (boughtAtVisit || spent >= budget || buysFloored()) return;",
        "    if (boughtAtVisit || spent >= budget) return;  // MUTANT M-6: the floor no longer gates the buy",
        "pb481: (ii) 29.999b bought nothing",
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
        return 1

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
    print("\nPB481_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
