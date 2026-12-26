#!/usr/bin/env python3
"""PB-992 mutant battery - GUARD battery for the mandatory peace window's rewind guard: pull one
piece out of stepPeace's first-beat guard, and the pin must red by name and exactly.

PB-992's subject is the one rung of the peacetime clock the dense census left dark: stepPeace's
rewind guard (peace.mjs, the `now < last` clause). Manual p.31 (70-page edition): the Monitor One
counter "tells you how much time REMAINS in mandatory peace" - a count that only runs down. pb507
grades the window's forward arithmetic, the seeds, the hold pause, the no-backlog rule and the
clamp, but drives the clock strictly forward and never stamps a beat EARLIER than the last; no node
on the tree (merged or on the unmerged siblings) grades a rewound stamp. This battery proves the
rewind guard is load-bearing: without it a rewound beat (NTP step, save/resume, reload) falls
through to the spend line with a NEGATIVE delta and mints peace time, pushing the window ABOVE the
deal's seed - the counter runs UP - which nothing else on the tree would catch.

The pin that grades the seam is web/test/nodes/pb992_peace_window_rewind.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Two mutants, and the arm sets they must red, as measured on this pin:

  M-1 rewind-clause-gone    the `now < last` clause is gone; a rewind falls through to the spend
                            -> (pb992-rewind-spends-nothing + pb992-forward-resumes-from-rewound-stamp
                               + pb992-window-never-rises): the rewound beat spends (negative), the
                               units rise above the seed, the forward beat lands inflated, and the
                               never-rises invariant breaks. All three arms red by name.
  M-2 rewind-stale-stamp    the guard fires but re-stamps to the STALE tick (`last`, not `now`)
                            -> (pb992-rewind-spends-nothing + pb992-forward-resumes-from-rewound-stamp):
                               tickedAt keeps the future stamp, so the next "forward" beat is read as
                               another rewind and spends nothing; the window still never rises, so
                               (pb992-window-never-rises) stays green. Two arms red by name.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb992_peace_window_rewind_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb992_peace_window_rewind_mutants", env_prefix="PB992")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb992_peace_window_rewind.mjs"
PEACE = "web/server/peace.mjs"

# Anchors, each verified count==1 in web/server/peace.mjs at cut time (the stepPeace first-beat /
# rewind guard; the identical "peace.tickedAt = now;" lines in the held and backlog guards are NOT
# matched because each anchor carries the unique "now < last" guard line with it):
# - M-1 removes the rewind clause from the guard's condition.
# - M-2 keeps the guard but re-stamps to the stale tick instead of the rewound one.
GUARD = "  if (!Number.isFinite(last) || last <= 0 || now < last) {"
GUARD_MUTANT = "  if (!Number.isFinite(last) || last <= 0) { // PB-992 M-1: the rewind clause is gone"
REWORD = (
    "  if (!Number.isFinite(last) || last <= 0 || now < last) {\n"
    "    peace.tickedAt = now;"
)
REWORD_MUTANT = (
    "  if (!Number.isFinite(last) || last <= 0 || now < last) {\n"
    "    peace.tickedAt = last; // PB-992 M-2: the rewind keeps the stale stamp"
)

MUTANTS = [
    ("M-1-rewind-clause-gone", PEACE, GUARD, GUARD_MUTANT,
     ["pb992-rewind-spends-nothing", "pb992-forward-resumes-from-rewound-stamp", "pb992-window-never-rises"]),
    ("M-2-rewind-stale-stamp", PEACE, REWORD, REWORD_MUTANT,
     ["pb992-rewind-spends-nothing", "pb992-forward-resumes-from-rewound-stamp"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb992_peace_window_rewind.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb992-[a-z0-9-]+)\)", out)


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
    print("\nPB992_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())