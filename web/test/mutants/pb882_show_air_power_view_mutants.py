#!/usr/bin/env python3
"""PB-882 mutant battery - one mutant per assertion of the Show Air Power view guard.

The claim is narrow: for every arm PB-882 pins, there is a code defect that puts the view layer
back to a state the manual does not describe, and the pin notices it. A mutant that stays green
means the arm it targets does not exist.

Verify-first (the card's rule): the readiness RULES are pb293_air_inactivity's, the fog REVEAL is
pb295_air_recon's, the base rule is pb325_air_base's, the mission labels are pb338's, the starting
air is pb792's, the missions are pb866's and air_missions.mjs's, the dialog lifecycle in general is
dialog_persistence's, and the selection line's airNote is the render.mjs node's. This battery's
rows therefore edit only the view-layer wiring PB-882 grades - the door registration, the panel's
row strings, the seat's air field, the map's aircraft shape, the wire's readiness fields and the
panel's close branch - and cite the nodes above instead of re-pinning them.

  M-1  (p882-air-door)         the Air door is no longer registered in the nav
  M-2  (p882-panel-rows)       the Away cell stops printing the briefing's number
  M-3  (p882-panel-rows)       the seat stops carrying the briefing at all
  M-4  (p882-triangle-side)    an aircraft no longer draws as a triangle
  M-5  (p882-enemy-plane-fog)  the wire stops carrying the rounds an enemy plane is away
  M-6  (p882-air-dialog-close) close and escape stop closing the Air panel

Six rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not count.
Each row also records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical.

Usage:  python3 pb882_show_air_power_view_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb882_show_air_power_view_mutants", env_prefix="PB882")
APP = WT / "web/public/app.js"
DIALOGS = WT / "web/public/dialogs.mjs"
VIEW = WT / "web/server/view.mjs"
RENDER = WT / "web/public/render.mjs"
DIALOGSTATE = WT / "web/public/dialogstate.mjs"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb882_show_air_power_view.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-air-door-unregistered", DIALOGS,
     '  { id: "air", label: "Air", title: "Air power", hint: "Your aircraft, where each one is based, and how many rounds it is away." },',
     "  // MUTANT M-1: the Air door is no longer registered in the nav",
     "(p882-air-door)",
     "the Air door is registered in the nav with the title"),
    ("M-2-away-cell-fixed", APP,
     'cell(plane.ready ? "ready" : String(plane.roundsLeft) + " rounds")',
     'cell(plane.ready ? "ready" : "? rounds") /* MUTANT M-2: the Away cell stops printing the briefing\'s number */',
     "(p882-panel-rows)",
     "the Air door prints each plane's base and its rounds"),
    ("M-3-seat-drops-briefing", VIEW,
     "    air: airBriefing(match, side),",
     "    air: [], // MUTANT M-3: the seat stops carrying the briefing at all",
     "(p882-panel-rows)",
     "the seat payload carries no air briefing at all"),
    ("M-4-aircraft-not-triangle", RENDER,
     '  if (piece && piece.kind === "aircraft") return "triangle";',
     "  if (false) return \"triangle\"; // MUTANT M-4: an aircraft no longer draws as a triangle",
     "(p882-triangle-side)",
     "the map draws an aircraft a triangle"),
    ("M-5-wire-drops-rounds", VIEW,
     "    inactive: inactiveRounds(unit, round),",
     "    inactive: 0, // MUTANT M-5: the wire stops carrying the rounds an enemy plane is away",
     "(p882-enemy-plane-fog)",
     "carries its readiness on the wire"),
    ("M-6-panel-wont-close", DIALOGSTATE,
     '  if (type === "close" || type === "escape") return null;',
     '  if (type === "close" || type === "escape") return open; // MUTANT M-6: close and escape stop closing the Air panel',
     "(p882-air-dialog-close)",
     "did not close the Air panel back to the map"),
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
    refuse_self_mutation("pb882_show_air_power_view_mutants", GRADED, MUTANTS)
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

    log = LOG or os.environ.get("PB882_LOG", "")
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