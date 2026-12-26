#!/usr/bin/env python3
"""PB-979 mutant battery - break the recon satellite's fly-then-look ordering, and the pin must
red by name and exactly.

PB-979's subject is the ordering inside tickSatellites (satellite.mjs:506's own contract: "One
running round for every satellite in orbit: fly, look, and fall if the last boost is spent") -
the look must read the cell the satellite REACHED this round, not the cell it left, because
Manual p.29 L1145-1148 draws the reconnaissance radius as "a circle surrounding that satellite"
and p.12 L425-429 sells the move itself ("By moving the satellite, you can get very good
reconnaissance on enemy positions"). The AC1 census on base 25b6e1f9 measured the ordering dark:
every flight pin reads position only (pb224_ac2_fly, pb224_ac5_view), every reveal pin uses a
stationary path:[] record (pb869, pb938 arms 1-3, pb224_ac3_scan), the one flying pin that reads
a reveal grades the killer's ABSENCE of one (pb938 arm 2, pb377), and pb224_ac4_fuel never reads
a reveal (grep at cut time: zero hits). The unmerged siblings (pb976_sub_order_visibility,
pb973_sat_era_buy_doors, pb978_round_clock_stamps) do not fly a recon satellite either.

The pin that grades the seam is web/test/nodes/pb979_recon_flight_then_look.mjs; tests-only,
zero product bytes - the mutant mutates a product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run
dirty count is printed so the "dirty=0" claim is a value on the record, not a bare token.

ONE mutant, and the arm set it must red, as measured on this pin:

  M-1-reveal-at-old-cell   the look reads the satellite's pre-flight snapshot ->
                           (p979-arrival-reveal) + (p979-passed-over-stays-hidden) +
                           (p979-event-names-the-cell-reached)

Why one: this rung has exactly one door - the position the look reads. Every other single-site
mutation inside the loop reddens a rung pinned elsewhere, so a second mutant here would re-pin a
covered seam instead of grading this one: the speed budget -> pb224_ac2_fly; the per-round radius
re-read -> pb938 arm 3; the killer's continue -> pb938 arm 2; the submarine skip ->
pb222/pb869/pb224_ac3; the stamp lifetime -> pb224_ac3; the fall -> pb224_ac4_fuel; the scan
edges -> pb869; attribution/peace -> pb404 and pb938 arm 4. PB-945 shipped a single-mutant
battery on the same grounds.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb979_recon_flight_then_look_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb979_recon_flight_then_look_mutants", env_prefix="PB979")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb979_recon_flight_then_look.mjs"
SATELLITE = "web/server/satellite.mjs"

# The flight-and-look block of tickSatellites (satellite.mjs:524-541), 4/6-space indented,
# verified count==1 at cut time. The KILLER comment line makes the block unique - the bare
# `if (sat.kind === KILLER) {` also occurs at :440 - and no other text in the tree contains the
# comment (the battery refuses to guess if the anchor is not found exactly once).
ANCHOR = """    let stepped = 0;
    while (Array.isArray(sat.path) && sat.path.length > 0 && stepped < speed) {
      const next = sat.path.shift();
      sat.x = next.x;
      sat.y = next.y;
      stepped += 1;
    }
    sat.movedRound = stepped > 0 ? Number(match.round) || 0 : sat.movedRound;
    if (Array.isArray(sat.path) && sat.path.length === 0) sat.arrivedRound = Number(match.round) || 0;
    if (sat.kind === KILLER) {
      // No scan, no fuel rule: one job, and it is over when it arrives.
      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);
      continue;
    }
    // The radius is carried per piece and re-read from config each round, so a config edit moves the
    // runtime and a satellite bought under an older number does not keep a stale one forever.
    sat.radius = cfg.scanRadius;
    revealFrom(match, sat, cfg, events);"""

# M-1 keeps every other fact in the block intact - the killer's continue, the per-round radius
# re-read, movedRound/arrivedRound - and changes only the position the look reads: a snapshot of
# the satellite's cell BEFORE the flight loop, handed to revealFrom in place of the reached cell.
# The flight itself is untouched, so the pin's landed-cell legs stay green under the mutant and
# only the reveal legs (stamp, event, event coordinates) can red.
ANCHOR_MUTANT = """    const pb979Look = { x: Number(sat.x), y: Number(sat.y) }; // PB-979 M-1: the look reads where the satellite WAS
    let stepped = 0;
    while (Array.isArray(sat.path) && sat.path.length > 0 && stepped < speed) {
      const next = sat.path.shift();
      sat.x = next.x;
      sat.y = next.y;
      stepped += 1;
    }
    sat.movedRound = stepped > 0 ? Number(match.round) || 0 : sat.movedRound;
    if (Array.isArray(sat.path) && sat.path.length === 0) sat.arrivedRound = Number(match.round) || 0;
    if (sat.kind === KILLER) {
      // No scan, no fuel rule: one job, and it is over when it arrives.
      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);
      continue;
    }
    // The radius is carried per piece and re-read from config each round, so a config edit moves the
    // runtime and a satellite bought under an older number does not keep a stale one forever.
    sat.radius = cfg.scanRadius;
    revealFrom(match, { ...sat, x: pb979Look.x, y: pb979Look.y }, cfg, events); // PB-979 M-1: the pass names the cell it left"""

MUTANTS = [
    ("M-1-reveal-at-old-cell", SATELLITE, ANCHOR, ANCHOR_MUTANT,
     ["p979-arrival-reveal", "p979-passed-over-stays-hidden", "p979-event-names-the-cell-reached"]),
]

refuse_self_mutation("pb979_recon_flight_then_look", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb979_recon_flight_then_look.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p979-[a-z0-9-]+)\)", out)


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
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape), with
            # the comparison itself printed on the line (#19283/#19284 rule): a match backed by a
            # visible value, not a bare token.
            print("md5 %s pre=%s restored=%s equal=%s" % (rel, original_md5, restored_md5_hex,
                                                          str(restored_md5_hex == original_md5).lower()))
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

    after = dirty_set()
    print("dirty(after)=%d" % len(after))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB979_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())