#!/usr/bin/env python3
"""PB-465 mutant battery - every seam the per-seat end sentences stand on has a bite.

web/test/nodes/pb465_end_sentences.mjs grades what the server really emits when a war ends:
  (a) a resignation in a two-human room, both directions: each seat gets only its own two lines, in
      order (resign line first, then the outcome);
  (b) the stored seat log: resign line, outcome line, shared note row, on BOTH seats;
  (c) a capital win: winner "We triumphed over villainy!", loser "Our noble quest was lost!";
  (d) a cease fire: no end sentence at all (there is no winner to name);
  (e) spectator carries no `end` key; a bot war's human seat still reads its own lines;
  (f) the four exe literals, exact and unspaced.

Five mutants:
  M-1 outcome-literals-swapped   the win and loss sentences trade places            -> (a) red
  M-6 resign-line-on-every-end   a capital win is given a resign sentence            -> (c) red
  M-2 resign-line-after-outcome  the resign sentence is pushed second               -> (a) red
  M-3 opponent-reads-own-line    both seats are told "We resigned"                  -> (a) red
  M-4 shared-row-dropped         the note row stops reaching the seat's log         -> (b) red
  M-5 ceasefire-invents-a-winner a truce is given an outcome sentence               -> (d) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb465_end_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb465_end_mutants", env_prefix="PB465")

NODE = "pb465_end_sentences.mjs"
RUNNER = "web/test/run-one-node.mjs"

OUTCOME = '    lines.push(result.winner === side ? END_SENTENCES.triumphed : END_SENTENCES.lost);'
RESIGN_BLOCK = '''  if (result.reason === "resignation" && result.by) {
    lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);
  }
  if (result.winner === "blue" || result.winner === "red") {
    lines.push(result.winner === side ? END_SENTENCES.triumphed : END_SENTENCES.lost);
  }'''

MUTANTS = [
    (
        "M-1-outcome-literals-swapped", "web/server/view.mjs",
        OUTCOME,
        '    lines.push(result.winner === side ? END_SENTENCES.lost : END_SENTENCES.triumphed);  // MUTANT M-1',
        "(a)",
    ),
    (
        "M-2-resign-line-after-outcome", "web/server/view.mjs",
        RESIGN_BLOCK,
        '''  if (result.winner === "blue" || result.winner === "red") {
    lines.push(result.winner === side ? END_SENTENCES.triumphed : END_SENTENCES.lost);
  }
  if (result.reason === "resignation" && result.by) {
    lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);
  }  // MUTANT M-2: the outcome comes first''',
        "(a)",
    ),
    (
        "M-3-opponent-reads-own-line", "web/server/view.mjs",
        '    lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);',
        '    lines.push(END_SENTENCES.resigned);  // MUTANT M-3: every seat is told it resigned',
        "(a)",
    ),
    (
        "M-4-shared-row-dropped", "web/server/lobby.mjs",
        "      room.log[side].push(noteRow);",
        "      // MUTANT M-4: the shared fact row never reaches the log",
        "(b)",
    ),
    (
        "M-6-resign-line-on-every-end", "web/server/view.mjs",
        '  if (result.reason === "resignation" && result.by) {',
        '  if (true) {  // MUTANT M-6: every ending claims a resignation',
        "(c)",
    ),
    (
        "M-5-ceasefire-invents-a-winner", "web/server/view.mjs",
        '  if (result.winner === "blue" || result.winner === "red") {',
        '  if (result.winner === "blue" || result.winner === "red" || result.reason === "ceasefire") {  // MUTANT M-5',
        "(d)",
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
    print("\nPB465_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
