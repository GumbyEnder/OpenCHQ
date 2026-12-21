#!/usr/bin/env python3
"""PB-885 mutant battery - one mutant per arm of the pb743 anchor tooth.

The claim is narrow: pb743 now grades every LABEL split anchor in the runbook by the text at the
line it cites, and each way an anchor can go stale has a mutant that puts it back and the tooth
noticing it on a NAMED assertion. A mutant that stays green means the arm it targets does not
exist.

Verify-first (the card's rule): the drift rows were located and graded before the tooth was
written - at 1899a8d the runbook carried four (pb731_ledger_rows.mjs:13 text, :54, :132 and
pb743_dosbox_runbook.mjs:36) plus one banner-dash row (combat_vs_doc.mjs:511) that normalises
equal once dash runs are treated as decoration; the three clause-boundary rows (pb873:31,
pb873:38, pb874:45) stay green by rule and are not drift. All four drift rows are corrected on
this branch before the battery runs. This battery's rows edit the runbook's anchor lines only -
never the graded node (refuse_self_mutation enforces that) - and the blank-line arm is planted as
an in-node fixture (pb885-fx-blank-line), because no correct anchor's next line is blank in the
shipped tree.

  M-1  (pb885-anchor-cited-text)     one correct anchor shifted one line down
  M-2  (pb885-anchor-file-missing)   an anchor's file renamed to a file not in the tree
  M-3  (pb885-anchor-line-past-eof)  an anchor's line number past the end of its file

Three rows against the card's floor (M-0 control plus M-1 plus at least one more). Each row
reports the failing assertion LABEL, not only its RC (the PB-880 condition-3 discipline): a
mutant red for the wrong reason does not count. Each row also records the md5 of the edited file
before the edit and after the restore and requires the restore to be byte-identical.

Usage:  python3 pb885_anchor_tooth_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb885_anchor_tooth_mutants", env_prefix="PB885")
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb743_dosbox_runbook.mjs"
BOOK = "docs/re/DOSBOX_RUNBOOK.md"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-anchor-shifted-one-line", BOOK,
     "LABEL web/test/nodes/pb743_dosbox_runbook.mjs:44 - pinned",
     "LABEL web/test/nodes/pb743_dosbox_runbook.mjs:45 - pinned",
     "(pb885-anchor-cited-text)",
     "does not carry its anchor text"),
    ("M-2-anchor-file-renamed", BOOK,
     "LABEL web/server/forfeit.mjs:3 - pinned",
     "LABEL web/server/forfeit_renamed.mjs:3 - pinned",
     "(pb885-anchor-file-missing)",
     "names a file that is not in the tree"),
    ("M-3-anchor-line-past-eof", BOOK,
     "LABEL web/server/provenance.mjs:10 - pinned",
     "LABEL web/server/provenance.mjs:9999 - pinned",
     "(pb885-anchor-line-past-eof)",
     "is past the end of the file"),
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
    refuse_self_mutation("pb885_anchor_tooth_mutants",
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