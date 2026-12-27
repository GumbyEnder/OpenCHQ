#!/usr/bin/env python3
"""PB-1004 mutant battery - GUARD battery for the owner-only wire gate on the sight-radius field
(view.mjs:460-463) and the no-lane null rung it ships (rules.mjs:585): drop the gate, invert it,
never ship the radius, or report zero for the no-lane case, and the pin must red by name and
exactly.

PB-1004's subject is the wire field's OWNER gate - `sightR2: unit.side === side ? sightRadius2(unit)
: null` - a cell no pin at base reads. The merged reader (pb762_perclass_sight) owns the radius
VALUES (arm 4: the no-lane rung in isolation; arm 5: OWN carrier 37 / OWN infantry 26; arm 7: the
reloaded frame DERIVES THE SAME radii - stability, not the gate's facts). The aircraft-spoting pins
(pb310_show_common, pb413_sub_doors) grade the rung THROUGH insideSight (rules.mjs:608-611: the
null IS the box-fallback trigger), never the wire cell. Manual p.20 (70-page edition, verified):
"Enemy units are hidden from sight until they enter the scanning radius of one of your units." -
the radius is the VIEWER'S, and a wire cell that carried the enemy's radius would hand the client
exactly what p.20 keeps hidden.

The census (this card; full notes in the pin header) measured the seam dark at base 25b6e1f9: zero
of the 12 unmerged domain siblings touches the sightR2 wire field (0 hits each, measured
`git diff 25b6e1f9..<sha> -- web/test/ web/server/`), and the corroboration probe (eleven pins
that import sightRadius2 or read the seat wire under each mutant, four excluded as suite-only pins
- pb152/pb593/pb452a/sight, named never counted - log
/mnt/nas/host-ops/openchq/pb1004/corroboration.txt) measured 0 reactions under M-1: the owner
gate's enemy-null cell is read by nothing at base. Under M-2/M-3 pb762's arm 5 reddens
(CORROBORATION of the owner fact from the own side); under M-4 pb762 arm 4 + pb310 + pb413 react
(CORROBORATION of the rung at the PREDICATE level - the wire-level consequence is what arm B pins).

The pin that grades the seam is web/test/nodes/pb1004_owner_only_sight_radius.mjs; tests-only,
zero product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's
md5 proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Four mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-owner-gate-dropped     the side check is gone, so EVERY wire piece carries its radius:
                              -> (pb1004-enemy-wire-pieces-carry-no-radius) the spotted enemy
                              pieces carry 26/26/37 instead of null (the viewer is handed the
                              enemy's scanning radius) AND
                              (pb1004-the-owner-gate-survives-the-load-door) the same leak after
                              the pack/unpack door. B stays green (the own aircraft still gets
                              null from the no-lane rung, gate or no gate) and C stays green (own
                              pieces carry their radii either way).
  M-2-owner-gate-inverted    the gate reads backwards - own null, enemy carries:
                              -> A (the enemies carry radii), C (the own carrier/infantry lose
                              theirs), D (both directions broken across the door). B stays green
                              (the own aircraft is null under the inverted gate too).
  M-3-radius-never-shipped   sightR2 is hard null for everyone:
                              -> C (own pieces lose their rings), D (the same loss across the
                              door). A stays green (the enemies were null anyway) and B stays
                              green (the aircraft was null anyway).
  M-4-no-lane-reports-zero   rules.mjs's no-lane case returns 0 instead of null:
                              -> (pb1004-own-aircraft-wire-piece-carries-no-radius) the own
                              aircraft's wire cell is a degenerate disc (0), not the box fallback
                              (render.mjs:289 reads 0 as a real radius). A stays green (the enemy
                              pieces are nulled by the OWNER GATE before sightRadius2 is ever
                              called), C stays green (every own piece here has a lane), D stays
                              green (the door frame carries no aircraft).

Note the nesting: M-1's set {A, D} is contained in M-2's set {A, C, D}, and M-3's set {C, D}
overlaps both. The sets are DISTINCT (the battery's per-mutant equality is what 1:1 grades) and
each tells a different story - M-1 is "the gate is gone", M-2 is "the gate reads backwards", M-3
is "the radius never ships" - but no mutation of this one-line leg can red B without reding C or
A, because the wire cell's null comes from exactly two sources (the gate for enemies, the rung for
aircraft) and M-4 is the only edit that moves the rung alone. M-4's singleton set {B} is the proof
that the two rungs are independently graded. Measured sets are quoted in the ship row.

"red as required" means rc != 0 AND the pin's arms are exactly the set the mutant declares - not a
token found anywhere in the output, because a battery that credits a substring signs a mutant that
reds every arm. The clean tree is graded first (must be green).

Usage:  python3 web/test/mutants/pb1004_owner_only_sight_radius_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1004_owner_only_sight_radius_mutants", env_prefix="PB1004")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb1004_owner_only_sight_radius.mjs"
VIEW = "web/server/view.mjs"
RULES = "web/server/rules.mjs"

# Anchors, verified count==1 at cut time (25b6e1f9): the gate line in viewPiece, and the no-lane
# return in sightRadius2 (rules.mjs).
VIEW_LINE = "    sightR2: unit.side === side ? sightRadius2(unit) : null,"
M1_MUTANT = "    sightR2: sightRadius2(unit),  // PB-1004 M-1: the owner gate is gone - every wire piece carries its radius"
M2_MUTANT = "    sightR2: unit.side === side ? null : sightRadius2(unit),  // PB-1004 M-2: the gate reads backwards"
M3_MUTANT = "    sightR2: null,  // PB-1004 M-3: the radius never ships"
RULES_LINE = "  if (!classes || cls === null || cls < 0 || cls >= classes.length) return null;"
M4_MUTANT = "  if (!classes || cls === null || cls < 0 || cls >= classes.length) return 0;  // PB-1004 M-4: the no-lane case reports zero"

A = "pb1004-enemy-wire-pieces-carry-no-radius"
B = "pb1004-own-aircraft-wire-piece-carries-no-radius"
C = "pb1004-own-ground-sea-pieces-carry-their-class-radius"
D = "pb1004-the-owner-gate-survives-the-load-door"

MUTANTS = [
    ("M-1-owner-gate-dropped", VIEW, VIEW_LINE, M1_MUTANT, [A, D]),
    ("M-2-owner-gate-inverted", VIEW, VIEW_LINE, M2_MUTANT, [A, C, D]),
    ("M-3-radius-never-shipped", VIEW, VIEW_LINE, M3_MUTANT, [C, D]),
    ("M-4-no-lane-reports-zero", RULES, RULES_LINE, M4_MUTANT, [B]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb1004_owner_only_sight_radius.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb1004-[a-z0-9-]+)\)", out)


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
    print("\nPB1004_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())