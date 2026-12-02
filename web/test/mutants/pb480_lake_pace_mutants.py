#!/usr/bin/env python3
"""PB-480 mutant battery - a lake cell is plain ground, and the ocean stays a transport.

web/test/nodes/pb480_lake_pace.mjs grades three arms:
  (a) class-3 lake at (78,41) is 1 beat, and a tank crosses three plain-pace cells in 2 rounds;
  (b) the lake never makes a tank cargo, even when it stops on it;
  (c) the ocean transport legs are unchanged (pace 2, land piece becomes a transport).

Four mutants, each on its own door into the regression:
  M-1 lake-back-in-transport   config.crawlPace.transport = ["ocean","lake"]   -> (a) red
  M-2 lake-beat-row            config.crawlPace.beats.lake = 2                 -> (a) red
  M-3 lake-stamped-cargo       move.mjs stamps terrain 3 as water too          -> (b) red
  M-4 ocean-transport-dropped  config.crawlPace.transport = []                 -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb480_lake_pace_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb480_lake_pace_mutants", env_prefix="PB480")

NODE = "pb480_lake_pace.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
MOVE = "web/server/move.mjs"

TRANSPORT_ONE = '"transport": [\n        "ocean"\n      ],'

MUTANTS = [
    (
        "M-1-lake-back-in-transport", CONFIG,
        TRANSPORT_ONE,
        '"transport": [\n        "ocean",\n        "lake"\n      ],',  # MUTANT M-1
        "pb480: (a)",
    ),
    (
        "M-2-lake-beat-row", CONFIG,
        '"beats": {\n        "forest": 1,',
        '"beats": {\n        "lake": 2,\n        "forest": 1,',  # MUTANT M-2
        "pb480: (a)",
    ),
    (
        "M-3-lake-stamped-cargo", MOVE,
        "  const inWater = isWater(x, y);\n  const cargo = inWater && piece.domain !== \"sea\";",
        "  const inWater = isWater(x, y) || Number(terrainAt(x, y)) === 3;  // MUTANT M-3\n  const cargo = inWater && piece.domain !== \"sea\";",
        "pb480: (b)",
    ),
    (
        "M-4-ocean-transport-dropped", CONFIG,
        TRANSPORT_ONE,
        '"transport": [],',  # MUTANT M-4
        "pb480: (c)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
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
    print("\nPB480_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
