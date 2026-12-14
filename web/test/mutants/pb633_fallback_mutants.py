#!/usr/bin/env python3
"""PB-633 mutant battery - an era that loses its measured opening must go red.

pb633_openings grades the port's round-0 army against the original's layout rows, era by era.
Every arm is taken away here, one at a time, and the owning arm has to red:

  M-1-1918-fallback   match.openingPieces ignores 1918's measured force and answers the four-piece
                      set instead -> "1918: 42 disposed pieces missing" (42, not 44: two of the
                      four fallback cells are cells the layout also puts a piece on)
  M-2-1986-fallback   the same for 1986 -> "1986: 78 disposed pieces missing" (78 = the layout's
                      whole roster; the count is READ from dispositions.json at run time, never
                      frozen - PB-792 added the era's 12 aircraft rows and left the old literal 66
                      pointing at the army-only count, so M-2 reported "red without the expected
                      arm" on a tree that had never stopped reding)
  M-3-no-cargo-stamp  match.openMatch stops stamping the layout's water placements (PB-625's
                      transport bit is still in placement.mjs; only the setup call is gone)
                      -> "is on water and not cargo"

Usage:  python3 web/test/mutants/pb633_fallback_mutants.py [--worktree <path>] [--log <path>]
"""
import json
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb633_fallback_mutants", env_prefix="PB633")

DISPOSITIONS = WT / "web/data/dispositions.json"
MATCH_MJS = WT / "web/server/match.mjs"

SETUP_STAMP = (
    "    if (transportAtPlacement(unit.domain, unit.kind, unit.x, unit.y, placementBoard)) {\n"
    "      unit.transport = true;\n"
    "    }"
)
NO_SETUP_STAMP = "    // MUTANT M-3: the layout no longer stamps its water placements"

FORCE = "  const force = openingForce(year);"


def roster(era):
    """The era's whole layout roster, read from the same file the node grades against.

    M-2's sentence carries a COUNT, and that count is a property of the data (PB-792 put 12
    aircraft rows into 1986), so pinning it as a literal makes the arm drift the moment the
    layout grows. Read it here instead. A layout that is actually broken is caught by the clean
    run above, which reds before any mutant is taken away.
    """
    sheet = json.loads(DISPOSITIONS.read_text())
    rows = sheet[era]
    return sum(len(rows[side]) for side in ("blue", "red"))


MUTANTS = [
    ("M-1-1918-fallback", MATCH_MJS,
     FORCE, '  const force = year === "1918" ? null : openingForce(year);',
     "1918: 42 disposed pieces missing"),
    ("M-2-1986-fallback", MATCH_MJS,
     FORCE, '  const force = year === "1986" ? null : openingForce(year);',
     lambda: "1986: %d disposed pieces missing" % roster("1986")),
    ("M-3-no-cargo-stamp", MATCH_MJS,
     SETUP_STAMP, NO_SETUP_STAMP,
     "is on water and not cargo"),
]

NODE = "pb633_openings.mjs"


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
        needle = needle() if callable(needle) else needle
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
