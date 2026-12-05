#!/usr/bin/env python3
"""PB-613 mutant battery - the tank's half, and the land-kinds-only gate.

`FUN_194c_000e` bills the RAW 0x18f0 cell to both sides, halves it for a kind-2 piece with a shift
(decompiled.c 7097-7098 / 7197), and writes the store only for `kind & 0xf < 5` (7201).
pb613_move_loss.mjs grades both; this battery takes each away and requires the arm that owns it to
go red.

  M-1-no-tank-halving   every kind pays the raw byte, so a tank's 26 is billed in full
                        -> "a tank attacker pays bVar3 >> 1: 13"
  M-2-hulls-pay         the `kind < 5` gate is widened to `kind > 9`, so a cruiser is billed
                        -> "kind 5 is >= 5: cargo and hulls never pay"

Usage:  python3 web/test/mutants/pb613_move_loss_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb613_move_loss_mutants", env_prefix="PB613")

COMBAT_MJS = WT / "web/server/combat.mjs"

HALVE = "return code === 2 && rule.halveForTank !== false ? Math.trunc(raw / 2) : raw;"
NO_HALVE = "// MUTANT M-1: the tank's half is gone\n  return raw;"

GATE = "if (!Number.isFinite(code) || code <= 0 || code >= 5) return 0;"
NO_GATE = "// MUTANT M-2: the land-kinds-only gate is widened\n  if (!Number.isFinite(code) || code <= 0 || code > 9) return 0;"

MUTANTS = [
    ("M-1-no-tank-halving", COMBAT_MJS, HALVE, NO_HALVE,
     "a tank attacker pays bVar3 >> 1: 13"),
    ("M-2-hulls-pay", COMBAT_MJS, GATE, NO_GATE,
     "kind 5 is >= 5: cargo and hulls never pay"),
]

NODE = "pb613_move_loss.mjs"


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
