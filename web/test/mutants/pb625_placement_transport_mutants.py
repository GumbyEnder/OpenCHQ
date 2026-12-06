#!/usr/bin/env python3
"""PB-625 mutant battery - the transport stamp at placement.

`FUN_1ac5_12da` @ 1ac5:12da sets bit 0x04 on a land piece's kind byte when the terrain under the
new cell is water (`kind & 0xf < 5` and `get_terrain_type < 3`, :8953-8959). The port now stamps
`transport` in the one predicate placement.transportAtPlacement, called from both placement paths
(economy.buy for a purchase, match.openMatch for the 1942 layout at sea). pb625_placement_transport
grades all of it; this battery takes each half away and requires the owning arm to go red.

  M-1-drop-the-derive   transportAtPlacement answers false, so nothing is ever stamped
                        -> "an opening land piece on water is not cargo"
  M-2-no-buy-stamp      economy.buy stops calling the predicate; setup still stamps
                        -> "a land piece bought onto water is not cargo before its first step"
  M-3-no-setup-stamp    openMatch stops stamping the layout; the buy still stamps
                        -> "an opening land piece on water is not cargo"

Usage:  python3 web/test/mutants/pb625_placement_transport_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb625_placement_transport_mutants", env_prefix="PB625")

PLACEMENT_MJS = WT / "web/server/placement.mjs"
ECONOMY_MJS = WT / "web/server/economy.mjs"
MATCH_MJS = WT / "web/server/match.mjs"

DERIVE = "  return isWaterCell(board, Number(x), Number(y));"
NO_DERIVE = "  // MUTANT M-1: the derive is gone\n  return false;"

BUY_STAMP = "  if (transportAtPlacement(domain, unitKind, px, py, board)) piece.transport = true;"
NO_BUY_STAMP = "  // MUTANT M-2: the buy no longer stamps the piece"

SETUP_STAMP = (
    "    if (transportAtPlacement(unit.domain, unit.kind, unit.x, unit.y, placementBoard)) {\n"
    "      unit.transport = true;\n"
    "    }"
)
NO_SETUP_STAMP = "    // MUTANT M-3: the layout no longer stamps its water placements"

MUTANTS = [
    ("M-1-drop-the-derive", PLACEMENT_MJS, DERIVE, NO_DERIVE,
     "an opening land piece on water is not cargo"),
    ("M-2-no-buy-stamp", ECONOMY_MJS, BUY_STAMP, NO_BUY_STAMP,
     "a land piece bought onto water is not cargo before its first step"),
    ("M-3-no-setup-stamp", MATCH_MJS, SETUP_STAMP, NO_SETUP_STAMP,
     "an opening land piece on water is not cargo"),
]

NODE = "pb625_placement_transport.mjs"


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
