#!/usr/bin/env python3
"""PB-762 mutant battery - the per-class sight radius, graded from the outside.

web/test/nodes/pb762_perclass_sight.mjs pins the exe's radius column (DS:0x195b, column 5 of the 6x6
matrix at DS:0x1956 = 26, 10, 17, 26, 37, 20 for classes 0-5), the viewer's class map (DS:0x194c, ten
bytes, kinds 0-9), the metric (FUN_188b_0216: wrapped dx^2 + dy^2, X wraps past 0xa0 by 0x140, Y does
not) and the rule that the VIEWER'S class picks the radius - not the target's, not one number for
everybody.

This battery proves the node is not asleep on the four ways that rule can be got wrong:

  M-1-restores-8-chebyshev   insideSight answers every viewer with the old `sightCells` Chebyshev
                             box (8 cells), which is exactly the rule PB-762 replaced. The class-0
                             border pair reds: the outside cell (5,2) is Chebyshev 5, still <= 8.
  M-2-exclusive-compare      the sweep's compare becomes `<` instead of `<=`, so a cell sitting on the
                             radius is reported OUTSIDE.
  M-3-no-x-wrap              distance2 stops wrapping X (raw |dx|), so the seam case (x 319 against
                             x 2 = 3 cells round the cylinder) reads 317.
  M-4-column-4               rules.mjs reads column 4 instead of column 5, so the six radii stop
                             matching the exe's own-radius column.

Each mutant must red the NODE (rc != 0) AND the output must carry the named arm line - a node that
dies early would otherwise pass as a catch. The clean tree is graded first and every file is restored
byte for byte.

Usage:  python3 web/test/mutants/pb762_perclass_sight_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb762_perclass_sight_mutants", env_prefix="PB762")

NODE = "pb762_perclass_sight.mjs"
RUNNER = "web/test/run-one-node.mjs"
RULES = "web/server/rules.mjs"

INSIDE_OLD = (
    "export function insideSight(from, to) {\n"
    "  const r2 = sightRadius2(from);\n"
    "  if (r2 === null) return sightGap(from, to) <= sightCells();\n"
    "  return distance2(from, to) <= r2;\n"
    "}"
)

MUTANTS = [
    (
        "M-1-restores-8-chebyshev", RULES,
        INSIDE_OLD,
        "export function insideSight(from, to) {\n"
        "  // MUTANT M-1: the pre-PB-762 rule - one 8-cell Chebyshev box for every viewer\n"
        "  return sightGap(from, to) <= sightCells();\n"
        "}",
        ("pb762 (3)",),
    ),
    (
        "M-2-exclusive-compare", RULES,
        "  return distance2(from, to) <= r2;",
        "  return distance2(from, to) < r2;  // MUTANT M-2: the sweep's compare is exclusive",
        ("pb762 (3)",),
    ),
    (
        "M-3-no-x-wrap", RULES,
        "  const dx = Math.min(rawX, CELL_W - rawX);\n"
        "  const dy = Math.abs(Number(a && a.y) - Number(b && b.y));\n"
        "  return dx * dx + dy * dy;",
        "  const dx = rawX;  // MUTANT M-3: X no longer wraps round the cylinder\n"
        "  const dy = Math.abs(Number(a && a.y) - Number(b && b.y));\n"
        "  return dx * dx + dy * dy;",
        ("pb762 (2)",),
    ),
    (
        "M-4-column-4", RULES,
        "    const value = Number(row[5]);",
        "    const value = Number(row[4]);  // MUTANT M-4: column 4 is an engage threshold, not the radius",
        ("pb762 (1)",),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
    return proc.returncode, proc.stdout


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
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB762_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
