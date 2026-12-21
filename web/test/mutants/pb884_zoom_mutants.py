#!/usr/bin/env python3
"""PB-884 mutant battery - one mutant per assertion of the zoom guard.

The claim is narrow: for every arm PB-884 pins, there is a code defect that puts the zoom
behaviour back to a state the manual does not describe, and the pin notices it. A mutant that
stays green means the arm it targets does not exist.

Verify-first (the card's rule): the zoom ladder, the floor/ceiling holds and the cursor anchor are
camera_zoom's; the drag pan is camera_pan's (PB-083); the kept camera on a resize is
pb289_resize_keep's (PB-280/PB-289); the crisis cell is pb378_crisis_cells's. This battery's rows
therefore edit only the zoom wiring PB-884 grades - the keyboard anchor, the page's canvas set, the
arrow scroll step, the '0' refit branch and the crisis jump's scale - and cite the nodes above
instead of re-pinning them.

  M-1  (p884-key-zoom-center-anchored) the keyboard zoom anchors at the corner, not the centre
  M-2  (p884-one-map-no-zoom-window)   a second, zoom-named canvas appears in the page
  M-3  (p884-scroll-zoom-step)         the arrow keys stop moving the map
  M-4  (p884-unzoom-toggle)            the '0' key stops returning to the full map
  M-5  (p884-crisis-center-no-zoom)    the crisis jump also changes the zoom

Five rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not count.
Each row also records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical.

Usage:  python3 pb884_zoom_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb884_zoom_mutants", env_prefix="PB884")
APP = WT / "web/public/app.js"
INDEX = WT / "web/public/index.html"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb884_zoom_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-zoom-anchor-not-centre", APP,
     "camera = zoomStepBy(view, direction, view.viewW / 2, view.viewH / 2);",
     "camera = zoomStepBy(view, direction, 0, 0); // MUTANT M-1: the keyboard zoom anchors at the top-left corner, not the centre",
     "(p884-key-zoom-center-anchored)",
     "the keyboard zoom anchors at the viewport centre"),
    ("M-2-zoom-window-element", INDEX,
     '          <canvas id="board" width="960" height="600"></canvas>',
     '          <canvas id="board" width="960" height="600"></canvas>\n'
     '          <canvas id="zoomWindow" class="hidden" width="320" height="200"></canvas> <!-- MUTANT M-2: a separate zoom window appears -->',
     "(p884-one-map-no-zoom-window)",
     "canvases besides #board"),
    ("M-3-arrow-pan-step-zeroed", APP,
     "const step = 8 * view.scale;",
     "const step = 0; // MUTANT M-3: the arrow keys no longer move the map",
     "(p884-scroll-zoom-step)",
     "one arrow press is 8 cells at the current zoom"),
    ("M-4-zero-key-swallowed", APP,
     'if (event.key === "0") return refit();',
     'if (event.key === "0") return; // MUTANT M-4: the \'0\' key no longer returns to the full map',
     "(p884-unzoom-toggle)",
     "the '0' key returns to the full map"),
    ("M-5-crisis-jump-changes-zoom", APP,
     "camera = centerOn({ x, y }, viewForCanvas());",
     "camera = centerOn({ x, y }, viewForCanvas());\n"
     "  camera = { ...camera, scale: camera.scale + 2 }; // MUTANT M-5: the crisis jump also zooms in",
     "(p884-crisis-center-no-zoom)",
     "the crisis jump changes the zoom"),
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
    refuse_self_mutation("pb884_zoom_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB884_LOG", "")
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