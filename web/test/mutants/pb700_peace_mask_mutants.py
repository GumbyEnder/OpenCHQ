#!/usr/bin/env python3
"""PB-700 mutant battery - each mutation restores one broken rule and the pin must red.

Subject: web/test/nodes/pb700_peace_mask.mjs, driven through web/test/run-one-node.mjs. No HTTP.

The card is a PRODUCT change: the peacetime land mask is the region ink UNION the seat's owned site
footprints. So each mutant cuts one of the three rules the fix rests on:

  M-1-ink-only      the peace mask reads cellsHeldBy alone again (the pre-PB-700 rule). The split
                    city's own cell (2023 seed 1, Birmingham 146,29, region 10 ink null) is refused
                    with the literal "that ground is neutral." -> arm (a-owned-buy)
  M-2-anchor-only   the union keeps the site's own cell but drops its footprint cells. Legality at
                    the anchor survives; the painted block does not -> arm (c-mask)
  M-3-ownerat-site  ownerAt resolves an owned site's own cell to that site's owner instead of the
                    region table. That is the ownership collapse the PM rejected (14772): 1986 blue
                    facility 81 stops reading neutral -> arm (b-view)

Rows are graded on rc AND on the failing arm's own token, so a mutant cannot pass by reding some
other arm. The tree is restored byte-for-byte after every row and `git status` is checked at both
ends.

Usage: python3 web/test/mutants/pb700_peace_mask_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb700_peace_mask_mutants", env_prefix="PB700")
PLACEMENT = WT / "web/server/placement.mjs"
TERRITORY = WT / "web/server/territory.mjs"
PIN = "web/test/run-one-node.mjs"
NODE = "pb700_peace_mask.mjs"

# (name, file, old, new, the arm token the red must carry)
MUTANTS = [
    ("M-1-ink-only", PLACEMENT,
     "    for (const [cx, cy] of peaceGroundCells(match, side, board)) {",
     "    for (const [cx, cy] of cellsHeldBy(match, side)) { // MUTANT M-1: region ink alone",
     "a-owned-buy"),
    ("M-2-anchor-only", PLACEMENT,
     "    for (const [x, y] of footprintCells(site, board)) push(Number(x), Number(y));",
     "    push(Number(site.x), Number(site.y)); // MUTANT M-2: own cell only, no footprint",
     "c-mask"),
    ("M-3-ownerat-site", TERRITORY,
     "export function ownerAt(match, x, y) {\n  const rid = regionAt(x, y);",
     "export function ownerAt(match, x, y) {\n"
     "  // MUTANT M-3: an owned site's own cell answers its site owner (ownership collapse)\n"
     "  for (const site of Array.isArray(match && match.sites) ? match.sites : []) {\n"
     "    if (!site || site.owner !== \"blue\" && site.owner !== \"red\") continue;\n"
     "    if (Number(site.x) === Number(x) && Number(site.y) === Number(y)) return site.owner;\n"
     "  }\n"
     "  const rid = regionAt(x, y);",
     "b-view"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb700-mut-")
    proc = subprocess.run(
        ["node", PIN, ".", NODE], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def dirty():
    proc = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                          stdout=subprocess.PIPE, text=True)
    return [line for line in proc.stdout.splitlines() if line.strip()]


def main():
    start_dirty = dirty()
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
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
        found = ("(" + arm + ")") in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    end_dirty = dirty()
    if end_dirty != start_dirty:
        rows.append(("M4-tree-clean", "FAIL(tree changed: %s)" % "; ".join(end_dirty), None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:180] if hit else ""
        print("%-20s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
