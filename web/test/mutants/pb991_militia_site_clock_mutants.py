#!/usr/bin/env python3
"""PB-991 mutant battery - GUARD battery for the militia per-site beat clock: pull one rung out
of the site-change reset / cadence gate / clock stamps, and the pin must red by name and exactly.

PB-991's subject is the militia beat's PER-SITE clock (combat.mjs:910-915), the rung below the
single-site militia cadence pb216/pb286/pb288 grade and the pin-store ground guard pb355 grades.
Manual p.10/p.23: the city militia is a producer that fires at whoever occupies the site.
docs/re/COMBAT.md s5 (:444-445): "the port's beat is per site per shotEveryRounds, so the first
beat of an occupation is the arrival analog (a leave-and-return inside one clock window is not
re-graded as an arrival)." The census measured the site-change reset dark on both remotes: no node
pin reads militiaSite / militiaRound / firstBeatAtSite. This card pins it; the battery proves each
rung is load-bearing.

The pin that grades the seam is web/test/nodes/pb991_militia_site_clock.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
#19018 nit shape: a match backed by a visible value, not a bare token). The binding header block
(worktree= HEAD=, dirty(before)=N) is the harness's line one plus this file's dirty count.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-site-change-reset-gone  firstBeatAtSite is forced false, so a piece always carries its last
                              beat's clock        -> (pb991-site-change-fresh-beat): the arriving
                              piece's carried clock withholds the fresh beat (arm A reds on the
                              missing beat and the un-advanced site key)
  M-2-cadence-gate-gone       the per-site window never withholds (round-last < 0 is never true)
                                                          -> (pb991-same-city-window-holds): the
                              mid-window piece now beats every round (arm B reds on the extra beat)
  M-3-round-stamp-gone        the round stamp is never written              -> (pb991-cadence-
                              resumes-on-interval + pb991-first-arrival-stamps-both): the resumed
                              and arrival beats leave the round stamp stale, so both stamps red
  M-4-site-stamp-gone         the site stamp is never written               -> (pb991-site-change-
                              fresh-beat + pb991-first-arrival-stamps-both): the beat fires but the
                              site key never advances, so both site-key assertions red

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm. The four arm sets are
distinct, so no mutant can sign for another's.

Usage:  python3 web/test/mutants/pb991_militia_site_clock_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb991_militia_site_clock_mutants", env_prefix="PB991")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb991_militia_site_clock.mjs"
COMBAT = "web/server/combat.mjs"

# Anchors, each verified count==1 in web/server/combat.mjs at cut time (the militia pay() closure,
# 8-space indented; the substring is unique so the leading whitespace stays put):
# - M-1's reset comparison: the one place firstBeatAtSite is derived from the site key.
# - M-2's cadence gate: the militia beat's window guard (pairDue's >= form and the contact-pair
#   call site are different strings).
# - M-3's round stamp and M-4's site stamp: the two writes a later beat reads.
RESET = "const firstBeatAtSite = piece.militiaSite !== key;"
RESET_MUTANT = "const firstBeatAtSite = false; // PB-991 M-1: the site-change reset is gone"
GATE = "if (Number(round) - last < Number(combat.shotEveryRounds)) return;"
GATE_MUTANT = "if (Number(round) - last < 0) return; // PB-991 M-2: the per-site window never withholds"
ROUND_STAMP = "piece.militiaRound = round;"
ROUND_STAMP_MUTANT = "// PB-991 M-3: the round stamp is never written"
SITE_STAMP = "piece.militiaSite = key;"
SITE_STAMP_MUTANT = "// PB-991 M-4: the site stamp is never written"

MUTANTS = [
    ("M-1-site-change-reset-gone", COMBAT, RESET, RESET_MUTANT,
     ["pb991-site-change-fresh-beat"]),
    ("M-2-cadence-gate-gone", COMBAT, GATE, GATE_MUTANT,
     ["pb991-same-city-window-holds"]),
    ("M-3-round-stamp-gone", COMBAT, ROUND_STAMP, ROUND_STAMP_MUTANT,
     ["pb991-cadence-resumes-on-interval", "pb991-first-arrival-stamps-both"]),
    ("M-4-site-stamp-gone", COMBAT, SITE_STAMP, SITE_STAMP_MUTANT,
     ["pb991-site-change-fresh-beat", "pb991-first-arrival-stamps-both"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb991_militia_site_clock.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb991-[a-z0-9-]+)\)", out)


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
    print("\nPB991_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())