#!/usr/bin/env python3
"""PB-889 mutant battery - one mutant per arm of the Satellite Mode view guard.

The claim is narrow: for every arm PB-889 pins, there is a code defect that puts the old
behaviour back and the pin notices it. A mutant that stays green means the arm it targets
does not exist.

  M-1  (p889-gate)        the rings draw only the viewer's own side (the opponent's circles vanish)
  M-2  (p889-ring-radius) every ring is drawn at a constant radius (the circle stops being the
                          satellite's own)
  M-3  (p889-killer-row)  the insert box never takes the killer branch (the killer's row becomes a
                          fuel line, its destination disappears)
  M-4  (p889-toggle-page) the view switch stops re-syncing the satellite row's ink
  M-5  (p889-toggle-page) the strip row sticks in the satellites view (pressing again does nothing)
  M-6  (p889-empty-era)   the empty orbit box loses its "none in orbit" line
  M-7  (p889-killer-row)  the insert box stops filtering swept satellites out of the list

The two text-absence arms - (p889-empty-era)'s status-note expression and (p889-display-only)'s
"the page never sends a satellite move or re-aim" - are pinned against app.js' own text: any
product edit that adds such a door or changes the note's counting breaks them by construction,
which is the defect class a mutant would model.

Condition 3 (the PB-880 contract): every row reports the failing assertion LABEL, not only its
RC, and the label is CHECKED against the one the row must fail on - a mutant red for the wrong
reason does not count. Each row also records the md5 of the edited file before the edit and after
the restore and requires the restore to be byte-identical.

Usage:  python3 pb889_satellite_view_guard_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb889_satellite_view_guard_mutants", env_prefix="PB889")
RENDER = WT / "web/public/render.mjs"
APP = WT / "web/public/app.js"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb889_satellite_view_guard.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-rings-drop-the-opponent", RENDER,
     '    satelliteRings = paintSatelliteRings(ctx, opts.satellites || (room && room.satellites) || [], view, opts);',
     '    satelliteRings = paintSatelliteRings(ctx, (opts.satellites || (room && room.satellites) || []).filter((sat) => sat && sat.side === "blue"), view, opts); // MUTANT M-1: only the viewer\'s side gets circles',
     "(p889-gate)", "the rings draw every satellite in the room frame, both sides"),
    ("M-2-constant-ring-radius", RENDER,
     '    ctx.arc(at.x + scale / 2, at.y + scale / 2, (radius + 0.5) * scale, 0, Math.PI * 2);',
     '    ctx.arc(at.x + scale / 2, at.y + scale / 2, (1 + 0.5) * scale, 0, Math.PI * 2); // MUTANT M-2: every ring at a constant radius',
     "(p889-ring-radius)", "every ring's circle is the satellite's own radius, scaled"),
    ("M-3-killer-row-becomes-fuel", RENDER,
     '    const killer = String(sat.kind) === "killerSat";',
     '    const killer = false; // MUTANT M-3: the killer branch is never taken, its row becomes a fuel line',
     "(p889-killer-row)", "the insert box names the killer's destination, not a fuel line"),
    ("M-4-row-ink-never-synced", APP,
     '  syncSatelliteMode();\n  drawMatch();',
     '  drawMatch(); // MUTANT M-4: the view switch no longer re-syncs the satellite row',
     "(p889-toggle-page)", "the view switch keeps the satellite row's ink in step"),
    ("M-5-stuck-in-satellites", APP,
     'function toggleSatelliteMode() {\n  setViewMode(viewMode === "satellites" ? "terrain" : "satellites");\n}',
     'function toggleSatelliteMode() {\n  setViewMode("satellites"); // MUTANT M-5: pressing again does nothing, the view sticks\n}',
     "(p889-toggle-page)", "the strip row leaves the satellites view again"),
    ("M-6-empty-box-silent", RENDER,
     '    ctx.fillText("none in orbit", x + pad, y + pad + line * row);',
     '    ctx.fillText("empty", x + pad, y + pad + line * row); // MUTANT M-6: the empty orbit box loses its line',
     "(p889-empty-era)", 'the insert box reads "none in orbit" for an empty orbit'),
    ("M-7-swept-stays-listed", RENDER,
     '  const list = Array.isArray(sats) ? sats.filter((sat) => sat && sat.orbit !== false) : [];',
     '  const list = Array.isArray(sats) ? sats.filter((sat) => sat) : []; // MUTANT M-7: swept satellites stay listed',
     "(p889-killer-row)", "the insert box lists exactly the satellites still in orbit"),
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
    refuse_self_mutation("pb889_satellite_view_guard_mutants", GRADED, MUTANTS)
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
        # Condition 3: the red must carry the expected assertion LABEL, not merely the arm token -
        # red for the wrong reason (empty raster, missing layer) proves nothing about this arm.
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

    log = LOG or os.environ.get("PB889_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # the condition-3 table: mutant - edit - arm - label that failed - md5 before/after - restore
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