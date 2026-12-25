#!/usr/bin/env python3
"""PB-968 mutant battery - GUARD battery for the nuclear-winter TERMINAL branch: the lines
late.mjs:908-920 owns once the detonation count reaches the winter threshold.

PB-968's subject is the branch the archive decodes at FUN_1eb5_0eae (decompiled.c 12193-12197,
docs/re/ENDGAME.md section 2): the threshold gate, the roll draw off the match's own stream, the
`roll < chance` comparison, the over/clock/winner writes, the winReason payload and the event the
seats read. The census (AC1, at base 25b6e1f9) measured the branch dark on both counts: pb594's
battery mutates the FORMULA in nukes.mjs, pb916's M-2 anchors the warning line ABOVE the branch,
and no battery anywhere mutates late.mjs:908-920 - the pins (pb594/pb618/pb156/pb233) all read
the formula, the count or the config sourcing, never the branch's writes.

The pin that grades the seam is web/test/nodes/pb968_nuclear_winter_end.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
#19018 nit shape: a match backed by a visible value, not a bare token).

The fixture lands the launch ON the moved threshold (config winterFrom 19) at chance 100
(100/(20-19)), so the branch runs deterministically and a gate that waits one detonation longer
is red instead of hidden behind a 10-percent draw.

Five mutants, one per line of the branch, and the arm sets they must red, as measured on this pin:

  M-1-the-gate-waits-one-detonation-longer   the threshold gate reads winterFrom() + 1, so the
                                             19th detonation at a threshold of 19 takes no draw
                                             -> all four arms (the branch never runs)
  M-2-winter-crowns-the-launcher             match.winner is set to the firing side instead of
                                             null; the ending has a king
                                             -> (pb968-winter-crowns-no-one)
  M-3-the-clocks-run-on                      the held-clock write is dropped; the war is over but
                                             the clock keeps running
                                             -> (pb968-the-winter-holds-the-clock)
  M-4-the-reason-is-renamed                  the winReason kind is re-spelled; readers of the
                                             reason key off a name the match no longer carries
                                             -> (pb968-the-reason-carries-the-draw)
  M-5-the-sky-is-told-in-half-words          the event's note is shortened; the wire no longer
                                             carries the sentence the seats read
                                             -> (pb968-the-sky-is-told-in-the-same-words)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb968_nuclear_winter_end_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb968_nuclear_winter_end_mutants", env_prefix="PB968")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb968_nuclear_winter_end.mjs"
LATE = "web/server/late.mjs"

# Anchors, each verified count==1 in web/server/late.mjs at cut time (25b6e1f9):
# - the threshold gate (:908) is the only `if (detonated >= winterFrom()) {` in the file;
# - the winner write (:913), the clock write (:912) and the over write (:911) are each unique;
# - the reason line (:914) is unique (the event's own line below it carries no kind);
# - the note line (:918) is unique (the warning's note above is a template, not this sentence).
GATE = '    if (detonated >= winterFrom()) {'
GATE_MUTANT = '    if (detonated >= winterFrom() + 1) { // PB-968 M-1: the gate waits one detonation longer'
WINNER = '        match.winner = null;'
WINNER_MUTANT = '        match.winner = side; // PB-968 M-2: winter crowns the launcher'
CLOCK = '        match.clock = "held";'
CLOCK_MUTANT = '        // PB-968 M-3: the clock runs on'
KIND = '        match.winReason = { kind: "nuclear_winter", side: null, detonated, round, chance, roll };'
KIND_MUTANT = '        match.winReason = { kind: "nuclear winter", side: null, detonated, round, chance, roll }; // PB-968 M-4: the reason is renamed'
NOTE = '          note: "Nuclear winter. Neither side goes on.",'
NOTE_MUTANT = '          note: "Nuclear winter.", // PB-968 M-5: the sky is told in half words'

ARM_CLOCK = "pb968-the-winter-holds-the-clock"
ARM_CROWN = "pb968-winter-crowns-no-one"
ARM_REASON = "pb968-the-reason-carries-the-draw"
ARM_SKY = "pb968-the-sky-is-told-in-the-same-words"

MUTANTS = [
    ("M-1-the-gate-waits-one-detonation-longer", LATE, GATE, GATE_MUTANT,
     [ARM_CLOCK, ARM_CROWN, ARM_REASON, ARM_SKY]),
    ("M-2-winter-crowns-the-launcher", LATE, WINNER, WINNER_MUTANT,
     [ARM_CROWN]),
    ("M-3-the-clocks-run-on", LATE, CLOCK, CLOCK_MUTANT,
     [ARM_CLOCK]),
    ("M-4-the-reason-is-renamed", LATE, KIND, KIND_MUTANT,
     [ARM_REASON]),
    ("M-5-the-sky-is-told-in-half-words", LATE, NOTE, NOTE_MUTANT,
     [ARM_SKY]),
]

refuse_self_mutation("pb968_nuclear_winter_end_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb968_nuclear_winter_end.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb968-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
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
    print("\nPB968_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())