#!/usr/bin/env python3
"""PB-637 mutant battery - the arms in _pb637_arms.mjs, each taken away by a product change.

What this grades: the round-0 frame a seat is handed is its settled view (a), a red piece that
enters view arrives by delta - the round it steps is measured, not pinned, since PB-670 relaxed
the arm - (b), and no red piece outside sight or a paid door ever reaches the wire (c). The probe
boots a real server from this tree, so a mutation is a product change and the verdict is the wire.

  M-1-red-off-deltas         deltaBetween drops every red piece, so a red piece that enters view is
                             dropped from every delta and can only arrive by whole frame -> arm (b)
  M-2-fog-leak              forSeat ships an unseen enemy piece with source "sight" instead of
                            leaving it off the wire -> arm (c)
  M-3-frames-not-deltas     frameFor always answers a whole frame -> arm (b)
  M-4-read-before-touch     the old order: drop the touch loop, so reading the seat is what creates
                            the meter and the first frame answers fuel null beside oil.held 3000
                            -> arm (a), naming the pair on 1918/1942/1986

  PB-883 re-anchored M-2 to the live text: the frame loop's source line now reads through the PB-734
  `live` binding (`live ? "sight" : seenReason(...)`) where the bare seenReason call used to be.
  Row names, mutant intents and named arms are unchanged.

  PB-888 re-purposed M-1: the old row (M-1-delta-known-only) stayed green on the relaxed arm (b).
  Measured at e4a6c444: the round-1 delta re-sends the 22 known pieces and drops the 2 arrivals;
  the whole-board delta trips the moved*2 whole-frame fallback on rounds 2-4; on round 5 a fresh
  arrival lets a delta through and the learned pair rides it - round 5 where the clean tree says
  round 1, and the arm only grades the PATH, so it stayed green. The row now drops every red from
  every delta: the path stays alive on blue traffic while no red can arrive by delta. Not M-3 -
  M-3 kills the delta path (every tell a whole frame); this keeps it and blindfolds it to red.

Usage:  python3 web/test/mutants/pb637_frame_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb637_frame_mutants", env_prefix="PB637")

LOBBY = WT / "web/server/lobby.mjs"
VIEW = WT / "web/server/view.mjs"

# M-1 drops every red piece from the delta. The cut loses the PIECE, not the PATH: the walker
# (blue) still rides the delta every round, so frameFor keeps answering deltas and the moved*2
# whole-frame fallback does not fire - while a red piece that steps into view can never arrive
# by delta and only shows up on the next whole frame. (The older mechanism, setSeatShadow before
# frameFor, was measured too and is wire-equivalent to M-3 - the delta comes back empty and
# frameFor falls back to a whole frame.)
DIFF_PIECE = "    if (last.pieces[piece.id] !== sig) pieces.push(piece);"
DIFF_NO_RED = "    if (piece.side !== \"red\" && last.pieces[piece.id] !== sig) pieces.push(piece); // MUTANT M-1: red never rides a delta"

FULL = "    const full = !seatShadow(room, side);"
FULL_ALWAYS = "    const full = true; // MUTANT M-3: every tell answers a whole frame"

SEEN = '    const source = live ? "sight" : seenReason(unit, own, match, side, now, hidden);\n    if (!source) continue;'
# The leak ships EVERY unseen red on every frame. (a) and (b) stay green under it by measurement,
# not by construction: the round-0 roster (red:open:*) and the round-1 roster (red:infantry:1) do
# not share ids, so the round-1 delta still carries a piece the round-0 view lacked, and (a)'s two
# views leak identically. That is why (b) grades the PATH and (c) grades the RING.
SEEN_LEAK = ('    const source = live ? "sight" : (seenReason(unit, own, match, side, now, hidden)'
             ' || "sight"); // MUTANT M-2: every unseen red rides the wire')

# M-4 removes the touch loop in seatStatus (view.mjs) - the product hunk's +3 lines. The guard and
# the loop are one block, so the mutant restores the exact old order: entry is read, `reserves` and
# `oilReadout` build the meters during the payload, and the frame therefore answers the value that
# existed BEFORE the meters did.
TOUCH = ('  if (match && entry && typeof entry === "object") {\n'
         '    for (const kind of resourceKinds(match.era)) meterOf(match, side, kind);\n'
         '  }\n')
TOUCH_OLD = '  // MUTANT M-4: old order - reading the seat is what creates the meter\n'

MUTANTS = [
    ("M-1-red-off-deltas", LOBBY, DIFF_PIECE, DIFF_NO_RED, "(b)"),
    ("M-2-fog-leak", VIEW, SEEN, SEEN_LEAK, "(c)"),
    ("M-3-frames-not-deltas", LOBBY, FULL, FULL_ALWAYS, "(b)"),
    # M-4 is the product hunk taken back out: the old order, where building the payload was the
    # thing that created the fuel meter. The frame a seat is handed answers `fuel: null` while the
    # SAME payload's oil.held says 3000, and the sync a line later says 3000 - so (a) reds with the
    # pair named. (b)/(c) do not depend on when the meter is born and stay green, which is what
    # proves the +11/-1 is load-bearing rather than masking a field.
    ("M-4-read-before-touch", VIEW, TOUCH, TOUCH_OLD, "(a)"),
]

PROBE = "web/test/probes/pb637_first_frame_probe.mjs"


def run_probe():
    proc = subprocess.run(
        ["node", PROBE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def arms(out):
    """arm -> list of (PASS|FAIL, detail) lines the probe printed.

    The probe's report line is `PASS (a) <detail> :: <undefined>` because runArms passes the
    detail as the arm token; the arm is the first "(x)" and the detail is everything after it.
    """
    table = {}
    for line in out.splitlines():
        hit = re.match(r"^(PASS|FAIL) (\([abc]\))(.*)$", line)
        if hit:
            table.setdefault(hit.group(2), []).append((hit.group(1), hit.group(3).strip()))
    return table


# The clean tree must be green on every arm. Arm (a) was measured RED before view.mjs seatStatus
# touched the era's meters before reading the seat's `fuel` copy: the first frame said null where
# the settled view said 3000, on 1918/1942/1986. That field is why this card carries a product
# byte, so the baseline is a full green and a red anywhere means the tree is not the card.
def baseline_verdict(rc, out):
    table = arms(out)
    every = [(arm, state, detail) for arm, rows in table.items() for state, detail in rows]
    arms_seen = {arm for arm, _, _ in every}
    greens = [row for row in every if row[1] == "PASS"]
    if rc == 0 and "PB637_PROBE_OK" in out and arms_seen == {"(a)", "(b)", "(c)"} and len(greens) == len(every):
        return True, "clean tree: (a)+(b)+(c) all green (%d verdict lines)" % len(every)
    return False, "clean tree is not green: " + str(arms(out))


def main():
    rows = []
    rc, out = run_probe()
    ok, why = baseline_verdict(rc, out)
    rows.append(("M0-clean-tree", "PASS(" + why + ")" if ok else "FAIL(" + why + ")", rc, out))
    if not ok:
        print("the clean tree is not in the known state - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_probe()
        finally:
            path.write_bytes(original)
        table = arms(out)
        red = [detail for state, detail in table.get(arm, []) if state == "FAIL"]
        # The card's contract: red on ITS arm and green on the others. A mutant that also reds a
        # sibling arm is graded wrong even when its own arm is red, because one broken property
        # must not stand in for another.
        others = {key: rows_ for key, rows_ in table.items() if key != arm}
        collateral = ["%s %s" % (key, detail[:60]) for key, rows_ in others.items()
                      for state, detail in rows_ if state == "FAIL"]
        if not red:
            verdict = "FAIL(%s stayed green)" % arm
        elif collateral:
            verdict = "FAIL(red on %s but also red elsewhere: %s)" % (arm, "; ".join(collateral)[:160])
        else:
            verdict = "PASS(red on %s: %s)" % (arm, red[0][:110])
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        print("%-28s %s" % (name, verdict))
    mutants = [row for row in rows if row[0] != "M0-clean-tree"]
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(mutants) - len([m for m in mutants if not m[1].startswith("PASS")]), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
