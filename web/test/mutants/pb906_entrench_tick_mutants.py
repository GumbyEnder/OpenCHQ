#!/usr/bin/env python3
"""PB-906 mutant battery - one mutant per unguarded ground the entrenchment tick names.

The claim is narrow: for every arm PB-906 pins, there is a code defect in tickEntrench that puts
entrenchment back to a state the manual does not describe, and the pin notices it. A mutant that
stays green means the arm it targets does not exist.

Verify-first (the card's rule): the ORDER path of entrenchment (entrench() in move.mjs) is
combat_depth.mjs's and combat_rules AC7's; terrain cost rows are t016/pb615/pb696/pb877's; the
metered walk is pb670/pb675's; boarding/disembarking is transports/pb873/pb346/pb625/pb202's. This
battery's rows therefore edit only the TICK path itself - the kind exclusion, the moving reset, the
fighting reset, and the still-rounds counter - and cite the nodes above instead of re-pinning them.

  M-1  (p906-armor-never-digs)   the kind exclusion drops out - a tank standing still on dig-in
                                 ground accumulates still rounds and entrenches like infantry
  M-2  (p906-moving-resets)      the moving reset drops out - a piece with a live route keeps its
                                 dig counter and entrenches mid-march
  M-3  (p906-fighting-resets)    the fighting reset drops out - a piece in combat keeps its dig
                                 counter and entrenches mid-fight
  M-4  (p906-infantry-digs)      the counter never advances - stillRounds stays 0 and no infantry
                                 ever entrenches, however long it stands

Four rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb906_entrench_tick_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb906_entrench_tick_mutants", env_prefix="PB906")
RES = WT / "web/server/combat.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb906_entrench_tick_guards.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-kind-exclusion-removed", RES,
     '    if (!piece || piece.kind !== "infantry" || piece.domain === "sea" || piece.transport === true) continue;',
     '    if (!piece || piece.domain === "sea" || piece.transport === true) continue; // MUTANT M-1: armor is no longer excluded',
     "(p906-armor-never-digs)",
     "(p906-armor-never-digs) armor must never dig in, however long it stands on dig-in ground"),
    ("M-2-moving-reset-removed", RES,
     "    const moving = Array.isArray(piece.path) && piece.path.length > 0;",
     "    const moving = false; // MUTANT M-2: the moving reset never fires",
     "(p906-moving-resets)",
     "(p906-moving-resets) a piece with a live route must have its dig counter reset every round"),
    ("M-3-fighting-reset-removed", RES,
     "    const fighting = piece.fighting !== null && piece.fighting !== undefined;",
     "    const fighting = false; // MUTANT M-3: the fighting reset never fires",
     "(p906-fighting-resets)",
     "(p906-fighting-resets) a piece in combat must not accumulate dig-in rounds"),
    ("M-4-counter-never-advances", RES,
     "    piece.stillRounds = Number(piece.stillRounds || 0) + 1;",
     "    piece.stillRounds = Number(piece.stillRounds || 0) + 0; // MUTANT M-4: the counter never advances",
     "(p906-infantry-digs)",
     "(p906-infantry-digs) an idle infantry on dig-in ground must entrench after"),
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
    refuse_self_mutation("pb906_entrench_tick_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB906_LOG", "")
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
