#!/usr/bin/env python3
"""PB-988 mutant battery - GUARD battery for the shallows (terrain id 2) water-door family:
pull one rung of the water-door contract out, and the pin must red by name and exactly.

PB-988's subject is the id-2 rungs of the naval movement family below the pins that already grade
it: transports.mjs boards on OCEAN coasts only, walker.mjs AC1 pins the walk-class table (whose
class-1 shallows refusal never reaches the ship order door), pb920 pins the generic land refusal
and write ordering, pb480 pins lake pace, the lanes pins grade the waypoint graph, and pb976
(unmerged sibling) grades submarine visibility. The census (#19026, #19219 item 3) measured four
dark rungs at the order door itself: hull admission onto shallows, cargo boarding on shallows,
the placement set's agreement with the door, and the id-3 lake boundary. This card pins them; the
battery proves each rung is load-bearing.

The pin that grades the seam is web/test/nodes/pb988_shallows_water_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token).

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1 door-water-widened    the water door admits id 3 (lakes)      -> (pb988-lake-refused)
  M-2 door-water-narrowed   the water door stops at id 1 (ocean+docks)
                                                      -> (pb988-hull-shallows-door
                                                          + pb988-cargo-shallows-boards)
  M-3 lane-graph-loses      the lane graph's isWater stops at id 1, -> (pb988-hull-shallows-door
       shallows             taking the shallows out of placement      + pb988-cargo-shallows-boards
                                                                     + pb988-sailable-shallows)
  M-4 boarding-ocean-only   syncTransport boards only on id 0,  -> (pb988-cargo-shallows-boards)
                            shallows cargo never embarks

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb988_shallows_water_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb988_shallows_water_doors_mutants", env_prefix="PB988")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb988_shallows_water_doors.mjs"

# Anchors, each verified count==1 at cut time:
# - WATER_MAX_ID is declared once in web/server/move.mjs (:106) and read only by isWater.
# - lanes.mjs's isWater body is unique in web/server/lanes.mjs (move.mjs keeps its own).
# - syncTransport's cargo line is unique in web/server/move.mjs (:122).
WATER_LINE = """const WATER_MAX_ID = 2;"""
WATER_WIDE = """const WATER_MAX_ID = 3; // PB-988 M-1: the water door widens to lakes"""
WATER_NARROW = """const WATER_MAX_ID = 1; // PB-988 M-2: the water door shrinks to ocean and docks"""

LANES_WATER = """  return id !== null && id >= 0 && id <= 2;"""
LANES_NARROW = """  return id !== null && id >= 0 && id <= 1; // PB-988 M-3: the lane graph loses the shallows"""

CARGO_LINE = """  const cargo = inWater && piece.domain !== "sea";"""
CARGO_OCEAN_ONLY = """  const cargo = inWater && piece.domain !== "sea" && terrainAt(x, y) === 0; // PB-988 M-4: only ocean boards"""

MUTANTS = [
    ("M-1-door-water-widened", "web/server/move.mjs", WATER_LINE, WATER_WIDE,
     ["pb988-lake-refused"]),
    ("M-2-door-water-narrowed", "web/server/move.mjs", WATER_LINE, WATER_NARROW,
     ["pb988-hull-shallows-door", "pb988-cargo-shallows-boards"]),
    ("M-3-lane-graph-loses-shallows", "web/server/lanes.mjs", LANES_WATER, LANES_NARROW,
     ["pb988-hull-shallows-door", "pb988-cargo-shallows-boards", "pb988-sailable-shallows"]),
    ("M-4-boarding-ocean-only", "web/server/move.mjs", CARGO_LINE, CARGO_OCEAN_ONLY,
     ["pb988-cargo-shallows-boards"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb988_shallows_water_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb988-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5_hex))
            restored_md5 = restored_md5_hex == original_md5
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
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB988_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())