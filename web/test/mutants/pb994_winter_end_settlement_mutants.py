#!/usr/bin/env python3
"""PB-994 mutant battery - GUARD battery for the driven nuclear-winter END SETTLEMENT write: pull
one piece out of the late.mjs winter block (:908-920), and the pin must red by name and exactly.

Corrected census (frodo #19581 + bounce #19596, every literal re-read at base 25b6e1f9): the winReason-WRITE rung
is NOT dark and this battery does not claim it - pb618_endgame's armWinter (:258-270; the real
useTool door, 18->19 detonations at chance 100, deterministic) asserts over + winner null +
winReason.kind + result.reason/winner, and pb156_nuke's n=10 seeded loop (:178-194; 2000 trials)
asserts winner null + kind + event presence inside its fired-winter branch, with its own 10% +/-3
band (:191-193) reding if the gate or the over write dies. MEASURED at base by the probe (log:
/mnt/nas/host-ops/openchq/pb994/corroboration-probe.txt): M-1 reds pb156+pb618, M-2 reds
pb156+pb618+pb594, M-4 reds pb156+pb618+pb594, M-6 reds pb156+pb233; M-3/M-5 stay GREEN on all
four base winter pins - the measured darkness behind rungs (1)/(3) below. @frodo's whole-suite
M-1 run (#19596, darkness-m1-suite.log) measured the same: 555/3, reds pb156_nuke +
pb618_endgame f + pb994. The corroboration is disclosed here rather than claimed as unique.
Correction to #19581's cite: pb156
has NO n=19 path - its winter drives are detonated:9 -> the 10th nuke and the detonated:8
below-threshold loop (:207-211); the deterministic n=19 drive is pb618's armWinter/armWinterEdge
(:277-283). Manual p.30 (70-page
edition, verified with pdftotext -f 30 -l 30): "With each new nuke, there is a chance that true
nuclear winter will occur, and the game will be a loss for both sides." What stays dark, and is
this battery's subject, restated per #19596 as the five rungs it measured at base: (1) the draw
the record carries - detonated/round/chance/roll against the same rngState's pre-draw (pb156/pb618
read kind only; pb233_winter_source grades config wiring and event presence, and at the shipped
threshold the roll is random so the write is never deterministically graded - M-3 is dark without
this pin); (2) winReason.side null on a winter (no base pin asserts the side on a winter record);
(3) clock "held" at a winter end (no base pin reads the clock on a winter settlement -
t031_seams' held-room line is a fixture comment and human_orders' held assertion is a hold op -
M-5 is dark without this pin); (4) the winter event's exact note ("Neither side goes on.",
late.mjs:918 - zero web/test hits at base); (5) the DRIVEN
match's settlement chain - two loss rows + endReasonOf derived from the written record (t031_seams
drives the block through the lobby but grades the FILM (ended_at/digest/frames/event types) and
the queue drain, never over/winner/clock/winReason; t031_lifecycle arm 3, t034_finish arm (e)
:295-307, t031_leaderboard arm (a) :185-191 and the UNMERGED sibling
nas/pb949-films-leaderboard-fidelity-guard @ bb766ff all HAND-BUILD the winter match, so the chain
from the block's write to the board is dark without this pin). Drop the winReason line and the war
still ends, but outcomeFor's winter branch (results.mjs:133) misses: recordResults writes ZERO rows
instead of two losses and endReasonOf returns null - the hand-built row/rating pins never see that
chain. This battery proves the settlement write is load-bearing: the no-winner end, the draw the
record carries, the two losses it feeds the board, and the threshold below which the war cannot end
on a nuke - each with a mutant that removes exactly one and reds exactly the arms that read it.

The pin that grades the seam is web/test/nodes/pb994_winter_end_settlement.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Six mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-winter-record-gone        the winReason write -> void 0; the record is gone
                            -> (pb994-winter-settlement-no-winner +
                               pb994-winter-settlement-carries-the-draw +
                               pb994-winter-settlement-feeds-two-losses): the end still happens but
                               nothing names it, outcomeFor's winter branch misses and ZERO rows
                               are owed; D stays green (its fixture never reaches the gate).
  M-2-winter-gate-flipped       roll < chance -> roll > chance; the gate never fires
                            -> (pb994-winter-settlement-no-winner +
                               pb994-winter-settlement-carries-the-draw +
                               pb994-winter-settlement-feeds-two-losses): at chance 100 no roll is
                               greater, so the war never ends; D stays green (gate unreachable at 5).
  M-3-winter-roll-fields-zeroed chance: 0, roll: 0; the draw is zeroed
                            -> (pb994-winter-settlement-carries-the-draw): the kind survives so the
                               end and the rows stay green, but the record no longer carries the
                               block's own numbers (pre-draw from rngState 7 is 1, measured).
  M-4-winter-over-gone          the over write is removed; the war never ends
                            -> (pb994-winter-settlement-no-winner +
                               pb994-winter-settlement-feeds-two-losses): resultRowsFor's own guard
                               (over !== true) owes zero rows; B stays green (the record is written).
  M-5-winter-clock-not-held     the clock write is removed; the clock keeps running
                            -> (pb994-winter-settlement-no-winner): a finished war with a running
                               clock; B/C/D stay green (they never read the clock).
  M-6-winter-gate-at-warnFrom   winterFrom -> warnFrom; the winter gate reads the warning rung
                            -> (pb994-winter-warning-below-threshold): at 5 detonations the chance
                               is 100/15 and the seeded roll 1 (measured), so the war ENDS below
                               the threshold; A/B/C stay green (19 >= 5 takes the same path).

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb994_winter_end_settlement_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb994_winter_end_settlement_mutants", env_prefix="PB994")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb994_winter_end_settlement.mjs"
LATE = "web/server/late.mjs"

# Anchors, each verified count==1 in web/server/late.mjs at cut time (the winter block's writes;
# none of these fragments occurs anywhere else in the file):
# - M-1 drops the winReason write entirely.
# - M-2 flips the winter gate's comparison.
# - M-3 zeroes the chance and roll fields the record carries.
# - M-4 drops the over write.
# - M-5 drops the clock write.
# - M-6 points the winter gate at the warning threshold.
RECORD = '        match.winReason = { kind: "nuclear_winter", side: null, detonated, round, chance, roll };'
RECORD_MUTANT = '        void 0; // PB-994 M-1: the winter record is gone'
GATE = '      if (roll < chance) {'
GATE_MUTANT = '      if (roll > chance) { // PB-994 M-2: the winter gate is flipped'
ROLLS = '        match.winReason = { kind: "nuclear_winter", side: null, detonated, round, chance, roll };'
ROLLS_MUTANT = ('        match.winReason = { kind: "nuclear_winter", side: null, detonated, round, '
                'chance: 0, roll: 0 }; // PB-994 M-3: the draw is zeroed')
OVER = '        match.over = true;\n        match.clock = "held";'
OVER_MUTANT = '        match.clock = "held"; // PB-994 M-4: the over write is gone'
CLOCK = '        match.clock = "held";\n        match.winner = null;'
CLOCK_MUTANT = '        match.winner = null; // PB-994 M-5: the clock write is gone'
THRESHOLD = '    if (detonated >= winterFrom()) {'
THRESHOLD_MUTANT = '    if (detonated >= warnFrom()) { // PB-994 M-6: the winter gate reads the warning rung'

A = "pb994-winter-settlement-no-winner"
B = "pb994-winter-settlement-carries-the-draw"
C = "pb994-winter-settlement-feeds-two-losses"
D = "pb994-winter-warning-below-threshold"

MUTANTS = [
    ("M-1-winter-record-gone", LATE, RECORD, RECORD_MUTANT, [A, B, C]),
    ("M-2-winter-gate-flipped", LATE, GATE, GATE_MUTANT, [A, B, C]),
    ("M-3-winter-roll-fields-zeroed", LATE, ROLLS, ROLLS_MUTANT, [B]),
    ("M-4-winter-over-gone", LATE, OVER, OVER_MUTANT, [A, C]),
    ("M-5-winter-clock-not-held", LATE, CLOCK, CLOCK_MUTANT, [A]),
    ("M-6-winter-gate-at-warnFrom", LATE, THRESHOLD, THRESHOLD_MUTANT, [D]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb994_winter_end_settlement.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb994-[a-z0-9-]+)\)", out)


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
    print("\nPB994_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())