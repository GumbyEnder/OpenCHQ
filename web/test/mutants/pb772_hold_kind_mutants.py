#!/usr/bin/env python3
"""PB-772 mutant battery - the hold's observer-kind gate has a bite at both ends.

web/test/nodes/pb771_hold_tie.mjs grades the two pickers on real thresholds:
  (a) a LAND observer's tied held target LOSES the slot to the first candidate in scan order
  (b) a strictly closer rival displaces a land hold
  (c) a held id on the observer's own side falls back
  (d) a SEA observer's tied held target KEEPS the slot
  (e) both pickers agree on the land and the sea fixture
  (f) the acquire score read as kind-nibble tests

Mutants:
  M-1-every-observer-holds      the kinds-5-9 gate dropped, so land keeps a slot too  -> (a) red
  M-2-no-observer-holds         the hold deleted for everyone                         -> (d) red
  M-3-room-pass-holds-always    the numeric pass `resolve()` walks keeps a land hold  -> (e) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb772_hold_kind_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb772_hold_kind_mutants", env_prefix="PB772")

NODE = "pb771_hold_tie.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-every-observer-holds", "web/server/combat.mjs",
        "  if (holds && held && bestDistance >= heldDistance) return held;",
        "  if (held && bestDistance >= heldDistance) return held;  // MUTANT M-1",
        "(a)",
    ),
    (
        "M-2-no-observer-holds", "web/server/combat.mjs",
        "  const holds = viewerKind > 4;",
        "  const holds = false;  // MUTANT M-2",
        "(d)",
    ),
    (
        "M-3-room-pass-holds-always", "web/server/combat.mjs",
        "    const holds = numericKindOf(piece, combat) > 4;",
        "    const holds = true;  // MUTANT M-3",
        "(e)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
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
    print("\nPB772_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
