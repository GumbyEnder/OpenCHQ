#!/usr/bin/env python3
"""PB-862 mutant battery - every seam the capture/militia/repair guard stands on has a bite.

web/test/nodes/pb862_capture_militia_repair.mjs grades:
  (a) capture persistence, city AND base: the owner byte survives the capturing unit leaving
      through two empty rounds, a unit one cell off changes nothing, only an enemy unit
      occupying the center reverts it (Manual p.23);
  (b) an oil field has NO militia defense: a piece on an enemy-owned facility pays no beat and
      no damage while the same piece on an enemy city still pays the 2 (Manual p.23, card AC1);
  (c) the repair gates: a neutral (unowned) site repairs nobody, a fighting unit on its own city
      repairs nothing, the own-site control rises +rate (Manual p.23; T-015 duel).

Four mutants:
  M-1 capture-persistence-dropped   an empty cell re-opens the site  -> (a) red
  M-2 militia-facility-added        the oil field joins MILITIA_SITES -> (b) red
  M-3 neutral-repair-allowed        the owner gate forgives null      -> (c) red
  M-4 fighting-repair-allowed       the fighting gate is dropped      -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte, md5 before == md5 after, and the worktree is
clean at the end.

Usage:  python3 web/test/mutants/pb862_capture_militia_repair_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb862_capture_militia_repair_mutants", env_prefix="PB862")

NODE = "pb862_capture_militia_repair.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-capture-persistence-dropped", "web/server/economy.mjs",
        '    const owner = site.owner;\n'
        '    if (owner !== "blue" && owner !== "red") continue;\n'
        '    const row = tally[owner];',
        '    // MUTANT M-1: the persistence is gone - an empty cell re-opens the site\n'
        '    if (!side && site.owner !== null) setOwner(match, site, null);\n'
        '    const owner = site.owner;\n'
        '    if (owner !== "blue" && owner !== "red") continue;\n'
        '    const row = tally[owner];',
        "(a)",
    ),
    (
        "M-2-militia-facility-added", "web/server/combat.mjs",
        'const MILITIA_SITES = new Set(["city", "base", "dock", "docks", "capital"]);',
        'const MILITIA_SITES = new Set(["city", "base", "dock", "docks", "capital", "facility"]);  // MUTANT M-2',
        "(b)",
    ),
    (
        "M-3-neutral-repair-allowed", "web/server/move.mjs",
        '    const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);',
        '    const friendly = Boolean(site) && (!site.owner || site.owner === piece.side) && repairSite(site, piece);  // MUTANT M-3',
        "(c)",
    ),
    (
        "M-4-fighting-repair-allowed", "web/server/move.mjs",
        '    if (!friendly || moving || fighting || dryNoRepair) {',
        '    if (!friendly || moving || dryNoRepair) {  // MUTANT M-4: the fighting gate is gone',
        "(c)",
    ),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    touched = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        touched.append((name, rel, before))
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        after = md5(target)
        if before != after:
            rows.append((name + "-restore", "FAIL(md5 %s != %s)" % (before, after), -1))
        found = arm in out
        verdict = "PASS(red %s, md5 %s restored)" % (arm, after[:8]) if (rc != 0 and found and before == after) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ", md5 " + before + " -> " + after + ")\n" + out)

    # The worktree must be clean: no mutant may leave a byte behind.
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
    dirty = [line for line in proc.stdout.splitlines() if line.strip() and "pb862" not in line]
    rows.append(("worktree-clean", "PASS" if not dirty else "FAIL(" + "; ".join(dirty) + ")", 0 if not dirty else 1))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB862_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
