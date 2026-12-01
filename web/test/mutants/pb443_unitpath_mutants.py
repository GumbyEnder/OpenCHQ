#!/usr/bin/env python3
"""PB-443 mutant battery - every arm of the unit-path status has a bite.

web/test/nodes/pb443_unitpath.mjs grades, on a real 1942 board, an ordered unit's hover tip ("Moving"),
the "Unit Path" caption, the ~2 Hz phase with a steady prefers-reduced-motion branch, and the arrival
that clears both words.

Three mutants:
  M-1 no-moving-word     the tip never says "Moving"                       -> (1) red
  M-2 never-clears       the tip says "Moving" even with an empty path     -> (3) red
  M-3 ignores-reduced    the blink phase runs even under reduced motion    -> (2) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb443_unitpath_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb443_unitpath_mutants", env_prefix="PB443")

NODE = "pb443_unitpath.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-no-moving-word", "web/public/badges.mjs",
        '  if (group.top && Array.isArray(group.top.path) && group.top.path.length > 0) state.push("Moving");',
        "  // MUTANT M-1: the tip never says Moving",
        "(1)",
    ),
    (
        "M-2-never-clears", "web/public/badges.mjs",
        '  if (group.top && Array.isArray(group.top.path) && group.top.path.length > 0) state.push("Moving");',
        '  if (group.top) state.push("Moving");  // MUTANT M-2: Moving never clears',
        "(3)",
    ),
    (
        "M-3-ignores-reduced", "web/public/unitpath.mjs",
        "  if (opts.reducedMotion === true) return true;",
        "  if (false) return true;  // MUTANT M-3: reduced motion is ignored",
        "(2)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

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
        print("\nlog " + LOG)
    print("\nPB443_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
