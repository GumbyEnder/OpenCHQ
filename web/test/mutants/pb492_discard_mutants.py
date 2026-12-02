#!/usr/bin/env python3
"""PB-492 mutant battery - "Previous command discarded", once per replaced path.

web/test/nodes/pb492_discard.mjs grades, through issueOrder (the one door that stores a path) and
logLines (the one renderer):
  (a) a FIRST order to a standing piece prints nothing and acks discarded:false;
  (b) a second order that replaces the path prints exactly one "Previous command discarded", bar on,
      untagged, on no cell, in the ordering round, and acks discarded:true;
  (c) an own-cell order is PB-191's refusal, not a discard - the stored path survives;
  (d) the other seat reads nothing;
  (e) one replacement is one event and one line;
  (f) the literal is catalogue[0x00a] of CHQ_unpacked.EXE.

Three mutants:
  M-1 discard-never-announces   the event list stays empty                       -> (b)
  M-2 announce-every-order      the hadPath test is gone (a first order speaks)  -> (a)
  M-3 announce-twice            the replacement queues the sentence twice         -> (b)

"red as required" means rc != 0 AND the output carries the arm listed for that mutant. The clean
tree is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb492_discard_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb492_discard_mutants", env_prefix="PB492")

NODE = "pb492_discard.mjs"
RUNNER = "web/test/run-one-node.mjs"
MOVE = "web/server/move.mjs"

ANNOUNCE = ('  const announce = discarded\n'
            '    ? [{ type: "previous_command_discarded", side, pieceId: piece.id, round: Number(match.round) || 0 }]\n'
            '    : [];')

MUTANTS = [
    (
        "M-1-discard-never-announces", MOVE,
        ANNOUNCE,
        "  const announce = [];  // MUTANT M-1: the replacement is silent",
        NODE, "pb492: (b)",
    ),
    (
        "M-2-announce-every-order", MOVE,
        '  const discarded = Array.isArray(piece.path) && piece.path.length > 0\n'
        '    && Array.isArray(plan.path) && plan.path.length > 0;',
        "  const discarded = true;  // MUTANT M-2: even a first order speaks",
        NODE, "pb492: (a)",
    ),
    (
        "M-3-announce-twice", MOVE,
        ANNOUNCE,
        '  const announce = discarded\n'
        '    ? [{ type: "previous_command_discarded", side, pieceId: piece.id, round: Number(match.round) || 0 },\n'
        '       { type: "previous_command_discarded", side, pieceId: piece.id, round: Number(match.round) || 0 }]\n'
        '    : [];  // MUTANT M-3: the same replacement queues twice',
        NODE, "pb492: (b)",
    ),
]


def run_node(node):
    proc = subprocess.run(["node", RUNNER, str(WT), node], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node(NODE)
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, node, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> " + node, verdict, rc))
        logs.append("===== " + name + " (" + node + ", rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB492_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
