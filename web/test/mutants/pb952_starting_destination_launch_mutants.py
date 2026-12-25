#!/usr/bin/env python3
"""PB-952 mutant battery - GUARD battery for the launch side of the peacetime
starting-destination order: pull one piece out of launchStartingDestinations or
setStartingDestination (web/server/move.mjs:776-846), and the pin must red by name.

PB-952's subject is the mutation side of the launch mechanics the manual leaves open: p.31
gives the order ("A unit can be given a destination to which it will start to move the moment
war begins"), the friendly-territory rule and the air rule, and says nothing about what
happens when the war begins and the move cannot start, whether a stored destination is
consumed once or retried, or whether the set gesture validates the plan. The pin that grades
the seam is web/test/nodes/pb952_starting_destination_launch.mjs; the port's reading
(clear-before-issue, a drop line carrying the planner's refusal as its reason, no retry, the
plan consulted at set) stands in the pin header as a marked port ruling until a DOSBox run
reads the original's destination field.

Verify-first census (pin header): pb245b_coldwar is the only node guard on the destination
order and grades the set side plus the happy launch; pb526_air_transfer mutates the air
readiness charge in air.mjs and pb528_transfer_confirm mutates the page's confirm line - no
battery in the tree grades the drop line, the consumption write or the aircraft clear.

Five mutants, and the arm set each must red, as measured on this pin:

  M-1-drop-retry       the consumption write moves to the success and aircraft paths only,
                        so a refused launch keeps the destination
                        -> (pb952-drop-event): the cleared assertion reds - the destination
                           would re-issue on the next press instead of being spent once.
  M-2-drop-line-lost   the drop line's type is renamed
                        -> (pb952-drop-event): the refused launch emits no drop line at all,
                           so the player is told nothing about why the unit stayed.
  M-3-aircraft-ordered the aircraft skip is dropped
                        -> (pb952-aircraft-cleared): the carried destination gets walked
                           onto the ground map - a path, a line and a count where the press
                           must leave none.
  M-4-plan-blind-set   the set no longer consults the planner
                        -> (pb952-plan-refusal-set): a set the planner refuses writes the
                           destination anyway, so the piece carries an order that can never
                           launch.
  M-5-never-clear      the consumption write is gone entirely
                        -> (pb952-launches) + (pb952-drop-event) + (pb952-consumed-once) +
                           (pb952-aircraft-cleared): nothing is spent, so the first press's
                           winner is still stored, the second press re-issues it, the drop
                           keeps its destination, and the aircraft keeps what the set door
                           would never have given it.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb952_starting_destination_launch_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore. The pin drives the
match in-process (openMatch + the lobby's own war press shape): no server, no real store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb952_starting_destination_launch_mutants", env_prefix="PB952")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb952_starting_destination_launch.mjs"

# Each anchor verified unique in move.mjs at compose (count 1), M-4's indent included.
CLEAR_AND_SKIP = "    piece.startingDestination = null;\n    if (isAircraft(piece)) continue;"

MUTANTS = [
    ("M-1-drop-retry", "web/server/move.mjs",
     [(CLEAR_AND_SKIP,
       "    if (isAircraft(piece)) { piece.startingDestination = null; continue; } // PB-952 M-1"),
      ("    launched += 1;",
       "    piece.startingDestination = null; // PB-952 M-1: the success path clears\n    launched += 1;")],
     ["pb952-drop-event"]),
    ("M-2-drop-line-lost", "web/server/move.mjs",
     [('type: "destination_dropped"', 'type: "destination_lost" /* PB-952 M-2 */')],
     ["pb952-drop-event"]),
    ("M-3-aircraft-ordered", "web/server/move.mjs",
     [(CLEAR_AND_SKIP,
       "    piece.startingDestination = null;\n    if (false) continue; // PB-952 M-3: the aircraft skip is gone")],
     ["pb952-aircraft-cleared"]),
    ("M-4-plan-blind-set", "web/server/move.mjs",
     [("  const plan = planOrder(match, side, pieceId, x, y);",
       "  const plan = { ok: true, rounds: 0 }; // PB-952 M-4: the set no longer consults the planner")],
     ["pb952-plan-refusal-set"]),
    ("M-5-never-clear", "web/server/move.mjs",
     [(CLEAR_AND_SKIP,
       "    if (isAircraft(piece)) continue; // PB-952 M-5: the consumption write is gone")],
     ["pb952-launches", "pb952-drop-event", "pb952-consumed-once", "pb952-aircraft-cleared"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb952_starting_destination_launch.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb952-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, hunks, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        for old, new in hunks:
            if text.count(old) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
                return 1
            text = text.replace(old, new)
        target.write_bytes(text.encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB952_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())