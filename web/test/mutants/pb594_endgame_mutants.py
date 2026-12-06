#!/usr/bin/env python3
"""PB-594 mutant battery - one mutant per end condition, and pb594_endgame must red on each.

The card asks for a node pin per condition with a control and a mutant that goes red on each. The
pin is web/test/nodes/pb594_endgame.mjs; this battery moves one rule at a time and names the arm
it must break:

  M-1 capitals: checkWin stops bailing when a later capital has a different holder, so the last
      holder becomes the winner. The "one short" control (five blue, Tokyo red) ends the match
      after Berlin instead of staying live. -> "the match ended before the set was complete"
  M-2 winter: winterChancePercent puts the old 100 back at n >= 20, so the chance read at 20
      returns 100 where the exe's divisor is zero (PB-594's fix). -> "the chance at 20 is 0"
  M-3 resignation: the opponent's sentence is replaced with the resigner's, so the two seats read
      the same line. -> "the opponent line is the archive's literal"

Usage: python3 web/test/mutants/pb594_endgame_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every file is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb594_endgame_mutants", env_prefix="PB594")

TICK = WT / "web/server/tick.mjs"
NUKES = WT / "web/server/nukes.mjs"
VIEW = WT / "web/server/view.mjs"

MUTANTS = [
    ("M-1-capitals-one-short-wins", TICK,
     "else if (winner !== holder) return null;",
     "else if (winner !== holder) winner = holder; // MUTANT M-1",
     "the match ended before the set was complete"),
    ("M-2-winter-at-20", NUKES,
     "return left <= 0 ? 0 : 100 / left;",
     "return left <= 0 ? 100 : 100 / left; // MUTANT M-2",
     "the chance at 20 is 0"),
    ("M-3-both-seats-same-line", VIEW,
     'opponentResigned: "Opponent resigned",',
     'opponentResigned: "We resigned", // MUTANT M-3',
     "the opponent line is the archive's literal"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3")


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", str(WT), "pb594_endgame.mjs"], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for marker in MARKERS:
        if any(marker in p.read_text(encoding="utf-8", errors="replace") for p in (TICK, NUKES, VIEW)):
            rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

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
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
