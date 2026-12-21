#!/usr/bin/env python3
"""PB-873 mutant battery - the marine assault's four load-bearing rules.

pb873_marine_assault.mjs grades them; this battery takes each away and requires the arm that
owns it to go red.

  M-1-cargo-reads-its-land-row   damageFor's attacker fold goes away, so cargo fires its land
                                 kind's row (20/26 instead of 18/9)
                                 -> "the tank cargo's fold reads row 6"
  M-2-cargo-takes-no-return-fire the resolver skips cargo as a target, so the assault never
                                 takes fire and the combat-path cargo lives
                                 -> "the garrison returns fire against the cargo"
  M-3-cargo-never-lands          syncTransport's flag write is dropped, so the landing never
                                 reports and the flag sticks
                                 -> "the kill lands the cargo"
  M-4-cargo-cannot-overrun       the overrun gate grows a transport exclusion, so a cargo tank
                                 ordered into infantry completes as ENGAGE and dies on the
                                 first exchange instead of overrunning
                                 -> "the overrun's first exchange reads the cargo row"

Specificity, by design: M-2 spares the overrun arms (they bill through move.mjs, not the
resolver's hits loop); M-4 spares the table and the combat-path arms; M-3 spares everything
that never lands; M-1 spares the entrenched column, which is 14 on both rows.

Usage:  python3 web/test/mutants/pb873_marine_assault_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb873_marine_assault_mutants", env_prefix="PB873")

COMBAT_MJS = WT / "web/server/combat.mjs"
MOVE_MJS = WT / "web/server/move.mjs"

FOLD = "  const attackerKind = attacker.transport === true ? transportDamageKindFor(attacker, block) : attacker.kind;"
FOLD_MUTANT = "  // MUTANT M-1: cargo reads its land kind's row\n  const attackerKind = attacker.kind;"

RETURNS = """    for (const hit of hits) {
      const { attacker, target } = hit;
      // Cargo is lost on the first hit, whatever the numbers are."""
NO_RETURNS = """    for (const hit of hits) {
      const { attacker, target } = hit;
      // MUTANT M-2: cargo takes no return fire at all
      if (target.transport === true) continue;
      // Cargo is lost on the first hit, whatever the numbers are."""

FLAG = "  piece.transport = cargo;"
FLAG_MUTANT = "  piece.transport = had; // MUTANT M-3: the flag never moves"

GATE = """        const overrun =
          piece.kind === "tank" &&"""
GATE_MUTANT = """        const overrun =
          piece.transport !== true && // MUTANT M-4: cargo does not overrun
          piece.kind === "tank" &&"""

MUTANTS = [
    ("M-1-cargo-reads-its-land-row", COMBAT_MJS, FOLD, FOLD_MUTANT,
     "the tank cargo's fold reads row 6"),
    ("M-2-cargo-takes-no-return-fire", COMBAT_MJS, RETURNS, NO_RETURNS,
     "the garrison returns fire against the cargo"),
    ("M-3-cargo-never-lands", MOVE_MJS, FLAG, FLAG_MUTANT,
     "the kill lands the cargo"),
    ("M-4-cargo-cannot-overrun", MOVE_MJS, GATE, GATE_MUTANT,
     "the overrun's first exchange reads the cargo row"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3", "MUTANT M-4")

NODE = "pb873_marine_assault.mjs"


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

    for path in (COMBAT_MJS, MOVE_MJS):
        for marker in MARKERS:
            if marker in path.read_text(encoding="utf-8", errors="replace"):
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