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
        "  if (kind === SUBMARINE_KIND) return false; // never a submarine",
        "  if (false) return false; // MUTANT M-1",
        "c. a moving submarine",
    ),
    (
        "M-2-picks-the-smallest", "web/server/dispatch.mjs",
        "    if (bestKind < kind) {",
        "    if (best === null || bestKind > kind) {  // MUTANT M-2",
        "a. blue's pick is the largest kind",
    ),
    (
        "M-3-level-gate-dropped", "web/public/dispatch.mjs",
        "  if (normalizeMessageLevel(level) < DISPATCH_MARKER_LEVEL) return null;",
        "  if (false) return null;  // MUTANT M-3",
        "f. level 2 hides the marker",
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
