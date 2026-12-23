#!/usr/bin/env python3
"""PB-378 crisis-cell mutants: the pin is web/test/nodes/pb378_crisis_cells.mjs.

The card's AC (e) is "the three event classes carry x,y in the seat's log payload; payday carries
none. Mutant: drop x,y from one class -> red." So each mutant below removes the cell from ONE class
(first engagement, unit destroyed, enemy spotted) and the node must red - once per class, because a
pin that catches only one of the three would leave the other two unproven.

The fourth mutant runs in the other direction: it GIVES the payday a cell. AC (c) says a non-crisis
line gets no jump, and the pin's payday assertion is the only place that is graded, so the control
proves the assertion actually bites rather than passing because nothing reads it.

The fifth and sixth mutants grade PD-4: M-5 restores the vetoed once-per-match reading of "the first
time", and M-6 (the militia arm, in web/server/tick.mjs rather than log.mjs) removes the on-board
guard so an id carrying a pieceId is stamped whether or not it is a board piece. M-6 must red the
pin's militia assertion by name - a militia id never raises a first-engagement crisis.

PB-921 (2026-12-23) moved M-6's target file (web/server/tick.mjs) ahead of the anchor inside the
tuple. The anchor sweep resolves flat entries as (name?, rel, old, ...), so with the target at index
5 it read M-6's trailing want string as the anchor and reported a false STALE. The mutant itself was
never broken - the anchor `if (!onBoard.has(key)) continue;` is alive in tick.mjs and M-6 reds the
militia assertion - only the entry's shape defeated the resolver.

Usage:  python3 web/test/mutants/pb378_crisis_mutants.py <worktree>
(Both aliases used by earlier harnesses - path as the only positional argument - work the same way.)
The tree must be clean before and after; any mutant that leaves it dirty aborts the run.
"""
import os
import subprocess
import sys
import pathlib

from _harness import battery

WT, LOG = battery("pb378_crisis_mutants", env_prefix="PB378")
LOG_SRC = WT / "web/server/log.mjs"
TICK = WT / "web/server/tick.mjs"

NODE = (
    "import('./web/test/nodes/pb378_crisis_cells.mjs')"
    ".then(m => m.run({ fail: (msg) => { throw new Error(msg); } }))"
    ".then(() => console.log('PIN_GREEN'))"
    ".catch(e => { console.log('PIN_RED: ' + e.message); process.exit(1); })"
)

DESTROYED_CELL = 'pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, cell);'
DESTROYED_NO_CELL = 'pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, null);'
SIGHT_CELL = "      x: cell.x,\n      y: cell.y,"
SIGHT_NO_CELL = "      // mutant: the sighting cell dropped"
# PD-4 made the engage arm call the per-piece reader directly, so the anchor is the line itself:
# the `mine` arm's push, whose trailing argument is the only per-piece cell read there.
ENGAGE_CELL = 'push("your " + unitNoun(event.kind) + " engaged an enemy " + unitNoun(event.targetKind) + " at range", null, null, firstFightCell(event));'
ENGAGE_NO_CELL = 'push("your " + unitNoun(event.kind) + " engaged an enemy " + unitNoun(event.targetKind) + " at range", null, null, null); // mutant: the first engagement cell dropped'
PAY_LINE = 'push("paid " + billionsText(paid) + (from ? " from " + from + (from === 1 ? " city" : " cities") : ""));'
PAY_WITH_CELL = 'push("paid " + billionsText(paid) + (from ? " from " + from + (from === 1 ? " city" : " cities") : ""), null, null, { x: 3, y: 4 });'

# name, old, new, expect, why
# (M-6 carries its target file at index 1 - PB-921 - so the sweep's flat shape reads rel before old)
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
    # PD-4 (f) rider (PM 11057 §3, filed as PM 11060): the militia exemption is an arm of this pin,
    # so it gets an in-tree mutant. Removing the on-board guard stamps ANY id carrying a pieceId,
    # militia ids included; the pin must red on the militia assertion while the per-piece A/B arms
    # stay green (measured at 64121f0 by militia-arms-probe.mjs, frodo 11045/11047).
    # PB-921: the target file moved to index 1 so the anchor sweep resolves (rel, old) in that order.
    ("M-6-militia-gets-a-stamp", TICK,
     "    if (!onBoard.has(key)) continue;",
     "    // M-6 MUTANT: any event carrying a pieceId stamps, board piece or not (PD-4 f broken)",
     "RED", "a militia id must never be stamped (PD-4 f)",
     "a militia id is never stamped"),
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
    for entry in MUTANTS:
        name = entry[0]
        # PB-921: M-6 carries its target file at index 1 (the sweep's flat shape reads rel before
        # old); the log.mjs mutants carry no target and default to LOG_SRC.
        if isinstance(entry[1], pathlib.Path):
            target, old, new, expect, why = entry[1], entry[2], entry[3], entry[4], entry[5]
            want = entry[6] if len(entry) > 6 else ""
        else:
            target = LOG_SRC
            old, new, expect, why = entry[1], entry[2], entry[3], entry[4]
            want = ""
        src = target.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times in %s" % (name, src.count(old), target.name))
            sys.exit(2)
        target.write_text(src.replace(old, new))
        try:
            run = subprocess.run(["node", "-e", NODE], cwd=str(WT), capture_output=True, text=True,
                                 env=os.environ.copy())
            verdict = "RED" if run.returncode != 0 else "GREEN"
            detail = (run.stdout + run.stderr).strip().splitlines()
            detail = detail[0] if detail else "(no output)"
            # A mutant must red for the arm it names, not for any failure: when the row carries an
            # expected detail substring, the pin's own message has to contain it.
            ok = verdict == expect and (want in detail if want else True)
            print("%-24s %-5s expected %-5s %-2s %s" % (name, verdict, expect, "OK" if ok else "!!", why))
            print("    %s" % detail[:300])
            rows.append((name, verdict, expect, ok))
        finally:
            target.write_text(src)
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
