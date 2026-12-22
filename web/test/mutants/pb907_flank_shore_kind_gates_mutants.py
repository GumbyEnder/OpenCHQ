#!/usr/bin/env python3
"""PB-907 mutant battery - the two unguarded KIND-NIBBLE gates of FUN_194c_000e.

The claim is narrow: for every arm PB-907 pins, there is a code defect in damageFor's kind gates
that lets a modifier fire the way the exe never allows, and the pin notices it. A mutant that stays
green means the arm it targets does not exist.

Verify-first (the card's rule): the DEFENDER half of both gates is pb608's (sea/cargo defenders
are never flanked, cargo never reads the shore cap), the positive multipliers are pb285's, the
shore VALUES and the d^2 boundary are pb608/combat_vs_doc s2.3/t016's, the entrench discount is
combat_rules AC7 + measured_combat's factor-1 pin, the tick path is pb906's, the bill is
pb613/pb718/pb725's. This battery's rows therefore edit only the two halves nobody armed:
the 7064 flank clause's ATTACKER kind gate and the 7082 shore clause's TARGET kind gate - plus
the bearing fallback the positive control rides on.

  M-1  (p907-cruiser-never-rears)          the attacker gate widens 7 -> 9 - hulls may flank
  M-2  (p907-cruiser-never-rears)          the attacker gate drops out entirely
  M-3  (p907-ship-ship-never-shore-capped) the shore clause's target gate drops out - ship-vs-ship
                                           at range reads the cap
  M-4  (p907-land-attacker-flanks)         the attacker gate inverts - hull-only flanking; the
                                           positive control dies with it, proving the gate
                                           discriminates instead of disabling
  M-5  (p907-land-attacker-flanks)         the bearing fallback drops out - an unfaced attacker
                                           reads no facing and loses the rear

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb907_flank_shore_kind_gates_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb907_flank_shore_kind_gates_mutants", env_prefix="PB907")
RES = WT / "web/server/combat.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb907_flank_shore_kind_gates.mjs"

GATE = '  if (attackerCode < 7 && defenderCode < 5 && attackFacing && defendFacing && busy) {'
SHORE = ('  if (shore.enabled && attackerCode > 6 && defenderCode < 5\n'
         '      && squaredDistance(attacker, defender) > shore.range2) {')
BEARING = '  const attackFacing = attacker.facing || bearing(attacker, defender);'

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-attacker-gate-widened", RES,
     GATE,
     '  if (attackerCode < 9 && defenderCode < 5 && attackFacing && defendFacing && busy) { // MUTANT M-1: attacker kind gate widened to 9 - hulls may flank',
     "(p907-cruiser-never-rears)",
     "(p907-cruiser-never-rears) a cruiser shooting a faced, busy land defender must never read a rear bonus"),
    ("M-2-attacker-gate-removed", RES,
     GATE,
     '  if (defenderCode < 5 && attackFacing && defendFacing && busy) { // MUTANT M-2: the attacker-side kind gate dropped out entirely',
     "(p907-cruiser-never-rears)",
     "(p907-cruiser-never-rears) a cruiser shooting a faced, busy land defender must never read a rear bonus"),
    ("M-3-shore-target-gate-removed", RES,
     SHORE,
     '  if (shore.enabled && attackerCode > 6 // MUTANT M-3: the shore clause target gate dropped out\n'
     '      && squaredDistance(attacker, defender) > shore.range2) {',
     "(p907-ship-ship-never-shore-capped)",
     "(p907-ship-ship-never-shore-capped) ship-vs-ship at range is never a shore shot"),
    ("M-4-attacker-gate-inverted", RES,
     GATE,
     '  if (attackerCode > 6 && defenderCode < 5 && attackFacing && defendFacing && busy) { // MUTANT M-4: gate inverted - hull-only flanking',
     "(p907-land-attacker-flanks)",
     "(p907-land-attacker-flanks) a land attacker with no stamped facing reads as facing the defender and rears it"),
    ("M-5-bearing-fallback-removed", RES,
     BEARING,
     '  const attackFacing = attacker.facing || null; // MUTANT M-5: an unfaced attacker reads no facing',
     "(p907-land-attacker-flanks)",
     "(p907-land-attacker-flanks) a land attacker with no stamped facing reads as facing the defender and rears it"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def main():
    refuse_self_mutation("pb907_flank_shore_kind_gates_mutants", GRADED, MUTANTS)
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out, "", "", "", ""))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm, label in MUTANTS:
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        # Condition-3 discipline (PB-880, frodo 17983): the red must carry the expected assertion
        # LABEL, not merely the arm token - red for the wrong reason proves nothing about this arm.
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label))

    log = LOG or os.environ.get("PB907_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # The card's table: mutant - edit - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next(
            (m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())