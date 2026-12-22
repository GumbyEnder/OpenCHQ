#!/usr/bin/env python3
"""PB-194 mutant battery - take the oil branch away, or the one-cut-per-round rule, or one client
door, and the pins must notice.

The two pins this battery grades:
  web/test/nodes/pb157_bomb.mjs  the original bombing rule on a hand-built board (PB-157/171).
  web/test/nodes/pb194_oil.mjs   PB-194's seeded board: a red type-5 field 5 cells from a LEGAL
                                 berth, 1000 oil once, 0 for a second strike in the same round.

  M-1  oil-branch-removed    air.mjs: a type-5 field takes the CASH path again   -> oil rows red
  M-2  kit-door-no-bomb      app.js: the Kit guard drops the bomb aim (PB-892: the
                             anchor carries the Kit door's own comment line, so it
                             matches once of the two identical guards; the Air door
                             keeps it)                                            -> the door row reds
  M-3  oil-loss-skipped      air.mjs: the facility branch runs but queues nothing -> both oil pins red
  M-4  second-strike-charged air.mjs: `alreadyCut` is always false, so a second
                             strike in the same round queues a second 1000       -> pb194's 0 reds

Each mutant must red its OWN sentence and leave what it does not own green: a battery where every
mutant reds every row cannot tell "the oil branch is gone" from "the pin is red whatever happens".
`red as required` means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first for each node and the tree must be clean before and after.

Usage:  python3 web/test/mutants/pb157_bomb_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb157_bomb_mutants", env_prefix="PB194")

RUNNER = "web/test/run-one-node.mjs"
NODES = ["pb157_bomb.mjs", "pb194_oil.mjs"]

DOOR = "a mission door arms strike and transfer but not bomb"
OIL_QUEUED = "1000 raw oil is queued against the owner"
OIL_EVENT = "the event reports the 1000 as oil, not cash"

# (name, file, old, new, how many occurrences of `old` the file must hold, {node: (must_red,
#  must_stay)}). A sentence in must_red has to appear in that node's output after the mutant; a
# sentence in must_stay must not.
MUTANTS = [
    (
        "M-1-oil-branch-removed", "web/server/air.mjs",
        "    if (facility) {",
        '    if (false && facility) { // MUTANT M-1: a type-5 field takes cash again',
        1,
        {
            "pb157_bomb.mjs": (["the oil field took no cash"], [DOOR]),
            "pb194_oil.mjs": (["the field took no cash"], []),
        },
    ),
    (
        # PB-892: the aim-arming if-line appears twice in app.js (the Kit door and the Air door),
        # so the bare line matched count=2 and the anchor sweep flagged it STALE. The anchor now
        # carries the Kit door's own comment line, which appears once, so the anchor matches
        # exactly once and still lands on the Kit door; the Air door keeps bomb.
        "M-2-kit-door-no-bomb", "web/public/app.js",
        "// own cell is the right target for it.\n"
        '          if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "bomb" || mission.mode === "drop") {',
        "// own cell is the right target for it.\n"
        '          if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "drop") { // MUTANT M-2: the Kit door forgets bomb',
        1,
        {
            "pb157_bomb.mjs": ([DOOR], [OIL_QUEUED]),
        },
    ),
    (
        "M-3-oil-loss-skipped", "web/server/air.mjs",
        "        const queued = queueOilLoss(match, owner, bomb.oilLoss);",
        "        const queued = { ok: false }; // MUTANT M-3: the oil loss is skipped",
        1,
        {
            "pb157_bomb.mjs": ([OIL_QUEUED], [DOOR]),
            # The node throws on its first failed arm, so only the first row the mutant breaks is
            # reachable; naming the event arm too would read as "the mutant missed" when it is the
            # same throw.
            "pb194_oil.mjs": ([OIL_QUEUED], []),
        },
    ),
    (
        "M-4-second-strike-charged", "web/server/air.mjs",
        "      const alreadyCut = Number(bombTarget.oilCutRound) === round;",
        "      const alreadyCut = false; // MUTANT M-4: a cut field takes a second cut",
        1,
        {
            # pb157 never strikes the same field twice, so it is the discriminator: this mutant
            # must leave it green (it is not run there at all) while pb194's 0 reds.
            "pb194_oil.mjs": (["the second strike queues no oil"], []),
        },
    ),
]


def run(tag, node):
    env = dict(os.environ)
    out = subprocess.run(
        ["node", RUNNER, str(WT), node],
        cwd=str(WT), env=env, capture_output=True, text=True,
    )
    body = (out.stdout or "") + (out.stderr or "")
    print("== %s [%s] rc=%d" % (tag, node, out.returncode))
    print(body.strip()[-2500:])
    if LOG:
        os.makedirs(os.path.dirname(LOG) or ".", exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write("== %s [%s] rc=%d\n%s\n" % (tag, node, out.returncode, body))
    return out.returncode, body


def dirty():
    out = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"], capture_output=True, text=True)
    return [line for line in out.stdout.splitlines() if line.strip()]


fails = []
before = dirty()
if before:
    print("BOUNCE: worktree is dirty before the battery")
    for line in before:
        print("   " + line)
    sys.exit(2)

for node in NODES:
    rc, body = run("clean", node)
    if rc != 0:
        fails.append("clean tree did not pass %s (rc=%d)" % (node, rc))

for name, rel, old, new, want_count, arms in MUTANTS:
    path = WT / rel
    src = path.read_text(encoding="utf-8")
    count = src.count(old)
    if count != want_count:
        print("PLANT-FAIL %s: %d occurrences of the anchor, wanted %d" % (name, count, want_count))
        fails.append(name + " plant")
        continue
    path.write_text(src.replace(old, new, 1), encoding="utf-8")
    try:
        for node, (must_red, must_stay) in arms.items():
            rc, body = run(name, node)
            if rc == 0:
                fails.append(name + " stayed green on " + node)
            for sentence in must_red:
                if sentence not in body:
                    print("MISS  %s on %s did not red on its own sentence: %r" % (name, node, sentence))
                    fails.append(name + " " + node + " sentence")
            for sentence in must_stay:
                if sentence in body:
                    print("BLEED %s on %s also red something it does not own: %r" % (name, node, sentence))
                    fails.append(name + " " + node + " bleed")
    finally:
        path.write_text(src, encoding="utf-8")

after = dirty()
if after:
    print("BOUNCE: worktree is dirty after the battery (a mutant was left in the tree)")
    for line in after:
        print("   " + line)
    fails.append("dirty after")

if fails:
    print("PB194_MUTANTS FAIL %d/%d :: %s" % (len(MUTANTS) - len(fails), len(MUTANTS), "; ".join(sorted(set(fails)))))
    sys.exit(1)
print("PB194_MUTANTS OK %d/%d" % (len(MUTANTS), len(MUTANTS)))
