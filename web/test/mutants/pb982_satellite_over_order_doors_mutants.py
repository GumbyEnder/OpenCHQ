#!/usr/bin/env python3
"""PB-982 mutant battery - GUARD battery for the satellite module's own over-match order doors:
pull one rung out of the four `if (match.over)` refusals in web/server/satellite.mjs, and the pin
must red by name and exactly.

PB-982's subject is the strategic-weapon half of the endgame order contract. lobby.buyOp, order()
and routeFor route a satellite kind STRAIGHT to buyKiller/buySatellite/orderSatellite/
planSatellite - a satellite never passes economy.buy or issueOrder - and none of those wire doors
carries an over check of its own, so the module's four doors are the only refusal between a
resigned match and a seated or re-aimed satellite. pb928/pb941/pb945 pinned the over-doors of
every other command surface; the census measured these four lines dark at cut time (base
25b6e1f9): the only nodes citing "The match is over." are pb928, pb941 and pb945, none of them
touching satellite.mjs, and no battery under web/test/mutants anchors any of them.

The pin that grades the seam is web/test/nodes/pb982_satellite_over_order_doors.mjs; tests-only,
zero product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's
md5 proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run
dirty count is printed so the "dirty=0" claim is a value on the record, not a bare token.

Five mutants, and the arm sets they must red, as measured on this pin:

  M-1-recon-buy-over-door-gone   buySatellite's over gate refuses nothing   -> (s982-recon-buy-over-door)
  M-2-killer-buy-over-door-gone  buyKiller's over gate refuses nothing      -> (s982-killer-buy-over-door)
  M-3-order-over-door-gone       orderSatellite's over gate refuses nothing -> (s982-order-over-door)
  M-4-plan-over-door-gone        planSatellite's over gate refuses nothing  -> (s982-plan-over-door)
  M-5-order-door-always-shut     orderSatellite's over gate refuses every
                                 match (live too)                           -> (s982-over-door-control)

The four door lines are byte-identical, so every anchor carries its function header and the line
above it; each anchor is verified count==1 in web/server/satellite.mjs at cut time. The clean tree
is graded first (must be green). "red as required" means rc != 0 AND the pin's arms are exactly
the set the mutant declares - not a token found anywhere in the output, because a battery that
credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb982_satellite_over_order_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb982_satellite_over_order_doors_mutants", env_prefix="PB982")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb982_satellite_over_order_doors.mjs"
TARGET = "web/server/satellite.mjs"

# Anchors: function header + the line above the door + the door, each unique in the file
# (the four door lines are byte-identical; the headers are not).
RECON_ANCHOR = """export function buySatellite(match, side, x, y) {
  if (!match) return { error: "There is no match to buy into." };
  if (match.over) return { error: "The match is over." };"""

KILLER_ANCHOR = """export function buyKiller(match, side, x, y) {
  if (!match) return { error: "There is no match to buy into." };
  if (match.over) return { error: "The match is over." };"""

ORDER_ANCHOR = """export function orderSatellite(match, side, id, toX, toY) {
  if (!match) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };"""

PLAN_ANCHOR = """export function planSatellite(match, side, id, toX, toY) {
  if (!match) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };"""

MUTANTS = [
    ("M-1-recon-buy-over-door-gone", TARGET, RECON_ANCHOR,
     """export function buySatellite(match, side, x, y) {
  if (!match) return { error: "There is no match to buy into." };
  if (false && match.over) return { error: "The match is over." }; // PB-982 M-1: the recon buy over-door is gone""",
     ["s982-recon-buy-over-door"]),
    ("M-2-killer-buy-over-door-gone", TARGET, KILLER_ANCHOR,
     """export function buyKiller(match, side, x, y) {
  if (!match) return { error: "There is no match to buy into." };
  if (false && match.over) return { error: "The match is over." }; // PB-982 M-2: the killer buy over-door is gone""",
     ["s982-killer-buy-over-door"]),
    ("M-3-order-over-door-gone", TARGET, ORDER_ANCHOR,
     """export function orderSatellite(match, side, id, toX, toY) {
  if (!match) return { error: "There is no match." };
  if (false && match.over) return { error: "The match is over." }; // PB-982 M-3: the order over-door is gone""",
     ["s982-order-over-door"]),
    ("M-4-plan-over-door-gone", TARGET, PLAN_ANCHOR,
     """export function planSatellite(match, side, id, toX, toY) {
  if (!match) return { error: "There is no match." };
  if (false && match.over) return { error: "The match is over." }; // PB-982 M-4: the plan over-door is gone""",
     ["s982-plan-over-door"]),
    ("M-5-order-door-always-shut", TARGET, ORDER_ANCHOR,
     """export function orderSatellite(match, side, id, toX, toY) {
  if (!match) return { error: "There is no match." };
  if (true || match.over) return { error: "The match is over." }; // PB-982 M-5: the order door refuses every match""",
     ["s982-over-door-control"]),
]

refuse_self_mutation("pb982_satellite_over_order_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb982_satellite_over_order_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((s982-[a-z0-9-]+)\)", out)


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
    print("\nPB982_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())