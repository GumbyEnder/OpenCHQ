#!/usr/bin/env python3
"""PB-474 mutant battery - every seam the two shoot-down sentences stand on has a bite.

web/test/nodes/pb474_shootdown_lines.mjs grades the pair FUN_1ac5_08d4 posts (0xe when the
interceptor dies at :8850, 0xf when the attacker dies at :8748-8759), flipped per seat by
FUN_1ac5_0968 (:8503-8517) and resolved by the catalogue at DS:0x5052 to exe_strings.txt:253
"Enemy plane shot down" / :455 "Our plane shot down":

  (a) plain-failure attacker loss: loser reads "Our plane shot down", the other seat "Enemy plane
      shot down", one line each, bar on, untagged, no cell;
  (b) plain-failure interceptor loss (odd parity): the same rule, victims swapped;
  (c) dogfight interceptor loss; (d) dogfight attacker loss;
  (e) the generic loss wording is GONE for these events;
  (f) the other seat's line keeps the sight gate;
  (g) PB-468's "Our air mission failed" still prints beside it;
  (h) the literals, twice: the string table and the EXE catalogue;
  (i) the shoot-down row is stable across a rebuild.

Eight mutants, one per seam:
  M-1 our-line-dropped        the loser's sentence is never pushed          -> (a) red
  M-2 lines-swapped-by-seat   the loser reads the enemy one                 -> (a) red
  M-3 generic-line-restored   the break is removed, the old loss line returns -> (e) red
  M-4 no-sight-gate           the other seat's line loses its sight test    -> (f) red
  M-5 literal-swapped         the two sentences exchanged                   -> (a) red
  M-6 no-bar                  the line loses the Message Bar marker         -> (a) red
  M-7 cell-added              the line carries the cell                     -> (a) red
  M-8 tag-added               the line carries a warning tag                -> (a) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb474_shootdown_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb474_shootdown_mutants", env_prefix="PB474")

NODE = "pb474_shootdown_lines.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOG_MJS = "web/server/log.mjs"

MUTANTS = [
    (
        "M-1-our-line-dropped", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side === side) { /* MUTANT M-1: the seat that lost the aircraft is told nothing */ }',
        "pb474: (a)",
    ),
    (
        "M-2-lines-swapped-by-seat", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side !== side) push("Our plane shot down", null, key, null, true);  // MUTANT M-2',
        "pb474: (a)",
    ),
    (
        "M-3-generic-line-restored", LOG_MJS,
        '          else if (legible(match, side, event)) push("Enemy plane shot down", null, key, null, true);\n          break;',
        '          else if (legible(match, side, event)) push("Enemy plane shot down", null, key, null, true);  // MUTANT M-3\n',
        "pb474: (e)",
    ),
    (
        "M-4-no-sight-gate", LOG_MJS,
        '          else if (legible(match, side, event)) push("Enemy plane shot down", null, key, null, true);',
        '          else push("Enemy plane shot down", null, key, null, true);  // MUTANT M-4: no sight gate',
        "pb474: (f)",
    ),
    (
        "M-5-literal-swapped", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side === side) push("Enemy plane shot down", null, key, null, true);  // MUTANT M-5',
        "pb474: (a)",
    ),
    (
        "M-6-no-bar", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side === side) push("Our plane shot down", null, key, null, false);  // MUTANT M-6',
        "pb474: (a)",
    ),
    (
        "M-7-cell-added", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side === side) push("Our plane shot down", null, key, cellOf(event), true);  // MUTANT M-7',
        "pb474: (a)",
    ),
    (
        "M-8-tag-added", LOG_MJS,
        '          if (event.side === side) push("Our plane shot down", null, key, null, true);',
        '          if (event.side === side) push("Our plane shot down", "shot", key, null, true);  // MUTANT M-8',
        "pb474: (a)",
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
    print("\nPB474_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
