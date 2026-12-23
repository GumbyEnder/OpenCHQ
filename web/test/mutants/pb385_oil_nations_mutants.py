#!/usr/bin/env python3
"""PB-385 mutant battery - one mutant per arm of the oil-field nation pin.

The claim is narrow: for every arm PB-385 pins, there is a code defect that puts the old behaviour
back and the pin notices it. A mutant that stays green means the arm it targets does not exist.

  M-1  (p2-well-nations) the drawn wells go back to no country_id
  M-2  (p1-region-map)   one producer word stops resolving (Iran)
  M-3  (p1-region-map)   Russia is folded back into USSR (the merge the PM forbade)
  M-4  (p1-region-map)   one extension row points past the namable table (Romania)
  M-5  (p1-region-map)   an extension row is renamed away from the oil list's own word (UK/Norway -> UK)
  M-6  (p1-region-map)   countries() ignores the extension, so ids 38-47 have no name

PB-921 (2026-12-23) removed a seventh mutant, M-7-ownership-arm-still-lives, added after this list
was written. Its anchor - the direct `site.owner = side;` write - died in PB-712, which moved owner
writes into owners.mjs's setOwner, and the anchor sweep reported it STALE ever since. Re-anchoring
onto the surviving write site (economy.mjs's `setOwner(match, site, side); // null when the country
is not one of the two sides`) does not save the mutant: the pin's city-country arm is unreachable in
every era it runs - the fromFile years skip typed table sites in both the seeding loop and the pin,
and 2023 is dealt (PB-656), so the pin skips the country check entirely. Measured at 0ca3f998: the
re-anchored mutant left ownership.mjs at ONE_CTX_OK and the file restored byte-identical. The arm
M-7 graded is now structurally guarded, so the mutant is redundant rather than stale.

Usage:  python3 pb385_oil_nations_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb385_oil_nations_mutants", env_prefix="PB385")
BOARD = WT / "web/server/board.mjs"
OIL = WT / "web/server/oilfields.mjs"
COUNTRIES = WT / "web/server/countries.mjs"
ECONOMY = WT / "web/server/economy.mjs"
REGIONS = WT / "web/data/oilRegions.json"
PIN = "/mnt/nas/host-ops/openchq/pb385/run-node.mjs"

# (name, file, old, new, expectation, node under web/test/nodes)
# expectation: ("arm", "(p1-region-map)") matches the pin's own arm tag; ("text", "...") matches a
# literal the node's failure carries (the ownership arm has no tag).
MUTANTS = [
    ("M-1-wells-lose-their-nation", BOARD,
     "    country_id: oilCountryId(field.region),",
     "    country_id: null, // MUTANT M-1: the drawn wells go back to no nation",
     ("arm", "(p2-well-nations)"), "pb385_oil_nations.mjs"),
    ("M-2-one-producer-stops-resolving", OIL,
     "  const id = oilRegions()[key];",
     "  const id = oilRegions()[key] === 15 ? null : oilRegions()[key]; // MUTANT M-2: Iran stops resolving",
     ("arm", "(p1-region-map)"), "pb385_oil_nations.mjs"),
    ("M-3-russia-folded-into-ussr", REGIONS,
     '    "Russia": 40,',
     '    "Russia": 1,',
     ("arm", "(p1-region-map)"), "pb385_oil_nations.mjs"),
    ("M-4-extension-row-past-the-table", REGIONS,
     '    "Romania": 38,',
     '    "Romania": 999,',
     ("arm", "(p1-region-map)"), "pb385_oil_nations.mjs"),
    ("M-5-extension-row-renamed", REGIONS,
     '    "UK/Norway",\n',
     '    "UK",\n',
     ("arm", "(p1-region-map)"), "pb385_oil_nations.mjs"),
    ("M-6-extension-ignored", COUNTRIES,
     "  for (const name of extension.names || []) {\n    if (typeof name === \"string\" && name) list.push(name);\n  }",
     "  // MUTANT M-6: the extension rows are never appended",
     ("arm", "(p1-region-map)"), "pb385_oil_nations.mjs"),
]


def run_node(node):
    proc = subprocess.run(
        ["node", PIN, str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb385_oil_nations.mjs")
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, expect, node in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node)
        finally:
            path.write_bytes(original)
        kind, want = expect
        if kind == "arm":
            hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
            ok = bool(hit) and hit.group(1) == want.strip("()")
        else:
            ok = want in out
        verdict = "PASS(red %s)" % want if (rc != 0 and ok) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % want)
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-34s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
