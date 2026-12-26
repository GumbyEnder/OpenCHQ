#!/usr/bin/env python3
"""PB-1002 mutant battery - GUARD battery for the covered payday's REBASELINE leg (economy.mjs
pay()'s else branch :947-950 against the fuelShortBar memory :959-985): pull the leg out or give it
the wrong count, and the pin must red by name and exactly.

PB-1002's subject is the rebaseline consequence one rung further than pb483 grades: a payday that
strikes no city off is a count of 0, so the NEXT shortage is measured against the last payday and
not against a stale round (the else branch's own comment; the exe's memory is 0x154a, PB-483's
decode of FUN_15f4_0664 4748-4758). Manual p.27 (70-page edition, verified): "An oil shortage can
cause your units to stop moving, your planes to be unable to fly, and your cities to stop producing
income." The announced count is that income stop made legible.

The census (this card; full notes in the pin header) measured the leg dark at base 25b6e1f9:
pb483_lines (h) STOPS at the covered payday (its "the memory drops to 0" is a comment, not an
assertion) and no node at base runs a payday after a covered one; pb483_lines_mutants M-1..M-5
anchor the label line, the named-city line, the era gate, the announce condition and oilShortCities
- 0 anchors on `fuelShortBar(match, side, 0);`; the seven unmerged domain siblings
(pb981 @ e578d9ad5, pb992 @ 15a6d9d91, pb993 @ b79641ecf, pb960 @ 5804a9f08, pb965 @ 338c9439a,
pb956 @ 344e984f6, pb952 @ 14e9c28b8) return 0 hits for fuelShortBar|oilShortBar|
fuelShortAnnounced|rebaseline|"short of fuel" over `git diff 25b6e1f9..<sha>`.

The pin that grades the seam is web/test/nodes/pb1002_shortage_rebaseline.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Three mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-rebaseline-gone       the covered payday's rebaseline leg is dropped, so the memory keeps the
                            stale count: -> (pb1002-one-off-after-covered) the stale 9 announces the
                            one-off (|1-9| = 8) AND (pb1002-stale-count-not-carried) the stale 9
                            silences the return to 9 (|9-9| = 0). B stays green (|2-9| = 7 still
                            announces).
  M-2-rebaseline-writes-one the covered payday rebaselines to 1 instead of 0:
                            -> (pb1002-two-off-after-covered) the two-off is silenced
                            (|2-1| = 1). A stays green (|1-1| = 0 silent, as required) and C stays
                            green (|9-1| = 8 announces).
  M-3-rebaseline-city-count the covered payday rebaselines to the side's city count (13) instead of
                            0: -> (pb1002-one-off-after-covered) the one-off looks like a change
                            (|1-13| = 12) and announces. B stays green (|2-13| = 11) and C stays
                            green (|9-13| = 4).

Note the nesting: M-3's set {A} is contained in M-1's set {A, C}. The sets are DISTINCT (the
battery's per-mutant equality is what 1:1 grades) and each tells a different story - M-1 is "the
leg is gone", M-3 is "the leg writes a poisoned count" - but no mutation of this one-line leg can
red C without also reding A, because any memory in {8, 9, 10} announces at the 1-off probe and
silences at the 9-return probe at the same time. Measured sets are quoted in the ship row.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb1002_shortage_rebaseline_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1002_shortage_rebaseline_mutants", env_prefix="PB1002")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb1002_shortage_rebaseline.mjs"
ECON = "web/server/economy.mjs"

# Anchor, verified count==1 in web/server/economy.mjs at cut time (25b6e1f9): the else leg is the
# only `fuelShortBar(match, side, 0);` in the file (the shortage branch calls
# `fuelShortBar(match, side, lost);`, a different string).
REBASELINE_LINE = '      fuelShortBar(match, side, 0);'
M1_MUTANT = '      // PB-1002 M-1: the covered payday\'s rebaseline is gone - the stale round carries'
M2_MUTANT = '      fuelShortBar(match, side, 1);  // PB-1002 M-2: the covered payday rebaselines to 1, not 0'
M3_MUTANT = '      fuelShortBar(match, side, 13);  // PB-1002 M-3: the covered payday rebaselines to the city count, not 0'

A = "pb1002-one-off-after-covered"
B = "pb1002-two-off-after-covered"
C = "pb1002-stale-count-not-carried"

MUTANTS = [
    ("M-1-rebaseline-gone", ECON, REBASELINE_LINE, M1_MUTANT, [A, C]),
    ("M-2-rebaseline-writes-one", ECON, REBASELINE_LINE, M2_MUTANT, [B]),
    ("M-3-rebaseline-city-count", ECON, REBASELINE_LINE, M3_MUTANT, [A]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb1002_shortage_rebaseline.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb1002-[a-z0-9-]+)\)", out)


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
    print("\nPB1002_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())