#!/usr/bin/env python3
"""PB-886 mutant battery - one mutant per arm of the monitor guard's built ground.

The claim is narrow: pb886_monitors_guard pins the two Monitor One readouts that had no pin
before it - the selected unit's status message and the page-side mandatory-peace counter - and
each way those pins can be broken has a mutant that breaks it and the guard reding on a NAMED
arm. A mutant that stays green means the arm it targets does not exist.

Verify-first (the card's rule): the survey ran before the guard was written. Fourteen monitor
readouts were already pinned by prior guards - cited in the node's header table and re-checked
by its p886-surface-map arm - so this battery's rows only ever red the two new arms plus the
citation arm's inputs. The differences from the manual on this ground were already marked where
they live (pb375's flag ruling, pb884's crisis-centre ruling) and are cited, not re-minted: the
battery's rows and the node carry no new ledger tokens, so the ledger keeps its 289 hits.

  M-1  (pb886-selection-note)          the status message reworded
  M-2  (pb886-selection-line-priority) the selection dropped from the board-note chain
  M-3  (pb886-peace-counter-elapsed)   the units gate and the elapsed sentence lost - the
                                       counter always shows time left
  M-4  (pb886-peace-counter-left)      the "of mandatory peace left" text reworded

Four rows against the card's floor (M-0 control plus at least three red rows). Each row reports
the failing assertion LABEL, not only its RC (the PB-880 condition-3 discipline): a mutant red
for the wrong reason does not count. Each row also records the md5 of the edited file before the
edit and after the restore and requires the restore to be byte-identical.

Usage:  python3 pb886_monitor_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb886_monitor_mutants", env_prefix="PB886")
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb886_monitors_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-selection-note-reworded", "web/public/command.mjs",
     '" selected — hover a destination to see the route."',
     '" selected — click a destination."',
     "(p886-selection-note)",
     "the selected unit's status message"),
    ("M-2-selection-line-dropped", "web/public/app.js",
     "previewLine(preview) || selectionLine || satelliteNote",
     "previewLine(preview) || satelliteNote",
     "(p886-selection-line-priority)",
     "the board note chain drops the selection"),
    ("M-3-elapsed-sentence-lost", "web/public/app.js",
     '        Number(peace.units) > 0 ? label + " of mandatory peace left"\n'
     '          : "the mandatory peace has elapsed");',
     '        label + " of mandatory peace left");',
     "(p886-peace-counter-elapsed)",
     "no longer gates on the server's units remaining"),
    ("M-4-peace-left-reworded", "web/public/app.js",
     'label + " of mandatory peace left"',
     'label + " of peace remaining"',
     "(p886-peace-counter-left)",
     "the counter text is not the server label"),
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
    refuse_self_mutation("pb886_monitor_mutants",
                         [GRADED, "web/test/nodes/" + GRADED], MUTANTS)
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out, "", "", "", ""))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, rel, old, new, arm, label in MUTANTS:
        path = WT / rel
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

    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (r[0], r[2], r[3]) for r in rows))

    # The card's table: mutant - edit - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next((m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())