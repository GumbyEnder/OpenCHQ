#!/usr/bin/env python3
"""PB-753 mutant battery - the fork's capital set, graded from the outside.

web/test/nodes/pb753_fork_capitals.mjs reads the live census out of the fixture, forks every
recoverable row through history.forkPackedMatch + rooms.unpackMatch, drives b417 and 6cbbee48
through the real fork door (lobby.forkFilmOp), and asserts the three capital reads agree before and
after a save/reload. This battery proves the pin is not asleep on the four ways the rule can be got
wrong:

  M-1-board-read-dropped      capitals.capitalSet stops building the set from the board's subtype
                              write, so the roll returns and the fork lands on two other cities  -> arm a
  M-2-refusal-dropped         capitalForkRefusal names no sentence for a seedless unmarked row, so
                              the door opens a war on a freshly minted roll                          -> arm c
  M-3-kind-not-subtype        capitalsFromBoard reads siteTypeOf instead of the subtype byte, so the
                              271-site pre-PB-607 board's kind "capital" pair reads as a mark: a
                              seedless row stops being refused (and its pair would be both blue)  -> arm c
  M-4-subtype-write-dropped   applyCapitalSubtypes stops re-writing a "board" set, so the room the
                              store hands back has no subtype 1/2 on its rebuilt board at all and
                              readiness.capitalDivisor stops counting the pair it just won         -> arm b

Each mutant must red the NODE (rc != 0) AND the output must carry the named arm line - a node that
dies early would otherwise pass as a catch. The clean tree is graded first and every file is
restored byte for byte.

Usage:  python3 web/test/mutants/pb753_fork_capitals_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb753_fork_capitals_mutants", env_prefix="PB753")

NODE = "pb753_fork_capitals.mjs"
RUNNER = "web/test/run-one-node.mjs"
CAPITALS = "web/server/capitals.mjs"
HISTORY = "web/server/history.mjs"

MUTANTS = [
    (
        "M-1-board-read-dropped", CAPITALS,
        '  const fromBoard = capitalsFromBoard(sites);\n'
        '  if (fromBoard.length) return { era: String(era), source: "board", list: fromBoard, missing: [] };',
        '  const fromBoard = [];  // MUTANT M-1: the board read is gone, the roll returns\n'
        '  if (fromBoard.length) return { era: String(era), source: "board", list: fromBoard, missing: [] };',
        ("arm a: 9999 rows whose fork is not the room's pair",),
    ),
    (
        "M-2-refusal-dropped", HISTORY,
        '  if (Number.isInteger(seed)) return null; // the draw the loader replays\n'
        '  return FILM_FORK_NO_CAPITALS;',
        '  if (Number.isInteger(seed)) return null; // the draw the loader replays\n'
        '  return null;  // MUTANT M-2: a seedless unmarked row is no longer refused',
        ("arm c: the fork of 6cbbee48 is refused with the card's sentence",),
    ),
    (
        "M-3-kind-not-subtype", CAPITALS,
        '    const type = Number(site.type);',
        '    const type = siteTypeOf(site);  // MUTANT M-3: the kind fallback reads "capital" as a mark',
        ("arm c: the fork of 6cbbee48 is refused with the card's sentence",),
    ),
    (
        "M-4-subtype-write-dropped", CAPITALS,
        '  if (capitalSet.source !== "rolled" && capitalSet.source !== "board") return [];',
        '  if (capitalSet.source !== "rolled") return [];  // MUTANT M-4: a "board" set owes no write',
        ("arm b: capitalDivisor counts one owned capital per side (1+Cap)",),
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
    print("\nPB753_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
