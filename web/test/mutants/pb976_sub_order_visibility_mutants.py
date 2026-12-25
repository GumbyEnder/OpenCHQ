#!/usr/bin/env python3
"""PB-976 mutant battery - GUARD battery for the submarine ORDER door in movedThisRound
(view.mjs:86-95) and the order-term agreement with combat.mjs's exported underWay() (:328):
pull one rung out of the order/step reading, and the pin must red by name and exactly.

PB-976's subject is the order door of the sub hide rule - branch 1 of movedThisRound (the queued
order, `path.length > 0`, view.mjs:87), the step-stamp door (branch 2, the round keys), and the
one-bit agreement between the wire's reading and combat's underWay(). The census measured the
order door DARK at cut time: pb283 arm 3 and pb593(b) set BOTH the path and the round stamp in
the same fixture (neither branch isolated), pb283 arm 4 / pb875(b) / pb302(b) run or set the step
stamp only, and pb283's one path-only fixture is a negative arm (a moving sub outside the radar).
The step door, the hide branch, the contact reveal, the memory and the range table are cited not
re-graded (pb283, pb593, pb302, pb875, pb734, pb762, pb206, pb204).

The pin that grades the seam is web/test/nodes/pb976_sub_order_visibility.mjs; tests-only, zero
product bytes - every mutant mutates a product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-order-door-gone        branch 1 refuses nothing        -> (p976-order-door)
                                                     (p976-order-persists) (p976-one-bit)
  M-2-step-stamp-door-gone   movedRound is no longer a stamp -> (p976-order-persists)
  M-3-underway-false         combat's order reading is dead  -> (p976-one-bit)
  M-4-stamp-always-current   any stamp reads as this round   -> (p976-order-door)
                                                     (p976-order-persists)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb976_sub_order_visibility_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb976_sub_order_visibility_mutants", env_prefix="PB976")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb976_sub_order_visibility.mjs"
VIEW = "web/server/view.mjs"
COMBAT = "web/server/combat.mjs"

# Anchors, each verified count==1 in its file at cut time. M-1 and M-2 share branch 1's line the
# way pb974's M-3/M-4 shared the ground door; M-4's anchor is the stamp comparison itself, so the
# key list keeps its shape and only the equality dies.
ORDER_BRANCH = """  if (Array.isArray(unit.path) && unit.path.length > 0) return true;"""
KEYS_LINE = """  for (const key of ["movedRound", "lastStepRound", "steppedRound"]) {"""
STAMP_COMPARE = """Number(unit[key]) === Number(match.round)"""
UNDERWAY_RETURN = """  return Array.isArray(piece.path) && piece.path.length > 0;"""

MUTANTS = [
    ("M-1-order-door-gone", VIEW, ORDER_BRANCH,
     """  if (false && Array.isArray(unit.path) && unit.path.length > 0) return true; // PB-976 M-1: the order door is gone""",
     ["p976-order-door", "p976-order-persists", "p976-one-bit"]),
    ("M-2-step-stamp-door-gone", VIEW, KEYS_LINE,
     """  for (const key of ["lastStepRound", "steppedRound"]) { // PB-976 M-2: movedRound is no longer a step stamp""",
     ["p976-order-persists"]),
    ("M-3-underway-false", COMBAT, UNDERWAY_RETURN,
     """  return false; // PB-976 M-3: combat's order reading is dead""",
     ["p976-one-bit"]),
    ("M-4-stamp-always-current", VIEW, STAMP_COMPARE,
     """true /* PB-976 M-4: any stamp reads as the current round */""",
     ["p976-order-door", "p976-order-persists"]),
]

refuse_self_mutation("pb976_sub_order_visibility", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb976_sub_order_visibility.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p976-[a-z0-9-]+)\)", out)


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

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB976_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())