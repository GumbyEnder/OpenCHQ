#!/usr/bin/env python3
"""PB-608 mutant battery - the shore clause's KIND gate, and the INTEGER halve.

`FUN_194c_000e` @ 194c:000e gates the shore cap on the attacker's kind nibble (`6 < uVar5`,
decompiled.c 7082) and halves with C integer division (`local_8 = (int)local_8 / 2`, 7090).
pb608_land_damage.mjs grades both; this battery takes each away and requires the arm that owns it
to go red.

  M-1-shore-gated-on-domain   the port's old `attacker.domain === "sea"` gate comes back, so CARGO
                              (kind 5/6) is capped and halved where the exe never caps it
                              -> "a transport is kind 5/6 ... it never reads the shore cap"
  M-2-halve-in-floating-point the halving goes back to `amount / 2`, so the carrier's 5 reads 2.5
                              -> "the exe halving is integer ... : 2.5 !== 2"

M-1's cargo arm is the control for M-2 and the other way round: a resolver that merely refuses all
shore fire reds the real-hull arms first, and one that never halves reds the 6.

Usage:  python3 web/test/mutants/pb608_land_damage_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb608_land_damage_mutants", env_prefix="PB608")

COMBAT_MJS = WT / "web/server/combat.mjs"

KIND_GATE = """  if (shore.enabled && attackerCode > 6 && defenderCode < 5
      && squaredDistance(attacker, defender) > shore.range2) {"""
DOMAIN_GATE = """  // MUTANT M-1: the old domain gate is back
  if (shore.enabled && attacker.domain === "sea" && defender.domain !== "sea"
      && squaredDistance(attacker, defender) > shore.range2) {"""

INT_HALVE = "    if (cap < shore.halveBelow) amount = Math.trunc(amount / 2);"
FLOAT_HALVE = "    // MUTANT M-2: floating-point halve\n    if (cap < shore.halveBelow) amount = amount / 2;"

MUTANTS = [
    ("M-1-shore-gated-on-domain", COMBAT_MJS, KIND_GATE, DOMAIN_GATE,
     "it never reads the shore cap"),
    ("M-2-halve-in-floating-point", COMBAT_MJS, INT_HALVE, FLOAT_HALVE,
     "the exe halving is integer"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2")

NODE = "pb608_land_damage.mjs"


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

    for marker in MARKERS:
        if marker in COMBAT_MJS.read_text(encoding="utf-8", errors="replace"):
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
