#!/usr/bin/env python3
"""PB-378 crisis-cell mutants: the pin is web/test/nodes/pb378_crisis_cells.mjs.

The card's AC (e) is "the three event classes carry x,y in the seat's log payload; payday carries
none. Mutant: drop x,y from one class -> red." So each mutant below removes the cell from ONE class
(first engagement, unit destroyed, enemy spotted) and the node must red - once per class, because a
pin that catches only one of the three would leave the other two unproven.

The fourth mutant runs in the other direction: it GIVES the payday a cell. AC (c) says a non-crisis
line gets no jump, and the pin's payday assertion is the only place that is graded, so the control
proves the assertion actually bites rather than passing because nothing reads it.

Usage:  python3 web/test/mutants/pb378_crisis_mutants.py <worktree>
(Both aliases used by earlier harnesses - path as the only positional argument - work the same way.)
The tree must be clean before and after; any mutant that leaves it dirty aborts the run.
"""
import os
import subprocess
import sys
import pathlib

args = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(args[0] if args else ".").resolve()
LOG = WT / "web/server/log.mjs"

NODE = (
    "import('./web/test/nodes/pb378_crisis_cells.mjs')"
    ".then(m => m.run({ fail: (msg) => { throw new Error(msg); } }))"
    ".then(() => console.log('PIN_GREEN'))"
    ".catch(e => { console.log('PIN_RED: ' + e.message); process.exit(1); })"
)

DESTROYED_CELL = 'push("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, null, null, cell);'
DESTROYED_NO_CELL = 'push("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why);'
SIGHT_CELL = "      x: cell.x,\n      y: cell.y,"
SIGHT_NO_CELL = "      // mutant: the sighting cell dropped"
# PD-4 made the engage arm call the per-piece reader directly, so the anchor is the line itself:
# the `mine` arm's push, whose trailing argument is the only per-piece cell read there.
ENGAGE_CELL = 'push("your " + unitNoun(event.kind) + " engaged an enemy " + unitNoun(event.targetKind) + " at range", null, null, firstFightCell(event));'
ENGAGE_NO_CELL = 'push("your " + unitNoun(event.kind) + " engaged an enemy " + unitNoun(event.targetKind) + " at range", null, null, null); // mutant: the first engagement cell dropped'
PAY_LINE = 'push("paid " + billionsText(paid) + (from ? " from " + from + (from === 1 ? " city" : " cities") : ""));'
PAY_WITH_CELL = 'push("paid " + billionsText(paid) + (from ? " from " + from + (from === 1 ? " city" : " cities") : ""), null, null, { x: 3, y: 4 });'

# name, old, new, expect, why
MUTANTS = [
    ("first-engagement-cell", ENGAGE_CELL, ENGAGE_NO_CELL, "RED",
     "the first engagement loses its cell - AC (e)'s first class"),
    ("unit-destroyed-cell", DESTROYED_CELL, DESTROYED_NO_CELL, "RED",
     "a unit destroyed loses its cell - AC (e)'s second class"),
    ("enemy-spotted-cell", SIGHT_CELL, SIGHT_NO_CELL, "RED",
     "a sighting loses its cell - AC (e)'s third class"),
    ("payday-gets-a-cell", PAY_LINE, PAY_WITH_CELL, "RED",
     "the control direction: a payday GIVEN a cell must red the same pin (AC c)"),
    # PD-4 (PM 11032/11038): the manual's "first time" is per PIECE. This restores the vetoed
    # once-per-match reading; it must red B's first fight in A's round while A's later arm stays
    # green, which is what proves the pin grades the per-piece shape and not just "some cell".
    ("M-5-back-to-once-per-match",
     "    if (toldFirstFight.has(key)) return null;",
     "    if (toldFirstFight.size > 0) return null; // MUTANT M-5: once per match, the vetoed reading",
     "RED", "PD-4 is per piece: B's first fight in the same round as A's must still carry a cell"),
]


def git(*a):
    return subprocess.run(["git", "-C", str(WT)] + list(a), capture_output=True, text=True)


def clean_check(stage):
    out = git("status", "--porcelain").stdout.strip()
    if out:
        print("ABORT: tree not clean %s:\n%s" % (stage, out))
        sys.exit(2)


def main():
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))
    rows = []
    for name, old, new, expect, why in MUTANTS:
        src = LOG.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times in %s" % (name, src.count(old), LOG.name))
            sys.exit(2)
        LOG.write_text(src.replace(old, new))
        try:
            run = subprocess.run(["node", "-e", NODE], cwd=str(WT), capture_output=True, text=True,
                                 env=os.environ.copy())
            verdict = "RED" if run.returncode != 0 else "GREEN"
            detail = (run.stdout + run.stderr).strip().splitlines()
            detail = detail[0] if detail else "(no output)"
            ok = verdict == expect
            print("%-24s %-5s expected %-5s %-2s %s" % (name, verdict, expect, "OK" if ok else "!!", why))
            print("    %s" % detail[:300])
            rows.append((name, verdict, expect, ok))
        finally:
            LOG.write_text(src)
        clean_check("after mutant " + name)

    bad = [r for r in rows if not r[3]]
    print()
    print("%d mutants, %d as expected, %d mismatched" % (len(rows), len(rows) - len(bad), len(bad)))
    if bad:
        for r in bad:
            print("  MISMATCH %s: got %s, expected %s" % r[:3])
        sys.exit(1)
    print("MUTANTS_OK")


if __name__ == "__main__":
    main()
