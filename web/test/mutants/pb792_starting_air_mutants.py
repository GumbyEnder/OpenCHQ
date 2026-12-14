#!/usr/bin/env python3
"""PB-792 mutant battery - the aircraft rows, the berth rule, and the port that spawns them.

web/test/nodes/pb792_starting_air.mjs grades the era's starting aircraft: the counts the layout
files hold, the row shape, the spawn, the berth, and (on a licensed host) a re-decode of the bytes.

Mutants:
  M-1-drop-a-row              one aircraft row deleted                  -> (a) red
  M-2-cell-off-every-berth    a plane moved into open ocean            -> (d) red
  M-3-plane-relabelled        a plane's kind changed to a tank         -> (a) red
  M-4-port-skips-aircraft     openingPieces drops the air rows         -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb792_starting_air_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb792_starting_air_mutants", env_prefix="PB792")

NODE = "pb792_starting_air.mjs"
RUNNER = "web/test/run-one-node.mjs"
TABLE = "web/data/dispositions.json"
MATCH = "web/server/match.mjs"

MUTANTS = [
    # The row itself: a dropped plane is a shorter air force than the file holds.
    (
        "M-1-drop-a-row", TABLE,
        '   {\n    "kind": "aircraft",\n    "domain": "land",\n    "x": 10,\n    "y": 62\n   },\n',
        "",
        "(a) 1942 blue carries 6 aircraft rows, the files hold 7",
    ),
    # The berth rule: open ocean with no carrier and no site inside one cell.
    (
        "M-2-cell-off-every-berth", TABLE,
        '    "kind": "aircraft",\n    "domain": "land",\n    "x": 148,\n    "y": 30',
        '    "kind": "aircraft",\n    "domain": "land",\n    "x": 300,\n    "y": 130',
        "(d) 1942 blue: aircraft at 300,130 has no berth",
    ),
    # Kind is what makes a piece air (`placement.layerOf`): relabelled, it is not an aircraft row.
    (
        "M-3-plane-relabelled", TABLE,
        '    "kind": "aircraft",\n    "domain": "land",\n    "x": 183,\n    "y": 25',
        '    "kind": "tank",\n    "domain": "land",\n    "x": 183,\n    "y": 25',
        "(a) 1942 blue carries 6 aircraft rows, the files hold 7",
    ),
    # The port half: the table can be perfect and still place no plane.
    (
        "M-4-port-skips-aircraft", MATCH,
        "      for (const row of force.sides[side]) {",
        '      for (const row of force.sides[side]) {\n        if (row.kind === "aircraft") continue; // MUTANT M-4',
        "(c) 1942 spawned 0 aircraft, the table holds 16",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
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
        print("\nlog " + str(LOG))
    print("\nPB792_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
