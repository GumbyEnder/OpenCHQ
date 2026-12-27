#!/usr/bin/env python3
"""PB-1005 mutant battery - GUARD battery for the T-004 speed band at the PERSISTENCE door
(rooms.mjs:533 loadRooms band clamp + :385 saveRoom row-write filter): remove the clamp, freeze
everything to one, drop the integer gate for a coercion, or drop the write filter, and the pin
must red by name and exactly.

PB-1005's subject is the two lines that move a room's clock speed across the store, and the speeds
the WIRE door cannot produce: setSpeed validates through clampSpeed (pb129 owns the wire: an
out-of-range absolute errors, a step past the end is a no-op; pb164 owns a step at a held clock;
clock_gate owns the real gate's progression; speeds.mjs owns the config orderings; speed_row_pin
owns the readout width). A hand-edited or foreign row can carry 7, -1, "3", 2.5, null or nothing -
the real writer rewrites the rest to integer-or-one - and the persistence door's contract for them
is: band-clamp the integer into [0, 6], fall back to 1 for everything else (a bad speed must not
invent a clock, lobby.mjs:234-236), and write integer-or-one on the way out.

Manual p.34-35 (70-page edition, verified verbatim): "By pressing Speed Up or Speed Down, you can
alter the game from speed 6 down through speed 0." / "At speed 0, game-time does not pass at all.
It is similar to a pause, but units can still be given orders, and air strikes can still be
carried out."

The census (this card; full notes in the pin header) measured the clamp path dark at base
25b6e1f9: no pin at base plants an out-of-band or non-integer speed row (pb872 carries 4, pb205
carries 2/6, pb124 carries 1 - all in-band through the wire door), and eight unmerged siblings
scanned by token grep of base..tip diffs carry zero clamp-territory hits (pb174-speed-row-leg
bbfb6942, pb267-speedsync 3be78d12, pb323-round-readout 3843da96/b6705c22, pb577-hold 1764064d,
pb232-load-iowait 45eb4892, pb246-live65-reload 679a1cad, pb322-transfer-clamp 6a11a86f). The
corroboration probe (ten loadRooms/saveRoom-driving pins under each mutant, pb205 excluded as a
suite-only pin that crashes under _only.mjs - PB-1007's subject; log
/mnt/nas/host-ops/openchq/pb1005/corroboration.txt) measured 0 reactions under M-1/M-3/M-4 and 2
under M-2 (pb872's A3, pb810's (c) row-speed assertion) - the instrument live (the PB-1002 F-1/F-2
shape).

The pin that grades the seam is web/test/nodes/pb1005_speed_band_door.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Four mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-clamp-gone          the band clamp is gone, out-of-band integers ride through as their
                          illegal value: -> (pb1005-speed-above-band-clamps-to-max) 7 loads as 7
                          (the readout shows a number the Manual does not have while the live gate
                          falls the room back to 1) AND (pb1005-speed-below-band-clamps-to-min) -1
                          loads as -1 - neither held nor running, nonsense with a number. C stays
                          green (the integer gate is intact), D stays green (the write side is
                          untouched), E stays green (in-band integers pass through unchanged).
  M-2-always-one          every restored room plays at the old single clock whatever its row
                          legally carried: -> A (6 becomes 1), B (0 becomes 1 - the held clock is
                          gone), E (0/3/6 all become 1: the clamp ate legal values). C stays green
                          (1 is what C expects), D stays green (the write side is untouched).
  M-3-int-check-gone      the integer gate is deleted for a Number() coercion: ->
                          (pb1005-speed-unusable-falls-back-to-one) "3" becomes a real clock 3,
                          2.5 becomes 2.5, null becomes a HELD room (Number(null) = 0) and a
                          missing speed becomes NaN - the invented clock the fallback exists to
                          prevent. A/B/E stay green (their integers coerce to themselves), D stays
                          green (the write side is untouched).
  M-4-pack-filter-gone    the row-write integer filter is gone (:385): ->
                          (pb1005-speed-row-writes-integer-or-one) a live room with a non-integer
                          speed writes it raw ("x", 2.5) into the state JSON. A/B/C/E stay green -
                          the load side is untouched, and A's re-save of a loaded room still writes
                          the clamped integer.

Note the nesting: M-1's set {A, B} is contained in M-2's set {A, B, E}. The sets are DISTINCT (the
battery's per-mutant equality is what 1:1 grades) and each tells a different story - M-1 is "the
band is gone", M-2 is "the band collapsed to the fallback" - but no mutation of this one-line leg
can red A or B without also reding the other, because an out-of-band high and an out-of-band low
fail the same clamp: any edit that removes the clamp's range mapping breaks both edges at once.
E is the arm that separates them. Measured sets are quoted in the ship row.

"red as required" means rc != 0 AND the pin's arms are exactly the set the mutant declares - not a
token found anywhere in the output, because a battery that credits a substring signs a mutant that
reds every arm. The clean tree is graded first (must be green).

Usage:  python3 web/test/mutants/pb1005_speed_band_door_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1005_speed_band_door_mutants", env_prefix="PB1005")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(WT))
    sys.exit(64)

PIN = "web/test/nodes/pb1005_speed_band_door.mjs"
ROOMS = "web/server/rooms.mjs"

# Anchors, verified count==1 in web/server/rooms.mjs at cut time (25b6e1f9): the load-side band
# clamp (:533) and the write-side integer filter (:385).
LOAD_LINE = "      speed: Number.isInteger(state.speed) ? Math.min(6, Math.max(0, state.speed)) : 1,"
PACK_LINE = "    speed: Number.isInteger(room.speed) ? room.speed : 1,"
M1_MUTANT = "      speed: Number.isInteger(state.speed) ? state.speed : 1,  // PB-1005 M-1: the band clamp is gone - out-of-band integers ride through"
M2_MUTANT = "      speed: 1,  // PB-1005 M-2: every restored room plays at the old single clock"
M3_MUTANT = "      speed: Math.min(6, Math.max(0, Number(state.speed))),  // PB-1005 M-3: the integer gate is gone - Number() coercion lets strings, fractions, null and missing through"
M4_MUTANT = "    speed: room.speed,  // PB-1005 M-4: the row-write integer filter is gone"

A = "pb1005-speed-above-band-clamps-to-max"
B = "pb1005-speed-below-band-clamps-to-min"
C = "pb1005-speed-unusable-falls-back-to-one"
D = "pb1005-speed-row-writes-integer-or-one"
E = "pb1005-speed-in-band-survives-unchanged"

MUTANTS = [
    ("M-1-clamp-gone", ROOMS, LOAD_LINE, M1_MUTANT, [A, B]),
    ("M-2-always-one", ROOMS, LOAD_LINE, M2_MUTANT, [A, B, E]),
    ("M-3-int-check-gone", ROOMS, LOAD_LINE, M3_MUTANT, [C]),
    ("M-4-pack-filter-gone", ROOMS, PACK_LINE, M4_MUTANT, [D]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb1005_speed_band_door.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb1005-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % PIN)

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
    print("\nPB1005_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())