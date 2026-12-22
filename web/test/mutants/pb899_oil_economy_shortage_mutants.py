#!/usr/bin/env python3
"""PB-899 mutant battery - one mutant per unguarded ground the oil economy card names.

The claim is narrow: for every arm PB-899 pins, there is a code defect in the oil budget that
puts the economy back to a state the manual does not describe, and the pin notices it. A mutant
that stays green means the arm it targets does not exist.

Verify-first (the card's rule): the rates, the opening frame and the payday city-loss term are
t033_oil's; the bombing queue is pb194_oil's; the per-era reserve seeds are pb496/pb651's; the
purse and seat era toggles are pb365/pb812/pb850's; the flash and demand states are
pb239/pb247/pb368/pb438/pb535's; the nation of a field is pb385's; the concealed-era scale is
pb479's; capture mechanics are pb155/pb290's. This battery's rows therefore edit only the oil
budget itself - the ownership-blind count, the reserve-era cap clamp, the refuel crossing and
the era applicability of the budget - and cite the nodes above instead of re-pinning them.

  M-1  (p899-capture-in)      the budget counts every field on the board, whoever owns it - a
                              captured well's yield never moves to the captor
  M-2  (p899-cap-clamp)       the funded-round clamp never fires - a 1986 reserve grows past
                              its cap every funded round
  M-3  (p899-refuel-event)    the dry-to-funded crossing goes silent - no refuel event, no log
                              line, a recovered side reads as still cut off
  M-4  (p899-era-matrix)      the free-era test inverts - 1918/1942 spend a reserve the manual
                              says they do not carry, and 1986/2023/9999 go free

Four rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb899_oil_economy_shortage_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb899_oil_economy_shortage_mutants", env_prefix="PB899")
RES = WT / "web/server/resources.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb899_oil_economy_shortage.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-budget-counts-every-field", RES,
     "    if (!site || site.owner !== side) continue;",
     "    if (!site) continue; // MUTANT M-1: the budget counts every field, whoever owns it",
     "(p899-capture-in)",
     "(p899-capture-in) one well pays one well's In before the capture"),
    ("M-2-cap-clamp-removed", RES,
     "  if (Number.isFinite(cap) && next > cap) next = cap;",
     "  if (Number.isFinite(cap) && next > Number.MAX_SAFE_INTEGER) next = cap; // MUTANT M-2: the cap never clamps",
     "(p899-cap-clamp)",
     "(p899-cap-clamp) a funded 1986 round clamps the reserve at the cap"),
    ("M-3-refuel-crossing-suppressed", RES,
     '  if (!meter.dry && wasDry) return { type: "refuel", side, kind: OIL, held: meter.held };',
     '  if (false && !meter.dry && wasDry) return { type: "refuel", side, kind: OIL, held: meter.held }; // MUTANT M-3: the refuel crossing is silent',
     "(p899-refuel-event)",
     "(p899-refuel-event) a side recovering from dry must emit the refuel event"),
    ("M-4-free-eras-spend-reserve", RES,
     '  return !freeEraSet.has(String(era || ""));',
     '  return freeEraSet.has(String(era || "")); // MUTANT M-4: the free eras spend the reserve',
     "(p899-era-matrix)",
     "(p899-era-matrix) 1918 never spends the reserve"),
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
    refuse_self_mutation("pb899_oil_economy_shortage_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB899_LOG", "")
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