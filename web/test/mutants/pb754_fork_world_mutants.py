#!/usr/bin/env python3
"""PB-754 mutant battery - the fork's world snapshot, graded from the outside.

web/test/nodes/pb754_fork_world.mjs drives every 84-site no-world 9999 film row through the real
fork door (lobby.forkFilmOp), then reads the ROOM ROW the door wrote and reloads it, and asserts no
cell moved in x, y, name, type, country_id, siteKind or kind, that the ids and the capitalSet are
unchanged, that the four divisor rows read 2/2 before and after the save, that the controls are
byte-identical to the base build, and that the film blob did not move. This battery proves the pin is
not asleep on the two ways the rule can be got wrong:

  M-1-world-snapshot-dropped  the fork writes no `world`, so rooms.packMatch keeps only ids, owners
                              and flags and the reload rebuilds the 84 ids from the 271-row asset
                              list: every cell moves and the divisor halves                 -> arm b
  M-2-current-round-cells     the snapshot reads the film's LAST recorded cells (the tail frame's
                              state) instead of the film's ROUND-0 paint, so a fork at round 4 of a
                              war whose last round levelled a city snaps the wrong board      -> arm f

Each mutant must red the NODE (rc != 0) AND the output must carry the named arm line - a node that
dies early would otherwise pass as a catch. The clean tree is graded first and every file is restored
byte for byte.

Usage:  python3 web/test/mutants/pb754_fork_world_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb754_fork_world_mutants", env_prefix="PB754")

NODE = "pb754_fork_world.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"

SNAPSHOT_GUARD = (
    "    if (isConcealedEra(match.era) && !Array.isArray(match.world)\n"
    "      && Array.isArray(match.sites) && match.sites.length === CONCEALED_SITE_COUNT) {\n"
    "      match.world = forkWorldOf(match, frames);"
)

MUTANTS = [
    (
        "M-1-world-snapshot-dropped", LOBBY,
        SNAPSHOT_GUARD,
        "    if (false) {  // MUTANT M-1: the fork writes no world, so the save keeps only ids\n"
        "      match.world = forkWorldOf(match, frames);",
        ("arm b: cells that moved across the room save and the reload",),
    ),
    (
        "M-2-current-round-cells", LOBBY,
        "  const source = Array.isArray(match.sites) ? match.sites : [];",
        "  const tail = frames && frames.length ? frames[frames.length - 1].frame : null;\n"
        "  const source = (tail && tail.state && Array.isArray(tail.state.sites))"
        " ? tail.state.sites  // MUTANT M-2: the war's LAST cells, not round 0\n"
        "    : (Array.isArray(match.sites) ? match.sites : []);",
        ("arm f: a fork at round 4 snapped the film's ROUND-0 cells",),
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
    print("\nPB754_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
