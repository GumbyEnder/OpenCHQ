#!/usr/bin/env python3
"""PB-460 mutant battery - every seam of the "Enemy carrier spotted" line has a bite.

web/test/nodes/pb460_carrier_spotted.mjs grades the producer on a real 1942 board:
  (a) a red carrier entering blue's sight with no contact reads EXACTLY "Enemy carrier spotted" -
      no digits, no place clause, no sea clause - on the carrier's own cell, and red's view of
      blue's carrier says the same thing;
  (b) once per sighting: a carrier that holds still is not re-announced, one that leaves sight and
      returns is;
  (c) the level gate: painted at 3, hidden at 2/1/0, the strip names it at 3 and not at 2;
  (d) the controls: a cruiser keeps "an enemy is in sight ...", a sub keeps "Enemy sub spotted",
      and a stacked group containing a carrier keeps its own count sentence.

Six mutants:
  M-1 carrier-wording-dropped   the carrier branch is gone, every hull reads generic  -> (a) red
  M-2 carrier-reads-as-sub      the carrier line borrows the submarine's words        -> (a) red
  M-3 carrier-line-takes-place  the carrier line grows a city-relative place clause   -> (a) red
  M-4 cruiser-is-carrier        a cruiser in the carrier slot takes the carrier line  -> (d) red
  M-5 stack-collapsed           the single-piece path swallows stacked groups         -> (d) red
  M-6 spotted-survives-level-2 a "spotted" warning survives the level-2 rung      -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb460_carrier_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb460_carrier_mutants", env_prefix="PB460")

NODE = "pb460_carrier_spotted.mjs"
RUNNER = "web/test/run-one-node.mjs"

CARRIER_BRANCH = '    if (String((group[0] && group[0].kind) || "") === "carrier") return "Enemy carrier spotted";'

MUTANTS = [
    (
        "M-1-carrier-wording-dropped", "web/server/log.mjs",
        CARRIER_BRANCH,
        "    // MUTANT M-1: a carrier reads like any other enemy sighting",
        "(a)",
    ),
    (
        "M-2-carrier-reads-as-sub", "web/server/log.mjs",
        CARRIER_BRANCH,
        '    if (String((group[0] && group[0].kind) || "") === "carrier") return "Enemy sub spotted";  // MUTANT M-2',
        "(a)",
    ),
    (
        "M-3-carrier-line-takes-place", "web/server/log.mjs",
        CARRIER_BRANCH,
        '    if (String((group[0] && group[0].kind) || "") === "carrier") return "Enemy carrier spotted " + (place || "");  // MUTANT M-3',
        "(a)",
    ),
    (
        "M-4-cruiser-is-carrier", "web/server/log.mjs",
        CARRIER_BRANCH,
        '    if (String((group[0] && group[0].kind) || "") === "carrier" || String((group[0] && group[0].kind) || "") === "cruiser") return "Enemy carrier spotted";  // MUTANT M-4',
        "(d)",
    ),
    (
        "M-5-stack-collapsed", "web/server/log.mjs",
        "  if (count === 1) {",
        "  if (count >= 1) {  // MUTANT M-5",
        "(d)",
    ),
    (
        # PB-460 / PM 11841: the row claimed six mutants and listed five, so the sixth is the arm
        # the battery was thin on. Arms (b) once-per-sighting and (c) level gate had no bite; this
        # widens the level-2 rung so a "spotted" warning survives a level that must hide it.
        "M-6-spotted-survives-level-2", "web/public/messagelevel.mjs",
        '  if (at === 2) return tag === "threat" || tag === "serious";',
        '  if (at === 2) return tag === "threat" || tag === "serious" || tag === "spotted";  // MUTANT M-6',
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
    print("\nPB460_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
