#!/usr/bin/env python3
"""PB-648 mutant battery - the movement floor is what makes a parked leg a red.

PB-648 adds `floorViolations` (tests/e2e/soak-floor.mjs), folded into the soak's invariant list.
`pb648_floor` grades it: the 900/900 park is a red, the a935afb park deal is a red, a marching leg
with a standing garrison is OK, and a piece that moved once then stopped is a red naming that piece.
This battery takes the floor away in the two shapes the card has to refuse:

  M-1-park-floor-off   the PARK window never fires, so a parked army reads OK
                       -> "the 900/900 park leg"
  M-2-piece-floor-off  the PIECE window never fires, so a scout that moved once and stopped reads OK
                       -> "a scout that moved once and then stopped"

Usage:  python3 web/test/mutants/pb648_floor_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb648_floor_mutants", env_prefix="PB648")

FLOOR = WT / "tests/e2e/soak-floor.mjs"

PARK_IF = "    if (i - lastChange + 1 >= rounds) {"
PARK_OFF = "    if (false) { // MUTANT M-1: the whole army may stand still forever"

PIECE_IF = "      if (i - since >= rounds) {"
PIECE_OFF = "      if (false) { // MUTANT M-2: a piece that has moved may stop forever"

MUTANTS = [
    ("M-1-park-floor-off", PARK_IF, PARK_OFF, "the 900/900 park leg"),
    ("M-2-piece-floor-off", PIECE_IF, PIECE_OFF, "a scout that moved once and then stopped"),
]

NODE = "pb648_floor.mjs"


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
    for name, old, new, needle in MUTANTS:
        original = FLOOR.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        FLOOR.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            FLOOR.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
