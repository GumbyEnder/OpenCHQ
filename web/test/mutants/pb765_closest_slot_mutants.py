#!/usr/bin/env python3
"""PB-765 mutant battery - the closest FREE plate, graded from the outside.

web/test/nodes/pb641_berlin_label.mjs pins Berlin's own-ring gap at the 1280x800 fit against a 2r
(14.4 px) bar, through the real module and the real 1918 round-0 board. web/test/nodes/pb138_
ring_reserve.mjs pins that no two capital plates share ink. This battery proves those two pins are
not asleep on the two ways this fix can be got wrong:

  M-1-coarse-anchors   `capitalLabels` stops appending the fine sweep, which is exactly the rule
                       PB-762 shipped with (eight anchors, three rungs). pb641 must red BY NAME with
                       Berlin's measured 19.5 px against the 14.4 px bar.
  M-2-plain-box        a placed capital reserves its TEXT box again instead of its plate + clear
                       band. pb138 must red with a named plate overlap (Rome/Paris at 1918 @2).

Each mutant must red ITS NODE (rc != 0) AND the output must carry the named arm text - a node that
dies early would otherwise pass as a catch. The clean tree is graded first and every file is
restored byte for byte.

Usage:  python3 web/test/mutants/pb765_closest_slot_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb765_closest_slot_mutants", env_prefix="PB765")

RUNNER = "web/test/run-one-node.mjs"
RENDER = "web/public/render.mjs"

CLEAN_NODES = ["pb641_berlin_label.mjs", "pb138_ring_reserve.mjs"]

SWEEP_PUSH = (
    "  candidates.push(...closestSlotCandidates(text, perChar, height, x, y, r,\n"
    "    spread.length ? spread[spread.length - 1] : r + 3 + badge * 1.4));"
)

RESERVE_PUSH = ("    occupied.push(labelReserve(box));\n"
                "    entry.placed = true;")

MUTANTS = [
    (
        "M-1-coarse-anchors", "pb641_berlin_label.mjs", RENDER,
        SWEEP_PUSH,
        "  // MUTANT M-1: the eight anchors at three rungs only (the PB-762 rule)",
        ("Berlin's plate sits 19.5",),
    ),
    (
        "M-2-plain-box", "pb138_ring_reserve.mjs", RENDER,
        RESERVE_PUSH,
        ("    occupied.push(box);  // MUTANT M-2: the text box, not the plate + clear band\n"
         "    entry.placed = true;"),
        ("labels overlap",),
    ),
]


def run_node(node):
    proc = subprocess.run(["node", RUNNER, str(WT), node], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    for node in CLEAN_NODES:
        rc, out = run_node(node)
        rows.append((node + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
        if rc != 0:
            print("the clean tree is already red for %s - the mutants prove nothing" % node)
            logs.append("===== " + node + " clean (rc=" + str(rc) + ")\n" + out)

    for name, node, rel, old, new, arms in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node)
        finally:
            target.write_bytes(original)
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> " + node, verdict, rc))
        logs.append("===== " + name + " (" + node + ", rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - len(CLEAN_NODES)
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB765_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if "clean" not in row[0]])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
