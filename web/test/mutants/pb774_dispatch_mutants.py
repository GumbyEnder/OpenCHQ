#!/usr/bin/env python3
"""PB-774 mutant battery - the round-end dispatch pick has a bite in three directions.

web/test/nodes/pb774_dispatch_pick.mjs grades the port of FUN_1c0d_0b8a / FUN_1c0d_0c40:
  (a) one pick per side per round, by the largest kind
  (b) the stamp is reportQuiet = 10, no reportRound, no event
  (c) a submarine, a quiet piece and a still piece are never picked
  (d) two equal kinds take the earlier slot
  (e) the view names only the computer's side
  (f) the marker shows at level 3, hides at 2/1/0, and never for the page's own side

Mutants:
  M-1-picks-a-sub           the submarine exclusion dropped                     -> (c) red
  M-2-picks-the-smallest    the kind comparison inverted (smallest wins)        -> (a) red
  M-3-level-gate-dropped    dispatchMarker stops reading the message level      -> (f) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb774_dispatch_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb774_dispatch_mutants", env_prefix="PB774")

NODE = "pb774_dispatch_pick.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-picks-a-sub", "web/server/dispatch.mjs",
        "    if (kind === SUBMARINE_KIND) continue;",
        "    if (false) continue; // MUTANT M-1",
        "c. a moving submarine",
    ),
    (
        "M-2-picks-the-smallest", "web/server/dispatch.mjs",
        "      if (bestBlue < kind) {",
        "      if (bestBlue === -1 || bestBlue > kind) {  // MUTANT M-2",
        "a. blue's pick is the largest kind",
    ),
    (
        "M-3-level-gate-dropped", "web/public/dispatch.mjs",
        "  if (normalizeMessageLevel(level) < DISPATCH_MARKER_LEVEL) return null;",
        "  if (false) return null;  // MUTANT M-3",
        "f. level 2 hides the marker",
    ),
    # The fence (PB-774 re-cut): the round-end site must PICK NOTHING on a round that printed a line.
    (
        "M-4-fence-dropped", "web/server/dispatch.mjs",
        "  if (reports > 0) return null; // a reporting round picks nothing, even though units moved",
        "  if (false) return null; // MUTANT M-4",
        "h. a reporting round picks nothing even though units moved",
    ),
    # ... and the counter has to be read BEFORE it is zeroed. A cut that clears it first always sees
    # a quiet round, so every round picks - the same defect as M-4 by a different route.
    (
        "M-5-counter-cleared-first", "web/server/dispatch.mjs",
        "  const reports = Number(match.reportsThisRound) || 0;\n  match.reportsThisRound = 0; // read, then zeroed: never carried into the next round",
        "  match.reportsThisRound = 0; // MUTANT M-5\n  const reports = Number(match.reportsThisRound) || 0;",
        "h. a reporting round picks nothing even though units moved",
    ),
    # The fourth qualifier (PM 15781 item 4): the counter, NOT movedRound. A cut that swaps the
    # aging sight counter back for the port's own movement flag reds arm k in both directions.
    (
        "M-6-qualify-on-movedRound", "web/server/dispatch.mjs",
        "  return sightCounterUnion(match, piece) !== 0;",
        "  return Number(piece.movedRound) === Number(match.round);  // MUTANT M-6",
        "c. a piece no enemy eye holds is skipped, even as the largest kind",
    ),
    # The fence is written by stampReport alone; a cut that stops writing it never fences anything.
    (
        "M-7-counter-never-written", "web/server/log.mjs",
        "  if (match) match.reportsThisRound = (Number(match.reportsThisRound) || 0) + 1;",
        "  if (false) match.reportsThisRound = (Number(match.reportsThisRound) || 0) + 1; // MUTANT M-7",
        "j. a printed report did not increment reportsThisRound",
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
    print("\nPB774_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
