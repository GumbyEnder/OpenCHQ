#!/usr/bin/env python3
"""PB-408 mutant battery - a stacked sighting must keep naming its door.

The card's subject is the sentence a seat reads for a group of enemies at one cell. PB-404b taught
the SINGLE-piece sentence to say "revealed by Intel" / "revealed by satellite"; this card extends it
to count > 1 and splits a mixed group. web/test/nodes/pb408_stacked_reveal.mjs owns the arms. Three
mutants, one per half of the sentence:

  M-1 stack-forgets-the-door   a stacked group is handed no `source` at all      -> (a)/(b)/(c) red
  M-2 satellite-called-intel   the pass's word collapses into Intel             -> (b) red, (a)/(c)/(d)/(e) GREEN
  M-3 mixed-loses-the-sighted  the mixed sentence prints only the reveal half   -> (c) red, (a)/(b)/(d)/(e) GREEN

M-2 and M-3 have to leave the arms they do not own green: a battery where every mutant reds every
arm cannot tell "the wording is wrong" from "the pin is red whatever happens".
"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first.

Usage:  python3 web/test/mutants/pb408_stacked_reveal_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB408_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB408_WT", ".")).resolve()

NODE = "pb408_stacked_reveal.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-stack-forgets-the-door", "web/server/log.mjs",
        "      text: sightText(match, side, cell, group),",
        "      text: sightText(match, side, cell, group.map((unit) => ({ ...unit, source: null }))),  // MUTANT M-1: a stack forgets the door",
        "(a) no stacked intel line was raised",
    ),
    (
        "M-2-satellite-called-intel", "web/server/log.mjs",
        "    else if (source === \"satellite\") counts.satellite += 1;",
        "    else if (source === \"satellite\") counts.intel += 1;  // MUTANT M-2: the pass is called Intel",
        "(b) no stacked satellite line was raised",
    ),
    (
        "M-3-mixed-loses-the-sighted", "web/server/log.mjs",
        "    sentence = counts.sight + (counts.sight === 1 ? \" enemy unit is\" : \" enemy units are\") +\n      \" in sight and \" + mixedReveal(counts);",
        "    sentence = mixedReveal(counts);  // MUTANT M-3: the mixed group drops the sighted half",
        "(c) no mixed sight/reveal line was raised",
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
    print("\nPB408_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
