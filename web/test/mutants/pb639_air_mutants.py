#!/usr/bin/env python3
"""PB-639 mutant battery - the air-missions arm must be load-bearing.

pb639_air grades the soak policy (tests/e2e/soak-policy.mjs) on frames. Each arm is taken away
here, one at a time, and the owning line in that node has to red:

  M-1-missions-off   airPlanes() answers an empty list, so a ready aircraft with an enemy capital
                     inside the circle is never ordered - the 2023 war goes back to land-only
                     -> "PB-639: a ready aircraft with an enemy capital inside the circle ordered 0
                         strikes (the air missions arm is off)"
  M-2-circle-off     the restricted circle stops being enforced, so a target outside it is ordered
                     and the server answers with a range refusal
                     -> "PB-639: a target outside the restricted circle was still ordered"
  M-3-fourth-slot-only  the air buy goes back to "every fourth purchase" (index % 4 === 3), so an
                     affordable plane with none ready is not bought at the first purchase and the
                     1942 strike from London never gets its aircraft (PM 14166 §3)
                     -> "PB-639: an affordable aircraft with no plane ready was not wanted at the
                         first purchase"

Usage:  python3 web/test/mutants/pb639_air_mutants.py [--worktree <path>] [--log <path>]
"""

import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb639_air_mutants", env_prefix="PB639")

POLICY = WT / "tests/e2e/soak-policy.mjs"
NODE = "pb639_air.mjs"

MUTANTS = [
    ("M-1-missions-off", POLICY,
     "  const rows = Array.isArray(f.air) ? f.air : [];",
     "  const rows = [];",
     "PB-639: a ready aircraft with an enemy capital inside the circle ordered 0 strikes"),
    ("M-2-circle-off", POLICY,
     "    if (d > limit) continue;\n    out.push({ id: s[0], name: s[4], kind, x: cell.x, y: cell.y, d, rank: rank[kind] });",
     "    out.push({ id: s[0], name: s[4], kind, x: cell.x, y: cell.y, d, rank: rank[kind] });",
     "PB-639: a target outside the restricted circle was still ordered"),
    # PM 14166 §3: the buy goes back to the fourth purchase slot, so an affordable plane with none
    # ready is not wanted at the first purchase and the 1942 strike never gets its aircraft.
    ("M-3-fourth-slot-only", POLICY,
     "  return airReady(f) === 0;",
     "  return priorBuys % 4 === 3;",
     "PB-639: an affordable aircraft with no plane ready was not wanted at the first purchase"),
]


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        print("%-40s %s" % (name, verdict))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
