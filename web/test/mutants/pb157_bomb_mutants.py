#!/usr/bin/env python3
"""PB-194 mutant battery - take away the oil branch, or one client door, and pb157_bomb must notice.

PB-194's AC1 was already satisfied when it was filed: web/test/nodes/pb157_bomb.mjs berths a plane
on a blue city with a red type-5 oil field (Baku Field, 76,42, gap 4 from the berth at 80,40) and
an unbombed red city/base/capital inside the same 6-cell restricted circle, and drives the oil
branch through `sendMission`, the server entry the page posts to. What the card still OWED was AC3:
a mutant that removes the oil branch and reds the oil row. That is M-1 here. M-2 is the same
question asked of the Kit door (PB-157a): with `mission.mode === "bomb"` gone from the Kit panel's
aim-arming guard, the panel fires at the plane's own cell, and the node pin must say so.

  M-1  oil-branch-removed   air.mjs: a type-5 field takes the CASH path again   -> the two oil rows red
  M-2  kit-door-no-bomb     app.js: the Kit guard drops the bomb aim (first of
                            the two identical guards; the Air door keeps it)    -> the door row reds

Each mutant must red its OWN sentence and leave the other half green: a battery where every mutant
reds every row cannot tell "the oil branch is gone" from "the pin is red whatever happens".
`red as required` means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first and the tree must be clean before and after.

Usage:  python3 web/test/mutants/pb157_bomb_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB194_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB194_WT", ".")).resolve()

NODE = "pb157_bomb.mjs"
RUNNER = "web/test/run-one-node.mjs"

# (name, file, old, new, sentences that MUST red, sentences that MUST stay green, how many
#  occurrences of `old` the file must hold - 2 for the two identical door guards)
MUTANTS = [
    (
        "M-1-oil-branch-removed", "web/server/air.mjs",
        '    if (String(bombTarget.kind) === "facility") {',
        '    if (false && String(bombTarget.kind) === "facility") { // MUTANT M-1: a type-5 field takes cash again',
        # The node throws on its first failed arm, so only the first row the mutant breaks is
        # reachable; naming the second would read as "the mutant missed" when it is the same throw.
        ["the oil field took no cash"],
        ["a mission door arms strike and transfer but not bomb"],
        1,
    ),
    (
        "M-2-kit-door-no-bomb", "web/public/app.js",
        'if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "bomb" || mission.mode === "drop") {',
        'if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "drop") { // MUTANT M-2: the Kit door forgets bomb',
        ["a mission door arms strike and transfer but not bomb"],
        ["the oil field took no cash"],
        2,
    ),
]


def run(tag):
    env = dict(os.environ)
    out = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), env=env, capture_output=True, text=True,
    )
    body = (out.stdout or "") + (out.stderr or "")
    print("== %s rc=%d" % (tag, out.returncode))
    print(body.strip()[-2500:])
    if LOG:
        os.makedirs(os.path.dirname(LOG) or ".", exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write("== %s rc=%d\n%s\n" % (tag, out.returncode, body))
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

rc, body = run("clean")
if rc != 0:
    fails.append("clean tree did not pass (rc=%d)" % rc)

for name, rel, old, new, must_red, must_stay, want_count in MUTANTS:
    path = WT / rel
    src = path.read_text(encoding="utf-8")
    count = src.count(old)
    if count != want_count:
        print("PLANT-FAIL %s: %d occurrences of the anchor, wanted %d" % (name, count, want_count))
        fails.append(name + " plant")
        continue
    path.write_text(src.replace(old, new, 1), encoding="utf-8")
    try:
        rc, body = run(name)
        if rc == 0:
            fails.append(name + " stayed green")
        for sentence in must_red:
            if sentence not in body:
                print("MISS  %s did not red on its own sentence: %r" % (name, sentence))
                fails.append(name + " sentence")
        for sentence in must_stay:
            if sentence in body:
                print("BLEED %s also red something it does not own: %r" % (name, sentence))
                fails.append(name + " bleed")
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
