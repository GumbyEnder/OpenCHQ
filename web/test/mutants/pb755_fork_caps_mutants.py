#!/usr/bin/env python3
"""PB-755 mutant battery - the fork door's capital-subtype call, graded from the outside.

web/test/nodes/pb755_fork_caps.mjs drives every rolled row in the live read through the real fork door
(lobby.forkFilmOp), one fork per seat, and asserts from the SEAT FRAME the door sent and the ROOM ROW it
wrote that each side's own pair cell carries subtype 1/2 at open, that capitalDivisor and poolReadiness
at open equal what the room row reloads to, that the 2023 board rows and the 84-site group save a room
byte-identical to the base build, and that the set, the seat capital list, checkWin and the film blob do
not move. This battery proves the pin is not asleep on the two ways the one call can be got wrong:

  M-1-no-subtype-call      the door never calls applyCapitalSubtypes, so a rolled-era film opens 1/1
                           and pays 2/2 after the first reload                              -> arm a
  M-2-board-sets-only      the call runs only for a set that was READ OFF the board, which is the
                           near-miss reading of PB-753's comment: the rolled sets - the ones this card
                           exists for - keep opening 1/1 and paying 2/2 after a reload      -> arm a

Each mutant must red the NODE (rc != 0) AND the output must carry the named arm line - a node that dies
early would otherwise pass as a catch. The clean tree is graded first and every file is restored byte
for byte.

Usage:  python3 web/test/mutants/pb755_fork_caps_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb755_fork_caps_mutants", env_prefix="PB755")

NODE = "pb755_fork_caps.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"

CALL = "    applyCapitalSubtypes(match);"

MUTANTS = [
    (
        "M-1-no-subtype-call", LOBBY,
        CALL,
        "    // MUTANT M-1: the door never writes the drawn capital's subtype",
        ("arm a: rolled rows whose own capital cell does not carry its subtype 1/2 at open",),
    ),
    (
        "M-2-board-sets-only", LOBBY,
        CALL,
        "    if (match.capitalSet && match.capitalSet.source === \"board\") applyCapitalSubtypes(match);"
        "  // MUTANT M-2: the rolled sets keep the defect",
        ("arm a: rolled rows whose own capital cell does not carry its subtype 1/2 at open",),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1800)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE)
        logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arms in MUTANTS:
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
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB755_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
