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

Usage:  python3 pb385_oil_nations_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB385_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB385_WT", ".")).resolve()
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
    # The ownership exemption must be ALIVE, not a swallow: a city (not a well) that lands in
    # country 40 while blue holds it still reds the arm the exemption lifted (frodo 10960 §4).
    # Seattle is blue in 2023, the one era that seeds owners by country.
    ("M-7-ownership-arm-still-lives", ECONOMY,
     "    site.owner = side; // null when the country is not one of the two sides",
     "    site.owner = site.name === \"Seattle\" ? \"blue\" : side; site.country_id = site.name === \"Seattle\" ? 40 : site.country_id; // MUTANT M-7 city -> 40",
     ("text", "owns Seattle in country 40"), "ownership.mjs"),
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
