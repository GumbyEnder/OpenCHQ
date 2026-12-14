#!/usr/bin/env python3
"""PB-805 mutant battery - the air gate's BEAT inside 0bd6's site loop.

web/test/nodes/pb805_air_beat.mjs grades `FUN_107e_0bd6` (decompiled.c 1173-1204, 1256-1258): one
site per visit (1184), the defence on 1190, the garrison hold on 1194, the air gate on 1197 - in that
order, inside the loop - and the dry facility tail AFTER the loop on 1256-1258. Two ordering facts are
what the card is worth, so two mutants, each named by the arm it must red:

  M-1-air-before-garrison  the air gate is asked before the visit's garrison hold -> PB805-visit-order
  M-2-tail-before-air      the facility tail runs BEFORE the loop (so before air) -> PB805-tail-present

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first and each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb805_air_beat_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb805_air_beat_mutants", env_prefix="PB805")

NODE = "pb805_air_beat.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

GARRISON = """    if (spent < budget) {
      const garrison = garrisonPin(match, side, events, 1, claimed, garrisonReset);
      garrisonReset = false;
      if (garrison.actions > 0) {
        spent += garrison.actions;
        for (const id of garrison.pinned) { claimed.add(id); pinned.add(id); }
      }
    }
    // 1197: the air gate, re-tested on every visit and latched by bVar2 once it fires.
    if (spent < budget && !airFired) {
      airAsked += 1;
      if (airSpend === null) airSpend = spent;
      const airActions = airDispatch(match, side, events);
      if (airActions > 0) {
        spent += airActions;
        airFired = 1;
      }
    }
"""

SWAPPED = """    // MUTANT M-1: the air gate is asked before the visit's garrison hold, which is PB-801's shape.
    if (spent < budget && !airFired) {
      airAsked += 1;
      if (airSpend === null) airSpend = spent;
      const airActions = airDispatch(match, side, events);
      if (airActions > 0) {
        spent += airActions;
        airFired = 1;
      }
    }
    if (spent < budget) {
      const garrison = garrisonPin(match, side, events, 1, claimed, garrisonReset);
      garrisonReset = false;
      if (garrison.actions > 0) {
        spent += garrison.actions;
        for (const id of garrison.pinned) { claimed.add(id); pinned.add(id); }
      }
    }
"""

MUTANTS = [
    # 1194 is the garrison hold and 1197 is the air gate: within ONE visit the hold is the earlier beat.
    (
        "M-1-air-before-garrison", BOT, GARRISON, SWAPPED,
        "PB805-visit-order: the visit's rows are",
    ),
    # 1256-1265 is the dry tail, and it sits AFTER the do-loop at 1173-1204: it must never precede a
    # unit row, which is what the batched port's facilityPass-before-air did.
    (
        "M-2-tail-before-air", BOT,
        "  const visited = new Set();\n  const claimed = new Set();",
        """  // MUTANT M-2: the facility tail is asked BEFORE the loop, i.e. before air - the port's old
  // order. It does not charge the counter, so only the ORDER moves and the arm that reds is the one
  // that grades the order.
  facilityPass(match, side, events, budget - spent + 1, null);
  const visited = new Set();
  const claimed = new Set();""",
        "PB805-tail-after-air: the facility row is not after the air row",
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
    print("\nPB805_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
