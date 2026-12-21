#!/usr/bin/env python3
"""PB-880 mutant battery - one mutant per arm of the Show Ownership view guard.

The claim is narrow: for every arm PB-880 pins, there is a code defect that puts the old
behaviour back and the pin notices it. A mutant that stays green means the arm it targets
does not exist.

  M-1  (p880-borders) the ownership view stops tracing the border outline (every cell interior fill)
  M-2  (p880-fill)    the ownership view stops filling owned ground (the raster is refused)
  M-3  (p880-ticks)   the ownership view stops stamping every site (everyVisible flattened)

Usage:  python3 pb880_show_ownership_view_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb880_show_ownership_view_mutants", env_prefix="PB880")
RENDER = WT / "web/public/render.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-boundary-outline-dropped", RENDER,
     '      ink[index] = border ? (friendly ? palette.edge[owner] : palette.neutral) : ownershipInk(owner, palette);',
     '      ink[index] = ownershipInk(owner, palette); // MUTANT M-1: the border outline is dropped, every cell takes the interior fill',
     "(p880-borders)"),
    ("M-2-ownership-fill-dropped", RENDER,
     '  const raster = ownershipRaster(geometry, owners, board, palette);',
     '  const raster = null; // MUTANT M-2: the ownership fill is refused, paintOwnership returns 0',
     "(p880-fill)"),
    ("M-3-ownership-stops-stamping-sites", RENDER,
     '    everyVisible: opts.viewMode === "political",',
     '    everyVisible: false, // MUTANT M-3: the ownership view stops stamping every site',
     "(p880-ticks)"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, "pb880_show_ownership_view.mjs"], cwd=str(WT),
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

    log = LOG or os.environ.get("PB880_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-38s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())