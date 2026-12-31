#!/usr/bin/env python3
"""PB-779 mutant battery - one mutant for each half of the GRADING rule.

web/test/nodes/pb779_load_grade.mjs grades PM 15889 option (i): a load leg is graded best-of-2 and
the leg line names the sample it kept, at the shipped 10x floor (DEFAULT_HEADROOM is not this card's
to move - 15849 section 2).

Mutants:
  M-1-single-sample-graded   the grade pinned to sample 1 (the kept-sample choice removed)
                             -> red on its own clause "(a) the grade kept a short sample": the kept
                             sample no longer clears the 10x floor, so the run prints a WARN (PB-1070)
  M-2-kept-sample-unnamed    the leg line no longer names the kept sample                  -> (a) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb779_load_grade_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb779_load_grade_mutants", env_prefix="PB779")

NODE = "pb779_load_grade.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOAD = "web/test/nodes/load_test.mjs"

MUTANTS = [
    # The kept sample. Grading sample 1 only is the read the card exists to stop paying for: on the
    # 6.9x-then-10.2x fixture the grade keeps the worse 6.9x read, and since PB-823 the floor is a
    # WARN, so that run prints an absolute WARN line - the kept sample no longer clears the floor.
    # That is the grading half's OWN observable, distinct from the leg-line naming clause M-2 also
    # emits (frodo #20278). The former arm "(a) the two-sample fixture left red" died with PB-823: a
    # short read no longer throws, it warns, so the row re-keys to the WARN observable.
    (
        "M-1-single-sample-graded", LOAD,
        "  const keptAt = taken.reduce((bestAt, sample, at) => (sample.score > taken[bestAt].score ? at : bestAt), 0);",
        "  const keptAt = 0; // MUTANT M-1: the grade pinned to sample 1",
        "(a) the grade kept a short sample",
    ),
    # The naming half. A leg line that says "best kept" without saying WHICH sample cannot tell a
    # reader whether the kept read was the first or the re-take, which is why the second exists.
    (
        "M-2-kept-sample-unnamed", LOAD,
        "  const kept = \"kept sample \" + (keptAt + 1) + \"/\" + taken.length + \" tick \" + report.tickHeadroom +\n    \"x / round \" + report.roundHeadroom + \"x\";",
        "  const kept = \"\"; // MUTANT M-2: the kept sample is no longer named",
        "(a) the leg line does not name the kept sample",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=300,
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
        red_by_name = rc != 0 and arm in out
        rows.append((name, "RED(by %s)" % arm if red_by_name else "NOT RED(rc=%d)" % rc, rc))
        logs.append("===== " + name + " (rc=" + str(rc) + ", expected arm: " + arm + ")\n" + out)
        print("%-28s %-10s rc=%d" % (name, "RED" if red_by_name else "NOT-RED", rc))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not (row[1] == "PASS" or row[1].startswith("RED"))]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))
    print("\nPB779_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
