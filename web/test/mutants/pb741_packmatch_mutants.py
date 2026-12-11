#!/usr/bin/env python3
"""PB-741 mutant battery - the film row's whitelist, graded from the outside.

web/test/nodes/pb741_packmatch_roundtrip.mjs grades the row the packer writes against a live mid-war
match, twice (1942 and 1986), and then against the fork door. This battery proves the node is not
asleep on the three drops that cost a real defect before this card:

  M-1 capital-set-dropped   the win condition goes back to no slot (tick.checkWin's input)  -> "capitalSet"
  M-2 seat-back-to-cash     `sides` goes back to {cash} - the whitelist trap one level down  -> "sides" AND
                            the fork's purchase serial (`bought`) is what a reset id collides with
  M-3 money-unit-undeclared the row stops saying its purses are millions, which is what made
                            every Film-to-Game fork scale both purses x1000                   -> moneyUnit AND
                            the fork's purse arm (the loader's own migration, measured)

Each mutant must red the NODE (rc != 0) AND the output must carry every arm listed for it - "red as
required" is rc != 0 plus the named lines, because a node that dies early would otherwise pass as a
catch. The clean tree is graded first and each mutant is restored byte-for-byte.

M-1 is deliberately the POPULATED slot: a mutant that dropped a null one (aid, ceasefire) would go
half-green and prove nothing.

Usage:  python3 web/test/mutants/pb741_packmatch_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb741_packmatch_mutants", env_prefix="PB741")

NODE = "pb741_packmatch_roundtrip.mjs"
RUNNER = "web/test/run-one-node.mjs"
HISTORY = "web/server/history.mjs"

MUTANTS = [
    (
        "M-1-capital-set-dropped", HISTORY,
        "    capitalSet: clone(match.capitalSet),",
        "    capitalSet: null,  // MUTANT M-1: the win condition has no slot again",
        ("the row changed `capitalSet` while packing",),
    ),
    (
        "M-2-seat-back-to-cash", HISTORY,
        "      blue: match.sides && match.sides.blue ? clone(match.sides.blue) : null,\n"
        "      red: match.sides && match.sides.red ? clone(match.sides.red) : null,",
        "      blue: match.sides && match.sides.blue ? { cash: match.sides.blue.cash ?? null } : null,  // MUTANT M-2\n"
        "      red: match.sides && match.sides.red ? { cash: match.sides.red.cash ?? null } : null,  // MUTANT M-2",
        ("the row changed `sides` while packing", "the fork reset blue.bought"),
    ),
    (
        "M-3-money-unit-undeclared", HISTORY,
        '    moneyUnit: "millions",',
        "    // MUTANT M-3: the row stops declaring its purses' unit",
        ("declares moneyUnit", "the fork's blue purse"),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600)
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
    print("\nPB741_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
