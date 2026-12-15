#!/usr/bin/env python3
"""PB-797 mutant battery - the era cash floor ends BUYING, not the pass.

web/test/nodes/pb797_floor_ends_buying_only.mjs grades `ai_turn_process @ 107e:3bd0`'s floor through
the production door, bot.ordersFor: the floor's only return is `return local_4` (:3266, tested :3257),
the count of units bought that 0bd6:1218 charges back into `local_c`. A seat under the floor buys
nothing and still defends, flies and marches in the SAME pass, in 1942 and 1986.

Mutants:
  M-1-head-return-restored  PB-481's pass head is put back: the pass returns at the floor
                            -> (a) red (the defence tail never ran / the march never ran)
  M-2-buy-gate-dropped      the floor no longer gates the pass's own buy
                            -> (d) red (29.999b, over the 10b price and under the 30b floor, bought)
  M-3-note-dropped          the floor note stops carrying `buysFloored`
                            -> (a) red (the under-floor pass carried 0 floor notes)

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb797_floor_ends_buying_only_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb797_floor_ends_buying_only_mutants", env_prefix="PB797")

NODE = "pb797_floor_ends_buying_only.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

NOTE_TAIL = """        + "nothing (:3266 returns local_4, the buy count - the pass itself runs)",
    });
  }
"""

MUTANTS = [
    # :3266: `return local_4` ends the BUYING. PB-481 read it as a pass guard; restoring that is the
    # exact regression the card names.
    (
        "M-1-head-return-restored", BOT,
        NOTE_TAIL,
        NOTE_TAIL + "    return events; // MUTANT M-1: PB-481's pass-level return is back\n",
        "(a) 1942: the defence tail never ran",
    ),
    # The floor is a BUY gate: drop it at the pass's own buy and a floored seat buys again.
    (
        "M-2-buy-gate-dropped", BOT,
        # PB-807 moved 0bd6's purchase into the loop's visit hook, so the buy gate now lives there.
        "    if (boughtAtVisit || spent >= budget || buysFloored()) return;",
        "    if (boughtAtVisit || spent >= budget) return; // MUTANT M-2: the floor no longer gates the buy",
        "(d) 29.999b bought",
    ),
    # The note is the operator's only evidence of WHY nothing was bought.
    (
        "M-3-note-dropped", BOT,
        "      buysFloored: true,",
        "      buysFloored: false, // MUTANT M-3: the note stops naming the floor",
        "(a) 1942: the under-floor pass carried 0 floor notes",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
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
    print("\nPB797_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
