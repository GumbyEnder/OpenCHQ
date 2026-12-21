#!/usr/bin/env python3
"""PB-878 mutant battery - one mutant per arm of the view-mode guard.

The claim is narrow: for every arm PB-878 pins, there is a code defect that puts the old
behaviour back and the pin notices it. A mutant that stays green means the arm it targets
does not exist.

  M-1  (p878-units) the terrain view stops drawing units (the manual's unitless reading)
  M-2  (p878-terrain-ink) the owner ink ignores the view gate (drawn in every view but terrain)
  M-3  (p878-ink-under-fog) the terrain view stops drawing fog (the ink never gets covered)
  M-4  (p878-toggle) the page loses a view from the cycle

Usage:  python3 pb878_show_terrain_view_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb878_show_terrain_view_mutants", env_prefix="PB878")
RENDER = WT / "web/public/render.mjs"
APP = WT / "web/public/app.js"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-terrain-drops-units", RENDER,
     '  const groups = paintPieces(ctx, drawnPieces(room && room.pieces, opts.scan, opts.own), view, opts);',
     '  const groups = opts.viewMode === "terrain" ? [] : paintPieces(ctx, drawnPieces(room && room.pieces, opts.scan, opts.own), view, opts); // MUTANT M-1: the manual\'s unitless terrain reading',
     "(p878-units)"),
    ("M-2-ink-ignores-the-gate", RENDER,
     '      if (opts.viewMode === "terrain") {',
     '      if (opts.viewMode !== "terrain") { // MUTANT M-2: ink in every view but terrain',
     "(p878-terrain-ink)"),
    ("M-3-terrain-drops-fog", RENDER,
     '      if (opts.fog) {',
     '      if (opts.fog && opts.viewMode !== "terrain") { // MUTANT M-3: no fog over the terrain view',
     "(p878-ink-under-fog)"),
    ("M-4-cycle-loses-a-view", APP,
     'const VIEW_MODES = ["terrain", "political", "satellites"];',
     'const VIEW_MODES = ["terrain", "political"]; // MUTANT M-4: satellites gone from the cycle',
     "(p878-toggle)"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, "pb878_show_terrain_view.mjs"], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        reds = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        hit = bool(reds) and reds.group(1) == arm.strip("()")
        verdict = "PASS(red %s)" % arm if (rc != 0 and hit) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = LOG or os.environ.get("PB878_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-32s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())