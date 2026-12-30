#!/usr/bin/env python3
"""PB-382 mutant battery - one mutant per arm of the nation-name pin.

The claim is narrow: for every arm PB-382 pins there is a defect that puts the old behaviour back
and the pin names that arm. A mutant that stays green means the arm it targets does not exist.

  M-1  (n1-full-name)  the override puts the archive's clipped field back ("USSR ter")
  M-2  (n2-one-table)  the bake is edited instead of overridden (the trap PB-385's note forbids)
  M-3  (n3-all-ids)    the extension ids 38-47 stop resolving, so a board id has no name
  M-4  (n4-sentence)   the aid sentence re-clips the name it was given
  M-5  (n5-page)       the page is handed a truncated copy instead of the server's table

Usage:  python3 pb382_nation_names_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.

PB-1067 re-key: the arm is read off the runner's ONE_CTX_FAIL verdict line, the contract
run-one-node.mjs has shipped since PB-417 (`ONE_CTX_FAIL <file>: <why>`, where the pin's message
carries its own arm tag first). The old key matched the pre-PB-417 raw re-throw (`Error: (arm)`),
which that runner no longer prints, so every mutant row graded "saw no arm tag" while the pin was
red on the right arm. The mutation bodies are unchanged.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb382_nation_names_mutants", env_prefix="PB382")

COUNTRIES = WT / "web/server/countries.mjs"
LATE = WT / "web/server/late.mjs"
VIEW = WT / "web/server/view.mjs"
REGIONS = WT / "web/data/oilRegions.json"
BAKE = WT / "web/data/countries.json"
PIN = WT / "web/test/run-one-node.mjs"  # ships with the pin (PB-382 gate bounce, frodo 11034)

# (name, file, old, new, arm, node under web/test/nodes)
MUTANTS = [
    ("M-1-override-restores-the-clipped-field", REGIONS,
     '      "34": "USSR territories"',
     '      "34": "USSR ter"',
     "n1-full-name", "pb382_nation_names.mjs"),
    ("M-2-bake-edited-instead-of-overridden", BAKE,
     '    "USSR ter",',
     '    "USSR territories",',
     "n2-one-table", "pb382_nation_names.mjs"),
    ("M-3-extension-ids-stop-resolving", COUNTRIES,
     "  if (id === null || id === undefined || !Number.isInteger(index)) return null;",
     "  if (id === null || id === undefined || !Number.isInteger(index)) return null;\n  if (index >= 38) return null; // MUTANT M-3: the extension rows have no name",
     "n3-all-ids", "pb382_nation_names.mjs"),
    ("M-4-sentence-re-clips-the-name", LATE,
     "  const named = nation ? countryName(nation.country) : null;",
     "  const named = nation ? String(countryName(nation.country) || \"\").replace(/ territories$/, \" ter\") || null : null; // MUTANT M-4",
     "n4-sentence", "pb382_nation_names.mjs"),
    ("M-5-page-gets-a-truncated-copy", VIEW,
     "    countries: countries(),\n    // PB-224: both sides' satellites",
     "    countries: countries().slice(0, 38), // MUTANT M-5\n    // PB-224: both sides' satellites",
     "n5-page", "pb382_nation_names.mjs"),
]


def run_node(node):
    proc = subprocess.run(
        ["node", PIN, str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb382_nation_names.mjs")
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm, node in MUTANTS:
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
        hit = re.search(r"^ONE_CTX_FAIL \S+\.mjs: \(([a-z0-9-]+)\)", out, re.MULTILINE)
        ok = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and ok) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm (saw %s)" % (arm, hit.group(1) if hit else "no arm tag"))
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-42s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
