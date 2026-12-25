#!/usr/bin/env python3
"""PB-961 mutant battery - the per-seat wire-payload leak matrix, graded from the wire out.

web/test/nodes/pb961_seat_payload_leak_matrix.mjs pins what forSeat() hands a seat: its own pieces
plus only the enemy pieces a liveSight()/seenReason() source explains, checked per seat x round x
enemy class against a hand-derived literal table (the six exe radius bytes and the FUN_188b_0216
X-wrap metric - NOT insideSight, which would make the guard a tautology).

This battery proves the node is not asleep on the three ways the seat payload can be got wrong. All
three mutate web/server/view.mjs - the payload path - and none touches web/server/rules.mjs, which
pb762's battery owns (anti-duplication at the battery level):

  M-1-leak-drop-filter     the `if (!source) continue` in the enemy loop is dropped, so every enemy
                           piece rides into the payload whether or not a source explains it. The
                           one-cell-out pieces of all five classes LEAK.
  M-2-blind-enemy-loop     the enemy loop ships nothing (unconditional continue), so even the pieces
                           a live source DOES explain go missing. The boundary pieces of all five
                           classes go MISSING.
  M-3-memory-door-leak     seenReason's final `return null` becomes `return "sight"`, so the memory
                           door explains every enemy even with no live eye and no memory of one. The
                           one-cell-out pieces LEAK again, from a different code path than M-1.

Each mutant must red the NODE (rc != 0) AND the output must carry BOTH named arm lines - a node that
died early would otherwise pass as a catch. The clean tree is graded first, and every mutated file is
restored byte for byte with its md5 transcribed from on-disk evidence before and after (PB-961 AC3).

Usage:  python3 web/test/mutants/pb961_seat_payload_leak_matrix_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb961_seat_payload_leak_matrix_mutants", env_prefix="PB961")

NODE = "pb961_seat_payload_leak_matrix.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"

FILTER_LINE = "    if (!source) continue;\n"
MEMORY_ANCHOR = (
    "  return null;\n"
    "}\n"
    "\n"
    "function visibleEnemy(unit, ownPieces, match, side, now, hidden) {"
)
MEMORY_MUTED = (
    "  return \"sight\"; // MUTANT M-3 (PB-961): the memory door explains every enemy\n"
    "}\n"
    "\n"
    "function visibleEnemy(unit, ownPieces, match, side, now, hidden) {"
)

# (name, relative file, original, mutated, expected arm lines)
MUTANTS = [
    ("M-1-leak-drop-filter", VIEW, FILTER_LINE,
     "    // MUTANT M-1 (PB-961): the seat filter is dropped; every enemy rides along\n",
     ("pb961 (1)", "pb961 (2)")),
    ("M-2-blind-enemy-loop", VIEW, FILTER_LINE,
     "    continue; // MUTANT M-2 (PB-961): the enemy loop ships nothing\n",
     ("pb961 (1)", "pb961 (2)")),
    ("M-3-memory-door-leak", VIEW, MEMORY_ANCHOR, MEMORY_MUTED,
     ("pb961 (1)", "pb961 (2)")),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
    return proc.returncode, proc.stdout


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE)
        logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arms in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        before = md5(target)
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        after = md5(target)
        restored = "RESTORED" if before == after else "NOT-RESTORED %s != %s" % (before, after)
        missing = [arm for arm in arms if arm not in out]
        if rc != 0 and not missing:
            verdict = "PASS(red %s, %s)" % ("+".join(arms), restored)
        elif rc == 0:
            verdict = "FAIL(green, %s)" % restored
        else:
            verdict = "FAIL(red without %s, %s)" % (", ".join(missing), restored)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== %s (node, rc=%d, md5 %s)\n%s" % (name, rc, after, out))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB961_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
