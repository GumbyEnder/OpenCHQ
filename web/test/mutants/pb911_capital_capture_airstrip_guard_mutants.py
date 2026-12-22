#!/usr/bin/env python3
"""PB-911 mutant battery - the three rows the card's AC2 authorises, and no more.

The guard (pb911_capital_capture_airstrip_guard.mjs) grades the two capture contracts around the
Manual p.10 air-strip removal loop that no existing arm reaches: a CAPITAL-kind site's air strip
dying with the capture (pb290/t021 only capture cities; t021-D only proves a dock is not an air
strip), and the CAPTURER's own aircraft on the captured cell surviving (pb290's friendly plane is
based at another city; t021-A places none on the captured cell).

  M-1  (p911-capital-airloss)   "capital" dropped from AIRSTRIP_KINDS (air.mjs) - the capital is no
                                longer an air strip. The guard's precondition assertion reds FIRST
                                (the set membership is what the removal loop reads), which is the
                                deterministic kill for this edit.
  M-2  (p911-captor-air-safe)   the removal loop's side-skip compares against "none" instead of the
                                capturer's side - the capturer's own plane dies with the site it took.
  M-3  (p911-capital-airloss)   the removal loop's gate carries `kind !== "capital"` - the same rule
                                as M-1 through the OTHER edit site (the gate in economy.mjs, not the
                                kind set in air.mjs), so both lines that carry the rule are graded,
                                and M-3 reds on the death-loop assertion itself.

Three rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not count.
Each row also records the md5 of the edited file before the edit and after the restore and requires
the restore to be byte-identical.

Usage:  python3 pb911_capital_capture_airstrip_guard_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb911_capital_capture_airstrip_guard_mutants", env_prefix="PB911")
AIR = WT / "web/server/air.mjs"
ECO = WT / "web/server/economy.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb911_capital_capture_airstrip_guard.mjs"

KINDS = 'export const AIRSTRIP_KINDS = new Set(["city", "capital", "base", "facility"]);'
SKIP = "if (!piece || piece.side === side) continue;"
GATE = "if (cells && cells[i] !== null && AIRSTRIP_KINDS.has(kind)) {"

LABEL_A = ("(p911-capital-airloss) capturing capital 63 "
           "did not destroy the red aircraft based on it")
LABEL_PRE = ("(p911-capital-airloss) precondition: capital is one of the air strip kinds")
LABEL_B = ("(p911-captor-air-safe) the capture of capital 63 "
           "destroyed a piece")

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-capital-not-airstrip", AIR,
     KINDS,
     'export const AIRSTRIP_KINDS = new Set(["city", "base", "facility"]); // MUTANT M-1: capital dropped from the air strip kinds',
     "(p911-capital-airloss)",
     LABEL_PRE),
    ("M-2-captor-plane-dies", ECO,
     SKIP,
     'if (!piece || piece.side === "none") continue; // MUTANT M-2: the side-skip no longer spares the capturer\'s own',
     "(p911-captor-air-safe)",
     LABEL_B),
    ("M-3-capital-gated-out", ECO,
     GATE,
     'if (cells && cells[i] !== null && AIRSTRIP_KINDS.has(kind) && kind !== "capital") { // MUTANT M-3: the gate skips capitals',
     "(p911-capital-airloss)",
     LABEL_A),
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
    refuse_self_mutation("pb911_capital_capture_airstrip_guard_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB911_LOG", "")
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