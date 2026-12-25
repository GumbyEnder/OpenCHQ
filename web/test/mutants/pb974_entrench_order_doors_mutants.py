#!/usr/bin/env python3
"""PB-974 mutant battery - GUARD battery for the entrench ORDER-door refusals in entrench()
(move.mjs:883): pull one rung out of the command-level chain, and the pin must red by name and
exactly.

PB-974's subject is the order door's refusal chain - the transport (cargo-bit) door (:890), the
stillness door (:891) and the T-016 ground door (:897-900) - the three rungs between a dig-in
order and a piece the manual does not let dig. The census measured all three sentences dark at
cut time: zero test references under web/test (the stillness sentence's only pin is pb959's
REPAIR door - a different door, a different function). The tick path, the kind/side doors, the
success basics and the over-door are cited not re-graded (pb906, combat_depth, pb941).

The pin that grades the seam is web/test/nodes/pb974_entrench_order_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-transport-door-gone      the cargo-bit door refuses nothing      -> (p974-transport-door)
  M-2-moving-door-gone         the stillness door refuses nothing      -> (p974-moving-door)
  M-3-ground-door-always-shut  the ground door refuses every cell      -> (p974-order-door-control)
  M-4-ground-door-gone         the ground door refuses nothing         -> (p974-ground-door)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb974_entrench_order_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb974_entrench_order_doors_mutants", env_prefix="PB974")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb974_entrench_order_doors.mjs"
TARGET = "web/server/move.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time. The stillness sentence alone
# occurs twice (entrench + repair), so M-2's anchor is the two-line transport+stillness block,
# which occurs once - the repair door's copy keeps its own check.
TRANSPORT_LINE = """  if (piece.transport === true) return { error: "A transport cannot dig in." };"""
MOVING_BLOCK = """  if (piece.transport === true) return { error: "A transport cannot dig in." };
  if (Array.isArray(piece.path) && piece.path.length > 0) return { error: "That piece is still moving." };"""
GROUND_IF = """  if (ground !== null && ground !== undefined && !digInIds().has(Number(terrainRowId(ground)))) {"""

MUTANTS = [
    ("M-1-transport-door-gone", TARGET, TRANSPORT_LINE,
     """  if (false && piece.transport === true) return { error: "A transport cannot dig in." }; // PB-974 M-1: the transport door is gone""",
     ["p974-transport-door"]),
    ("M-2-moving-door-gone", TARGET, MOVING_BLOCK,
     """  if (piece.transport === true) return { error: "A transport cannot dig in." };
  if (false && Array.isArray(piece.path) && piece.path.length > 0) return { error: "That piece is still moving." }; // PB-974 M-2: the stillness door is gone""",
     ["p974-moving-door"]),
    ("M-3-ground-door-always-shut", TARGET, GROUND_IF,
     """  if (ground !== null && ground !== undefined && (true || !digInIds().has(Number(terrainRowId(ground))))) { // PB-974 M-3: the ground door refuses every cell""",
     ["p974-order-door-control"]),
    ("M-4-ground-door-gone", TARGET, GROUND_IF,
     """  if (false && ground !== null && ground !== undefined && !digInIds().has(Number(terrainRowId(ground)))) { // PB-974 M-4: the ground door is gone""",
     ["p974-ground-door"]),
]

refuse_self_mutation("pb974_entrench_order_doors", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb974_entrench_order_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p974-[a-z0-9-]+)\)", out)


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
    print("\nPB974_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())