#!/usr/bin/env python3
"""PB-609 mutant battery - the cargo row follows the cargo translform, not one constant.

`FUN_16ee_0008` @ 16ee:0008 stores `0x906 += 4` when a land piece boards water and `-= 4` when it
lands (decompiled.c 5279 / 5307), and 0x1a01 maps kind 5 to the infantry class and 6 to the tank
class. So a transport fires the INFANTRY row with foot cargo and the TANK row with a tank aboard.
PB-202 shipped one constant (5), which reads 18 where the exe reads 9.

  M-1-constant-cargo-row   `transportDamageKindFor` goes back to the single constant, so a tank
                           cargo reads row 5 -> "a TANK cargo reads kind 6, not the old constant"
  M-2-swapped-cargo-rows   the config map is transposed (infantry 6 / tank 5), so the test's own
                           config arm reds -> "config carries the infantry cargo row (5)"

M-1 proves the resolver reads the map; M-2 proves the test grades config rather than recomputing the
bytes it claims to be pinning. A resolver with both rows wrong reds M-1's arm first.

Usage:  python3 web/test/mutants/pb609_kind_map_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb609_kind_map_mutants", env_prefix="PB609")

COMBAT_MJS = WT / "web/server/combat.mjs"
GAME_JSON = WT / "config/game.json"

CARGO_MAP = "  const map = block.transportDamageKindByCargo || {};"
NO_MAP = "  const map = {}; // MUTANT M-1: the single constant is back"
CARGO_VALUES = '"value": { "infantry": 5, "tank": 6 }'
SWAPPED_VALUES = '"value": { "infantry": 6, "tank": 5 }'

MUTANTS = [
    ("M-1-constant-cargo-row", COMBAT_MJS, CARGO_MAP, NO_MAP,
     "a TANK cargo reads kind 6"),
    ("M-2-swapped-cargo-rows", GAME_JSON, CARGO_VALUES, SWAPPED_VALUES,
     "config carries the infantry cargo row (5)"),
]

MARKERS = ("MUTANT M-1",)

NODE = "pb609_kind_map.mjs"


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

    blob = COMBAT_MJS.read_text(encoding="utf-8", errors="replace") + GAME_JSON.read_text(
        encoding="utf-8", errors="replace")
    for marker in MARKERS:
        if marker in blob:
            rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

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
