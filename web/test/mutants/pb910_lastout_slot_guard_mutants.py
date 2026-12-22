#!/usr/bin/env python3
"""PB-910 mutant battery - the two rows the ruling (room 18376) authorises, and no more.

The card's AC2 was narrowed to ONE assertion (save-slot write fidelity, 0x1452 divisor value):
settlement stores THIS round's flow.out in meter.lastOut. The ruling's arm-3 candidate
(write-before-free-era-return) is NOT shipped: it would pin an open exe question as a rule
(PB-661 r2 - FUN_15f4_0d7e 4989-4993 writes Out for every charge in every era, so a free-era
write may be a fidelity IMPROVEMENT). The free-era slot value stays open; the shipped early
return is left alone.

  M-1  (p910-slot-stores-out)  settlement never stores the round's Out - the 0x1452 slot keeps
                               the stale value the save carried. Behaviourally inert in the
                               shipped tick (the read falls back same-round), fatal to the
                               slot's fidelity: the wrong value rides into every save.
  M-2  (p910-slot-stores-out)  settlement stores flow.in instead of flow.out - the live-teeth
                               arm: the 0x1452 divisor the next shortfall's city-loss term
                               divides by (4735-4740) becomes the round's In.

Two rows against the ruling's floor of two. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb910_lastout_slot_guard_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb910_lastout_slot_guard_mutants", env_prefix="PB910")
RES = WT / "web/server/resources.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb910_lastout_slot_guard.mjs"

WRITE = "  meter.lastOut = Number(flow.out || 0);"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-slot-never-written", RES,
     WRITE,
     "  // MUTANT M-1: settlement never stores the round's Out - the 0x1452 slot keeps the save's stale value",
     "(p910-slot-stores-out)",
     "(p910-slot-stores-out) settlement stores this round's flow.out in the 0x1452 slot"),
    ("M-2-slot-carries-flow-in", RES,
     WRITE,
     "  meter.lastOut = Number(flow.in || 0); // MUTANT M-2: the slot carries the round's In, not Out",
     "(p910-slot-stores-out)",
     "(p910-slot-stores-out) settlement stores this round's flow.out in the 0x1452 slot"),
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
    refuse_self_mutation("pb910_lastout_slot_guard_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB910_LOG", "")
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