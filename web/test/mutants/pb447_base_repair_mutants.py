#!/usr/bin/env python3
"""PB-447 mutant battery - every arm of the real-board base repair has a bite.

web/test/nodes/pb447_base_repair.mjs grades repair on a REAL 1942 board through site.type == 3 (the
12 rows PB-445 measured, labelled "city" by the asset list), the ownership gate, the cap on a real
city, and the badge's "Repairs" cue.

Three mutants:
  M-1 type-3-skipped      repairSite refuses a type-3 site                   -> (a) red
  M-2 ownership-ignored   repairStep drops the owner test                    -> (b) red
  M-3 cap-dropped         the rate is added without Math.min                 -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb447_base_repair_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb447_base_repair_mutants", env_prefix="PB447")

NODE = "pb447_base_repair.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-type-3-skipped", "web/server/move.mjs",
        "  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site);",
        "  if (Number(site.type) === 3) return false;  // MUTANT M-1: a base stops repairing\n"
        "  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site);",
        "(a)",
    ),
    (
        "M-2-ownership-ignored", "web/server/move.mjs",
        "    const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);",
        "    const friendly = Boolean(site) && repairSite(site, piece);  // MUTANT M-2: anyone's site repairs",
        "(b)",
    ),
    (
        "M-3-cap-dropped", "web/server/move.mjs",
        "    piece.strength = Math.min(max, before + rate);",
        "    piece.strength = before + rate;  // MUTANT M-3: no cap",
        "(c)",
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
    print("\nPB447_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
