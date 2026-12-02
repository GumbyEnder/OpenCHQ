#!/usr/bin/env python3
"""PB-473 mutant battery - every seam the other seat's crony line stands on has a bite.

web/test/nodes/pb473_crony_line.mjs grades the log line the seat that did NOT pay reads when an aid
step turns a nation allied (FUN_1eb5_156a @ 1eb5:156a, decompiled.c 12387-12398: message 0xe3 to the
seat whose id is not 0xdb02; catalogue DS:0x5052 -> exe_strings.txt:583 "The enemy got a crony"):

  (a) the other seat reads the literal ONCE, bar on, untagged, on no cell;
  (b) the payer keeps PB-464's "We gained an ally" and never reads the crony line;
  (c) one act, one sentence - a large nation's allied step does not also print PB-236's announcement;
  (d) banked and neutral steps keep PB-236 exactly as it was and read no crony line;
  (e) the literal, twice: exe_strings.txt:583 and the catalogue word at DS:0x5052[0xe3] in the EXE;
  (f) the log is re-buildable.

Eight mutants, one per seam:
  M-1 crony-silent              the push is gone (PB-464 AC (d) restored)       -> (a) red
  M-2 crony-on-a-cell           the line carries the city's cell                -> (a) red
  M-3 crony-to-the-payer-too    the paying seat is handed it as well            -> (b) red
  M-4 crony-stacks-on-pb236     the announcement is added beside it             -> (c) red
  M-5 literal-reworded          "The enemy gained an ally"                      -> (a) red
  M-6 tag-added                 the line carries a warning tag                  -> (a) red
  M-7 crony-on-every-step       the branch stops testing `turned`               -> (d) red
  M-8 no-bar                    the line loses the Message Bar marker           -> (a) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb473_crony_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb473_crony_mutants", env_prefix="PB473")

NODE = "pb473_crony_line.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOG_MJS = "web/server/log.mjs"

MUTANTS = [
    (
        "M-1-crony-silent", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        "          // MUTANT M-1: the other seat stays silent, as PB-464 AC (d) had it",
        "pb473: (a)",
    ),
    (
        "M-2-crony-on-a-cell", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        '          push("The enemy got a crony", null, null, cellOf(event), true);  // MUTANT M-2',
        "pb473: (a)",
    ),
    (
        "M-3-crony-to-the-payer-too", LOG_MJS,
        '            push("We gained an ally", null, null, cellOf(event), true);',
        '            push("We gained an ally", null, null, cellOf(event), true);\n'
        '            push("The enemy got a crony", null, null, null, true);  // MUTANT M-3',
        "pb473: (b)",
    ),
    (
        "M-4-crony-stacks-on-pb236", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        '          push("The enemy got a crony", null, null, null, true);\n'
        '          if (largeNation(event) && legible(match, side, event)) push(nationLabel(event) + " reports receiving foreign aid");  // MUTANT M-4',
        "pb473: (c)",
    ),
    (
        "M-5-literal-reworded", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        '          push("The enemy gained an ally", null, null, null, true);  // MUTANT M-5',
        "pb473: (a)",
    ),
    (
        "M-6-tag-added", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        '          push("The enemy got a crony", "crony", null, null, true);  // MUTANT M-6',
        "pb473: (a)",
    ),
    (
        "M-7-crony-on-every-step", LOG_MJS,
        '        } else if (event.turned === "allied") {',
        '        } else if (true) {  // MUTANT M-7: every gift to the other seat reads the crony line',
        "pb473: (d)",
    ),
    (
        "M-8-no-bar", LOG_MJS,
        '          push("The enemy got a crony", null, null, null, true);',
        '          push("The enemy got a crony", null, null, null, false);  // MUTANT M-8',
        "pb473: (a)",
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
    print("\nPB473_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
