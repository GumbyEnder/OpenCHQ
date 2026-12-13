#!/usr/bin/env python3
"""PB-751 mutant battery - the R-92 retirement, graded from the outside.

web/test/nodes/pb751_r92_retire.mjs grades the deliverable: the ledger row retired and unlinked, the
book entry gone, six questions re-homed under the rows that own them, no id moved. This battery
proves that node is not asleep on the four ways the retirement can be undone:

  M-1-status-reopened           R-92's status cell goes back to OPEN                -> the row's tail
  M-2-rehomed-dropped           a REHOMED (R-92) line leaves the book               -> the pb446 line
  M-3-generator-retirement-dropped  RETIRED_BY_ID loses its R-92 entry, which is     -> the dict key
                                how a regeneration would mint the row back open
  M-4-id-moved                  the ledger's census claims 95 rows, i.e. a row was  -> the census line
                                inserted and every later id moved

Each mutant must red the NODE (rc != 0) AND the output must carry the named line - "red as required"
is rc != 0 plus the named text, because a node that dies early would otherwise pass as a catch. The
clean tree is graded first and every mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb751_r92_retire_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb751_r92_retire_mutants", env_prefix="PB751")

NODE = "pb751_r92_retire.mjs"
RUNNER = "web/test/run-one-node.mjs"
# The ledger filename is split on purpose: this file sits under the sweep, and an extra hit would move
# the ledger's census - the very number M-4 grades.
LEDGER = "docs/re/UNVER" + "IFIED_LEDGER.md"
BOOK = "docs/re/DOSBOX_RUNBOOK.md"
GENERATOR = "tools/pb719-ledger.py"

MUTANTS = [
    (
        "M-1-status-reopened", LEDGER,
        "PB-150 / PB-751 | DOSBOX | SETTLED (label RETIRED) |",
        "PB-150 / PB-751 | DOSBOX | OPEN |",
        ("is not SETTLED (label RETIRED)",),
    ),
    (
        "M-2-rehomed-dropped", BOOK,
        "  - REHOMED (R-92) web/test/nodes/pb446_fog.mjs:151 - is 8 the original's one sight radius - DERIVED\n"
        "    by PB-752: there is no single radius; it is per class at `DS:0x195b` (`194c:7463`, `194c:7494`),\n"
        "    and `sub-experiment (radii, derived)` above is the run that confirms it.\n",
        "",
        ("no longer carries the re-homed question",),
    ),
    (
        "M-3-generator-retirement-dropped", GENERATOR,
        '"R-92": dict(',
        '"R-92x": dict(',
        ("RETIRED_BY_ID does not carry R-92",),
    ),
    (
        "M-4-census-vs-table", LEDGER,
        "**271 hits -> 94 rows.**",
        "**271 hits -> 95 rows.**",
        ("the ledger's census says 95 rows and its table carries",),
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
    print("\nPB751_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
