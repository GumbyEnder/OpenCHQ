#!/usr/bin/env python3
"""PB-894 mutant battery - one mutant per arm of the scenario/options setup guard.

The claim is narrow: for every arm PB-894 pins, there is a code defect that puts the setup door
back to a state the card does not describe, and the pin notices it. A mutant that stays green
means the arm it targets does not exist.

Verify-first (the card's rule): the pool values and the spinner->cash wiring are start_money's;
the five opponents and their labels are t032_bot_level's; the no-opponent GAME is pb312's; the
eraOf clamp is pb_era_key_throw's. This battery's rows therefore edit only the DOOR PB-894
grades - the lobby's level gate, the side seating, the spinner range gate, the no-opponent
spinner refusal, and the era list the form is validated against - and cite the nodes above
instead of re-pinning them.

  M-1  (p894-level-gate)         the level gate stops checking the five and seats any number
  M-2  (p894-starting-options)   the spinner loses its upper bound
  M-3  (p894-side-choice)        every request seats blue, whatever side it names
  M-4  (p894-scenario-presets)   2023 stops being an era, so the form offers a scenario the door coerces
  M-5  (p894-starting-options)   a no-opponent game silently accepts a spinner nobody can spend

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not
count. Each row also records the md5 of the edited file before the edit and after the restore
and requires the restore to be byte-identical.

Usage:  python3 pb894_scenario_options_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb894_scenario_options_mutants", env_prefix="PB894")
APP = WT / "web/server/lobby.mjs"
MATCH = WT / "web/server/match.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb894_scenario_options_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-level-gate-gone", APP,
     "const wanted = opponentLevelOf(level);",
     "const wanted = Number(level); // MUTANT M-1: the level gate seats any number it is given",
     "(p894-level-gate)",
     "a level the five do not carry is refused by the lobby's own sentence"),
    ("M-2-spinner-no-upper-bound", APP,
     "if (!Number.isInteger(value) || value < spec.min || value > spec.max) {",
     "if (!Number.isInteger(value) || value < spec.min) { // MUTANT M-2: the spinner has no upper bound",
     "(p894-starting-options)",
     "a spinner above the range is refused by the lobby's own sentence"),
    ("M-3-every-request-seats-blue", APP,
     "return value === \"red\" ? \"red\" : \"blue\";",
     "return \"blue\"; // MUTANT M-3: every request seats blue, whatever side it names",
     "(p894-side-choice)",
     "the side picked seats the human, and the frame says so"),
    ("M-4-era-2023-gone", MATCH,
     "export const ERAS = [\"1918\", \"1942\", \"1986\", \"2023\", \"9999\"];",
     "export const ERAS = [\"1918\", \"1942\", \"1986\", \"9999\"]; // MUTANT M-4: 2023 is no longer an era",
     "(p894-scenario-presets)",
     "the era select's option set is the server's own era list"),
    ("M-5-no-opponent-takes-spinner", APP,
     "      if (noOpponent) {\n"
     "        return { error: \"A game with no opponent has nobody to give the starting money to. Leave that field empty.\" };\n"
     "      }",
     "      if (noOpponent) {\n"
     "        // MUTANT M-5: a no-opponent game silently accepts a spinner nobody can spend\n"
     "      }",
     "(p894-starting-options)",
     "a game with no opponent refuses a spinner by its own sentence"),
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
    refuse_self_mutation("pb894_scenario_options_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB894_LOG", "")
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