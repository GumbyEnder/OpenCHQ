#!/usr/bin/env python3
"""PB-478 mutant battery - every seam the four bombing sentences stand on has a bite.

web/test/nodes/pb478_bomb_lines.mjs grades the ids FUN_1ac5_0dbe posts when a run lands
(0x10 for any kind but a type-5 site, :8784; 0x12 for a type-5 oil field, :8791), flipped per
seat by FUN_1ac5_0968 (`param_1 ^= 1`, :8515-8519) and resolved by the catalogue at DS:0x5052
to exe_strings.txt:249 "Enemy city bombed" / :451 "Our city bombed" / :252 "Enemy oil site
bombed" / :454 "Our oil site bombed":

  (a) a city run: raider reads "Enemy city bombed", owner "Our city bombed", one row each, bar on,
      untagged, no cell;
  (b) a base and a capital take the city pair; (c) an oil field takes the oil pair;
  (d) the invented wording is gone from both seats and both modules;
  (e) the owner's own line is not sight-gated;
  (f) a third seat keeps the sight gate;
  (g) the order event carries no result sentence;
  (h) the literals, twice: the string table and the EXE catalogue;
  (i) the row is stable across a rebuild.

Eight mutants, one per seam:
  M-1 pair-swapped-by-seat    the raider reads the owner's half                -> (a) red
  M-2 generic-line-restored   the old invented sentence comes back             -> (a) red
  M-3 no-sight-gate           the third seat's line loses its sight test       -> (f) red
  M-4 wrong-outcome-token     city/oil are chosen by the wrong branch          -> (a) red

Arms (a)-(c) share the token seam, so the FIRST arm that runs names it: a mutant that moves a
token reds on (a) before (b)/(c) are reached. The node's own (b)/(c) rows are what pin the
base/capital and oil discriminators; the battery's job is that a token seam bites at all.
  M-5 owner-line-dropped      the site's owner is told nothing                 -> (a) red
  M-6 no-bar                  the raider's line loses the Message Bar marker   -> (a) red
  M-7 cell-added              the line carries the cell                        -> (a) red
  M-8 tag-added               the line carries a warning tag                   -> (a) red
  M-9 key-back-to-site        the key is the site again (two runs collapse)   -> (j) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb478_bomb_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb478_bomb_mutants", env_prefix="PB478")

NODE = "pb478_bomb_lines.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOG_MJS = "web/server/log.mjs"
AIR_MJS = "web/server/air.mjs"

# The two-line raider push, so the anchor is unique (the owner's push has the same tail).
RAIDER = (
    '          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where\n'
    '            + (bits.length ? ": " + bits.join(", ") : ""), null, key, null, true);'
)

MUTANTS = [
    (
        "M-1-pair-swapped-by-seat", LOG_MJS,
        '          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where',
        '          push((oilSite ? "Our oil site bombed" : "Our city bombed") + where  // MUTANT M-1',
        "pb478: (a)",
    ),
    (
        "M-2-generic-line-restored", LOG_MJS,
        RAIDER,
        '          push("a bombing run hit" + where\n'
        '            + (bits.length ? ": " + bits.join(", ") : ""), null, key, null, true);  // MUTANT M-2',
        "pb478: (a)",
    ),
    (
        "M-3-no-sight-gate", LOG_MJS,
        '        } else if (legible(match, side, event)) {\n'
        '          push((oilSite ? "an enemy oil site was bombed" : "an enemy city was bombed") + where,',
        '        } else {  // MUTANT M-3: no sight gate\n'
        '          push((oilSite ? "an enemy oil site was bombed" : "an enemy city was bombed") + where,',
        "pb478: (f)",
    ),
    (
        "M-4-wrong-outcome-token", AIR_MJS,
        '      bombTarget: facility ? "oil" : "city",',
        '      bombTarget: facility ? "city" : "oil",  // MUTANT M-4',
        "pb478: (a)",
    ),
    (
        "M-5-owner-line-dropped", LOG_MJS,
        '        } else if (event.owner === side) {',
        '        } else if (event.owner === side && false) {  // MUTANT M-5',
        "pb478: (a)",
    ),
    (
        "M-6-no-bar", LOG_MJS,
        RAIDER,
        '          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where\n'
        '            + (bits.length ? ": " + bits.join(", ") : ""), null, key, null, false);  // MUTANT M-6',
        "pb478: (a)",
    ),
    (
        "M-7-cell-added", LOG_MJS,
        RAIDER,
        '          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where\n'
        '            + (bits.length ? ": " + bits.join(", ") : ""), null, key, cellOf(event), true);  // MUTANT M-7',
        "pb478: (a)",
    ),
    (
        "M-8-tag-added", LOG_MJS,
        RAIDER,
        '          push((oilSite ? "Enemy oil site bombed" : "Enemy city bombed") + where\n'
        '            + (bits.length ? ": " + bits.join(", ") : ""), "raid", key, null, true);  // MUTANT M-8',
        "pb478: (a)",
    ),
    (
        "M-9-key-back-to-site", LOG_MJS,
        '        const key = "bomb:" + String(event.pieceId) + ":" + String(event.round);',
        '        const key = "bomb:" + String(event.site) + ":" + String(event.round);  // MUTANT M-9',
        "pb478: (j)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB478_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
