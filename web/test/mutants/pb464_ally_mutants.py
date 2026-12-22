#!/usr/bin/env python3
"""PB-464 mutant battery - every seam the ally line stands on has a bite.

web/test/nodes/pb464_ally_line.mjs grades what the server really emits for an aid step:
  (a) allied: exactly ONE line, literally "We gained an ally" (exe_strings.txt:628), on that city's
      cell, carrying the Message Bar marker, untagged, and no "aid reached" line beside it;
  (b) a banked gift and the hostile -> neutral step print no ally line and keep "aid reached";
  (c) the old parenthetical this build invented for that step is gone from every file under web/;
  (d) only the receiving seat reads the ally line;
  (e) rendering the same round twice is identical;
  (f) the string table entry, when OPENCHQ_DATA is mounted.

Five mutants:
  M-1 old-wording-restored  the allied step goes back to the port's own sentence   -> (a) red
  M-2 ally-line-every-step  the line prints for a banked/neutral gift too           -> (b) red
  M-3 bar-marker-dropped    the line stops riding the Message Bar                  -> (a) red
  M-4 opponent-also-reads   the gate that keeps it on the payer's side is dropped  -> (d) red
  M-5 cell-dropped          the line stops carrying the city's cell                -> (a) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb464_ally_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb464_ally_mutants", env_prefix="PB464")

NODE = "pb464_ally_line.mjs"
RUNNER = "web/test/run-one-node.mjs"

ALLY_PUSH = 'push("We gained an ally", null, null, cellOf(event), true);'

MUTANTS = [
    (
        "M-1-old-wording-restored", "web/server/log.mjs",
        ALLY_PUSH,
        'push("aid reached " + (event.name || "a city") + " (its nation came over)", null, null, cellOf(event), true);  // MUTANT M-1',
        "(a)",
    ),
    (
        "M-2-ally-line-every-step", "web/server/log.mjs",
        '          if (event.turned === "allied") {',
        '          if (true) {  // MUTANT M-2: every aid step reads as an ally',
        "(b)",
    ),
    (
        "M-3-bar-marker-dropped", "web/server/log.mjs",
        ALLY_PUSH,
        'push("We gained an ally", null, null, cellOf(event));  // MUTANT M-3: off the bar',
        "(a)",
    ),
    (
        "M-4-opponent-also-reads", "web/server/log.mjs",
        "        if (mine) {\n          if (event.turned === \"allied\") {",
        "        if (mine || true) {  // MUTANT M-4: the other seat reads it too\n          if (event.turned === \"allied\") {",
        "(d)",
    ),
    (
        "M-5-cell-dropped", "web/server/log.mjs",
        ALLY_PUSH,
        'push("We gained an ally", null, null, null, true);  // MUTANT M-5: no cell',
        "(a)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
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
    print("\nPB464_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
