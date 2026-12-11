#!/usr/bin/env python3
"""PB-748 mutant battery - the film row's money GENERATION, graded from the outside.

web/test/nodes/pb748_film_money_generation.mjs drives four film shapes through the real fork door
(lobby.forkFilmOp) and reads the purse the room store opens on. This battery proves the node is not
asleep on the three ways the cutoff can be got wrong:

  M-1-schema-cutoff-off   `schema >= 1` becomes `schema >= 0`, so the schema-0 legacy arm stops   -> arm 3
                          scaling (50 whole billions would open at 50)
  M-2-stamp-dropped       the fork stops declaring "millions", so a marker-less modern row is      -> arm 1
                          scaled x1000 again by migrate.mjs (50000 -> 50000000)
  M-3-unknown-falls-thru  a row with NO schema stops being refused and falls through to a scale    -> arm 4
                          (the fork opens a room instead of naming the sentence)

Each mutant must red the NODE (rc != 0) AND the output must carry every arm listed for it - "red as
required" is rc != 0 plus the named lines, because a node that dies early would otherwise pass as a
catch. The clean tree is graded first and each mutant is restored byte-for-byte.

M-3 is the fail-closed arm: it is the one a well-meaning "just default to billions" edit would
produce, and it is the edit that silently re-opens every unreadable row at a guessed scale.

Usage:  python3 web/test/mutants/pb748_film_money_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb748_film_money_mutants", env_prefix="PB748")

NODE = "pb748_film_money_generation.mjs"
RUNNER = "web/test/run-one-node.mjs"
HISTORY = "web/server/history.mjs"

MUTANTS = [
    (
        "M-1-schema-cutoff-off", HISTORY,
        '  return schema >= FILM_SCHEMA_MILLIONS ? "millions" : "billions";',
        '  return schema >= 0 ? "millions" : "billions";  // MUTANT M-1: the cutoff is gone',
        ("arm 3: schema 0 is read in whole billions",),
    ),
    (
        "M-2-stamp-dropped", HISTORY,
        '  if (moneyUnit === "millions") packed.moneyUnit = "millions";',
        "  // MUTANT M-2: the fork stops declaring the unit it read",
        ("arm 1: blue opens on 50000",),
    ),
    (
        "M-3-unknown-falls-thru", HISTORY,
        '  if (!Number.isInteger(schema)) return "unknown";\n'
        '  return schema >= FILM_SCHEMA_MILLIONS ? "millions" : "billions";',
        '  if (!Number.isInteger(schema)) return "billions";  // MUTANT M-3: no schema falls through\n'
        '  return schema >= FILM_SCHEMA_MILLIONS ? "millions" : "billions";',
        ("arm 4: a row with no schema has no readable generation",),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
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
    print("\nPB748_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
