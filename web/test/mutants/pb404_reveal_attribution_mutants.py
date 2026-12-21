#!/usr/bin/env python3
"""PB-404 mutant battery - take away one half of the attribution, and the pin must notice.

The card's subject is the reason an enemy piece is on the wire: `source` on every enemy piece
`forSeat` sends, the producer stamp (`revealedBy`) that tells the intel bar from a satellite pass,
the hover word the page prints from it, and (PB-404b) the sighting line the crisis strip reads from
it. web/test/nodes/pb404_reveal_attribution.mjs owns the arms. Five mutants, one per half:

  M-1  drop-the-marker          viewPiece ships no `source` at all                 -> (a)/(b)/(c) red
  M-2  sight-is-the-only-word   the reveal branch answers "sight"                  -> (b)/(c) red, (a) GREEN
  M-3  drop-the-satellite-stamp satellite.mjs no longer stamps revealedBy          -> (c) red, (a)/(b) GREEN
  M-4  crisis-ignores-the-door  the sighting line stops passing `source`           -> (f)/(g) red, (h) GREEN
  M-5  precedence-flipped       a covered piece answers intel before sight         -> (h) red, (a)/(f)/(g) GREEN

M-2, M-3, M-4 and M-5 have to leave the arms they do not own green: a battery where every mutant
reds every arm cannot tell "the attribution is wrong" from "the pin is red whatever happens".

PB-883 re-anchored M-4 and M-5 to the live text: the crisis line passes the PB-408 group to
sightText, which reads the door off the group itself - the mutant strips the source from the group
it passes - and the frame loop's source line now reads through the PB-734 `live` binding, which
is where the sight-over-bar precedence is enforced now that the loop no longer asks seenReason
first; the mutant flips that shortcut so a covered piece answers intel before sight. Row names,
mutant intents and named arms are unchanged.

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first.

Usage:  python3 web/test/mutants/pb404_reveal_attribution_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb404_reveal_attribution_mutants", env_prefix="PB404")

NODE = "pb404_reveal_attribution.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-drop-the-marker", "web/server/view.mjs",
        "  if (source) out.source = source;\n  return out;",
        "  // MUTANT M-1: the wire forgets how the piece got there\n  return out;",
        "(a) a sighted red piece read source=undefined, not \"sight\"",
    ),
    (
        "M-2-sight-is-the-only-word", "web/server/view.mjs",
        "  const gated = scanGate(match, side, unit, now);\n  if (gated === true) return \"intel\";",
        "  const gated = scanGate(match, side, unit, now);\n  if (gated === true) return \"sight\";  // MUTANT M-2: the bar's reveal claims ordinary sight",
        "(b) an intel-revealed piece read source=\"sight\", not \"intel\"",
    ),
    (
        "M-3-drop-the-satellite-stamp", "web/server/satellite.mjs",
        "    unit.revealedRound = round;\n    // PB-404: this stamp came from a pass, not from the intel bar. Both producers write\n    // `revealedRound`, so the source travels beside it for the view to attribute.\n    unit.revealedBy = \"satellite\";",
        "    unit.revealedRound = round;  // MUTANT M-3: the producer no longer says which door this was",
        "(c) a satellite-revealed piece read source=\"intel\", not \"satellite\"",
    ),
    (
        "M-4-crisis-ignores-the-door", "web/server/log.mjs",
        "      text: sightText(match, side, cell, group),",
        "      text: sightText(match, side, cell, group.map((other) => ({ ...other, source: null }))),  // MUTANT M-4: the sighting line ignores the reason",
        "(f) the crisis line for an intel-only reveal said",
    ),
    (
        "M-5-precedence-flipped", "web/server/view.mjs",
        "    const source = live ? \"sight\" : seenReason(unit, own, match, side, now, hidden);",
        "    const source = live ? (scanGate(match, side, unit, now) === true ? \"intel\" : \"sight\") : seenReason(unit, own, match, side, now, hidden);  // MUTANT M-5: the bar outranks the seat's own eyes",
        "(h) a red piece one cell from a blue unit read source=",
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
    print("\nPB404_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
