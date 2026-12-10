#!/usr/bin/env python3
"""PB-707 mutant battery - one mutation per rule the index rests on, each must red its own arm.

Subject: web/test/nodes/pb707_index.mjs, driven through web/test/run-one-node.mjs. No HTTP.

Rows:
  clean                          untouched tree: green, ONE_CTX_OK
  M-1-cache-keyed-globally       the index is keyed on one global slot instead of the match's site
                                 list, so one room answers with another room's tally
                                                                -> PB707-interleaved
  M-2-owner-writes-not-seen      the gate stops asking whether site.owner was written since the last
                                 full pass (a nuke levels a city with no pair change)
                                                                -> PB707-nuke-invalidate
  M-3-pairs-not-compared         the gate stops comparing the site-cell pair bits (a piece walking
                                 onto a city is never seen to arrive)
                                                                -> PB707-equiv
  M-4-oil-index-unfiltered       the oil index keeps every site on the board, not only the type-5
                                 rows, so a city cell answers as a field
                                                                -> PB707-oil-index

Usage:  python3 web/test/mutants/pb707_index_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb707_index_mutants", env_prefix="PB707")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb707_index.mjs"
RUNNER = "web/test/run-one-node.mjs"
ECONOMY = WT / "web/server/economy.mjs"

CACHE_KIND = "const OCCUPY_INDEX = new WeakMap();"
CACHE_KIND_MUTANT = "const OCCUPY_INDEX = new Map(); // MUTANT M-1: one module-level slot"
CACHE_GET = "  const known = OCCUPY_INDEX.get(sites);"
CACHE_GET_MUTANT = '  const known = OCCUPY_INDEX.get("global"); // MUTANT M-1: one slot, not one per site list'
CACHE_SET = "  OCCUPY_INDEX.set(sites, { pairs, tally });"
CACHE_SET_MUTANT = '  OCCUPY_INDEX.set("global", { pairs, tally }); // MUTANT M-1: one slot, not one per site list'

GATE = ("  if (indexEnabled && known && siteIndexMap && !ownerWritesSince(sites) && "
        "samePairs(known.pairs, pairs)) {")
GATE_NO_OWNERS = ("  if (indexEnabled && known && siteIndexMap && true && "
                  "samePairs(known.pairs, pairs)) { // MUTANT M-2: owner writes are not seen")
GATE_NO_PAIRS = ("  if (indexEnabled && known && siteIndexMap && !ownerWritesSince(sites) && true) "
                 "{ // MUTANT M-3: the pair set is not compared")

OIL_FILTER = "      if (isOilField(site)) byCell.set(at, site);"
OIL_FILTER_MUTANT = "      byCell.set(at, site); // MUTANT M-4: every site, not only the type-5 rows"

# (name, arm, [(file, old, new), ...], env=None)
MUTANTS = [
    ("M-1-cache-keyed-globally", "PB707-interleaved",
     [(ECONOMY, CACHE_KIND, CACHE_KIND_MUTANT),
      (ECONOMY, CACHE_GET, CACHE_GET_MUTANT), (ECONOMY, CACHE_SET, CACHE_SET_MUTANT)]),
    ("M-2-owner-writes-not-seen", "PB707-nuke-invalidate", [(ECONOMY, GATE, GATE_NO_OWNERS)]),
    # The pair comparison is load-bearing before the scripted capture arm runs: the 1942/1986/2023
    # bots walk pieces onto and off sites, so dropping it reds PB707-equiv at r10 - an earlier and
    # stronger red than PB707-move-capture, which is why the expected arm is the equivalence one.
    ("M-3-pairs-not-compared", "PB707-equiv", [(ECONOMY, GATE, GATE_NO_PAIRS)]),
    ("M-4-oil-index-unfiltered", "PB707-oil-index", [(ECONOMY, OIL_FILTER, OIL_FILTER_MUTANT)]),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={**os.environ},
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, arm, edits in MUTANTS:
        originals = {}
        applied = []
        ok_apply = True
        for path, old, new in edits:
            original = originals.get(path) or path.read_bytes()
            originals[path] = original
            text = path.read_bytes().decode("utf-8")
            if text.count(old) != 1:
                rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), path.name), None, ""))
                ok_apply = False
                break
            path.write_bytes(text.replace(old, new).encode("utf-8"))
            applied.append(path)
        if not ok_apply:
            for path in applied:
                path.write_bytes(originals[path])
            continue
        try:
            rc, out = run_node()
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        hit = (re.search(r"ONE_CTX_FAIL [^:]+: \(([A-Za-z0-9-]+)\)", out)
               or re.search(r"Error: \(([A-Za-z0-9-]+)\)", out))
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
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:170] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
