#!/usr/bin/env python3
"""PB-890 mutant battery - one mutant per arm of the crisis-ring guard.

The claim is narrow: for every arm PB-890 pins, there is a code defect that puts the crisis ring
back to a state the card does not describe, and the pin notices it. A mutant that stays green
means the arm it targets does not exist.

Verify-first (the card's rule): the crisis classes and their cells are pb378_crisis_cells's; the
sighting's one-line-per-entry rule is pb393's; the message level's strip filter is pb451's; the
jump's camera is pb884's (crisis-centre arm) and the served page's jump is the e2e leg's. This
battery's rows therefore edit only the ring's transient state PB-890 grades - the mark the jump
sets, the frame's expiry gate, the painter's ring cell, the timer length, and the timer
cancellation - and cite the nodes above instead of re-pinning them.

  M-1  (p890-ring-appears)        the jump stops setting the ring at all
  M-2  (p890-ring-expires)        the frame stops dropping the expired mark
  M-3  (p890-ring-appears)        the painter rings the wrong cell
  M-4  (p890-ring-expires)        the timer length changes under the pin
  M-5  (p890-ring-follows-newest) a second jump leaves the first ring's timer running

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not count.
Each row also records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical.

Usage:  python3 pb890_crisis_ring_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb890_crisis_ring_mutants", env_prefix="PB890")
APP = WT / "web/public/app.js"
RENDER = WT / "web/public/render.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb890_crisis_ring_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-ring-never-set", APP,
     "crisisMark = { x, y, until: Date.now() + CRISIS_MARK_MS };",
     "// MUTANT M-1: the crisis jump no longer sets a ring",
     "(p890-ring-appears)",
     "the crisis jump sets the ring on the cell the message names"),
    ("M-2-ring-never-expires", APP,
     "crisisAt: crisisMark && crisisMark.until > Date.now() ? { x: crisisMark.x, y: crisisMark.y } : null,",
     "crisisAt: crisisMark ? { x: crisisMark.x, y: crisisMark.y } : null, // MUTANT M-2: the frame no longer drops the expired mark",
     "(p890-ring-expires)",
     "the frame's expiry gate"),
    ("M-3-ring-wrong-cell", RENDER,
     "paintSightRing(ctx, opts.crisisAt, view, 1, opts.crisisInk || theme.selectionInk);",
     "paintSightRing(ctx, { x: opts.crisisAt.x + 1, y: opts.crisisAt.y }, view, 1, opts.crisisInk || theme.selectionInk); // MUTANT M-3: the ring lands one cell east of the named cell",
     "(p890-ring-appears)",
     "the painter rings the cell the frame named"),
    ("M-4-timer-length-changed", APP,
     "const CRISIS_MARK_MS = 2500;",
     "const CRISIS_MARK_MS = 25000; // MUTANT M-4: the ring outlives its mark by 10x",
     "(p890-ring-expires)",
     "the timer length the port uses"),
    ("M-5-second-jump-keeps-old-timer", APP,
     "if (crisisTimer) clearTimeout(crisisTimer);",
     "// MUTANT M-5: a second jump leaves the first ring's timer running, so it erases the newer ring early",
     "(p890-ring-follows-newest)",
     "a second jump cancels the first ring's timer"),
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
    refuse_self_mutation("pb890_crisis_ring_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB890_LOG", "")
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